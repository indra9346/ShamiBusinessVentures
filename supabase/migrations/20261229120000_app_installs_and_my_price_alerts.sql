-- 29 Dec 2026.
-- 1) Who has the Grain Bazar app on their phone (owner: "Have to know how many customers are installing our app").
--    A phone or computer is counted once, by a random id kept in that browser: when the browser says the app was
--    installed, or the first time the shop is opened as an app (the only sign an iPhone gives). No phone number, IP
--    address or location is kept; a signed-in customer's own account is linked. Only administrators can read it.
-- 2) Price updates on WhatsApp (reviewer: "I'm able to update this multiple times"): a signed-in customer has one
--    number, with the name they gave, shown again to edit.
-- Safe to apply again, and safe for the site version before it (the same calls keep working).

CREATE TABLE IF NOT EXISTS public.app_installs (
  device_id text PRIMARY KEY CHECK (device_id ~ '^[0-9a-f-]{36}$'),
  user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  platform text NOT NULL DEFAULT 'other' CHECK (platform IN ('android', 'iphone', 'computer', 'other')),
  installed_at timestamptz,
  opened_at timestamptz,
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS app_installs_first_seen_idx ON public.app_installs (first_seen_at DESC);
CREATE INDEX IF NOT EXISTS app_installs_user_idx ON public.app_installs (user_id);

ALTER TABLE public.app_installs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.app_installs FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.app_installs TO authenticated;
GRANT ALL ON public.app_installs TO service_role;
DROP POLICY IF EXISTS app_installs_admin_read ON public.app_installs;
CREATE POLICY app_installs_admin_read ON public.app_installs FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

-- The shop's own message: this device installed the app ('installed'), or has it open now ('opened').
CREATE OR REPLACE FUNCTION public.record_app_install(_device_id text, _platform text, _event text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  uid uuid := auth.uid();
  kind text := CASE WHEN _platform IN ('android', 'iphone', 'computer') THEN _platform ELSE 'other' END;
BEGIN
  IF _device_id IS NULL OR _device_id !~ '^[0-9a-f-]{36}$' OR _event IS NULL OR _event NOT IN ('installed', 'opened') THEN RETURN; END IF;
  -- A guest checkout's session is not a customer account.
  IF uid IS NOT NULL AND NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = uid AND NOT coalesce(u.is_anonymous, false)) THEN uid := NULL; END IF;
  UPDATE public.app_installs
     SET last_seen_at = now(),
         user_id = coalesce(uid, user_id),
         installed_at = CASE WHEN _event = 'installed' THEN coalesce(installed_at, now()) ELSE installed_at END,
         opened_at = CASE WHEN _event = 'opened' THEN coalesce(opened_at, now()) ELSE opened_at END
   WHERE device_id = _device_id;
  IF FOUND THEN RETURN; END IF;
  -- Anyone can call this, so a flood of made-up devices stops here.
  IF (SELECT count(*) FROM public.app_installs a WHERE a.first_seen_at > now() - interval '1 day') >= 1000 THEN RETURN; END IF;
  INSERT INTO public.app_installs (device_id, user_id, platform, installed_at, opened_at)
  VALUES (_device_id, uid, kind, CASE WHEN _event = 'installed' THEN now() END, CASE WHEN _event = 'opened' THEN now() END)
  ON CONFLICT (device_id) DO NOTHING;
END;
$function$;
REVOKE ALL ON FUNCTION public.record_app_install(text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_app_install(text, text, text) TO anon, authenticated, service_role;

-- The counts for Admin > Customers, and the latest devices with whose they are.
CREATE OR REPLACE FUNCTION public.admin_app_installs()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE result jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_role(auth.uid(), 'admin') THEN RAISE EXCEPTION 'Only administrators can see app installs'; END IF;
  WITH office AS (
    SELECT r.user_id FROM public.user_roles r WHERE r.role::text <> 'customer'
    UNION SELECT c.user_id FROM public.channel_partners c WHERE c.user_id IS NOT NULL
    UNION SELECT e.user_id FROM public.staff_employees e WHERE e.user_id IS NOT NULL
  ),
  seen AS (
    SELECT a.*, p.full_name, (o.user_id IS NOT NULL) AS staff
      FROM public.app_installs a
      LEFT JOIN public.profiles p ON p.id = a.user_id
      LEFT JOIN office o ON o.user_id = a.user_id
  ), shoppers AS (SELECT * FROM seen WHERE NOT staff)
  SELECT jsonb_build_object(
    'devices', (SELECT count(*) FROM shoppers),
    'customers', (SELECT count(DISTINCT user_id) FROM shoppers WHERE user_id IS NOT NULL),
    'not_signed_in', (SELECT count(*) FROM shoppers WHERE user_id IS NULL),
    'staff_devices', (SELECT count(*) FROM seen WHERE staff),
    'android', (SELECT count(*) FROM shoppers WHERE platform = 'android'),
    'iphone', (SELECT count(*) FROM shoppers WHERE platform = 'iphone'),
    'computer', (SELECT count(*) FROM shoppers WHERE platform IN ('computer', 'other')),
    'new_7_days', (SELECT count(*) FROM shoppers WHERE first_seen_at > now() - interval '7 days'),
    'opened_30_days', (SELECT count(*) FROM shoppers WHERE last_seen_at > now() - interval '30 days'),
    'since', (SELECT min(first_seen_at) FROM seen),
    'recent', coalesce((SELECT jsonb_agg(jsonb_build_object('user_id', r.user_id, 'name', coalesce(r.full_name, ''), 'staff', r.staff,
        'platform', r.platform, 'first_seen_at', r.first_seen_at, 'last_seen_at', r.last_seen_at) ORDER BY r.first_seen_at DESC)
      FROM (SELECT * FROM seen ORDER BY first_seen_at DESC LIMIT 500) r), '[]'::jsonb)
  ) INTO result;
  RETURN result;
END;
$function$;
REVOKE ALL ON FUNCTION public.admin_app_installs() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_app_installs() TO authenticated, service_role;

-- ------------------------------------------------------------------------------------ price updates on WhatsApp
CREATE OR REPLACE FUNCTION public.my_price_alerts()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT coalesce(
    (SELECT jsonb_build_object('subscribed', s.active, 'phone', s.phone, 'name', s.name, 'branch_id', s.branch_id, 'since', s.consent_at)
       FROM public.price_alert_subscribers s WHERE s.user_id = auth.uid() ORDER BY s.active DESC, s.updated_at DESC LIMIT 1),
    jsonb_build_object('subscribed', false, 'phone', '', 'name', '', 'branch_id', NULL, 'since', NULL)
  )
$function$;
REVOKE ALL ON FUNCTION public.my_price_alerts() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_price_alerts() TO authenticated, service_role;

-- One function with a name that may be left out: two versions side by side would make the older call ambiguous.
DROP FUNCTION IF EXISTS public.set_my_price_alerts(boolean, text, text);
CREATE OR REPLACE FUNCTION public.set_my_price_alerts(_on boolean, _phone text DEFAULT NULL, _branch_id text DEFAULT NULL, _name text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  uid uuid := auth.uid();
  mobile text := private.price_alert_mobile(_phone);
  given text := left(regexp_replace(btrim(coalesce(_name, '')), '\s+', ' ', 'g'), 80);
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
  SELECT b.id INTO godown FROM public.branches b WHERE b.id = _branch_id AND b.active;

  SELECT * INTO existing FROM public.price_alert_subscribers s WHERE s.phone = mobile FOR UPDATE;
  IF FOUND AND existing.user_id IS NOT NULL AND existing.user_id <> uid THEN
    RAISE EXCEPTION 'This number gets price messages for another account. Use your own number.';
  END IF;
  -- The name typed now, else the one given before, else the account's.
  who := CASE WHEN length(given) >= 2 THEN given
              WHEN existing.user_id = uid THEN existing.name
              ELSE left(private.price_alert_person(uid, 'Customer'), 80) END;
  IF length(btrim(coalesce(who, ''))) < 2 THEN who := 'Customer'; END IF;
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
REVOKE ALL ON FUNCTION public.set_my_price_alerts(boolean, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_my_price_alerts(boolean, text, text, text) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
