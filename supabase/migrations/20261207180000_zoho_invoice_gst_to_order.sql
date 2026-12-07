-- The GST bill of an order follows its Zoho Books invoice (7 Dec 2026, client: "Updated GST of customer in Zoho Books,
-- it is not updated here in the invoice for customer in Grain Bazar ... after refreshing order also GST of customer not
-- changed from B2C to B2B"). The office changed invoice CLKINV0712260432 to a registered business (GSTIN) in Zoho;
-- the website's order kept "no GST bill". Zoho's invoice is the legal one, so when the website reads it (opening the
-- order, the delivery note check, the sync), it copies the invoice's GST bill onto the order through this function.
-- Only the server (service role) may call it. Adds only.

CREATE OR REPLACE FUNCTION public.zoho_apply_invoice_gst(_order_id uuid, _b2b boolean, _gstin text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  o public.orders%ROWTYPE;
  g text := upper(regexp_replace(coalesce(_gstin, ''), '\s', '', 'g'));
BEGIN
  IF g <> '' AND g !~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$' THEN
    RAISE EXCEPTION 'Zoho''s invoice has a GSTIN that is not valid: %', g;
  END IF;
  SELECT * INTO o FROM public.orders WHERE id = _order_id FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF coalesce(o.is_b2b, false) = coalesce(_b2b, false) AND coalesce(upper(o.customer_gstin), '') = g THEN RETURN false; END IF;
  -- The same switch the Zoho sync uses for what comes from Zoho (the order guard lets it through).
  PERFORM set_config('app.zoho_inbound', 'on', true);
  UPDATE public.orders SET is_b2b = coalesce(_b2b, false), customer_gstin = nullif(g, '') WHERE id = _order_id;
  PERFORM set_config('app.zoho_inbound', 'off', true);
  RETURN true;
END;
$function$;
REVOKE ALL ON FUNCTION public.zoho_apply_invoice_gst(uuid, boolean, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.zoho_apply_invoice_gst(uuid, boolean, text) TO service_role;
