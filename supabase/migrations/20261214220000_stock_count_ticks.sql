-- Stock count ticks, like WhatsApp (client, 14 Dec 2026): "once from respective godowns any one of the partners
-- updates the stock from their end, then this should come to know and see the data just by the admin and make it mark
-- as ready for every update of respective stock product no, so after marked by admin it should become double tick like
-- in WhatsApp … as viewed".
--
-- A count now has three states, shown to the counter (partner or godown staff) and to head office:
--   ✓       sent: the count is saved, head office has not opened it yet
--   ✓✓      seen: head office opened Stock Counts with this count on screen (seen_at, seen_by_name)
--   ✓✓ blue checked: head office matched it with Zoho and marked it checked (checked_at, existing since 9 Dec 2026)
--
-- admin_seen_stock_counts marks counts seen (admin only; a count already seen keeps its first time). Nothing else
-- changes: a count still changes no stock in Zoho, on the website or in the batches. Only adds. Safe to run twice.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.stock_counts
  ADD COLUMN IF NOT EXISTS seen_at timestamptz,
  ADD COLUMN IF NOT EXISTS seen_by_name text NOT NULL DEFAULT '';
COMMENT ON COLUMN public.stock_counts.seen_at IS 'When head office first had this count on screen (Admin > Stock Counts): the counter sees ✓✓ (14 Dec 2026).';

-- Counts head office already checked were seen then.
UPDATE public.stock_counts SET seen_at = checked_at, seen_by_name = checked_by_name WHERE seen_at IS NULL AND checked_at IS NOT NULL;

-- The admin menu's count of new stock counts reads only these.
CREATE INDEX IF NOT EXISTS stock_counts_unseen_idx ON public.stock_counts (created_at DESC) WHERE seen_at IS NULL;

CREATE OR REPLACE FUNCTION public.admin_seen_stock_counts(_ids uuid[])
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  who text;
  changed integer;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'Only head office can mark stock counts seen';
  END IF;
  IF _ids IS NULL OR cardinality(_ids) = 0 THEN RETURN 0; END IF;
  IF cardinality(_ids) > 1000 THEN RAISE EXCEPTION 'Mark at most 1000 stock counts seen at a time'; END IF;
  who := left(coalesce(private.admin_display_name(), 'Head office'), 120);
  UPDATE public.stock_counts SET seen_at = now(), seen_by_name = who WHERE id = ANY (_ids) AND seen_at IS NULL;
  GET DIAGNOSTICS changed = ROW_COUNT;
  RETURN changed;
END
$function$;
REVOKE ALL ON FUNCTION public.admin_seen_stock_counts(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_seen_stock_counts(uuid[]) TO authenticated;

COMMIT;
