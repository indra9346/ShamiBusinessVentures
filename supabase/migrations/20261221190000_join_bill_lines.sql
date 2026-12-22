-- 21 Dec 2026 (client): "for multiple line items it is asking to create 2 batches; option should be there to select 2 or 1".
-- Lines of the same product on one Zoho bill may be joined into one batch: their quantities added, at their average cost.
--   * The batch keeps its first line in batches.zoho_bill_line_id, as before. batch_bill_lines names every line of a
--     joined batch (only joined batches have rows), with the line's own quantity and cost, so the bill check still
--     compares each line with Zoho and no line can make a second batch.
--   * create_batches_from_bill and begin_bill_receive are the live definitions (read 21 Dec 2026, equal to the repo) with
--     only the lines marked "21 Dec 2026" and the insert into batch_bill_lines added. A line without "joined" works as before.
-- Safe under the website version before it, which never sends "joined".
BEGIN;

CREATE TABLE IF NOT EXISTS public.batch_bill_lines (
  zoho_bill_id text NOT NULL CHECK (zoho_bill_id <> ''),
  zoho_bill_line_id text NOT NULL CHECK (zoho_bill_line_id <> ''),
  batch_id uuid NOT NULL REFERENCES public.batches(id) ON DELETE CASCADE,
  quantity numeric(14,2) NOT NULL CHECK (quantity > 0),
  unit_cost_ex_gst numeric(14,2) NOT NULL CHECK (unit_cost_ex_gst >= 0),
  unit_cost_inc_gst numeric(14,2) NOT NULL CHECK (unit_cost_inc_gst >= unit_cost_ex_gst),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (zoho_bill_id, zoho_bill_line_id)
);
CREATE INDEX IF NOT EXISTS batch_bill_lines_batch_idx ON public.batch_bill_lines (batch_id);
ALTER TABLE public.batch_bill_lines ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.batch_bill_lines FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.batch_bill_lines TO authenticated;
GRANT ALL ON public.batch_bill_lines TO service_role;
DROP POLICY IF EXISTS batch_bill_lines_read ON public.batch_bill_lines;
CREATE POLICY batch_bill_lines_read ON public.batch_bill_lines FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'::public.app_role));

-- The joined lines of one asked-for batch: at least two, the first is the batch's own line, they add up, none is batched.
CREATE OR REPLACE FUNCTION private.check_joined_bill_lines(_bill_id text, _bill_no text, _line jsonb)
RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  joined jsonb := _line->'joined';
  done text;
BEGIN
  SELECT b.batch_code INTO done FROM public.batch_bill_lines l JOIN public.batches b ON b.id = l.batch_id
    WHERE l.zoho_bill_id = _bill_id AND l.zoho_bill_line_id = _line->>'line_id';
  IF FOUND THEN RAISE EXCEPTION 'Bill % line is already in batch %. Each bill line goes into one batch.', _bill_no, done; END IF;
  IF joined IS NULL OR jsonb_typeof(joined) = 'null' THEN RETURN; END IF;
  IF jsonb_typeof(joined) <> 'array' OR jsonb_array_length(joined) < 2 THEN RAISE EXCEPTION 'Join at least two bill lines into one batch'; END IF;
  IF lower(COALESCE(_line->>'action', 'new')) = 'match' THEN RAISE EXCEPTION 'Joined bill lines cannot be matched to a pre-order batch'; END IF;
  IF joined->0->>'line_id' IS DISTINCT FROM _line->>'line_id'
     OR (SELECT count(DISTINCT m->>'line_id') FROM jsonb_array_elements(joined) m WHERE btrim(COALESCE(m->>'line_id', '')) <> '') <> jsonb_array_length(joined)
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(joined) m WHERE COALESCE(round((m->>'qty')::numeric, 2), 0) <= 0)
     OR (SELECT sum(round((m->>'qty')::numeric, 2)) FROM jsonb_array_elements(joined) m) IS DISTINCT FROM round((_line->>'qty')::numeric, 2) THEN
    RAISE EXCEPTION 'The joined lines of bill % do not add up. Open the bill again.', _bill_no;
  END IF;
  SELECT b.batch_code INTO done FROM public.batches b
    WHERE b.zoho_bill_id = _bill_id AND b.zoho_bill_line_id <> '' AND b.zoho_bill_line_id IN (SELECT m->>'line_id' FROM jsonb_array_elements(joined) m) LIMIT 1;
  IF NOT FOUND THEN
    SELECT b.batch_code INTO done FROM public.batch_bill_lines l JOIN public.batches b ON b.id = l.batch_id
      WHERE l.zoho_bill_id = _bill_id AND l.zoho_bill_line_id IN (SELECT m->>'line_id' FROM jsonb_array_elements(joined) m) LIMIT 1;
  END IF;
  IF FOUND THEN RAISE EXCEPTION 'Bill % line is already in batch %. Each bill line goes into one batch.', _bill_no, done; END IF;
