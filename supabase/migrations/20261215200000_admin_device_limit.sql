-- Admin devices (client, 15 Dec 2026): "in how many devices this admin portal can be accessible also need to be set
-- accurately by admin ... so in that many devices this portal can be accessible and operatable accurately".
--
-- The screen limit (20261123180000_admin_screen_limit.sql) counts screens open at the same time, and a new screen may
-- take over an old one, so any number of devices could still use the portal one after another. This adds a fixed list
-- of devices per admin login:
--   * Settings key 'admin_devices' = {"max_devices": N}; 0 or no row = no limit (devices are still listed).
--   * A device is one browser on one phone or computer. It keeps a random key in its own storage and sends it at each
--     check-in; only the key's SHA-256 is kept here. Every sign-in (Supabase session) of the device is tied to it.
--   * With N set, the first N devices of a login are allowed. Another device is refused even with the right password:
--     its sign-in is ended at once and has_role() gives it no admin rights. It comes in only when an allowed device
--     removes one (Settings > Security), or by signing in with a code sent to the login email, which swaps out the
--     device the admin chooses (by default the one unused the longest).
--   * A removed device is refused too (with or without a limit) until an allowed device lets it in again; its
--     sign-ins end at once.
--   * With N set, a sign-in that has not checked in from an allowed device has no admin rights at all, not even for a
--     moment: the password alone is never enough. The panel checks in right after signing in, then loads the page.
-- Safe to run twice.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE SCHEMA IF NOT EXISTS private;

