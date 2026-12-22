-- 21 Dec 2026 (client): "don't allow multiple edits. When they submit, ask for confirmation and allow 1-2 redo, not more
-- than that". A customer may take back a wrong UTR at most twice on one order; after that they call us. The first UTR and
-- two corrections: three in all. A UTR our office rejects does not count. customer_withdraw_utr is the live definition
-- (read 21 Dec 2026, equal to the repo) with the limit added. Safe to run twice; the old website shows the refusal's words.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION private.utr_corrections_left(_order_id uuid)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
  SELECT GREATEST(0, 2 - count(*)::integer) FROM public.order_tracking
  WHERE order_id = _order_id AND actor_role = 'customer' AND note LIKE 'The customer took back UTR %'
$function$;
REVOKE ALL ON FUNCTION private.utr_corrections_left(uuid) FROM PUBLIC, anon, authenticated;

-- How many times the signed-in customer may still take back a UTR on their own order (null: not their order).
CREATE OR REPLACE FUNCTION public.my_utr_corrections_left(_order_no text)
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
  SELECT private.utr_corrections_left(o.id) FROM public.orders o WHERE o.order_no = btrim(COALESCE(_order_no, '')) AND o.user_id = auth.uid()
$function$;
REVOKE ALL ON FUNCTION public.my_utr_corrections_left(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_utr_corrections_left(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.customer_withdraw_utr(_order_no text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  o public.orders%ROWTYPE;
  s public.upi_payment_submissions%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sign in first'; END IF;
  SELECT * INTO o FROM public.orders WHERE order_no = btrim(COALESCE(_order_no, '')) AND user_id = auth.uid();
  IF NOT FOUND THEN RAISE EXCEPTION 'Order not found'; END IF;
  IF o.order_status NOT IN ('Awaiting Payment', 'Payment Expired') THEN
    RAISE EXCEPTION 'This order''s payment is already settled. Call us if the UTR was wrong.';
  END IF;
  SELECT * INTO s FROM public.upi_payment_submissions WHERE order_id = o.id FOR UPDATE;
  IF NOT FOUND OR s.status <> 'submitted' THEN RAISE EXCEPTION 'No UTR is being checked on this order'; END IF;
  -- Added 21 Dec 2026: counted under the lock above, so two presses cannot both take the last one.
  IF private.utr_corrections_left(o.id) <= 0 THEN
    RAISE EXCEPTION 'The UTR was already corrected 2 times on this order. Please call us and we will correct it.';
  END IF;
  UPDATE public.upi_payment_submissions
     SET status = 'rejected', note = 'Taken back by the customer: wrong UTR', reviewed_at = now(), reviewed_by = auth.uid()
   WHERE id = s.id;
  INSERT INTO public.order_tracking (order_id, status, note, actor_role)
  VALUES (o.id, o.order_status, left(format('The customer took back UTR %s as wrong.', s.utr), 500), 'customer');
  RETURN jsonb_build_object('ok', true, 'utr', s.utr, 'left', private.utr_corrections_left(o.id));
END $function$;
REVOKE ALL ON FUNCTION public.customer_withdraw_utr(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.customer_withdraw_utr(text) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