END $function$;
REVOKE ALL ON FUNCTION private.check_joined_bill_lines(text, text, jsonb) FROM PUBLIC, anon, authenticated;

-- Every other way a batch takes a bill line (a pre-order match, linking to a new bill): never a line inside a joined batch.
CREATE OR REPLACE FUNCTION private.batches_guard_joined_line()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE done text;
BEGIN
  IF NEW.zoho_bill_line_id <> '' THEN
    SELECT b.batch_code INTO done FROM public.batch_bill_lines l JOIN public.batches b ON b.id = l.batch_id
      WHERE l.zoho_bill_id = NEW.zoho_bill_id AND l.zoho_bill_line_id = NEW.zoho_bill_line_id AND l.batch_id <> NEW.id;
    IF FOUND THEN RAISE EXCEPTION 'Bill % line is already in batch %. Each bill line goes into one batch.', NEW.zoho_bill_number, done; END IF;
  END IF;
  -- A batch linked to another bill (its own was deleted in Zoho) leaves its old lines behind.
  IF TG_OP = 'UPDATE' AND (NEW.zoho_bill_id, NEW.zoho_bill_line_id) IS DISTINCT FROM (OLD.zoho_bill_id, OLD.zoho_bill_line_id) THEN
    DELETE FROM public.batch_bill_lines WHERE batch_id = NEW.id;
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION private.batches_guard_joined_line() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS batches_joined_line ON public.batches;
CREATE TRIGGER batches_joined_line BEFORE INSERT OR UPDATE OF zoho_bill_id, zoho_bill_line_id ON public.batches
  FOR EACH ROW EXECUTE FUNCTION private.batches_guard_joined_line();