CREATE TABLE IF NOT EXISTS public.admin_devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  key_hash text NOT NULL,
  -- "Chrome on Windows", from the browser.
  device text NOT NULL DEFAULT '',
  -- The admin's own name for it, e.g. "Office laptop".
  name text NOT NULL DEFAULT '',
  -- The Supabase sessions (sign-ins) made on this device that are still alive, and those of a removed device.
  session_ids uuid[] NOT NULL DEFAULT '{}',
  first_seen timestamptz NOT NULL DEFAULT now(),
  last_seen timestamptz NOT NULL DEFAULT now(),
  last_ip text NOT NULL DEFAULT '',
  removed_at timestamptz,
  removed_by text NOT NULL DEFAULT '',
  UNIQUE (user_id, key_hash)
);
CREATE INDEX IF NOT EXISTS admin_devices_user_idx ON public.admin_devices (user_id);
ALTER TABLE public.admin_devices ENABLE ROW LEVEL SECURITY;
-- Only the functions below read or write it (a refused device must never see another device's details).
REVOKE ALL ON public.admin_devices FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.admin_devices TO service_role;

-- Sign-ins the check-in refused (kept 2 days: longer than any access token lives).
CREATE TABLE IF NOT EXISTS public.admin_device_refusals (
  session_id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  refused_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.admin_device_refusals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.admin_device_refusals FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.admin_device_refusals TO service_role;

-- The limit: 0 = no limit.
CREATE OR REPLACE FUNCTION private.admin_device_limit()
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
  SELECT GREATEST(0, LEAST(9999, COALESCE(
    (SELECT CASE WHEN jsonb_typeof(value -> 'max_devices') = 'number' THEN floor((value ->> 'max_devices')::numeric)::integer END
       FROM public.settings WHERE key = 'admin_devices'), 0)))
$function$;

-- The token's sign-in methods ([{"method": "password", "timestamp": 1765800000}, ...]).
CREATE OR REPLACE FUNCTION private.sign_in_methods()
RETURNS SETOF jsonb LANGUAGE sql STABLE AS $function$
  SELECT a FROM jsonb_array_elements(CASE WHEN jsonb_typeof(auth.jwt() -> 'amr') = 'array' THEN auth.jwt() -> 'amr' ELSE '[]'::jsonb END) a
   WHERE jsonb_typeof(a) = 'object' AND COALESCE(a ->> 'timestamp', '') ~ '^[0-9]+(\.[0-9]+)?$'
$function$;

-- True when this sign-in used a code (or link) sent to the login email, in the last 15 minutes.
CREATE OR REPLACE FUNCTION private.signed_in_by_email_code()
RETURNS boolean LANGUAGE sql STABLE AS $function$
  SELECT EXISTS (SELECT 1 FROM private.sign_in_methods() m
                  WHERE m ->> 'method' IN ('otp', 'magiclink') AND (m ->> 'timestamp')::numeric > extract(epoch FROM now()) - 900)
$function$;

-- True when this request comes from an admin sign-in that is not on the device list (see the top of this file).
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
  SELECT d.removed_at IS NOT NULL INTO removed FROM public.admin_devices d
   WHERE d.user_id = uid AND d.session_ids @> ARRAY[sid] ORDER BY d.removed_at NULLS FIRST LIMIT 1;
  IF FOUND THEN RETURN removed; END IF;
  IF EXISTS (SELECT 1 FROM public.admin_device_refusals r WHERE r.session_id = sid) THEN RETURN true; END IF;
  IF private.admin_device_limit() = 0 THEN RETURN false; END IF;
  -- Not checked in from an allowed device yet: no admin rights (a password alone is never enough).
  RETURN true;
END $function$;

-- has_role as in 20261123180000_admin_screen_limit.sql, plus: an admin sign-in that is not on the device list has no
-- admin rights.
CREATE OR REPLACE FUNCTION public.has_role(_user_id uuid, _role public.app_role)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  requester_id uuid := auth.uid();
  requester_is_admin boolean := false;
BEGIN
  IF requester_id IS NULL OR _user_id IS NULL OR _role IS NULL THEN
    RETURN false;
  END IF;

  IF (_role = 'admin'::public.app_role OR _user_id <> requester_id)
     AND (private.admin_screen_blocked() OR private.admin_device_blocked()) THEN
    RETURN false;
  END IF;

  IF _user_id <> requester_id THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.user_roles
      WHERE user_id = requester_id
        AND role = 'admin'::public.app_role
    ) INTO requester_is_admin;

    IF NOT requester_is_admin THEN
      RETURN false;
    END IF;
  END IF;

  RETURN EXISTS (
    SELECT 1
    FROM public.user_roles
    WHERE user_id = _user_id
      AND role = _role
  );
END;
$$;

-- Ends a device's sign-ins at once and marks it removed (its old tokens are refused by has_role until they expire).
CREATE OR REPLACE FUNCTION private.admin_device_end(_id uuid, _by text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  ids uuid[];
BEGIN
  UPDATE public.admin_devices SET removed_at = now(), removed_by = left(COALESCE(_by, ''), 200)
   WHERE id = _id RETURNING session_ids INTO ids;
  IF ids IS NULL OR cardinality(ids) = 0 THEN RETURN; END IF;
  DELETE FROM auth.sessions WHERE id = ANY (ids);
  UPDATE public.admin_screens SET blocked_at = now(), blocked_reason = 'signed_out' WHERE session_id = ANY (ids);
END $function$;

-- Refuses this sign-in: it is ended at once and kept on the refused list.
CREATE OR REPLACE FUNCTION private.admin_device_refuse(_uid uuid, _sid uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
BEGIN
  INSERT INTO public.admin_device_refusals (session_id, user_id) VALUES (_sid, _uid) ON CONFLICT (session_id) DO UPDATE SET refused_at = now();
  DELETE FROM public.admin_screens WHERE session_id = _sid;
  DELETE FROM auth.sessions WHERE id = _sid AND user_id = _uid;
END $function$;

-- The allowed devices of a login, for the "not on the list" screen (no keys, no addresses).
CREATE OR REPLACE FUNCTION private.admin_device_choices(_uid uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', d.id, 'device', d.device, 'name', d.name,
           'first_seen', d.first_seen, 'last_seen', d.last_seen) ORDER BY d.last_seen), '[]'::jsonb)
    FROM public.admin_devices d WHERE d.user_id = _uid AND d.removed_at IS NULL
$function$;

-- The sign-ins in the list that are still alive.
CREATE OR REPLACE FUNCTION private.live_sessions(_ids uuid[])
RETURNS uuid[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
  SELECT COALESCE(array_agg(s.id ORDER BY s.n), '{}'::uuid[])
    FROM (SELECT x.id, x.n FROM unnest(COALESCE(_ids, '{}'::uuid[])) WITH ORDINALITY AS x(id, n)
           WHERE EXISTS (SELECT 1 FROM auth.sessions a WHERE a.id = x.id)
           ORDER BY x.n DESC LIMIT 50) s
$function$;

REVOKE ALL ON FUNCTION private.admin_device_limit() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.sign_in_methods() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.signed_in_by_email_code() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.admin_device_blocked() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.admin_device_end(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.admin_device_refuse(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.admin_device_choices(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.live_sessions(uuid[]) FROM PUBLIC, anon, authenticated;

-- Each admin page checks this device in at once and every minute. _swap: this sign-in was made with a code sent to the
-- login email, and this device takes the place of that allowed device.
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
  BEGIN
    ip := left(btrim(split_part(COALESCE(NULLIF(current_setting('request.headers', true), '')::json ->> 'x-forwarded-for', ''), ',', 1)), 60);
  EXCEPTION WHEN others THEN ip := '';
  END;

  SELECT * INTO me FROM public.admin_devices WHERE user_id = uid AND key_hash = hashed FOR UPDATE;
  known := FOUND;
  was_tied := known AND me.session_ids @> ARRAY[sid];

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
    RETURN jsonb_build_object('ok', false, 'reason', 'removed', 'limit', max_devices, 'removed_at', me.removed_at,
      'removed_by', me.removed_by, 'devices', private.admin_device_choices(uid));
  ELSIF max_devices > 0 THEN
    SELECT count(*) INTO in_use FROM public.admin_devices WHERE user_id = uid AND removed_at IS NULL;
    IF in_use >= max_devices THEN
      PERFORM private.admin_device_refuse(uid, sid);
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
      removed_at = NULL, removed_by = ''
     WHERE id = me.id RETURNING * INTO me;
  ELSE
    INSERT INTO public.admin_devices (user_id, key_hash, device, session_ids, last_ip)
    VALUES (uid, hashed, label, ARRAY[sid], ip) RETURNING * INTO me;
  END IF;
  -- fresh: this sign-in was tied to the device just now, so anything the page loaded before had no admin rights.
  RETURN jsonb_build_object('ok', true, 'limit', max_devices, 'device_id', me.id, 'fresh', NOT was_tied,
    'swapped', CASE WHEN swapped.id IS NULL THEN NULL ELSE COALESCE(NULLIF(swapped.name, ''), swapped.device) END);
END $function$;
REVOKE ALL ON FUNCTION public.admin_device_checkin(text, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_device_checkin(text, text, uuid) TO authenticated;

-- Settings > Security: every admin login's devices, and the limit.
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
               'this_device', sid IS NOT NULL AND d.session_ids @> ARRAY[sid],
               'signed_in', d.removed_at IS NULL AND EXISTS (SELECT 1 FROM auth.sessions s WHERE s.id = ANY (d.session_ids))
             ) ORDER BY d.removed_at IS NOT NULL, d.first_seen)
        FROM public.admin_devices d LEFT JOIN auth.users u ON u.id = d.user_id), '[]'::jsonb));
END $function$;
REVOKE ALL ON FUNCTION public.admin_devices_list() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_devices_list() TO authenticated;

-- Settings > Security: rename, remove (ends its sign-ins at once), allow again, or forget a removed device.
CREATE OR REPLACE FUNCTION public.admin_device_manage(_action text, _id uuid, _name text DEFAULT '')
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  sid uuid := private.current_session_id();
  d public.admin_devices%ROWTYPE;
  max_devices integer := private.admin_device_limit();
  by_name text;
  owner_id uuid;
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin'::public.app_role) THEN RAISE EXCEPTION 'Admins only'; END IF;
  SELECT user_id INTO owner_id FROM public.admin_devices WHERE id = _id;
  IF NOT FOUND THEN RAISE EXCEPTION 'That device is no longer on the list'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('admin_devices:' || owner_id::text, 0));
  SELECT * INTO d FROM public.admin_devices WHERE id = _id FOR UPDATE;
  SELECT COALESCE(NULLIF(btrim(p.full_name), ''), u.email, 'an admin') INTO by_name
    FROM auth.users u LEFT JOIN public.profiles p ON p.id = u.id WHERE u.id = auth.uid();

  IF _action = 'rename' THEN
    UPDATE public.admin_devices SET name = left(btrim(regexp_replace(COALESCE(_name, ''), '\s+', ' ', 'g')), 60) WHERE id = _id;
  ELSIF _action = 'remove' THEN
    IF d.removed_at IS NOT NULL THEN RAISE EXCEPTION 'That device is already removed'; END IF;
    IF sid IS NOT NULL AND d.session_ids @> ARRAY[sid] THEN
      RAISE EXCEPTION 'This is the device you are using: use Log out, or remove it from another device';
    END IF;
    PERFORM private.admin_device_end(_id, format('Removed by %s', COALESCE(by_name, 'an admin')));
  ELSIF _action = 'allow' THEN
    IF d.removed_at IS NULL THEN RAISE EXCEPTION 'That device is already allowed'; END IF;
    IF max_devices > 0 AND (SELECT count(*) FROM public.admin_devices WHERE user_id = d.user_id AND removed_at IS NULL) >= max_devices THEN
      RAISE EXCEPTION 'All % places are taken: remove a device or raise the limit first', max_devices;
    END IF;
    -- Its old sign-ins were ended; it signs in again with the password.
    UPDATE public.admin_devices SET removed_at = NULL, removed_by = '', session_ids = '{}' WHERE id = _id;
  ELSIF _action = 'forget' THEN
    IF d.removed_at IS NULL THEN RAISE EXCEPTION 'Remove the device first'; END IF;
    DELETE FROM public.admin_devices WHERE id = _id;
  ELSE
    RAISE EXCEPTION 'Unknown action %', _action;
  END IF;
  RETURN jsonb_build_object('ok', true);
