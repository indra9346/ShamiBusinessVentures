-- 5 Dec 2026, two client requests on the Grain Bazar WhatsApp group.
--
-- 1. "If price update in app get notification on whatsapp" (SHAMI BUSINESS).
--    Every change of a selling price is written down by the database itself, whatever made it: an admin's edit, the
--    Zoho price sync, the pricing sheet or a bulk change. That is the catalogue price (godowns without a Zoho price
--    list sell at it) and a godown's own price (branch_prices). price_changes is the list the admin shares from
--    Admin › Price Alerts. Two changes of one product within 30 minutes that nobody has shared yet become one
--    (a typo fixed is not two messages; set back to the old price, it is no change at all).
--    price_alert_subscribers: customers who agreed to WhatsApp price messages (on the website, in their account, or
--    told the admin), with the time they agreed; one row per mobile; stopping keeps the row with who stopped it and why.
--    price_alert_messages: every message shared or sent, to whom, how and by whom.
--    settings.price_alerts: the automatic WhatsApp sender's switch (off) and who gets messages.
--    Recording a price change can never stop the price from being saved.
--
-- 2. "Need option to restrict orders customer wise and separate and in restrict in one go option" (Sandesh).
--    customer_order_blocks: customers who may not place orders, with a reason (for admins only), an optional end date,
--    and who did it. They can still sign in and browse. settings.order_pause: one switch that pauses every new order
--    in the store. order_control_log: who restricted or allowed whom, and who paused or resumed the store, and when.
--    Enforced where orders are made: a trigger on public.orders refuses the row for a restricted customer, or for
--    anyone while the store is paused. Admins (placing an order on purpose) and the server itself are not stopped.
--    Then, same day: "one guy placed 6 orders in 3 mins". settings.order_burst_limit caps each customer at 3 checkouts
--    in 10 minutes (admins change it or switch it off); the same trigger refuses the next one and says when to try again.
--
-- Only adds. Safe to run twice.

BEGIN;

SET LOCAL lock_timeout = '5s';

-- A price from text, or null when it is not a plain number.
CREATE OR REPLACE FUNCTION private.price_alert_number(_text text)
RETURNS numeric
LANGUAGE sql
IMMUTABLE
SET search_path TO 'public'
AS $function$
  SELECT CASE WHEN btrim(coalesce(_text, '')) ~ '^[0-9]+(\.[0-9]+)?$' THEN btrim(_text)::numeric END
$function$;

-- What a person is called on a record: their name, else their email, else the fallback.
CREATE OR REPLACE FUNCTION private.price_alert_person(_user_id uuid, _fallback text)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT coalesce(
    (SELECT coalesce(nullif(btrim(p.full_name), ''), nullif(btrim(p.email), '')) FROM public.profiles p WHERE p.id = _user_id),
    _fallback
  )
$function$;
REVOKE ALL ON FUNCTION private.price_alert_person(uuid, text) FROM PUBLIC;

----------------------------------------------------------------------------------------------------------------------
-- 1. Price changes and WhatsApp price alerts
----------------------------------------------------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.price_changes (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  product_id text NOT NULL,
  product_name text NOT NULL DEFAULT '' CHECK (length(product_name) <= 200),
  -- Null: the catalogue price, which godowns without a Zoho price list sell at.
  branch_id text REFERENCES public.branches(id) ON DELETE SET NULL,
  old_price numeric NOT NULL CHECK (old_price > 0),
  new_price numeric NOT NULL CHECK (new_price > 0),
  source text NOT NULL DEFAULT 'admin' CHECK (source IN ('admin', 'zoho', 'vendor', 'other')),
  changed_by uuid,
  changed_by_name text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'shared', 'skipped')),
  handled_by_name text NOT NULL DEFAULT '',
  handled_at timestamptz,
  -- Set when the automatic sender takes the change, so it goes once.
  auto_sent_at timestamptz,
  first_changed_at timestamptz NOT NULL DEFAULT now(),
  changed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS price_changes_changed_idx ON public.price_changes (changed_at DESC);
CREATE INDEX IF NOT EXISTS price_changes_new_idx ON public.price_changes (product_id, branch_id) WHERE status = 'new';

ALTER TABLE public.price_changes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.price_changes FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.price_changes TO authenticated;
GRANT ALL ON public.price_changes TO service_role;
DROP POLICY IF EXISTS price_changes_admin_read ON public.price_changes;
CREATE POLICY price_changes_admin_read ON public.price_changes FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

