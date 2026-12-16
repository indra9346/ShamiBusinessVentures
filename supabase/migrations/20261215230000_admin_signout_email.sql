-- Sign out any admin device at once, and a login email change that cannot half-finish (client, 15 Dec 2026: "after
-- changing we didn't set new password only set new email ... and saved then got updated popup ... when try to sign in
-- new password and old email only getting access, need more accurately and admin portal can have access to disconnect
-- any device active account accurately").
--
-- Sign out (Where the admin portal is used / Settings > Security):
--   * admin_device_sign_out(device): ends every sign-in of that device at once; it stays allowed and can sign in again.
--   * admin_sign_out_login(login): own login = every other device; another admin login = all of its devices.
--   * At once: until now an ended sign-in kept admin rights until its access token expired (up to an hour), because
--     has_role only looked at the device list. private.admin_device_blocked now refuses an admin request whose
--     sign-in (session_id) is gone from auth.sessions: one look-up by primary key, only for admin logins.
--   * The signed-out browser's minute check gets reason 'signed-out' with who and when, and goes to the admin login.
--
-- Login email (My profile > Login and password). The project has Supabase "Secure email change" on (it covers customers
-- too, so it stays on): the change waited for the links sent to BOTH addresses, and the admin had opened only the new
-- one. Now:
--   1. admin_login_email_check: the current password is checked here (5 wrong tries = 15 minutes locked), then the
--      browser asks Supabase to change the email, and Supabase sends its link to the new address (and a notice to the
--      old one).
--   2. Once the link sent to the NEW address is opened, the website's server (with its service key) sets the new email
--      at once (admin_login_email_ready, then admin_login_email_done clears the waiting change and both old links).
--      The link sent to the old address is not needed.
--   3. A waiting change is shown on My profile with Cancel (admin_login_email_cancel).
-- Every sign-out, email change and cancel is written to the sign-in history. Safe to run twice.
BEGIN;

ALTER TABLE public.admin_devices
  ADD COLUMN IF NOT EXISTS signed_out_at timestamptz,
  ADD COLUMN IF NOT EXISTS signed_out_by text NOT NULL DEFAULT '';

ALTER TABLE public.admin_device_events DROP CONSTRAINT IF EXISTS admin_device_events_kind_check;
ALTER TABLE public.admin_device_events ADD CONSTRAINT admin_device_events_kind_check CHECK (kind IN (
  'signin', 'moved', 'refused-limit', 'refused-removed', 'swap', 'removed', 'allowed', 'located',
  'signed-out', 'email-changed', 'email-change-cancelled'));

-- A login email change in progress: who asked, to what, when the current password was last right, wrong tries.
CREATE TABLE IF NOT EXISTS public.admin_email_changes (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  old_email text NOT NULL DEFAULT '',
  new_email text NOT NULL DEFAULT '',
  password_ok_at timestamptz,
  wrong_tries integer NOT NULL DEFAULT 0,
  locked_until timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.admin_email_changes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.admin_email_changes FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.admin_email_changes TO service_role;

CREATE OR REPLACE FUNCTION private.admin_device_blocked()
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  uid uuid := auth.uid();
  sid uuid;
  removed boolean;
BEGIN
  IF uid IS NULL OR NOT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = uid AND role = 'admin'::public.app_role) THEN
    RETURN false;
  END IF;
  sid := private.current_session_id();
  IF sid IS NULL THEN RETURN false; END IF;
  -- A sign-in that was ended (signed out from Settings, Log out, a password change) has no admin rights at once, even
  -- while its access token has not expired yet. One look-up by primary key.
  IF NOT EXISTS (SELECT 1 FROM auth.sessions s WHERE s.id = sid) THEN RETURN true; END IF;
  SELECT d.removed_at IS NOT NULL INTO removed FROM public.admin_devices d
   WHERE d.user_id = uid AND d.session_ids @> ARRAY[sid] ORDER BY d.removed_at NULLS FIRST LIMIT 1;
  IF FOUND THEN RETURN removed; END IF;
  IF EXISTS (SELECT 1 FROM public.admin_device_refusals r WHERE r.session_id = sid) THEN RETURN true; END IF;
  IF private.admin_device_limit() = 0 THEN RETURN false; END IF;
  -- Not checked in from an allowed device yet: no admin rights (a password alone is never enough).
  RETURN true;
END $function$;

-- The name written in the history for the admin doing something.
CREATE OR REPLACE FUNCTION private.admin_name(_uid uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
  SELECT COALESCE(NULLIF(btrim(p.full_name), ''), u.email, 'an admin')
    FROM auth.users u LEFT JOIN public.profiles p ON p.id = u.id WHERE u.id = _uid
$function$;

-- Ends every sign-in of one device; it stays allowed. Returns how many sign-ins were alive.
CREATE OR REPLACE FUNCTION private.admin_device_sign_out(_id uuid, _by text)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  d public.admin_devices%ROWTYPE;
  ended integer := 0;
BEGIN
  SELECT * INTO d FROM public.admin_devices WHERE id = _id FOR UPDATE;
  IF NOT FOUND THEN RETURN 0; END IF;
  IF cardinality(d.session_ids) > 0 THEN
    -- The open admin pages there are not held as screens: their own minute check says who signed them out.
    DELETE FROM auth.sessions WHERE id = ANY (d.session_ids);
    GET DIAGNOSTICS ended = ROW_COUNT;
  END IF;
  UPDATE public.admin_devices SET session_ids = '{}', signed_out_at = now(), signed_out_by = left(COALESCE(_by, ''), 200) WHERE id = _id;
  IF ended > 0 THEN
    PERFORM private.admin_device_log(d.user_id, d.id, 'signed-out', COALESCE(NULLIF(d.name, ''), d.device), '', format('Signed out by %s', _by));
  END IF;
  RETURN ended;
END $function$;

-- The current password, checked against the login's own password hash (nothing is stored or sent anywhere).
CREATE OR REPLACE FUNCTION private.password_ok(_uid uuid, _password text)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  hashed text;
BEGIN
  IF COALESCE(_password, '') = '' THEN RETURN false; END IF;
  SELECT encrypted_password INTO hashed FROM auth.users WHERE id = _uid;
  RETURN COALESCE(hashed, '') <> '' AND extensions.crypt(_password, hashed) = hashed;
END $function$;

-- Checks the current password with the 5-tries rule. Returns '' when right, or why not.
CREATE OR REPLACE FUNCTION private.admin_password_try(_uid uuid, _password text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  c public.admin_email_changes%ROWTYPE;
  left_tries integer;
BEGIN
  INSERT INTO public.admin_email_changes (user_id) VALUES (_uid) ON CONFLICT (user_id) DO NOTHING;
  SELECT * INTO c FROM public.admin_email_changes WHERE user_id = _uid FOR UPDATE;
  IF c.locked_until IS NOT NULL AND c.locked_until > now() THEN
    RETURN format('Too many wrong passwords. Try again after %s.', to_char(c.locked_until AT TIME ZONE 'Asia/Kolkata', 'HH12:MI am'));
  END IF;
  IF private.password_ok(_uid, _password) THEN
    UPDATE public.admin_email_changes SET wrong_tries = 0, locked_until = NULL, password_ok_at = now(), updated_at = now() WHERE user_id = _uid;
    RETURN '';
  END IF;
  IF c.wrong_tries + 1 >= 5 THEN
    UPDATE public.admin_email_changes SET wrong_tries = 0, locked_until = now() + interval '15 minutes', password_ok_at = NULL, updated_at = now() WHERE user_id = _uid;
    RETURN 'The current password is not right. That was the 5th wrong try: wait 15 minutes, then try again.';
  END IF;
  UPDATE public.admin_email_changes SET wrong_tries = c.wrong_tries + 1, password_ok_at = NULL, updated_at = now() WHERE user_id = _uid;
  left_tries := 5 - (c.wrong_tries + 1);
  RETURN format('The current password is not right (%s %s left).', left_tries, CASE WHEN left_tries = 1 THEN 'try' ELSE 'tries' END);
END $function$;

-- Clears a waiting email change: the fields Supabase keeps for it and its one-time links (both addresses).
CREATE OR REPLACE FUNCTION private.clear_email_change(_uid uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
BEGIN
  UPDATE auth.users SET email_change = '', email_change_token_new = '', email_change_token_current = '',
    email_change_confirm_status = 0, email_change_sent_at = NULL WHERE id = _uid;
  IF to_regclass('auth.one_time_tokens') IS NOT NULL THEN
    EXECUTE 'DELETE FROM auth.one_time_tokens WHERE user_id = $1 AND token_type::text IN (''email_change_token_new'', ''email_change_token_current'')' USING _uid;
  END IF;
END $function$;

REVOKE ALL ON FUNCTION private.admin_name(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.admin_device_sign_out(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.password_ok(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.admin_password_try(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.clear_email_change(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.admin_device_blocked() FROM PUBLIC, anon, authenticated;

-- Each admin page checks this device in at once and every minute (as in 20261215210000, plus: a sign-in that was
-- ended answers 'signed-out' with who and when, and a check-in clears the last sign-out note).
CREATE OR REPLACE FUNCTION public.admin_device_checkin(_key text, _device text DEFAULT '', _swap uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  uid uuid := auth.uid();
  sid uuid := private.current_session_id();
  max_devices integer := private.admin_device_limit();
  hashed text;
  label text := left(btrim(COALESCE(_device, '')), 120);
  ip text := '';
  me public.admin_devices%ROWTYPE;
  known boolean;
  was_tied boolean := false;
  old_ip text := '';
  here text := '';
  in_use integer;
  swapped public.admin_devices%ROWTYPE;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Sign in first'; END IF;
  -- Straight from user_roles: has_role() says no to a refused sign-in, which still has to check in.
  IF NOT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = uid AND role = 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'Admins only';
  END IF;
  IF _key IS NULL OR _key !~ '^[A-Za-z0-9_-]{32,128}$' THEN RAISE EXCEPTION 'This browser has no device key'; END IF;
  IF sid IS NULL THEN
    -- No session id in the token (should not happen with Supabase Auth): not counted, never refused.
    RETURN jsonb_build_object('ok', true, 'limit', max_devices, 'counted', false);
  END IF;

  -- One check-in at a time per login, so two devices signing in together cannot both take the last place.
  PERFORM pg_advisory_xact_lock(hashtextextended('admin_devices:' || uid::text, 0));
  DELETE FROM public.admin_device_refusals WHERE refused_at < now() - interval '2 days';

  hashed := encode(sha256(convert_to(_key, 'UTF8')), 'hex');
  ip := private.request_ip();
  here := ip;

  SELECT * INTO me FROM public.admin_devices WHERE user_id = uid AND key_hash = hashed FOR UPDATE;
  known := FOUND;
  was_tied := known AND me.session_ids @> ARRAY[sid];
  IF known THEN old_ip := me.last_ip; END IF;

  -- This sign-in was ended (signed out from another device, Log out, a password change): it is not checked in again,
  -- and the browser is told who signed it out. A removed device and a refused sign-in keep their own answers below.
  IF NOT (known AND me.removed_at IS NOT NULL)
     AND NOT EXISTS (SELECT 1 FROM public.admin_device_refusals r WHERE r.session_id = sid)
     AND NOT EXISTS (SELECT 1 FROM auth.sessions s WHERE s.id = sid) THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'signed-out', 'limit', max_devices,
      'signed_out_at', CASE WHEN known THEN me.signed_out_at END,
      'signed_out_by', CASE WHEN known THEN COALESCE(me.signed_out_by, '') ELSE '' END, 'devices', '[]'::jsonb);
  END IF;

  IF known AND me.removed_at IS NULL THEN
    NULL; -- on the list
  ELSIF _swap IS NOT NULL THEN
    IF NOT private.signed_in_by_email_code() THEN
      RAISE EXCEPTION 'Sign in with the code sent to the login email first';
    END IF;
    SELECT * INTO swapped FROM public.admin_devices
     WHERE id = _swap AND user_id = uid AND removed_at IS NULL AND (NOT known OR id <> me.id) FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'That device is no longer on the list'; END IF;
    PERFORM private.admin_device_end(swapped.id, format('Swapped for %s with a code sent to the login email', COALESCE(NULLIF(label, ''), 'another device')));
  ELSIF known THEN
    PERFORM private.admin_device_refuse(uid, sid);
    PERFORM private.admin_device_log(uid, me.id, 'refused-removed', COALESCE(NULLIF(label, ''), me.device), ip, me.removed_by);
    RETURN jsonb_build_object('ok', false, 'reason', 'removed', 'limit', max_devices, 'removed_at', me.removed_at,
      'removed_by', me.removed_by, 'devices', private.admin_device_choices(uid));
  ELSIF max_devices > 0 THEN
    SELECT count(*) INTO in_use FROM public.admin_devices WHERE user_id = uid AND removed_at IS NULL;
    IF in_use >= max_devices THEN
      PERFORM private.admin_device_refuse(uid, sid);
      PERFORM private.admin_device_log(uid, NULL, 'refused-limit', label, ip, format('All %s places were taken', max_devices));
      RETURN jsonb_build_object('ok', false, 'reason', 'limit', 'limit', max_devices, 'devices', private.admin_device_choices(uid));
    END IF;
  END IF;

  -- This sign-in belongs to this device only.
  UPDATE public.admin_devices SET session_ids = array_remove(session_ids, sid)
   WHERE user_id = uid AND session_ids @> ARRAY[sid] AND (NOT known OR id <> me.id);
  DELETE FROM public.admin_device_refusals WHERE session_id = sid;
  IF known THEN
    UPDATE public.admin_devices SET
      session_ids = private.live_sessions(array_remove(session_ids, sid)) || sid,
      last_seen = now(),
      device = CASE WHEN label <> '' THEN label ELSE device END,
      last_ip = CASE WHEN ip <> '' THEN ip ELSE last_ip END,
      removed_at = NULL, removed_by = '',
      signed_out_at = NULL, signed_out_by = ''
     WHERE id = me.id RETURNING * INTO me;
  ELSE
    INSERT INTO public.admin_devices (user_id, key_hash, device, session_ids, last_ip)
    VALUES (uid, hashed, label, ARRAY[sid], ip) RETURNING * INTO me;
  END IF;
  IF swapped.id IS NOT NULL THEN
    PERFORM private.admin_device_log(uid, me.id, 'swap', me.device, ip, format('Took the place of %s', COALESCE(NULLIF(swapped.name, ''), swapped.device)));
  ELSIF NOT was_tied THEN
    PERFORM private.admin_device_log(uid, me.id, 'signin', me.device, ip, CASE WHEN known THEN '' ELSE 'New device' END);
  ELSIF ip <> '' AND old_ip <> '' AND ip <> old_ip AND NOT EXISTS (
      -- Mobile data and Wi-Fi swap addresses all day: each address is noted once per device in 12 hours.
      SELECT 1 FROM public.admin_device_events e WHERE e.device_id = me.id AND e.ip = here AND e.at > now() - interval '12 hours') THEN
    PERFORM private.admin_device_log(uid, me.id, 'moved', me.device, ip, format('Before: %s', old_ip));
  END IF;
  -- fresh: this sign-in was tied to the device just now, so anything the page loaded before had no admin rights.
  RETURN jsonb_build_object('ok', true, 'limit', max_devices, 'device_id', me.id, 'fresh', NOT was_tied,
    'swapped', CASE WHEN swapped.id IS NULL THEN NULL ELSE COALESCE(NULLIF(swapped.name, ''), swapped.device) END);
END $function$;
REVOKE ALL ON FUNCTION public.admin_device_checkin(text, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_device_checkin(text, text, uuid) TO authenticated;

-- My profile / Settings > Security (as in 20261215210000, plus each login's live sign-ins and each device's last
-- sign-out).
CREATE OR REPLACE FUNCTION public.admin_device_activity()
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  sid uuid := private.current_session_id();
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin'::public.app_role) THEN RAISE EXCEPTION 'Admins only'; END IF;
  RETURN jsonb_build_object(
    'limit', private.admin_device_limit(),
    'logins', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'user_id', r.user_id, 'email', u.email, 'name', COALESCE(btrim(p.full_name), ''), 'me', r.user_id = auth.uid(),
               'in_use', (SELECT count(*) FROM public.admin_devices d WHERE d.user_id = r.user_id AND d.removed_at IS NULL),
               -- Sign-ins of this login that are alive now (on any device, listed or not).
               'sessions', (SELECT count(*) FROM auth.sessions s WHERE s.user_id = r.user_id)
             ) ORDER BY r.user_id <> auth.uid(), u.email)
        FROM (SELECT DISTINCT user_id FROM public.user_roles WHERE role = 'admin'::public.app_role) r
        JOIN auth.users u ON u.id = r.user_id
        LEFT JOIN public.profiles p ON p.id = r.user_id), '[]'::jsonb),
    'devices', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'id', d.id, 'user_id', d.user_id, 'email', u.email, 'device', d.device, 'name', d.name,
               'first_seen', d.first_seen, 'last_seen', d.last_seen, 'last_ip', d.last_ip,
               'removed_at', d.removed_at, 'removed_by', d.removed_by,
               'signed_out_at', d.signed_out_at, 'signed_out_by', d.signed_out_by,
               'this_device', sid IS NOT NULL AND d.session_ids @> ARRAY[sid],
               'signed_in', d.removed_at IS NULL AND EXISTS (SELECT 1 FROM auth.sessions s WHERE s.id = ANY (d.session_ids)),
               'place', private.ip_place(d.last_ip),
               'geo', CASE WHEN d.geo_at IS NULL THEN NULL ELSE jsonb_build_object(
                        'lat', d.geo_lat, 'lng', d.geo_lng, 'accuracy_m', d.geo_accuracy_m, 'label', d.geo_label, 'at', d.geo_at) END
             ) ORDER BY d.removed_at IS NOT NULL, d.last_seen DESC)
        FROM public.admin_devices d LEFT JOIN auth.users u ON u.id = d.user_id), '[]'::jsonb),
    'events', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'id', e.id, 'at', e.at, 'email', u.email, 'kind', e.kind, 'device_id', e.device_id,
               'device', COALESCE(NULLIF(d.name, ''), e.device), 'ip', e.ip, 'detail', e.detail, 'place', private.ip_place(e.ip)
             ) ORDER BY e.at DESC, e.id DESC)
        FROM (SELECT * FROM public.admin_device_events ORDER BY at DESC, id DESC LIMIT 50) e
        LEFT JOIN auth.users u ON u.id = e.user_id
        LEFT JOIN public.admin_devices d ON d.id = e.device_id), '[]'::jsonb),
    'places_missing', (SELECT count(*) FROM (
        SELECT last_ip AS ip FROM public.admin_devices UNION SELECT ip FROM public.admin_device_events) s
       WHERE private.ip_needs_place(s.ip))
  );
