-- Lowering a typed stock number undoes the earlier typing on the same lot (2 Jan 2027: 36 bags typed in by mistake on
-- lot MB/S1/500/10 could only be taken off an older lot). Everything else as on 14 Nov 2026.
CREATE OR REPLACE FUNCTION private.record_batch_stock_change(_branch_id text, _product_id text, _delta numeric,
  _reason text, _note text, _by uuid, _by_name text)
RETURNS numeric LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  needed numeric(14,2) := round(abs(COALESCE(_delta, 0)), 2);
  taken numeric(14,2);
  batch_row record;
  stock_after numeric(14,2);
  in_batches numeric(14,2);
BEGIN
  IF needed = 0 THEN RETURN 0; END IF;
  -- A Zoho batch-tracked item: the godown sync records the batches Zoho itself changes.
  IF EXISTS (SELECT 1 FROM public.zoho_item_links WHERE product_id = _product_id AND track_batches) THEN RETURN 0; END IF;
  -- Changed 14 Nov 2026: received batches only, everywhere below (a pre-order batch has no stock in the godown yet).
  IF _delta < 0 THEN
    -- Added 2 Jan 2027: a typed stock number that is lowered again first takes back what typing added, from the lot that
    -- got it (newest first). It used to come off the oldest lot, so the wrong lot kept bags nobody bought.
    IF _reason = 'correction' THEN
      FOR batch_row IN
        SELECT b.id, b.remaining_quantity, b.unit_cost, t.typed FROM public.batches b
        JOIN LATERAL (SELECT SUM(a.qty) AS typed FROM public.batch_adjustments a
          WHERE a.batch_id = b.id AND a.reason = _reason AND a.note = left(COALESCE(_note, ''), 200)) t ON t.typed > 0
        WHERE b.product_id = _product_id AND b.branch_id = _branch_id AND b.remaining_quantity > 0 AND b.stage = 'received'
        ORDER BY b.purchase_date DESC NULLS LAST, b.created_at DESC, b.batch_code DESC
        FOR UPDATE OF b
      LOOP
        EXIT WHEN needed <= 0;
        taken := LEAST(needed, batch_row.remaining_quantity, batch_row.typed);
        UPDATE public.batches SET remaining_quantity = remaining_quantity - taken WHERE id = batch_row.id;
        INSERT INTO public.batch_adjustments (batch_id, qty, reason, note, unit_cost, created_by, created_by_name)
          VALUES (batch_row.id, -taken, _reason, left(COALESCE(_note, ''), 200), batch_row.unit_cost, _by, left(COALESCE(_by_name, ''), 120));
        needed := needed - taken;
      END LOOP;
    END IF;
    FOR batch_row IN
      SELECT id, remaining_quantity, unit_cost FROM public.batches
      WHERE product_id = _product_id AND branch_id = _branch_id AND remaining_quantity > 0 AND stage = 'received'
      ORDER BY purchase_date ASC NULLS LAST, created_at ASC, batch_code ASC
      FOR UPDATE
    LOOP
      EXIT WHEN needed <= 0;
      taken := LEAST(needed, batch_row.remaining_quantity);
      UPDATE public.batches SET remaining_quantity = remaining_quantity - taken WHERE id = batch_row.id;
      INSERT INTO public.batch_adjustments (batch_id, qty, reason, note, unit_cost, created_by, created_by_name)
        VALUES (batch_row.id, -taken, _reason, left(COALESCE(_note, ''), 200), batch_row.unit_cost, _by, left(COALESCE(_by_name, ''), 120));
      needed := needed - taken;
    END LOOP;
    RETURN round(abs(_delta), 2) - needed;
  END IF;
  SELECT id, unit_cost INTO batch_row FROM public.batches
    WHERE product_id = _product_id AND branch_id = _branch_id AND stage = 'received'
    ORDER BY purchase_date DESC NULLS LAST, created_at DESC, batch_code DESC LIMIT 1 FOR UPDATE;
  IF NOT FOUND THEN RETURN 0; END IF;
  -- Called after the godown's stock was written (admin_set_branch_stock): only what the stock now holds beyond the
  -- batches is a gain; the rest is batch stock reaching the count.
  SELECT COALESCE(stock, 0) INTO stock_after FROM public.branch_stock WHERE branch_id = _branch_id AND product_id = _product_id;
  SELECT COALESCE(SUM(remaining_quantity), 0) INTO in_batches FROM public.batches
    WHERE product_id = _product_id AND branch_id = _branch_id AND remaining_quantity > 0 AND stage = 'received';
  needed := LEAST(needed, GREATEST(0, COALESCE(stock_after, 0) - in_batches));
  IF needed <= 0 THEN RETURN 0; END IF;
  UPDATE public.batches SET remaining_quantity = remaining_quantity + needed WHERE id = batch_row.id;
  INSERT INTO public.batch_adjustments (batch_id, qty, reason, note, unit_cost, created_by, created_by_name)
    VALUES (batch_row.id, needed, _reason, left(COALESCE(_note, ''), 200), batch_row.unit_cost, _by, left(COALESCE(_by_name, ''), 120));
  RETURN needed;
END $function$;
REVOKE ALL ON FUNCTION private.record_batch_stock_change(text, text, numeric, text, text, uuid, text) FROM PUBLIC, anon, authenticated;