-- Writes one price change down (or folds it into the last one for the same product and godown).
CREATE OR REPLACE FUNCTION private.record_price_change(_product_id text, _branch_id text, _old numeric, _new numeric, _name text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  uid uuid := auth.uid();
  how text;
  who text;
  last_change record;
BEGIN
  IF _old IS NULL OR _new IS NULL OR _old <= 0 OR _new <= 0 OR _old = _new THEN RETURN; END IF;
  how := CASE
    WHEN uid IS NULL THEN 'zoho'
    WHEN public.has_role(uid, 'admin') THEN 'admin'
    WHEN public.has_role(uid, 'vendor') THEN 'vendor'
    ELSE 'other'
  END;
  who := CASE WHEN uid IS NULL THEN 'Zoho sync' ELSE private.price_alert_person(uid, 'Admin') END;

  SELECT c.id, c.old_price INTO last_change
    FROM public.price_changes c
   WHERE c.product_id = _product_id AND c.branch_id IS NOT DISTINCT FROM _branch_id
     AND c.status = 'new' AND c.auto_sent_at IS NULL AND c.changed_at > now() - interval '30 minutes'
   ORDER BY c.id DESC
   LIMIT 1
   FOR UPDATE;
  IF FOUND THEN
    IF last_change.old_price = _new THEN
      DELETE FROM public.price_changes WHERE id = last_change.id;
    ELSE
      UPDATE public.price_changes
         SET new_price = _new, product_name = left(coalesce(nullif(_name, ''), product_name), 200),
             source = how, changed_by = uid, changed_by_name = who, changed_at = now()
       WHERE id = last_change.id;
    END IF;
    RETURN;
  END IF;

  INSERT INTO public.price_changes (product_id, product_name, branch_id, old_price, new_price, source, changed_by, changed_by_name)
  VALUES (_product_id, left(coalesce(_name, ''), 200), _branch_id, _old, _new, how, uid, who);
END;
$function$;
REVOKE ALL ON FUNCTION private.record_price_change(text, text, numeric, numeric, text) FROM PUBLIC;

-- The catalogue price (payload.price) of a product on sale.
CREATE OR REPLACE FUNCTION private.catalog_price_changed()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  before_price numeric := private.price_alert_number(OLD.payload->>'price');
  after_price numeric := private.price_alert_number(NEW.payload->>'price');
BEGIN
  IF before_price IS DISTINCT FROM after_price AND NEW.status = 'approved' AND NEW.active THEN
    BEGIN
      PERFORM private.record_price_change(NEW.id, NULL, before_price, after_price, coalesce(NEW.payload->>'name', ''));
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'Price change of % not recorded: %', NEW.id, SQLERRM;
    END;
  END IF;
  RETURN NULL;
END;
$function$;
DROP TRIGGER IF EXISTS catalog_products_price_change ON public.catalog_products;
CREATE TRIGGER catalog_products_price_change AFTER UPDATE OF payload ON public.catalog_products
  FOR EACH ROW EXECUTE FUNCTION private.catalog_price_changed();

-- A godown's own price (Zoho price list), while the product is listed there.
CREATE OR REPLACE FUNCTION private.branch_price_changed()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.price IS DISTINCT FROM OLD.price AND NEW.listed AND OLD.listed THEN
    BEGIN
      PERFORM private.record_price_change(NEW.product_id, NEW.branch_id, OLD.price, NEW.price,
        coalesce((SELECT p.payload->>'name' FROM public.catalog_products p WHERE p.id = NEW.product_id), ''));
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'Price change of % at % not recorded: %', NEW.product_id, NEW.branch_id, SQLERRM;
    END;
  END IF;
  RETURN NULL;
END;
$function$;
DROP TRIGGER IF EXISTS branch_prices_price_change ON public.branch_prices;
CREATE TRIGGER branch_prices_price_change AFTER UPDATE OF price, listed ON public.branch_prices
  FOR EACH ROW EXECUTE FUNCTION private.branch_price_changed();

CREATE TABLE IF NOT EXISTS public.price_alert_subscribers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 80),
  phone text NOT NULL CHECK (phone ~ '^[6-9][0-9]{9}$'),
  branch_id text REFERENCES public.branches(id) ON DELETE SET NULL,
  source text NOT NULL DEFAULT 'website' CHECK (source IN ('website', 'account', 'admin')),
  consent_at timestamptz NOT NULL DEFAULT now(),
  consent_note text NOT NULL DEFAULT '' CHECK (length(consent_note) <= 200),
  active boolean NOT NULL DEFAULT true,
  stopped_at timestamptz,
  stopped_by_name text NOT NULL DEFAULT '',
  stop_reason text NOT NULL DEFAULT '' CHECK (length(stop_reason) <= 200),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS price_alert_subscribers_phone_key ON public.price_alert_subscribers (phone);
CREATE INDEX IF NOT EXISTS price_alert_subscribers_user_idx ON public.price_alert_subscribers (user_id);

ALTER TABLE public.price_alert_subscribers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.price_alert_subscribers FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.price_alert_subscribers TO authenticated;
GRANT ALL ON public.price_alert_subscribers TO service_role;
DROP POLICY IF EXISTS price_alert_subscribers_admin_read ON public.price_alert_subscribers;
CREATE POLICY price_alert_subscribers_admin_read ON public.price_alert_subscribers FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