END $function$;
REVOKE ALL ON FUNCTION public.admin_device_activity() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_device_activity() TO authenticated;

-- Settings > Security list (as in 20261215200000, plus the login, the town and the last sign-out, for Sign out now).
CREATE OR REPLACE FUNCTION public.admin_devices_list()
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  sid uuid := private.current_session_id();
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin'::public.app_role) THEN RAISE EXCEPTION 'Admins only'; END IF;
  RETURN jsonb_build_object(
    'limit', private.admin_device_limit(),
    'devices', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'id', d.id, 'email', u.email, 'device', d.device, 'name', d.name,
               'first_seen', d.first_seen, 'last_seen', d.last_seen, 'last_ip', d.last_ip,
               'removed_at', d.removed_at, 'removed_by', d.removed_by,
               'user_id', d.user_id, 'signed_out_at', d.signed_out_at, 'signed_out_by', d.signed_out_by, 'place', private.ip_place(d.last_ip),
               'this_device', sid IS NOT NULL AND d.session_ids @> ARRAY[sid],
               'signed_in', d.removed_at IS NULL AND EXISTS (SELECT 1 FROM auth.sessions s WHERE s.id = ANY (d.session_ids))
             ) ORDER BY d.removed_at IS NOT NULL, d.first_seen)
        FROM public.admin_devices d LEFT JOIN auth.users u ON u.id = d.user_id), '[]'::jsonb));
