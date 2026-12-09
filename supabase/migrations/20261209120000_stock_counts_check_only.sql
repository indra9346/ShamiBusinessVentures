-- Stock counts are checks, not stock changes (9 Dec 2026).
--
-- Owner, 9 Dec 2026: "when channel partner updates stock counts it is getting updated as inventory adjustment; it is not
-- for inventory changes, it is to match godown stock and tally stock, and give an option to mark checked in the admin
-- panel." Head office deleted every inventory adjustment the website had made in Zoho (Zoho > Inventory Adjustments,
-- This Year: only the three of 19 Sep 2026 are left). The batch of Sugar S1 at Challakere (CLK-031226-01) read
-- "Lost 101": the five counts of 8 Dec had put -53, +48, -48, +112 and -59 on it (net 0).
--
-- From now on the server keeps a count next to Zoho's stock (kind 'check') and changes nothing in Zoho, on the website or
-- in the batches. Head office marks each count checked (admin_check_stock_counts).
--
--   1. stock_counts: kind ('check' | 'adjustment' = the old way), Zoho's sellable stock at the count, whether the old
--      way's Zoho adjustment was deleted in Zoho, and who checked the count and when.
--   2. Every count saved before this is the old way; those with a Zoho adjustment are marked deleted in Zoho.
--   3. The batch changes those old counts made follow their Zoho adjustments out: each batch gets back what they took
--      (net 0 for CLK-031226-01) and the rows go.
--   4. admin_check_stock_counts: head office marks counts checked (or not checked again), with a note.

BEGIN;

-- 1. The new columns. The column default is the old way, so a count the old server saves while this release is going
-- live is labelled right; the new server always says 'check'.
ALTER TABLE public.stock_counts
  ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'adjustment',
  ADD COLUMN IF NOT EXISTS zoho_sellable numeric(14,3),
  ADD COLUMN IF NOT EXISTS zoho_adjustment_deleted boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS checked_at timestamptz,
  ADD COLUMN IF NOT EXISTS checked_by uuid,
  ADD COLUMN IF NOT EXISTS checked_by_name text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS check_note text NOT NULL DEFAULT '';
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'stock_counts_kind_check') THEN
    ALTER TABLE public.stock_counts ADD CONSTRAINT stock_counts_kind_check CHECK (kind IN ('check', 'adjustment'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'stock_counts_checked_check') THEN
    -- Checked means both when and by whom; not checked means neither.
    ALTER TABLE public.stock_counts ADD CONSTRAINT stock_counts_checked_check
      CHECK ((checked_at IS NULL) = (checked_by_name = '') AND (checked_at IS NOT NULL OR check_note = ''));
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS stock_counts_unchecked_idx ON public.stock_counts (created_at DESC) WHERE checked_at IS NULL;

COMMENT ON COLUMN public.stock_counts.kind IS
  'check: the count was kept next to Zoho''s stock, nothing changed (from 9 Dec 2026). adjustment: the old way, Zoho was set to the count.';
COMMENT ON COLUMN public.stock_counts.zoho_sellable IS
  'Zoho''s accounting (sellable) stock at the godown when the count was saved; zoho_physical_before is the floor stock.';
COMMENT ON COLUMN public.stock_counts.zoho_adjustment_deleted IS
  'The old way''s Zoho inventory adjustment was deleted in Zoho by head office (9 Dec 2026).';
COMMENT ON COLUMN public.stock_counts.checked_at IS 'When head office marked the count checked (matched with Zoho).';

-- 2. Counts saved before this release: the old way. Head office deleted every one of their Zoho adjustments.
UPDATE public.stock_counts SET zoho_adjustment_deleted = true
  WHERE kind = 'adjustment' AND zoho_adjustment_id <> '' AND NOT zoho_adjustment_deleted;

-- 3. The batch changes of those counts go with their Zoho adjustments: the batch gets back what they took or gave, then
-- the rows are removed. A batch change belongs to a count by the count's id or by the same Zoho adjustment.
CREATE TEMP TABLE count_batch_changes ON COMMIT DROP AS
  SELECT DISTINCT a.id, a.batch_id, a.qty
    FROM public.batch_adjustments a JOIN public.stock_counts c
      ON c.id = a.stock_count_id OR (a.zoho_adjustment_id <> '' AND a.zoho_adjustment_id = c.zoho_adjustment_id)
   WHERE c.zoho_adjustment_deleted;
UPDATE public.batches b SET remaining_quantity = b.remaining_quantity - g.net
  FROM (SELECT batch_id, SUM(qty) AS net FROM count_batch_changes GROUP BY batch_id) g
 WHERE b.id = g.batch_id AND g.net <> 0;
DELETE FROM public.batch_adjustments WHERE id IN (SELECT id FROM count_batch_changes);

-- 4. Head office marks counts checked: matched with Zoho (or not checked again, to undo a mistake).
CREATE OR REPLACE FUNCTION public.admin_check_stock_counts(_ids uuid[], _checked boolean DEFAULT true, _note text DEFAULT '')
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  who text;
  changed integer;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'Only head office can mark stock counts checked';
  END IF;
  IF _ids IS NULL OR cardinality(_ids) = 0 THEN RAISE EXCEPTION 'Choose the stock counts to mark'; END IF;
  IF cardinality(_ids) > 500 THEN RAISE EXCEPTION 'Mark at most 500 stock counts at a time'; END IF;
  who := left(private.admin_display_name(), 120);
  IF COALESCE(_checked, true) THEN
    UPDATE public.stock_counts SET checked_at = now(), checked_by = auth.uid(), checked_by_name = who,
      check_note = left(btrim(COALESCE(_note, '')), 200)
     WHERE id = ANY(_ids) AND checked_at IS NULL;
  ELSE
    UPDATE public.stock_counts SET checked_at = NULL, checked_by = NULL, checked_by_name = '', check_note = ''
     WHERE id = ANY(_ids) AND checked_at IS NOT NULL;
  END IF;
  GET DIAGNOSTICS changed = ROW_COUNT;
  RETURN changed;
END;
$function$;
REVOKE ALL ON FUNCTION public.admin_check_stock_counts(uuid[], boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_check_stock_counts(uuid[], boolean, text) TO authenticated, service_role;

COMMIT;

NOTIFY pgrst, 'reload schema';
