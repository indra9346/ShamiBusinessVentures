-- Ordering without login (3 Dec 2026, client: "who want GST input, mandatory login for them").
--
-- A guest orders in a session of their own phone (Supabase anonymous sign-in, is_anonymous in the token): the same
-- order, payment, invoice and delivery flow as a customer with an account, which handle_new_user already sets up
-- (profile with the name and mobile typed, customer role). Only a GST bill (input tax credit) needs a real login:
-- the checkout hides it for guests, and this trigger refuses it at the table, whichever function writes the order.
-- Writes by the server (service role, no customer token) are not affected.

CREATE SCHEMA IF NOT EXISTS private;

CREATE OR REPLACE FUNCTION private.refuse_guest_gst_bill()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF COALESCE((auth.jwt() ->> 'is_anonymous')::boolean, false)
     AND (NEW.is_b2b IS TRUE OR COALESCE(NEW.customer_gstin, '') <> '') THEN
    RAISE EXCEPTION 'A GST bill needs a login. Log in or create an account with your mobile number, or order without a GST bill.';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.refuse_guest_gst_bill() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS orders_refuse_guest_gst_bill ON public.orders;
CREATE TRIGGER orders_refuse_guest_gst_bill
  BEFORE INSERT OR UPDATE OF is_b2b, customer_gstin ON public.orders
  FOR EACH ROW EXECUTE FUNCTION private.refuse_guest_gst_bill();
