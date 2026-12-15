-- Stock state of each order, kept by head office (client, 15 Dec 2026, with the Orders list showing
-- "Pre-order · arriving by 16 Dec": "this need like --> available stock and add one more column for every corresponding
-- order state -- maintenance control for admin like ready, like this some accurate states need accurately").
--
-- Admin › Orders has a Stock column. Without a row here an order's stock state is worked out as before (Auto): a line
-- holding units of a purchase lot whose bill is not in Zoho yet is a pre-order, arriving by the lot's date, else the
-- order is on available stock. Head office can set one of these instead, for one order or many:
--   available   Available stock: in the godown, ready to hand over
--   arrived     Arrived · bill pending: the goods reached the godown, the purchase bill is not in Zoho yet
--   preorder    Pre-order: on the way (with the date it should arrive)
--   delayed     Arrival delayed (with the date it was due)
--   on_hold     On hold: kept aside, not to be handed over yet
--   short       Stock short: not enough stock for this order
-- Setting it back to Auto removes the row. Every change is kept in order_stock_state_log (who, when, what, note).
--
-- Its own table on purpose: changing an order row would run the orders triggers (the Zoho sync queue among them). A
-- state changes no stock in Zoho, on the website or in the batches: stock still moves when the purchase bill is entered
-- and matched. Partners' "goods waiting" list follows it (available / arrived: not waiting). Only adds. Safe to run twice.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.order_stock_states (
  order_id uuid PRIMARY KEY REFERENCES public.orders(id) ON DELETE CASCADE,
  state text NOT NULL CHECK (state IN ('available', 'arrived', 'preorder', 'delayed', 'on_hold', 'short')),
  expected_on date,
  note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 300),
  set_by uuid,
  set_by_name text NOT NULL DEFAULT '',
  set_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.order_stock_states IS 'Stock state set by head office for an order (Admin > Orders > Stock, 15 Dec 2026). No row = Auto.';

ALTER TABLE public.order_stock_states ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.order_stock_states FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.order_stock_states TO authenticated;
-- Whoever can read the order (its customer, head office, its vendor) can read its stock state.
DROP POLICY IF EXISTS order_stock_states_read ON public.order_stock_states;
CREATE POLICY order_stock_states_read ON public.order_stock_states FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.orders o WHERE o.id = order_stock_states.order_id));

CREATE TABLE IF NOT EXISTS public.order_stock_state_log (
  id bigserial PRIMARY KEY,
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  state text NOT NULL,
  expected_on date,
  note text NOT NULL DEFAULT '',
  set_by uuid,
  set_by_name text NOT NULL DEFAULT '',
  set_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS order_stock_state_log_order_idx ON public.order_stock_state_log (order_id, set_at DESC);
ALTER TABLE public.order_stock_state_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.order_stock_state_log FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.order_stock_state_log TO authenticated;
DROP POLICY IF EXISTS order_stock_state_log_admin_read ON public.order_stock_state_log;
CREATE POLICY order_stock_state_log_admin_read ON public.order_stock_state_log FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

CREATE OR REPLACE FUNCTION public.admin_set_order_stock_state(_order_ids uuid[], _state text, _expected_on date DEFAULT NULL, _note text DEFAULT '')
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  who text;
  clean_note text := left(btrim(coalesce(_note, '')), 300);
  changed integer;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'Only head office can set the stock state of an order';
  END IF;
  IF _state IS NULL OR _state NOT IN ('auto', 'available', 'arrived', 'preorder', 'delayed', 'on_hold', 'short') THEN
    RAISE EXCEPTION 'Unknown stock state: %', coalesce(_state, '(none)');
  END IF;
  IF _order_ids IS NULL OR cardinality(_order_ids) = 0 THEN RETURN 0; END IF;
  IF cardinality(_order_ids) > 500 THEN RAISE EXCEPTION 'Set the stock state of at most 500 orders at a time'; END IF;
  who := left(coalesce(private.admin_display_name(), 'Head office'), 120);

  IF _state = 'auto' THEN
    DELETE FROM public.order_stock_states WHERE order_id = ANY (_order_ids);
  ELSE
    INSERT INTO public.order_stock_states AS s (order_id, state, expected_on, note, set_by, set_by_name, set_at)
    SELECT o.id, _state, CASE WHEN _state IN ('preorder', 'delayed') THEN _expected_on END, clean_note, auth.uid(), who, now()
      FROM public.orders o WHERE o.id = ANY (_order_ids)
    ON CONFLICT (order_id) DO UPDATE SET state = EXCLUDED.state, expected_on = EXCLUDED.expected_on, note = EXCLUDED.note,
      set_by = EXCLUDED.set_by, set_by_name = EXCLUDED.set_by_name, set_at = EXCLUDED.set_at;
  END IF;

  INSERT INTO public.order_stock_state_log (order_id, state, expected_on, note, set_by, set_by_name)
  SELECT o.id, _state, CASE WHEN _state IN ('preorder', 'delayed') THEN _expected_on END, clean_note, auth.uid(), who
    FROM public.orders o WHERE o.id = ANY (_order_ids);
  GET DIAGNOSTICS changed = ROW_COUNT;
  RETURN changed;
END
$function$;
REVOKE ALL ON FUNCTION public.admin_set_order_stock_state(uuid[], text, date, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_order_stock_state(uuid[], text, date, text) TO authenticated;

-- Partners' "goods waiting" list follows head office: an order set to available stock or arrived is not waiting; one set
-- to pre-order or delayed is, with head office's date when it gave one. Same columns as before.
CREATE OR REPLACE FUNCTION public.partner_orders_waiting_goods()
 RETURNS TABLE(order_no text, waiting numeric, expected_date date)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  me public.channel_partners%ROWTYPE;
BEGIN
  IF auth.uid() IS NOT NULL THEN
    SELECT * INTO me FROM public.channel_partners p WHERE p.user_id = auth.uid() AND p.status = 'active';
  END IF;
  IF me.id IS NULL THEN RAISE EXCEPTION 'Only an active channel partner can see these orders'; END IF;
  RETURN QUERY
  SELECT o.order_no, COALESCE((g->>'waiting')::numeric, 0), COALESCE(s.expected_on, NULLIF(g->>'expected_date', '')::date)
    FROM public.orders o
    CROSS JOIN LATERAL private.order_waiting_goods(o.id) g
    LEFT JOIN public.order_stock_states s ON s.order_id = o.id
   WHERE o.branch_id = me.branch_id AND o.order_status IN ('Placed', 'Payment Confirmed', 'Accepted')
     AND (s.state IS NULL OR s.state NOT IN ('available', 'arrived'))
     AND (COALESCE((g->>'waiting')::numeric, 0) > 0 OR s.state IN ('preorder', 'delayed'))
   ORDER BY o.created_at
   LIMIT 200;
END $function$;

COMMIT;
