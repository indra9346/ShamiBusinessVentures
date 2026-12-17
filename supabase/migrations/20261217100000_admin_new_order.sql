-- Head office enters an order for a customer (client, 17 Dec 2026): "one person made payment and told us to create a new
-- order in our admin portal", and "option to create new order for admin panel in the orders page, by selecting list of
-- customers".
--
-- public.admin_place_order does it in one step, in one transaction:
--   1. the customer's address: one of their saved addresses, or a new one typed by head office (saved to the customer);
--   2. the order, through the same place_marketplace_order_with_coupon a checkout uses (the godown serving the PIN, that
--      godown's price, its stock and batches, the order number, Zoho, the partner's notice);
--   3. when the money has already come, the payment, through admin_confirm_manual_payment (every UTR check: used on
--      another order, refunded, the bank alert's amount, a lapsed checkout's UTR).
-- A refused payment undoes the whole step: no order, no address, no stock taken, no number used.
-- public.admin_customers_with_mobile finds the customers who already have a mobile number, so head office never makes a
-- second account for someone who has one. public.admin_order_entries says who entered the order and when it was paid.

CREATE TABLE IF NOT EXISTS public.admin_order_entries (
  order_id uuid PRIMARY KEY REFERENCES public.orders(id) ON DELETE CASCADE,
  order_no text NOT NULL,
  entered_by uuid,
  entered_by_name text NOT NULL DEFAULT '',
  paid_on date,
  note text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.admin_order_entries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.admin_order_entries FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.admin_order_entries TO authenticated;
GRANT ALL ON public.admin_order_entries TO service_role;
DROP POLICY IF EXISTS admin_order_entries_admin_read ON public.admin_order_entries;
CREATE POLICY admin_order_entries_admin_read ON public.admin_order_entries
  FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'));

CREATE OR REPLACE FUNCTION public.admin_customers_with_mobile(_mobile text)
RETURNS TABLE(id uuid, full_name text, email text, phone text, guest boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  m text := right(regexp_replace(COALESCE(_mobile, ''), '\D', '', 'g'), 10);
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'Only administrators may look up customers';
  END IF;
  IF length(m) <> 10 THEN RETURN; END IF;
  -- The same number however it was written (98450 12345, +91-9845012345, 919845012345). Guests (orders without login)
  -- come last: they cannot sign in again, so a real account is still made for them.
  RETURN QUERY
    SELECT p.id, p.full_name, p.email, p.phone, COALESCE(u.is_anonymous, false)
    FROM public.profiles p
    JOIN public.user_roles r ON r.user_id = p.id AND r.role = 'customer'
    LEFT JOIN auth.users u ON u.id = p.id
    WHERE right(regexp_replace(COALESCE(p.phone, ''), '\D', '', 'g'), 10) = m
       OR right(regexp_replace(COALESCE(u.phone, ''), '\D', '', 'g'), 10) = m
    ORDER BY COALESCE(u.is_anonymous, false), p.created_at;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_place_order(
  _customer_id uuid,
  _address jsonb,
  _shipping_method text,
  _items jsonb,
  _payment jsonb DEFAULT NULL,
  _note text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  admin_id uuid := auth.uid();
  prof public.profiles%ROWTYPE;
  addr public.addresses%ROWTYPE;
  result jsonb;
  placed public.orders%ROWTYPE;
  paid boolean := _payment IS NOT NULL AND jsonb_typeof(_payment) = 'object';
  pay_method text := NULLIF(trim(COALESCE(_payment->>'method', '')), '');
  pay_ref text := trim(COALESCE(_payment->>'reference', ''));
  pay_amount numeric;
  paid_on date;
  today_ist date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
  who text;
BEGIN
  IF admin_id IS NULL OR NOT public.has_role(admin_id, 'admin') THEN
    RAISE EXCEPTION 'Only administrators may enter an order for a customer';
  END IF;
  IF _customer_id IS NULL OR NOT public.has_role(_customer_id, 'customer') THEN
    RAISE EXCEPTION 'Choose the customer from the list';
  END IF;
  SELECT * INTO prof FROM public.profiles WHERE id = _customer_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'The customer profile is incomplete'; END IF;
  IF lower(trim(COALESCE(prof.status, ''))) IN ('blocked', 'suspended', 'inactive', 'rejected') THEN
    RAISE EXCEPTION 'This customer is blocked. Unblock them in Customers first.';
  END IF;
  IF _shipping_method IS NULL OR _shipping_method NOT IN ('Pickup', 'Standard') THEN
    RAISE EXCEPTION 'Choose pickup at the godown or delivery';
  END IF;

  -- What came in, checked before anything is saved (admin_confirm_manual_payment checks the reference itself).
  IF paid THEN
    IF pay_method IS NULL OR pay_method NOT IN ('UPI', 'NEFT', 'RTGS', 'IMPS', 'Cash', 'Cheque') THEN
      RAISE EXCEPTION 'Choose how the customer paid';
    END IF;
    IF length(pay_ref) < 4 THEN
      RAISE EXCEPTION 'Enter the UTR / transfer reference (for cash, the receipt number)';
    END IF;
    IF NULLIF(_payment->>'amount', '') IS NOT NULL THEN
      IF (_payment->>'amount') !~ '^\s*[0-9]+(\.[0-9]{1,2})?\s*$' THEN RAISE EXCEPTION 'Enter the amount received in rupees'; END IF;
      pay_amount := round((_payment->>'amount')::numeric, 2);
      IF pay_amount <= 0 THEN RAISE EXCEPTION 'Enter the amount received in rupees'; END IF;
    END IF;
    IF NULLIF(_payment->>'paid_on', '') IS NOT NULL THEN
      IF (_payment->>'paid_on') !~ '^\d{4}-\d{2}-\d{2}$' THEN RAISE EXCEPTION 'Enter the payment date'; END IF;
      paid_on := (_payment->>'paid_on')::date;
      IF paid_on > today_ist THEN RAISE EXCEPTION 'The payment date cannot be after today'; END IF;
      IF paid_on < today_ist - 90 THEN RAISE EXCEPTION 'The payment date is more than 90 days ago. Check the date.'; END IF;
    END IF;
  END IF;

  -- 1. The address: a saved one of this customer, or a new one saved to them now.
  IF _address IS NULL OR jsonb_typeof(_address) <> 'object' THEN
    RAISE EXCEPTION 'Choose or type the customer''s address';
  END IF;
  IF NULLIF(_address->>'id', '') IS NOT NULL THEN
    IF (_address->>'id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      RAISE EXCEPTION 'Choose a saved address belonging to this customer';
    END IF;
    SELECT * INTO addr FROM public.addresses WHERE id = (_address->>'id')::uuid AND user_id = _customer_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Choose a saved address belonging to this customer'; END IF;
  ELSE
    IF length(trim(COALESCE(_address->>'line', ''))) < 3 THEN RAISE EXCEPTION 'Type the address (house, street, area)'; END IF;
    IF length(trim(COALESCE(_address->>'city', ''))) < 2 THEN RAISE EXCEPTION 'Type the city or town'; END IF;
    IF COALESCE(_address->>'pin', '') !~ '^[1-9][0-9]{5}$' THEN RAISE EXCEPTION 'Type the 6-digit PIN code'; END IF;
    INSERT INTO public.addresses (user_id, label, name, phone, line, city, state, pin, landmark, is_default)
    VALUES (
      _customer_id,
      left(COALESCE(NULLIF(trim(_address->>'label'), ''), 'Home'), 40),
      left(COALESCE(NULLIF(trim(_address->>'name'), ''), NULLIF(prof.full_name, ''), 'Customer'), 120),
      left(COALESCE(NULLIF(trim(_address->>'phone'), ''), NULLIF(prof.phone, ''), ''), 20),
      left(trim(_address->>'line'), 300),
      left(trim(_address->>'city'), 80),
      left(COALESCE(NULLIF(trim(_address->>'state'), ''), 'Karnataka'), 60),
      _address->>'pin',
      left(COALESCE(trim(_address->>'landmark'), ''), 120),
      NOT EXISTS (SELECT 1 FROM public.addresses a WHERE a.user_id = _customer_id)
    ) RETURNING * INTO addr;
  END IF;

  -- 2. The order, exactly as a checkout makes it.
  result := public.place_marketplace_order_with_coupon(
    'ADMIN', _customer_id, COALESCE(prof.full_name, ''), COALESCE(prof.email, ''), NULLIF(prof.phone, ''), NULLIF(prof.gstin, ''),
    jsonb_build_object('id', addr.id, 'name', addr.name, 'phone', addr.phone, 'line', addr.line, 'city', addr.city,
      'state', addr.state, 'pin', addr.pin),
    _shipping_method,
    CASE WHEN paid THEN pay_method ELSE 'NEFT' END,
    _items,
    NULL);
  SELECT * INTO placed FROM public.orders WHERE order_no = result->>'order_no';
  IF NOT FOUND THEN RAISE EXCEPTION 'The order could not be saved'; END IF;

  -- 3. The money that already came, on the order just made. Any refusal undoes 1 and 2 as well.
  IF paid THEN
    pay_amount := COALESCE(pay_amount, placed.total);
    IF pay_amount > placed.total THEN
      RAISE EXCEPTION 'The amount received (Rs %) is more than this order''s total (Rs %). Add the missing products, or record only the order''s total and tell the office about the rest.',
        to_char(pay_amount, 'FM99999990.00'), to_char(placed.total, 'FM99999990.00');
    END IF;
    PERFORM public.admin_confirm_manual_payment(placed.order_no, pay_amount, pay_ref, pay_method);
    SELECT * INTO placed FROM public.orders WHERE id = placed.id;
  END IF;

  SELECT NULLIF(trim(full_name), '') INTO who FROM public.profiles WHERE id = admin_id;
  INSERT INTO public.admin_order_entries (order_id, order_no, entered_by, entered_by_name, paid_on, note)
  VALUES (placed.id, placed.order_no, admin_id, COALESCE(who, 'Head office'),
    CASE WHEN paid THEN COALESCE(paid_on, today_ist) END, left(trim(COALESCE(_note, '')), 500));

  RETURN result || jsonb_build_object(
    'order_id', placed.id,
    'total', placed.total,
    'paid_amount', placed.paid_amount,
    'balance_due', placed.balance_due,
    'payment_status', placed.payment_status,
    'order_status', placed.order_status,
    'payment_method', placed.payment_method,
    'shipping_method', placed.shipping_method,
    'address_id', addr.id,
    'customer_name', placed.customer_name);
END;
$$;

REVOKE ALL ON FUNCTION public.admin_customers_with_mobile(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_customers_with_mobile(text) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.admin_place_order(uuid, jsonb, text, jsonb, jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_place_order(uuid, jsonb, text, jsonb, jsonb, text) TO authenticated, service_role;