END $function$;
REVOKE ALL ON FUNCTION public.admin_devices_list() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_devices_list() TO authenticated;

-- Sign out now: every sign-in of one admin device (of any admin login) ends at once. It stays allowed.
CREATE OR REPLACE FUNCTION public.admin_device_sign_out(_id uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  sid uuid := private.current_session_id();
  d public.admin_devices%ROWTYPE;
  ended integer;
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin'::public.app_role) THEN RAISE EXCEPTION 'Admins only'; END IF;
  SELECT * INTO d FROM public.admin_devices WHERE id = _id;
  IF NOT FOUND THEN RAISE EXCEPTION 'That device is no longer on the list'; END IF;
  IF d.removed_at IS NOT NULL THEN RAISE EXCEPTION 'That device is removed: it has no sign-ins'; END IF;
  IF sid IS NOT NULL AND d.session_ids @> ARRAY[sid] THEN
    RAISE EXCEPTION 'This is the device you are using: use Log out';
  END IF;
  ended := private.admin_device_sign_out(_id, private.admin_name(auth.uid()));
  RETURN jsonb_build_object('ok', true, 'signed_out', ended);
END $function$;
REVOKE ALL ON FUNCTION public.admin_device_sign_out(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_device_sign_out(uuid) TO authenticated;

-- Sign out all: your own login = every other device and sign-in; another admin login = every device and sign-in.
CREATE OR REPLACE FUNCTION public.admin_sign_out_login(_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  uid uuid := auth.uid();
  sid uuid := private.current_session_id();
  by_name text;
  d record;
  ended integer := 0;
  more integer := 0;
BEGIN
  IF NOT public.has_role(uid, 'admin'::public.app_role) THEN RAISE EXCEPTION 'Admins only'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND role = 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'That is not an admin login';
  END IF;
  by_name := private.admin_name(uid);
  FOR d IN SELECT id FROM public.admin_devices
            WHERE user_id = _user_id AND removed_at IS NULL AND cardinality(session_ids) > 0
              AND NOT (_user_id = uid AND sid IS NOT NULL AND session_ids @> ARRAY[sid]) LOOP
    ended := ended + private.admin_device_sign_out(d.id, by_name);
  END LOOP;
  -- Sign-ins on no device of the list (a refused one, or one that never checked in).
  DELETE FROM auth.sessions s WHERE s.user_id = _user_id AND (_user_id <> uid OR sid IS NULL OR s.id <> sid);
  GET DIAGNOSTICS more = ROW_COUNT;
  RETURN jsonb_build_object('ok', true, 'signed_out', ended + more);
END $function$;
REVOKE ALL ON FUNCTION public.admin_sign_out_login(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_sign_out_login(uuid) TO authenticated;

-- My profile: the login email now, and a change that is waiting (Supabase keeps it until it is finished or cancelled).
CREATE OR REPLACE FUNCTION public.admin_login_email_state()
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  uid uuid := auth.uid();
  u record;
  c public.admin_email_changes%ROWTYPE;
  waiting text;
BEGIN
  IF NOT public.has_role(uid, 'admin'::public.app_role) THEN RAISE EXCEPTION 'Admins only'; END IF;
  SELECT email, email_change, email_change_sent_at, email_change_confirm_status, email_change_token_new, email_change_token_current
    INTO u FROM auth.users WHERE id = uid;
  SELECT * INTO c FROM public.admin_email_changes WHERE user_id = uid;
  waiting := NULLIF(lower(btrim(COALESCE(u.email_change, ''))), '');
  IF waiting = lower(u.email) THEN waiting := NULL; END IF;
  RETURN jsonb_build_object(
    'email', u.email,
    'pending_email', waiting,
    'pending_since', CASE WHEN waiting IS NULL THEN NULL ELSE u.email_change_sent_at END,
    -- The link sent to the new address was opened (Supabase clears its token then).
    'new_confirmed', waiting IS NOT NULL AND COALESCE(u.email_change_confirm_status, 0) >= 1 AND COALESCE(u.email_change_token_new, '') = '',
    'old_confirmed', waiting IS NOT NULL AND COALESCE(u.email_change_confirm_status, 0) >= 1 AND COALESCE(u.email_change_token_current, '') = '',
    'password_fresh', waiting IS NOT NULL AND c.user_id IS NOT NULL AND lower(c.new_email) = waiting
                      AND c.password_ok_at IS NOT NULL AND c.password_ok_at > now() - interval '30 minutes',
    'locked_until', CASE WHEN c.locked_until > now() THEN c.locked_until END
  );
END $function$;
REVOKE ALL ON FUNCTION public.admin_login_email_state() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_login_email_state() TO authenticated;

-- Step 1: the current password and the new address. Right = the browser may ask Supabase to change the email now.
CREATE OR REPLACE FUNCTION public.admin_login_email_check(_password text, _new_email text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  uid uuid := auth.uid();
  now_email text;
  next_email text := lower(btrim(COALESCE(_new_email, '')));
  problem text;
BEGIN
  IF NOT public.has_role(uid, 'admin'::public.app_role) THEN RAISE EXCEPTION 'Admins only'; END IF;
  SELECT lower(email) INTO now_email FROM auth.users WHERE id = uid;
  IF next_email !~ '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$' OR length(next_email) > 254 THEN
    RETURN jsonb_build_object('ok', false, 'problem', 'Enter the new email address');
  END IF;
  IF next_email = now_email THEN RETURN jsonb_build_object('ok', false, 'problem', 'That is already the login email'); END IF;
  IF EXISTS (SELECT 1 FROM auth.users WHERE lower(email) = next_email AND id <> uid) THEN
    RETURN jsonb_build_object('ok', false, 'problem', 'That email is already used by another login');
  END IF;
  problem := private.admin_password_try(uid, _password);
  IF problem <> '' THEN RETURN jsonb_build_object('ok', false, 'problem', problem); END IF;
  UPDATE public.admin_email_changes SET old_email = now_email, new_email = next_email, updated_at = now() WHERE user_id = uid;
  RETURN jsonb_build_object('ok', true, 'email', next_email);
END $function$;
REVOKE ALL ON FUNCTION public.admin_login_email_check(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_login_email_check(text, text) TO authenticated;

-- Step 2 (the website's server asks, as the admin): may the email be set now? Needs the link sent to the new address
-- opened, and the current password right in the last 30 minutes (or given again here).
CREATE OR REPLACE FUNCTION public.admin_login_email_ready(_password text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  uid uuid := auth.uid();
  state jsonb;
  problem text;
BEGIN
  IF NOT public.has_role(uid, 'admin'::public.app_role) THEN RAISE EXCEPTION 'Admins only'; END IF;
  state := public.admin_login_email_state();
  IF state ->> 'pending_email' IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'problem', 'No login email change is waiting');
  END IF;
  IF NOT (state ->> 'new_confirmed')::boolean THEN
    RETURN jsonb_build_object('ok', false, 'problem', format('Open the link sent to %s first', state ->> 'pending_email'));
  END IF;
  IF COALESCE(_password, '') <> '' THEN
    problem := private.admin_password_try(uid, _password);
    IF problem <> '' THEN RETURN jsonb_build_object('ok', false, 'problem', problem); END IF;
    UPDATE public.admin_email_changes SET old_email = lower(state ->> 'email'), new_email = state ->> 'pending_email' WHERE user_id = uid;
  ELSIF NOT (state ->> 'password_fresh')::boolean THEN
    RETURN jsonb_build_object('ok', false, 'problem', 'Enter your current password to finish', 'needs_password', true);
  END IF;
  RETURN jsonb_build_object('ok', true, 'email', state ->> 'pending_email', 'old', state ->> 'email');
END $function$;
REVOKE ALL ON FUNCTION public.admin_login_email_ready(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_login_email_ready(text) TO authenticated;

-- Step 3 (after the server set the new email): clear the waiting change and both old links, and note it.
CREATE OR REPLACE FUNCTION public.admin_login_email_done()
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  uid uuid := auth.uid();
  sid uuid := private.current_session_id();
  c public.admin_email_changes%ROWTYPE;
  now_email text;
  dev public.admin_devices%ROWTYPE;
BEGIN
  IF NOT public.has_role(uid, 'admin'::public.app_role) THEN RAISE EXCEPTION 'Admins only'; END IF;
  SELECT * INTO c FROM public.admin_email_changes WHERE user_id = uid FOR UPDATE;
  SELECT lower(email) INTO now_email FROM auth.users WHERE id = uid;
  IF NOT FOUND OR c.user_id IS NULL OR c.new_email = '' OR now_email <> lower(c.new_email) THEN
    RETURN jsonb_build_object('ok', false, 'problem', 'The login email has not changed');
  END IF;
  PERFORM private.clear_email_change(uid);
  SELECT * INTO dev FROM public.admin_devices WHERE user_id = uid AND sid IS NOT NULL AND session_ids @> ARRAY[sid];
  PERFORM private.admin_device_log(uid, dev.id, 'email-changed', COALESCE(NULLIF(dev.name, ''), dev.device, ''), private.request_ip(),
    format('Login email changed from %s to %s', c.old_email, c.new_email));
  DELETE FROM public.admin_email_changes WHERE user_id = uid;
  RETURN jsonb_build_object('ok', true, 'email', now_email);
END $function$;
REVOKE ALL ON FUNCTION public.admin_login_email_done() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_login_email_done() TO authenticated;

-- Cancel a waiting change: the login email stays as it is, and both links stop working.
CREATE OR REPLACE FUNCTION public.admin_login_email_cancel()
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  uid uuid := auth.uid();
  sid uuid := private.current_session_id();
  waiting text;
  dev public.admin_devices%ROWTYPE;
BEGIN
  IF NOT public.has_role(uid, 'admin'::public.app_role) THEN RAISE EXCEPTION 'Admins only'; END IF;
  waiting := public.admin_login_email_state() ->> 'pending_email';
  IF waiting IS NULL THEN RETURN jsonb_build_object('ok', true, 'cancelled', false); END IF;
  PERFORM private.clear_email_change(uid);
  UPDATE public.admin_email_changes SET new_email = '', password_ok_at = NULL, updated_at = now() WHERE user_id = uid;
  SELECT * INTO dev FROM public.admin_devices WHERE user_id = uid AND sid IS NOT NULL AND session_ids @> ARRAY[sid];
  PERFORM private.admin_device_log(uid, dev.id, 'email-change-cancelled', COALESCE(NULLIF(dev.name, ''), dev.device, ''), private.request_ip(),
    format('Change to %s cancelled', waiting));
  RETURN jsonb_build_object('ok', true, 'cancelled', true);
END $function$;
REVOKE ALL ON FUNCTION public.admin_login_email_cancel() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_login_email_cancel() TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