CREATE OR REPLACE FUNCTION public.create_batches_from_bill(_branch_id text, _bill jsonb, _lines jsonb, _cost_basis text, _by uuid, _by_name text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  branch_row public.branches%ROWTYPE;
  product_row public.catalog_products%ROWTYPE;
  line jsonb;
  bill_id text := btrim(COALESCE(_bill->>'bill_id', ''));
  bill_no text := left(btrim(COALESCE(_bill->>'bill_number', '')), 80);
  bill_date date;
  line_id text;
  quantity numeric(14,2);
  cost_ex numeric(14,2);
  cost_inc numeric(14,2);
  code text;
  new_id uuid;
  done text;
  made jsonb := '[]'::jsonb;
  lot_code text;
  why_not text;
BEGIN
  IF _cost_basis IS NULL OR _cost_basis NOT IN ('ex_gst', 'inc_gst') THEN RAISE EXCEPTION 'Choose cost without GST or cost with GST'; END IF;
  IF bill_id = '' OR bill_no = '' THEN RAISE EXCEPTION 'The bill has no number'; END IF;
  bill_date := NULLIF(_bill->>'date', '')::date;
  IF bill_date IS NULL THEN RAISE EXCEPTION 'The bill has no date'; END IF;
  IF jsonb_typeof(_lines) <> 'array' OR jsonb_array_length(_lines) = 0 THEN RAISE EXCEPTION 'No bill lines to make batches from'; END IF;
  SELECT * INTO branch_row FROM public.branches WHERE id = _branch_id;
  IF NOT FOUND OR NOT branch_row.active OR branch_row.vendor_id IS NOT NULL THEN RAISE EXCEPTION 'Choose an active godown'; END IF;
  -- Added 14 Nov 2026: the line products first, in id order (the lock orders and matches take first).
  PERFORM private.lock_products(ARRAY(SELECT DISTINCT l->>'product_id' FROM jsonb_array_elements(_lines) l));
  -- Two admins, or two presses, on one bill: the second waits and then finds the lines done.
  PERFORM pg_advisory_xact_lock(hashtext('bill_batches:' || bill_id));

  FOR line IN SELECT value FROM jsonb_array_elements(_lines) LOOP
    line_id := btrim(COALESCE(line->>'line_id', ''));
    IF line_id = '' THEN RAISE EXCEPTION 'A bill line has no id'; END IF;
    SELECT batch_code INTO done FROM public.batches WHERE zoho_bill_id = bill_id AND zoho_bill_line_id = line_id;
    IF FOUND THEN RAISE EXCEPTION 'Bill % line is already batch %. Each bill line makes one batch.', bill_no, done; END IF;
    -- Added 21 Dec 2026: several lines of one product joined into one batch: none of them has a batch yet.
    PERFORM private.check_joined_bill_lines(bill_id, bill_no, line);
    quantity := round(COALESCE((line->>'qty')::numeric, 0), 2);
    cost_ex := round(COALESCE((line->>'unit_ex_gst')::numeric, -1), 2);
    cost_inc := round(COALESCE((line->>'unit_inc_gst')::numeric, -1), 2);
    IF quantity <= 0 OR quantity > 1000000 THEN RAISE EXCEPTION 'Bill % has a line with no quantity', bill_no; END IF;
    IF cost_ex < 0 OR cost_inc < cost_ex OR cost_inc > 100000000 THEN RAISE EXCEPTION 'Bill % has a line with a wrong cost', bill_no; END IF;
    SELECT * INTO product_row FROM public.catalog_products WHERE id = line->>'product_id';
    IF NOT FOUND OR COALESCE(product_row.vendor_id, '') LIKE 'zoho:%' THEN RAISE EXCEPTION 'A bill line is not a website product'; END IF;
    -- Zoho makes and reports batches of these items itself (apply_zoho_batches): a second batch would count them twice.
    IF EXISTS (SELECT 1 FROM public.zoho_item_links WHERE product_id = product_row.id AND track_batches) THEN
      RAISE EXCEPTION '% has batch tracking in Zoho: its batch comes in from Zoho.', COALESCE(product_row.payload->>'name', product_row.id);
    END IF;
    -- Added 14 Nov 2026: a product with a pre-order batch waiting here: match the line to it, or say why it is another purchase.
    why_not := left(btrim(COALESCE(line->>'not_preorder_note', '')), 300);
    SELECT batch_code INTO lot_code FROM public.batches
     WHERE product_id = product_row.id AND branch_id = branch_row.id AND stage = 'incoming' ORDER BY expected_date, created_at LIMIT 1;
    IF lot_code IS NOT NULL AND length(why_not) < 10 THEN
      RAISE EXCEPTION '% has pre-order batch % waiting at %. Match this line to it, or say why it is a different purchase.',
        COALESCE(product_row.payload->>'name', product_row.id), lot_code, branch_row.name;
    END IF;
    code := public.next_batch_code(branch_row.id, bill_date);
    INSERT INTO public.batches (batch_code, product_id, product_name, vendor, vendor_id, quantity, remaining_quantity, unit,
      unit_cost, unit_cost_ex_gst, unit_cost_inc_gst, cost_basis, purchase_date, mfg_date, expiry_date, warehouse, branch_id,
      source, supplier, purchase_ref, notes, received_by, received_by_name,
      zoho_item_id, zoho_bill_id, zoho_bill_line_id, zoho_bill_number, zoho_bill_modified, zoho_bill_total, status, not_preorder_note)
    VALUES (code, product_row.id, COALESCE(product_row.payload->>'name', product_row.id), product_row.payload->>'vendor',
      product_row.vendor_id, quantity, quantity, COALESCE(NULLIF(product_row.payload->>'unit', ''), 'pack'),
      CASE WHEN _cost_basis = 'inc_gst' THEN cost_inc ELSE cost_ex END, cost_ex, cost_inc, _cost_basis, bill_date,
      NULLIF(line->>'mfg_date', '')::date, NULLIF(line->>'expiry_date', '')::date, branch_row.name, branch_row.id,
      'website', left(btrim(COALESCE(_bill->>'vendor_name', '')), 120), bill_no, left(btrim(COALESCE(line->>'notes', '')), 300),
      _by, left(COALESCE(_by_name, ''), 120), COALESCE(line->>'zoho_item_id', ''), bill_id, line_id,
      bill_no, left(COALESCE(_bill->>'modified', ''), 40), NULLIF(_bill->>'total', '')::numeric, 'Active',
      CASE WHEN lot_code IS NOT NULL THEN why_not ELSE '' END)
    RETURNING id INTO new_id;
    INSERT INTO public.batch_bill_lines (batch_id, zoho_bill_id, zoho_bill_line_id, quantity, unit_cost_ex_gst, unit_cost_inc_gst)
      SELECT new_id, bill_id, m->>'line_id', round((m->>'qty')::numeric, 2), round((m->>'unit_ex_gst')::numeric, 2), round((m->>'unit_inc_gst')::numeric, 2)
      FROM jsonb_array_elements(CASE WHEN jsonb_typeof(line->'joined') = 'array' THEN line->'joined' ELSE '[]'::jsonb END) m;
    made := made || jsonb_build_object('line_id', line_id, 'batch_id', new_id, 'batch_code', code);
  END LOOP;
  RETURN made;
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'Bill % already has batches for these lines. Refresh the page.', bill_no;
END $function$;

CREATE OR REPLACE FUNCTION public.begin_bill_receive(_branch_id text, _from_location_id text, _from_location_name text, _bill jsonb, _lines jsonb, _cost_basis text, _by uuid, _by_name text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  dst public.branches%ROWTYPE;
  t public.batch_transfers%ROWTYPE;
  line jsonb;
  bill_id text := btrim(COALESCE(_bill->>'bill_id', ''));
  bill_no text := btrim(COALESCE(_bill->>'bill_number', ''));
  done text;
  from_branch text;
  lot public.batches%ROWTYPE;
  match_ids uuid[] := '{}';
BEGIN
  IF NOT private.batch_transfer_admin(_by) THEN RAISE EXCEPTION 'Only administrators can receive purchases'; END IF;
  IF _cost_basis IS NULL OR _cost_basis NOT IN ('ex_gst', 'inc_gst') THEN RAISE EXCEPTION 'Choose cost without GST or cost with GST'; END IF;
  IF bill_id = '' OR bill_no = '' THEN RAISE EXCEPTION 'The bill has no number'; END IF;
  IF btrim(COALESCE(_from_location_id, '')) = '' THEN RAISE EXCEPTION 'Zoho did not say where bill % is', bill_no; END IF;
  SELECT * INTO dst FROM public.branches WHERE id = _branch_id;
  IF NOT FOUND OR NOT dst.active OR dst.vendor_id IS NOT NULL THEN RAISE EXCEPTION 'Choose an active godown'; END IF;
  IF COALESCE(dst.zoho_location_id, '') = '' THEN RAISE EXCEPTION '% is not linked to a Zoho location', dst.name; END IF;
  IF dst.zoho_location_id = _from_location_id THEN RAISE EXCEPTION 'Bill % is already at %: nothing to move', bill_no, dst.name; END IF;
  IF jsonb_typeof(_lines) <> 'array' OR jsonb_array_length(_lines) = 0 THEN RAISE EXCEPTION 'No bill lines to receive'; END IF;
  -- Added 14 Nov 2026: the line products first (a matched lot is paused below).
  PERFORM private.lock_products(ARRAY(SELECT DISTINCT l->>'product_id' FROM jsonb_array_elements(_lines) l));
  PERFORM pg_advisory_xact_lock(hashtext('bill_batches:' || bill_id));

  SELECT * INTO t FROM public.batch_transfers WHERE kind = 'receive' AND status = 'pending' AND bill->>'bill_id' = bill_id;
  IF FOUND THEN
    IF t.to_branch_id <> dst.id THEN
      RAISE EXCEPTION 'Bill % is already being moved to another godown (%). Finish or cancel that transfer first.', bill_no, t.transfer_no;
    END IF;
    RETURN private.batch_transfer_json(t) || jsonb_build_object('resumed', true);
  END IF;
  IF NULLIF(_bill->>'date', '') IS NULL THEN RAISE EXCEPTION 'The bill has no date'; END IF;
  FOR line IN SELECT value FROM jsonb_array_elements(_lines) LOOP
    -- What create_batches_from_bill checks when the move is finished, checked now, before Zoho moves anything: a line it
    -- would refuse then would leave a transfer that Zoho made and the website can never finish.
    IF btrim(COALESCE(line->>'line_id', '')) = '' THEN RAISE EXCEPTION 'A bill line has no id'; END IF;
    SELECT batch_code INTO done FROM public.batches WHERE zoho_bill_id = bill_id AND zoho_bill_line_id = line->>'line_id';
    IF FOUND THEN RAISE EXCEPTION 'Bill % line is already batch %. Each bill line makes one batch.', bill_no, done; END IF;
    PERFORM private.check_joined_bill_lines(bill_id, bill_no, line); -- added 21 Dec 2026
    IF round(COALESCE((line->>'qty')::numeric, 0), 2) <= 0 OR round(COALESCE((line->>'qty')::numeric, 0), 2) > 1000000
       OR btrim(COALESCE(line->>'zoho_item_id', '')) = '' THEN
      RAISE EXCEPTION 'Bill % has a line without a Zoho item or quantity', bill_no;
    END IF;
    IF round(COALESCE((line->>'unit_ex_gst')::numeric, -1), 2) < 0
       OR round(COALESCE((line->>'unit_inc_gst')::numeric, -1), 2) < round(COALESCE((line->>'unit_ex_gst')::numeric, -1), 2)
       OR round(COALESCE((line->>'unit_inc_gst')::numeric, -1), 2) > 100000000 THEN
      RAISE EXCEPTION 'Bill % has a line with a wrong cost', bill_no;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.catalog_products p WHERE p.id = line->>'product_id' AND COALESCE(p.vendor_id, '') NOT LIKE 'zoho:%') THEN
      RAISE EXCEPTION 'A bill line is not a website product';
    END IF;
    IF EXISTS (SELECT 1 FROM public.zoho_item_links WHERE product_id = line->>'product_id' AND track_batches) THEN
      RAISE EXCEPTION '% has batch tracking in Zoho: its batch comes in from Zoho.', line->>'name';
    END IF;
    -- Added 14 Nov 2026: a match line meets every rule of the match at the unloading godown now; any other line of a
    -- product with a lot there says why it is another purchase.
    IF lower(COALESCE(line->>'action', 'new')) = 'match' OR COALESCE(line->>'match_batch_id', '') <> '' THEN
      IF COALESCE(line->>'match_batch_id', '') = '' THEN RAISE EXCEPTION 'Choose the pre-order batch for this bill line'; END IF;
      SELECT * INTO lot FROM public.batches WHERE id = (line->>'match_batch_id')::uuid FOR UPDATE;
      PERFORM private.match_line_check(dst.id, lot, _bill, line, line->>'rest', NULLIF(line->>'rest_expected', '')::date, NULL);
      IF lot.id = ANY (match_ids) THEN RAISE EXCEPTION 'Batch % is chosen for two bill lines. Join pre-orders first, or match one line.', lot.batch_code; END IF;
      match_ids := match_ids || lot.id;
    ELSIF EXISTS (SELECT 1 FROM public.batches b WHERE b.product_id = line->>'product_id' AND b.branch_id = dst.id AND b.stage = 'incoming')
          AND length(btrim(COALESCE(line->>'not_preorder_note', ''))) < 10 THEN
      RAISE EXCEPTION '% has pre-order batch % waiting at %. Match this line to it, or say why it is a different purchase.',
        private.product_name(line->>'product_id'),
        (SELECT b.batch_code FROM public.batches b WHERE b.product_id = line->>'product_id' AND b.branch_id = dst.id AND b.stage = 'incoming'
          ORDER BY b.expected_date, b.created_at LIMIT 1), dst.name;
    END IF;
  END LOOP;
  SELECT id INTO from_branch FROM public.branches WHERE zoho_location_id = _from_location_id AND vendor_id IS NULL ORDER BY active DESC, id LIMIT 1;

  INSERT INTO public.batch_transfers (transfer_no, kind, from_branch_id, from_location_id, from_location_name, to_branch_id, to_location_id,
      bill, cost_basis, lines, created_by, created_by_name)
    VALUES (private.next_batch_transfer_no(), 'receive', from_branch, _from_location_id,
      left(btrim(COALESCE(_from_location_name, '')), 120), dst.id, dst.zoho_location_id, _bill, _cost_basis, _lines,
      _by, left(btrim(COALESCE(_by_name, '')), 120))
    RETURNING * INTO t;
  -- Added 14 Nov 2026: a lot being received sells nothing more until the transfer finishes or is cancelled.
  IF cardinality(match_ids) > 0 THEN
    UPDATE public.batches SET selling_paused = true, paused_reason = 'receiving' WHERE id = ANY (match_ids);
  END IF;
  RETURN private.batch_transfer_json(t);
END $function$;

COMMIT;