CREATE TABLE IF NOT EXISTS public.price_alert_messages (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  change_ids bigint[] NOT NULL DEFAULT '{}',
  recipient_kind text NOT NULL CHECK (recipient_kind IN ('customer', 'partner', 'head_office', 'group', 'test')),
  recipient_name text NOT NULL DEFAULT '' CHECK (length(recipient_name) <= 120),
  phone text NOT NULL DEFAULT '' CHECK (length(phone) <= 20),
  subscriber_id uuid,
  -- whatsapp_link: an admin opened WhatsApp with the message ready (sent from their own WhatsApp);
  -- whatsapp_api: the automatic sender.
  channel text NOT NULL CHECK (channel IN ('whatsapp_link', 'whatsapp_api')),
  status text NOT NULL CHECK (status IN ('opened', 'sent', 'failed', 'skipped')),
  detail text NOT NULL DEFAULT '' CHECK (length(detail) <= 500),
  message text NOT NULL DEFAULT '' CHECK (length(message) <= 4000),
  provider_message_id text NOT NULL DEFAULT '' CHECK (length(provider_message_id) <= 200),
  sent_by uuid,
  sent_by_name text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS price_alert_messages_created_idx ON public.price_alert_messages (created_at DESC);

ALTER TABLE public.price_alert_messages ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.price_alert_messages FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE public.price_alert_messages_id_seq FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.price_alert_messages TO authenticated;
GRANT ALL ON public.price_alert_messages TO service_role;
GRANT ALL ON SEQUENCE public.price_alert_messages_id_seq TO service_role;
REVOKE ALL ON SEQUENCE public.price_changes_id_seq FROM PUBLIC, anon, authenticated;
GRANT ALL ON SEQUENCE public.price_changes_id_seq TO service_role;
DROP POLICY IF EXISTS price_alert_messages_admin_read ON public.price_alert_messages;
CREATE POLICY price_alert_messages_admin_read ON public.price_alert_messages FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

-- A 10-digit Indian mobile from what was typed (+91, 0, spaces), or null.
CREATE OR REPLACE FUNCTION private.price_alert_mobile(_phone text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO 'public'
AS $function$
DECLARE mobile text := regexp_replace(coalesce(_phone, ''), '\D', '', 'g');
BEGIN
  IF length(mobile) = 12 AND left(mobile, 2) = '91' THEN mobile := right(mobile, 10); END IF;
  IF length(mobile) = 11 AND left(mobile, 1) = '0' THEN mobile := right(mobile, 10); END IF;
  RETURN CASE WHEN mobile ~ '^[6-9][0-9]{9}$' THEN mobile END;
END;
$function$;

-- A shopper (signed in or not) asks for WhatsApp price messages. Returns 'subscribed' or 'already_subscribed'.
-- A number that asked to stop is started again only by its own signed-in account or by an admin.
CREATE OR REPLACE FUNCTION public.price_alerts_subscribe(_name text, _phone text, _branch_id text DEFAULT NULL, _consent boolean DEFAULT false)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  uid uuid := auth.uid();
  mobile text := private.price_alert_mobile(_phone);
  clean_name text := regexp_replace(btrim(coalesce(_name, '')), '\s+', ' ', 'g');
  godown text;
  existing public.price_alert_subscribers%ROWTYPE;
BEGIN
  IF mobile IS NULL THEN RAISE EXCEPTION 'Enter a valid 10-digit mobile number'; END IF;
  IF length(clean_name) < 2 OR length(clean_name) > 80 THEN RAISE EXCEPTION 'Enter your name'; END IF;
  IF NOT coalesce(_consent, false) THEN RAISE EXCEPTION 'Tick the box so we may send you price messages on WhatsApp'; END IF;
  SELECT b.id INTO godown FROM public.branches b WHERE b.id = _branch_id AND b.active;

  SELECT * INTO existing FROM public.price_alert_subscribers s WHERE s.phone = mobile FOR UPDATE;
  IF FOUND THEN
    IF existing.active THEN RETURN 'already_subscribed'; END IF;
    IF uid IS NULL OR existing.user_id IS DISTINCT FROM uid THEN
      RAISE EXCEPTION 'This number asked us to stop price messages. Sign in to your account to start them again, or call us.';
    END IF;
    UPDATE public.price_alert_subscribers
       SET active = true, name = clean_name, branch_id = coalesce(godown, branch_id), consent_at = now(), source = 'website',
           stopped_at = NULL, stopped_by_name = '', stop_reason = '', updated_at = now()
     WHERE id = existing.id;
    RETURN 'subscribed';
  END IF;

  IF (SELECT count(*) FROM public.price_alert_subscribers s WHERE s.created_at > now() - interval '1 day') >= 300 THEN
    RAISE EXCEPTION 'Too many requests today. Please call or WhatsApp the Grain Bazar office.';
  END IF;
  INSERT INTO public.price_alert_subscribers (user_id, name, phone, branch_id, source)
  VALUES (uid, clean_name, mobile, godown, 'website');
  RETURN 'subscribed';
END;
$function$;
REVOKE ALL ON FUNCTION public.price_alerts_subscribe(text, text, text, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.price_alerts_subscribe(text, text, text, boolean) TO anon, authenticated, service_role;

-- The signed-in customer's own price messages: on or off, and the number.
CREATE OR REPLACE FUNCTION public.my_price_alerts()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT coalesce(
    (SELECT jsonb_build_object('subscribed', s.active, 'phone', s.phone, 'branch_id', s.branch_id, 'since', s.consent_at)
       FROM public.price_alert_subscribers s WHERE s.user_id = auth.uid() ORDER BY s.active DESC, s.updated_at DESC LIMIT 1),
    jsonb_build_object('subscribed', false, 'phone', '', 'branch_id', NULL, 'since', NULL)
  )
$function$;
REVOKE ALL ON FUNCTION public.my_price_alerts() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_price_alerts() TO authenticated, service_role;

-- The signed-in customer turns their price messages on (with a mobile) or off.
CREATE OR REPLACE FUNCTION public.set_my_price_alerts(_on boolean, _phone text DEFAULT NULL, _branch_id text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  uid uuid := auth.uid();
  mobile text := private.price_alert_mobile(_phone);
  who text;
  godown text;
  existing public.price_alert_subscribers%ROWTYPE;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Sign in first'; END IF;
  IF NOT coalesce(_on, false) THEN
    UPDATE public.price_alert_subscribers
       SET active = false, stopped_at = now(), stopped_by_name = 'Customer', stop_reason = 'Turned off in their account', updated_at = now()
     WHERE user_id = uid AND active;
    RETURN public.my_price_alerts();
  END IF;
  IF mobile IS NULL THEN RAISE EXCEPTION 'Enter a valid 10-digit mobile number'; END IF;
  who := left(private.price_alert_person(uid, 'Customer'), 80);
  IF length(btrim(who)) < 2 THEN who := 'Customer'; END IF;
  SELECT b.id INTO godown FROM public.branches b WHERE b.id = _branch_id AND b.active;

  SELECT * INTO existing FROM public.price_alert_subscribers s WHERE s.phone = mobile FOR UPDATE;
  IF FOUND AND existing.user_id IS NOT NULL AND existing.user_id <> uid THEN
    RAISE EXCEPTION 'This number gets price messages for another account. Use your own number.';
  END IF;
  -- One number per account: an older number of this account stops.
  UPDATE public.price_alert_subscribers
     SET active = false, stopped_at = now(), stopped_by_name = 'Customer', stop_reason = 'Changed to another number', updated_at = now()
   WHERE user_id = uid AND phone <> mobile AND active;
  IF existing.id IS NOT NULL THEN
    UPDATE public.price_alert_subscribers
       SET user_id = uid, active = true, name = who, branch_id = coalesce(godown, branch_id), source = 'account', consent_at = now(),
           stopped_at = NULL, stopped_by_name = '', stop_reason = '', updated_at = now()
     WHERE id = existing.id;
  ELSE
    INSERT INTO public.price_alert_subscribers (user_id, name, phone, branch_id, source)
    VALUES (uid, who, mobile, godown, 'account');
  END IF;
  RETURN public.my_price_alerts();
END;
$function$;
REVOKE ALL ON FUNCTION public.set_my_price_alerts(boolean, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_my_price_alerts(boolean, text, text) TO authenticated, service_role;

-- An admin adds a customer who agreed in person or on the phone (the note says how).
CREATE OR REPLACE FUNCTION public.admin_add_price_alert_subscriber(_name text, _phone text, _branch_id text DEFAULT NULL, _consent_note text DEFAULT '')
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  uid uuid := auth.uid();
  mobile text := private.price_alert_mobile(_phone);
  clean_name text := regexp_replace(btrim(coalesce(_name, '')), '\s+', ' ', 'g');
  note text := left(btrim(coalesce(_consent_note, '')), 200);
  godown text;
  row_id uuid;
BEGIN
  IF uid IS NULL OR NOT public.has_role(uid, 'admin') THEN RAISE EXCEPTION 'Only administrators can add customers to price messages'; END IF;
  IF mobile IS NULL THEN RAISE EXCEPTION 'Enter a valid 10-digit mobile number'; END IF;
  IF length(clean_name) < 2 OR length(clean_name) > 80 THEN RAISE EXCEPTION 'Enter the customer''s name'; END IF;
  IF length(note) < 3 THEN RAISE EXCEPTION 'Write how the customer agreed (for example: said yes on the phone)'; END IF;
  SELECT b.id INTO godown FROM public.branches b WHERE b.id = _branch_id AND b.active;
  INSERT INTO public.price_alert_subscribers (name, phone, branch_id, source, consent_note)
  VALUES (clean_name, mobile, godown, 'admin', note || ' (' || private.price_alert_person(uid, 'Admin') || ')')
  ON CONFLICT (phone) DO UPDATE
    SET active = true, name = EXCLUDED.name, branch_id = coalesce(EXCLUDED.branch_id, public.price_alert_subscribers.branch_id),
        source = 'admin', consent_note = EXCLUDED.consent_note, consent_at = now(),
        stopped_at = NULL, stopped_by_name = '', stop_reason = '', updated_at = now()
  RETURNING id INTO row_id;
  RETURN row_id;
END;
$function$;
REVOKE ALL ON FUNCTION public.admin_add_price_alert_subscriber(text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_add_price_alert_subscriber(text, text, text, text) TO authenticated, service_role;

-- An admin stops (for example the customer replied STOP) or restarts a customer's price messages.
CREATE OR REPLACE FUNCTION public.admin_set_price_alert_subscriber(_id uuid, _active boolean, _reason text DEFAULT '')
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE uid uuid := auth.uid();
BEGIN
  IF uid IS NULL OR NOT public.has_role(uid, 'admin') THEN RAISE EXCEPTION 'Only administrators can change price messages'; END IF;
  IF coalesce(_active, false) THEN
    UPDATE public.price_alert_subscribers
       SET active = true, stopped_at = NULL, stopped_by_name = '', stop_reason = '', consent_at = now(),
           consent_note = left('Started again by ' || private.price_alert_person(uid, 'Admin') || coalesce(': ' || nullif(btrim(_reason), ''), ''), 200),
           updated_at = now()
     WHERE id = _id;
  ELSE
    UPDATE public.price_alert_subscribers
       SET active = false, stopped_at = now(), stopped_by_name = private.price_alert_person(uid, 'Admin'),
           stop_reason = left(coalesce(nullif(btrim(_reason), ''), 'Stopped by admin'), 200), updated_at = now()
     WHERE id = _id;
  END IF;
  RETURN FOUND;
END;
$function$;
REVOKE ALL ON FUNCTION public.admin_set_price_alert_subscriber(uuid, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_price_alert_subscriber(uuid, boolean, text) TO authenticated, service_role;

-- An admin opened WhatsApp with a price message for someone (or a group): written down, and the changes are shared.
CREATE OR REPLACE FUNCTION public.admin_log_price_alert_share(
  _change_ids bigint[], _kind text, _name text, _phone text, _message text, _subscriber_id uuid DEFAULT NULL
)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  uid uuid := auth.uid();
  who text;
  row_id bigint;
BEGIN
  IF uid IS NULL OR NOT public.has_role(uid, 'admin') THEN RAISE EXCEPTION 'Only administrators can share price messages'; END IF;
  IF _kind NOT IN ('customer', 'partner', 'head_office', 'group', 'test') THEN RAISE EXCEPTION 'Unknown recipient'; END IF;
  IF coalesce(array_length(_change_ids, 1), 0) = 0 OR array_length(_change_ids, 1) > 200 THEN RAISE EXCEPTION 'Choose the price changes to share'; END IF;
  who := private.price_alert_person(uid, 'Admin');
  INSERT INTO public.price_alert_messages (change_ids, recipient_kind, recipient_name, phone, subscriber_id, channel, status, message, sent_by, sent_by_name, detail)
  VALUES (_change_ids, _kind, left(coalesce(_name, ''), 120), left(coalesce(_phone, ''), 20), _subscriber_id, 'whatsapp_link', 'opened',
          left(coalesce(_message, ''), 4000), uid, who, 'WhatsApp opened with the message; sent from the admin''s own WhatsApp')
  RETURNING id INTO row_id;
  UPDATE public.price_changes SET status = 'shared', handled_by_name = who, handled_at = now()
   WHERE id = ANY(_change_ids) AND status = 'new';
  RETURN row_id;
END;
$function$;
REVOKE ALL ON FUNCTION public.admin_log_price_alert_share(bigint[], text, text, text, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_log_price_alert_share(bigint[], text, text, text, text, uuid) TO authenticated, service_role;

-- An admin marks price changes shared, skipped (not worth a message) or new again.
CREATE OR REPLACE FUNCTION public.admin_set_price_change_status(_ids bigint[], _status text)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE uid uuid := auth.uid(); changed integer;
BEGIN
  IF uid IS NULL OR NOT public.has_role(uid, 'admin') THEN RAISE EXCEPTION 'Only administrators can change price changes'; END IF;
  IF _status NOT IN ('new', 'shared', 'skipped') THEN RAISE EXCEPTION 'Unknown status'; END IF;
  UPDATE public.price_changes
     SET status = _status,
         handled_by_name = CASE WHEN _status = 'new' THEN '' ELSE private.price_alert_person(uid, 'Admin') END,
         handled_at = CASE WHEN _status = 'new' THEN NULL ELSE now() END
   WHERE id = ANY(_ids);
  GET DIAGNOSTICS changed = ROW_COUNT;
  RETURN changed;
END;
$function$;
REVOKE ALL ON FUNCTION public.admin_set_price_change_status(bigint[], text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_price_change_status(bigint[], text) TO authenticated, service_role;

INSERT INTO public.settings (key, value, is_public)
VALUES ('price_alerts', '{"auto": false, "templateName": "", "templateLanguage": "en", "headOfficePhone": "", "toHeadOffice": true, "toPartners": true, "toCustomers": true, "since": ""}'::jsonb, false)
ON CONFLICT (key) DO NOTHING;

----------------------------------------------------------------------------------------------------------------------
-- 2. Who may order: per customer, many at once, and the whole store
----------------------------------------------------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.customer_order_blocks (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  -- For admins only: the customer is shown a general message, never this reason.
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 3 AND 300),
  -- Null: until an admin allows the customer again.
  until timestamptz,
  blocked_by uuid,
  blocked_by_name text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.customer_order_blocks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.customer_order_blocks FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.customer_order_blocks TO authenticated;
GRANT ALL ON public.customer_order_blocks TO service_role;
DROP POLICY IF EXISTS customer_order_blocks_admin_read ON public.customer_order_blocks;
CREATE POLICY customer_order_blocks_admin_read ON public.customer_order_blocks FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

CREATE TABLE IF NOT EXISTS public.order_control_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  -- Null: the whole store (paused or resumed).
  user_id uuid,
  customer_name text NOT NULL DEFAULT '' CHECK (length(customer_name) <= 120),
  -- limit: the cap on quick repeat orders changed (reason holds the new cap).
  action text NOT NULL CHECK (action IN ('restricted', 'allowed', 'paused', 'resumed', 'limit')),
  reason text NOT NULL DEFAULT '' CHECK (length(reason) <= 300),
  until timestamptz,
  by_id uuid,
  by_name text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS order_control_log_created_idx ON public.order_control_log (created_at DESC);
CREATE INDEX IF NOT EXISTS order_control_log_user_idx ON public.order_control_log (user_id, created_at DESC);
ALTER TABLE public.order_control_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.order_control_log FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE public.order_control_log_id_seq FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.order_control_log TO authenticated;
GRANT ALL ON public.order_control_log TO service_role;
GRANT ALL ON SEQUENCE public.order_control_log_id_seq TO service_role;
DROP POLICY IF EXISTS order_control_log_admin_read ON public.order_control_log;
CREATE POLICY order_control_log_admin_read ON public.order_control_log FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

INSERT INTO public.settings (key, value, is_public)
VALUES ('order_pause', '{"paused": false, "message": "", "since": null, "byName": ""}'::jsonb, true)
ON CONFLICT (key) DO NOTHING;

-- The cap on quick repeat orders (owner, 5 Dec 2026: "one guy placed 6 orders in 3 mins"): at most this many
-- checkouts per customer in this many minutes. orders 0 = off. For admins only (the customer sees the refusal).
INSERT INTO public.settings (key, value, is_public)
VALUES ('order_burst_limit', '{"orders": 3, "minutes": 10, "byName": "", "updatedAt": null}'::jsonb, false)
ON CONFLICT (key) DO NOTHING;

-- "15 Dec 2026" in India.
CREATE OR REPLACE FUNCTION private.order_block_day(_at timestamptz)
RETURNS text
LANGUAGE sql
STABLE
SET search_path TO 'public'
AS $function$
  SELECT to_char(_at AT TIME ZONE 'Asia/Kolkata', 'FMDD Mon YYYY')
$function$;

-- Too many orders in a few minutes: the refusal, or null. Counts checkouts, not orders: with partner points on
-- (platform_features.marketplace_vendors), one checkout makes one order per point, seconds apart, so orders under
-- 20 seconds apart are one checkout, and the next order of a checkout under way (_placing) is let through. Still, never
-- more than 4 orders per allowed checkout in the window. Orders split off later (parent_order_no) do not count.
CREATE OR REPLACE FUNCTION private.order_burst_refusal(_user_id uuid, _placing boolean DEFAULT false)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  rule jsonb;
  max_checkouts integer;
  window_min integer;
  split_on boolean;
  times timestamptz[];
  ends timestamptz[] := ARRAY[]::timestamptz[];
  total integer;
  checkouts integer;
  retry timestamptz;
  office text;
BEGIN
  IF _user_id IS NULL THEN RETURN NULL; END IF;
  SELECT s.value INTO rule FROM public.settings s WHERE s.key = 'order_burst_limit';
  max_checkouts := CASE WHEN rule->>'orders' ~ '^[0-9]{1,3}$' THEN (rule->>'orders')::integer ELSE 0 END;
  window_min := CASE WHEN rule->>'minutes' ~ '^[0-9]{1,4}$' THEN (rule->>'minutes')::integer ELSE 0 END;
  IF max_checkouts < 1 OR window_min < 1 THEN RETURN NULL; END IF;

  SELECT array_agg(o.created_at ORDER BY o.created_at) INTO times FROM public.orders o
   WHERE o.user_id = _user_id AND o.parent_order_no IS NULL AND o.created_at > now() - make_interval(mins => window_min);
  total := coalesce(array_length(times, 1), 0);
  IF total = 0 THEN RETURN NULL; END IF;
  SELECT coalesce(s.value->>'marketplace_vendors', 'false') = 'true' INTO split_on FROM public.settings s WHERE s.key = 'platform_features';
  split_on := coalesce(split_on, false);
  -- When each checkout ended (its last order).
  FOR i IN 1..total LOOP
    IF split_on AND i > 1 AND times[i] - times[i - 1] <= interval '20 seconds' THEN
      ends[array_length(ends, 1)] := times[i];
    ELSE
      ends := ends || times[i];
    END IF;
  END LOOP;
  checkouts := array_length(ends, 1);

  IF checkouts < max_checkouts AND total < max_checkouts * 4 THEN RETURN NULL; END IF;
  IF _placing AND split_on AND total < max_checkouts * 4 AND times[total] > now() - interval '20 seconds' THEN RETURN NULL; END IF;
  -- Ordering opens again when enough checkouts (or orders) have left the window; shown rounded up to the minute.
  retry := greatest(
    CASE WHEN checkouts >= max_checkouts THEN ends[checkouts - max_checkouts + 1] END,
    CASE WHEN total >= max_checkouts * 4 THEN times[total - max_checkouts * 4 + 1] END
  ) + make_interval(mins => window_min);
  SELECT nullif(btrim(s.value->>'phone'), '') INTO office FROM public.settings s WHERE s.key = 'company';
  RETURN 'Too many orders in a few minutes. Please try again after '
    || to_char(date_trunc('minute', retry + interval '59.999999 seconds') AT TIME ZONE 'Asia/Kolkata', 'FMHH12:MI am')
    || '. To pay for an order already placed, open My Orders. For help, call Grain Bazar'
    || CASE WHEN office IS NOT NULL THEN ' on ' || office ELSE '' END || '.';
END;
$function$;
REVOKE ALL ON FUNCTION private.order_burst_refusal(uuid, boolean) FROM PUBLIC;

-- The message a customer (or anyone) sees when they may not order now, or null when they may.
-- _placing: asked by the order being saved (the next order of a checkout under way may go through).
CREATE OR REPLACE FUNCTION private.order_refusal(_user_id uuid, _placing boolean DEFAULT false)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'private'
AS $function$
DECLARE
  pause jsonb;
  block_until timestamptz;
  blocked boolean;
  office text;
BEGIN
  SELECT s.value INTO pause FROM public.settings s WHERE s.key = 'order_pause';
  IF coalesce(pause->>'paused', 'false') = 'true' THEN
    RETURN 'New orders are paused for now. ' || coalesce(nullif(btrim(pause->>'message'), ''), 'Please try again later.') || ' You can still look around.';
  END IF;
  IF _user_id IS NULL THEN RETURN NULL; END IF;
  SELECT true, b.until INTO blocked, block_until FROM public.customer_order_blocks b
   WHERE b.user_id = _user_id AND (b.until IS NULL OR b.until > now());
  IF NOT coalesce(blocked, false) THEN RETURN private.order_burst_refusal(_user_id, _placing); END IF;
  SELECT nullif(btrim(s.value->>'phone'), '') INTO office FROM public.settings s WHERE s.key = 'company';
  RETURN 'Ordering is on hold for your account'
    || CASE WHEN block_until IS NOT NULL THEN ' until ' || private.order_block_day(block_until) ELSE '' END
    || '. You can still look around. Please call Grain Bazar' || CASE WHEN office IS NOT NULL THEN ' on ' || office ELSE '' END
    || ' to place an order.';
END;
$function$;
REVOKE ALL ON FUNCTION private.order_refusal(uuid, boolean) FROM PUBLIC;

-- Where orders are made: refused for a restricted customer, for too many orders in a few minutes, and for everyone
-- while the store is paused. Admins placing an order on purpose, and the server (no signed-in user), are not stopped.
CREATE OR REPLACE FUNCTION private.reject_blocked_order()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'private'
AS $function$
DECLARE
  uid uuid := auth.uid();
  refusal text;
BEGIN
  IF uid IS NULL OR public.has_role(uid, 'admin') THEN RETURN NEW; END IF;
  refusal := private.order_refusal(NEW.user_id, true);
  IF refusal IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = refusal, HINT = 'order_blocked';
  END IF;
  RETURN NEW;
END;
$function$;
DROP TRIGGER IF EXISTS orders_block_restricted_customers ON public.orders;
CREATE TRIGGER orders_block_restricted_customers BEFORE INSERT ON public.orders
  FOR EACH ROW EXECUTE FUNCTION private.reject_blocked_order();

-- What the shopper may do now: {allowed, paused, busy, message, until}. busy: too many orders in a few minutes.
-- Signed out: only the store's pause.
CREATE OR REPLACE FUNCTION public.order_permission()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  uid uuid := auth.uid();
  refusal text;
  pause jsonb;
  block_until timestamptz;
BEGIN
  IF uid IS NOT NULL AND public.has_role(uid, 'admin') THEN
    RETURN jsonb_build_object('allowed', true, 'paused', false, 'busy', false, 'message', NULL, 'until', NULL);
  END IF;
  refusal := private.order_refusal(uid);
  SELECT s.value INTO pause FROM public.settings s WHERE s.key = 'order_pause';
  SELECT b.until INTO block_until FROM public.customer_order_blocks b WHERE b.user_id = uid AND (b.until IS NULL OR b.until > now());
  RETURN jsonb_build_object(
    'allowed', refusal IS NULL,
    'paused', coalesce(pause->>'paused', 'false') = 'true',
    'busy', coalesce(refusal LIKE 'Too many orders in a few minutes.%', false),
    'message', refusal,
    'until', block_until
  );
END;
$function$;
REVOKE ALL ON FUNCTION public.order_permission() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.order_permission() TO anon, authenticated, service_role;

-- Restrict one customer or many at once. Returns how many were restricted.
CREATE OR REPLACE FUNCTION public.admin_restrict_ordering(_user_ids uuid[], _reason text, _until timestamptz DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  uid uuid := auth.uid();
  who text;
  why text := regexp_replace(btrim(coalesce(_reason, '')), '\s+', ' ', 'g');
  done integer := 0;
  person record;
BEGIN
  IF uid IS NULL OR NOT public.has_role(uid, 'admin') THEN RAISE EXCEPTION 'Only administrators can restrict ordering'; END IF;
  IF coalesce(array_length(_user_ids, 1), 0) = 0 THEN RAISE EXCEPTION 'Choose at least one customer'; END IF;
  IF array_length(_user_ids, 1) > 2000 THEN RAISE EXCEPTION 'Choose at most 2,000 customers at a time'; END IF;
  IF length(why) < 3 OR length(why) > 300 THEN RAISE EXCEPTION 'Write the reason (3 to 300 letters)'; END IF;
  IF _until IS NOT NULL AND _until <= now() THEN RAISE EXCEPTION 'The end date must be in the future'; END IF;
  who := private.price_alert_person(uid, 'Admin');
  FOR person IN
    SELECT p.id, coalesce(nullif(btrim(p.full_name), ''), p.email, '') AS name
      FROM public.profiles p
     WHERE p.id = ANY(_user_ids) AND p.id <> uid AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = p.id AND r.role = 'admin')
  LOOP
    INSERT INTO public.customer_order_blocks (user_id, reason, until, blocked_by, blocked_by_name)
    VALUES (person.id, why, _until, uid, who)
    ON CONFLICT (user_id) DO UPDATE
      SET reason = EXCLUDED.reason, until = EXCLUDED.until, blocked_by = EXCLUDED.blocked_by,
          blocked_by_name = EXCLUDED.blocked_by_name, created_at = now();
    INSERT INTO public.order_control_log (user_id, customer_name, action, reason, until, by_id, by_name)
    VALUES (person.id, left(person.name, 120), 'restricted', why, _until, uid, who);
    done := done + 1;
  END LOOP;
  RETURN done;
END;
$function$;
REVOKE ALL ON FUNCTION public.admin_restrict_ordering(uuid[], text, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_restrict_ordering(uuid[], text, timestamptz) TO authenticated, service_role;

-- Allow one customer or many at once to order again. Returns how many were restricted before.
CREATE OR REPLACE FUNCTION public.admin_allow_ordering(_user_ids uuid[], _note text DEFAULT '')
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  uid uuid := auth.uid();
  who text;
  note text := left(regexp_replace(btrim(coalesce(_note, '')), '\s+', ' ', 'g'), 300);
  done integer := 0;
  gone record;
BEGIN
  IF uid IS NULL OR NOT public.has_role(uid, 'admin') THEN RAISE EXCEPTION 'Only administrators can allow ordering'; END IF;
  IF coalesce(array_length(_user_ids, 1), 0) = 0 THEN RAISE EXCEPTION 'Choose at least one customer'; END IF;
  IF array_length(_user_ids, 1) > 2000 THEN RAISE EXCEPTION 'Choose at most 2,000 customers at a time'; END IF;
  who := private.price_alert_person(uid, 'Admin');
  FOR gone IN DELETE FROM public.customer_order_blocks b WHERE b.user_id = ANY(_user_ids) RETURNING b.user_id
  LOOP
    INSERT INTO public.order_control_log (user_id, customer_name, action, reason, by_id, by_name)
    VALUES (gone.user_id,
            left(coalesce((SELECT coalesce(nullif(btrim(p.full_name), ''), p.email) FROM public.profiles p WHERE p.id = gone.user_id), ''), 120),
            'allowed', note, uid, who);
    done := done + 1;
  END LOOP;
  RETURN done;
END;
$function$;
REVOKE ALL ON FUNCTION public.admin_allow_ordering(uuid[], text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_allow_ordering(uuid[], text) TO authenticated, service_role;

-- Pause or resume every new order in the store (the message is shown to shoppers).
CREATE OR REPLACE FUNCTION public.admin_set_order_pause(_paused boolean, _message text DEFAULT '')
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  uid uuid := auth.uid();
  who text;
  note text := left(regexp_replace(btrim(coalesce(_message, '')), '\s+', ' ', 'g'), 200);
  next_value jsonb;
BEGIN
  IF uid IS NULL OR NOT public.has_role(uid, 'admin') THEN RAISE EXCEPTION 'Only administrators can pause orders'; END IF;
  who := private.price_alert_person(uid, 'Admin');
  next_value := jsonb_build_object(
    'paused', coalesce(_paused, false),
    'message', CASE WHEN coalesce(_paused, false) THEN note ELSE '' END,
    'since', CASE WHEN coalesce(_paused, false) THEN now() END,
    'byName', who
  );
  INSERT INTO public.settings (key, value, is_public, updated_at) VALUES ('order_pause', next_value, true, now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, is_public = true, updated_at = now();
  INSERT INTO public.order_control_log (user_id, action, reason, by_id, by_name)
  VALUES (NULL, CASE WHEN coalesce(_paused, false) THEN 'paused' ELSE 'resumed' END, note, uid, who);
  RETURN next_value;
END;
$function$;
REVOKE ALL ON FUNCTION public.admin_set_order_pause(boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_order_pause(boolean, text) TO authenticated, service_role;

-- The cap on quick repeat orders: at most _orders checkouts per customer in _minutes (0 orders: off). Logged.
CREATE OR REPLACE FUNCTION public.admin_set_order_burst_limit(_orders integer, _minutes integer)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  uid uuid := auth.uid();
  who text;
  next_value jsonb;
BEGIN
  IF uid IS NULL OR NOT public.has_role(uid, 'admin') THEN RAISE EXCEPTION 'Only administrators can change the order limit'; END IF;
  IF _orders IS NULL OR _orders < 0 OR _orders > 20 THEN RAISE EXCEPTION 'Orders: 0 (off) to 20'; END IF;
  IF _minutes IS NULL OR _minutes < 1 OR _minutes > 120 THEN RAISE EXCEPTION 'Minutes: 1 to 120'; END IF;
  who := private.price_alert_person(uid, 'Admin');
  next_value := jsonb_build_object('orders', _orders, 'minutes', _minutes, 'byName', who, 'updatedAt', now());
  INSERT INTO public.settings (key, value, is_public, updated_at) VALUES ('order_burst_limit', next_value, false, now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, is_public = false, updated_at = now();
  INSERT INTO public.order_control_log (user_id, action, reason, by_id, by_name)
  VALUES (NULL, 'limit', CASE WHEN _orders = 0 THEN 'Off' ELSE _orders || ' per ' || _minutes || ' min' END, uid, who);
  RETURN next_value;
END;
$function$;
REVOKE ALL ON FUNCTION public.admin_set_order_burst_limit(integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_order_burst_limit(integer, integer) TO authenticated, service_role;

COMMIT;

NOTIFY pgrst, 'reload schema';
