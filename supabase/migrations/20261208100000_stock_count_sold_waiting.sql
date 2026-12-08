-- Stock counts and bags already sold but not yet picked up (8 Dec 2026).
--
-- Owner, 8 Dec 2026 (Challakere, Sugar S1): the channel partner counted 53 bags and the website went to 0, "Currently
-- out of stock". Zoho's physical stock still held 59 bags of website orders that were paid and invoiced but not yet
-- handed over (Zoho takes bags off its physical stock at the hand-over, with the shipment). The partner had not counted
-- those bags, so the count took them off Zoho once, and the hand-over took them off again.
--
-- Now the count lists those orders and asks, for each, whether its bags were counted. Zoho is set to the count plus the
-- sold bags not counted, so the hand-over takes them off once. These columns keep what was answered, for head office.
-- The server (service role) writes them after record_stock_count; nothing else changes.

BEGIN;

ALTER TABLE public.stock_counts
  ADD COLUMN IF NOT EXISTS sold_waiting numeric(14,3) NOT NULL DEFAULT 0 CHECK (sold_waiting >= 0),
  ADD COLUMN IF NOT EXISTS sold_not_counted numeric(14,3) NOT NULL DEFAULT 0 CHECK (sold_not_counted >= 0),
  ADD COLUMN IF NOT EXISTS sold_orders jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(sold_orders) = 'array');

COMMENT ON COLUMN public.stock_counts.sold_waiting IS
  'Bags of website orders Zoho still held on the godown floor (sold, not handed over) when this count was made.';
COMMENT ON COLUMN public.stock_counts.sold_not_counted IS
  'Of sold_waiting, the bags the counter said were not in the count: Zoho was set to counted + this.';
COMMENT ON COLUMN public.stock_counts.sold_orders IS
  'Each waiting order: {"order_no", "bags", "counted"} as answered by the counter.';

COMMIT;

NOTIFY pgrst, 'reload schema';
