-- 3 Dec 2026 (client's list): "Notify me when available" on products that are out of stock, and on a category with
-- nothing on sale. The shopper leaves a name and a mobile and agrees to be messaged; every admin gets an in-app
-- notification and the request is listed in Admin › Notify-me Requests. Nothing is sent to the shopper automatically:
-- how WhatsApp/SMS messages go out is still being decided, so the mobile and the consent are kept for that sender.
--
-- Safety: visitors have no table rights, only the request function; one open request per mobile and product (or
-- category); at most 10 requests a day per mobile and 300 a day across the site; only admins read, update or delete.

BEGIN;

CREATE TABLE IF NOT EXISTS public.stock_alert_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- No foreign key: a product removed from the catalogue keeps its requests (name and category stay readable).
  product_id text,
  product_name text NOT NULL DEFAULT '' CHECK (length(product_name) <= 200),
  category text NOT NULL CHECK (length(trim(category)) BETWEEN 1 AND 80),
  branch_id text REFERENCES public.branches(id) ON DELETE SET NULL,
  user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  name text NOT NULL CHECK (length(trim(name)) BETWEEN 2 AND 80),
  phone text NOT NULL CHECK (phone ~ '^[6-9][0-9]{9}$'),
  consent boolean NOT NULL DEFAULT false,
  consent_at timestamptz,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'notified', 'closed')),
  note text NOT NULL DEFAULT '' CHECK (length(note) <= 300),
  handled_by uuid,
  handled_by_name text NOT NULL DEFAULT '',
  handled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS stock_alert_requests_one_open
  ON public.stock_alert_requests (phone, coalesce(product_id, ''), lower(category)) WHERE status = 'open';
CREATE INDEX IF NOT EXISTS stock_alert_requests_status_idx ON public.stock_alert_requests (status, created_at DESC);
CREATE INDEX IF NOT EXISTS stock_alert_requests_product_idx ON public.stock_alert_requests (product_id) WHERE status = 'open';

ALTER TABLE public.stock_alert_requests ENABLE ROW LEVEL SECURITY;
-- Supabase grants new tables to anon and authenticated by default: take that back first.
REVOKE ALL ON public.stock_alert_requests FROM PUBLIC, anon, authenticated;
GRANT SELECT, UPDATE, DELETE ON public.stock_alert_requests TO authenticated;
GRANT ALL ON public.stock_alert_requests TO service_role;
DROP POLICY IF EXISTS stock_alert_requests_admin_read ON public.stock_alert_requests;
CREATE POLICY stock_alert_requests_admin_read ON public.stock_alert_requests
  FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'));
DROP POLICY IF EXISTS stock_alert_requests_admin_update ON public.stock_alert_requests;
CREATE POLICY stock_alert_requests_admin_update ON public.stock_alert_requests
  FOR UPDATE TO authenticated USING (public.has_role(auth.uid(), 'admin')) WITH CHECK (public.has_role(auth.uid(), 'admin'));
DROP POLICY IF EXISTS stock_alert_requests_admin_delete ON public.stock_alert_requests;
CREATE POLICY stock_alert_requests_admin_delete ON public.stock_alert_requests
  FOR DELETE TO authenticated USING (public.has_role(auth.uid(), 'admin'));

-- A shopper (signed in or not) asks to be told when a product, or anything in a category, is back.
-- Returns 'requested' or 'already_requested' (one is open for this mobile and product or category).
CREATE OR REPLACE FUNCTION public.request_stock_alert(
  _product_id text, _category text, _name text, _phone text, _branch_id text DEFAULT NULL, _consent boolean DEFAULT false
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  mobile text := regexp_replace(coalesce(_phone, ''), '\D', '', 'g');
  clean_name text := regexp_replace(trim(coalesce(_name, '')), '\s+', ' ', 'g');
  product_id_clean text := nullif(trim(coalesce(_product_id, '')), '');
  item_name text := '';
  item_category text;
  godown_id text;
  godown text := '';
  what text;
BEGIN
  IF length(mobile) = 12 AND left(mobile, 2) = '91' THEN mobile := right(mobile, 10); END IF;
  IF length(mobile) = 11 AND left(mobile, 1) = '0' THEN mobile := right(mobile, 10); END IF;
  IF mobile !~ '^[6-9][0-9]{9}$' THEN RAISE EXCEPTION 'Enter a valid 10-digit mobile number'; END IF;
  IF length(clean_name) < 2 OR length(clean_name) > 80 THEN RAISE EXCEPTION 'Enter your name'; END IF;
  IF NOT coalesce(_consent, false) THEN RAISE EXCEPTION 'Tick the box so we may message you on this number'; END IF;

  IF product_id_clean IS NOT NULL THEN
    SELECT coalesce(p.payload->>'name', ''), p.category INTO item_name, item_category
      FROM public.catalog_products p
     WHERE p.id = product_id_clean AND p.status = 'approved' AND p.active;
    IF item_category IS NULL THEN RAISE EXCEPTION 'This product is not on sale'; END IF;
  ELSE
    SELECT c.name INTO item_category FROM public.store_categories c WHERE lower(c.name) = lower(trim(coalesce(_category, ''))) LIMIT 1;
    IF item_category IS NULL THEN
      SELECT p.category INTO item_category FROM public.catalog_products p WHERE lower(p.category) = lower(trim(coalesce(_category, ''))) LIMIT 1;
    END IF;
    IF item_category IS NULL THEN RAISE EXCEPTION 'Choose a product or a category'; END IF;
  END IF;

  SELECT b.id, b.name INTO godown_id, godown FROM public.branches b WHERE b.id = _branch_id AND b.active;

  IF EXISTS (
    SELECT 1 FROM public.stock_alert_requests r
     WHERE r.status = 'open' AND r.phone = mobile AND coalesce(r.product_id, '') = coalesce(product_id_clean, '')
       AND lower(r.category) = lower(item_category)
  ) THEN
    RETURN 'already_requested';
  END IF;
  IF (SELECT count(*) FROM public.stock_alert_requests r WHERE r.phone = mobile AND r.created_at > now() - interval '1 day') >= 10 THEN
    RAISE EXCEPTION 'You have sent many requests today. Please call or WhatsApp the Grain Bazar office.';
  END IF;
  IF (SELECT count(*) FROM public.stock_alert_requests r WHERE r.created_at > now() - interval '1 day') >= 300 THEN
    RAISE EXCEPTION 'Too many requests today. Please call or WhatsApp the Grain Bazar office.';
  END IF;

  INSERT INTO public.stock_alert_requests (product_id, product_name, category, branch_id, user_id, name, phone, consent, consent_at)
  VALUES (product_id_clean, left(item_name, 200), left(item_category, 80), godown_id, auth.uid(), clean_name, mobile, true, now());

  what := CASE WHEN product_id_clean IS NOT NULL THEN item_name ELSE 'anything in ' || item_category END;
  INSERT INTO public.notifications (recipient_id, recipient_role, title, message, status)
  SELECT ur.user_id, 'admin', 'Notify-me request',
    format('%s (mobile %s) wants to be told when %s is back%s. See Notify-me Requests.', clean_name, mobile, what,
      CASE WHEN coalesce(godown, '') <> '' THEN ' at ' || godown ELSE '' END), 'unread'
  FROM public.user_roles ur WHERE ur.role = 'admin';
  RETURN 'requested';
END;
$function$;
REVOKE ALL ON FUNCTION public.request_stock_alert(text, text, text, text, text, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.request_stock_alert(text, text, text, text, text, boolean) TO anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