END $function$;
REVOKE ALL ON FUNCTION public.admin_device_manage(text, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_device_manage(text, uuid, text) TO authenticated;

-- Settings > Security: the limit. With a limit, every admin sign-in that is on no allowed device ends at once.
CREATE OR REPLACE FUNCTION public.admin_device_set_limit(_limit integer)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  sid uuid := private.current_session_id();
  over record;
  ended integer := 0;
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin'::public.app_role) THEN RAISE EXCEPTION 'Admins only'; END IF;
  IF _limit IS NULL OR _limit < 0 OR _limit > 9999 THEN RAISE EXCEPTION 'Enter a whole number from 0 (no limit) to 9999'; END IF;
  IF _limit > 0 THEN
    IF sid IS NULL OR NOT EXISTS (SELECT 1 FROM public.admin_devices
                                   WHERE user_id = auth.uid() AND removed_at IS NULL AND session_ids @> ARRAY[sid]) THEN
      RAISE EXCEPTION 'This device is not on the list yet: reload the page, then save again';
    END IF;
    SELECT u.email, count(*) AS n INTO over
      FROM public.admin_devices d JOIN auth.users u ON u.id = d.user_id
     WHERE d.removed_at IS NULL GROUP BY u.email HAVING count(*) > _limit ORDER BY count(*) DESC LIMIT 1;
    IF FOUND THEN
      RAISE EXCEPTION '% is used on % devices: remove % of them first, or set the limit to at least %',
        COALESCE(over.email, 'An admin login'), over.n, over.n - _limit, over.n;
    END IF;
  END IF;

  INSERT INTO public.settings (key, value, is_public, updated_at)
  VALUES ('admin_devices', jsonb_build_object('max_devices', _limit), false, now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, is_public = false, updated_at = now();

  IF _limit > 0 THEN
    WITH gone AS (
      DELETE FROM auth.sessions s
       WHERE s.user_id IN (SELECT user_id FROM public.user_roles WHERE role = 'admin'::public.app_role)
         AND NOT EXISTS (SELECT 1 FROM public.admin_devices d WHERE d.removed_at IS NULL AND d.session_ids @> ARRAY[s.id])
      RETURNING 1)
    SELECT count(*) INTO ended FROM gone;
  END IF;
  RETURN jsonb_build_object('ok', true, 'limit', _limit, 'signed_out', ended);
END $function$;
REVOKE ALL ON FUNCTION public.admin_device_set_limit(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_device_set_limit(integer) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
