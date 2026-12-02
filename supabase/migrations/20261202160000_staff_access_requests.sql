-- 2 Dec 2026 (owner): a new godown employee could not get in on their first visit: only head office could add them.
-- Now the staff login page has "Request access": the employee sends name, mobile, godown, job and a note; head office
-- sees it under Attendance > Staff, and either approves it (sets the password and creates the staff login, through the
-- website's server, service role) or rejects it with a reason. No login exists until head office approves.
--
-- Safety: the request function is the only way in for visitors (no table rights); one open request per mobile; a mobile
-- that already has a staff login is told to sign in; at most 30 requests a day across the site; admins only can read.

BEGIN;

CREATE TABLE IF NOT EXISTS public.staff_access_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(trim(name)) BETWEEN 2 AND 80),
  phone text NOT NULL CHECK (phone ~ '^[6-9][0-9]{9}$'),
  branch_id text NOT NULL REFERENCES public.branches(id),
  designation text NOT NULL DEFAULT '' CHECK (length(designation) <= 60),
  note text NOT NULL DEFAULT '' CHECK (length(note) <= 300),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  decided_by uuid,
  decided_by_name text NOT NULL DEFAULT '',
  decided_at timestamptz,
  decision_note text NOT NULL DEFAULT '' CHECK (length(decision_note) <= 300),
  employee_id uuid REFERENCES public.staff_employees(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS staff_access_requests_one_open ON public.staff_access_requests (phone) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS staff_access_requests_status_idx ON public.staff_access_requests (status, created_at DESC);

ALTER TABLE public.staff_access_requests ENABLE ROW LEVEL SECURITY;
-- Supabase grants new tables to anon and authenticated by default: take that back first.
REVOKE ALL ON public.staff_access_requests FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.staff_access_requests TO authenticated;
GRANT ALL ON public.staff_access_requests TO service_role;
DROP POLICY IF EXISTS staff_access_requests_admin_read ON public.staff_access_requests;
CREATE POLICY staff_access_requests_admin_read ON public.staff_access_requests
  FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'));

-- A visitor asks for a staff login. Returns 'requested', 'already_requested' (one is open for this mobile) or
-- 'already_staff' (this mobile has a staff login: sign in, or ask head office for a new password).
CREATE OR REPLACE FUNCTION public.request_staff_access(_name text, _phone text, _branch_id text, _designation text DEFAULT '', _note text DEFAULT '')
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  mobile text := regexp_replace(coalesce(_phone, ''), '\D', '', 'g');
  clean_name text := regexp_replace(trim(coalesce(_name, '')), '\s+', ' ', 'g');
  godown text;
BEGIN
  IF length(mobile) = 12 AND left(mobile, 2) = '91' THEN mobile := right(mobile, 10); END IF;
  IF length(mobile) = 11 AND left(mobile, 1) = '0' THEN mobile := right(mobile, 10); END IF;
  IF mobile !~ '^[6-9][0-9]{9}$' THEN RAISE EXCEPTION 'Enter a valid 10-digit mobile number'; END IF;
  IF length(clean_name) < 2 OR length(clean_name) > 80 THEN RAISE EXCEPTION 'Enter your full name'; END IF;
  SELECT b.name INTO godown FROM public.branches b WHERE b.id = _branch_id AND b.active AND b.vendor_id IS NULL;
  IF godown IS NULL THEN RAISE EXCEPTION 'Choose your godown'; END IF;
  IF EXISTS (SELECT 1 FROM public.staff_employees e WHERE e.phone = mobile) THEN RETURN 'already_staff'; END IF;
  IF EXISTS (SELECT 1 FROM public.staff_access_requests r WHERE r.phone = mobile AND r.status = 'pending') THEN RETURN 'already_requested'; END IF;
  IF (SELECT count(*) FROM public.staff_access_requests r WHERE r.created_at > now() - interval '1 day') >= 30 THEN
    RAISE EXCEPTION 'Too many requests today. Please call the Grain Bazar office.';
  END IF;
  INSERT INTO public.staff_access_requests (name, phone, branch_id, designation, note)
  VALUES (clean_name, mobile, _branch_id, left(trim(coalesce(_designation, '')), 60), left(trim(coalesce(_note, '')), 300));
  INSERT INTO public.notifications (recipient_id, recipient_role, title, message, status)
  SELECT ur.user_id, 'admin', 'Staff access request',
    format('%s (mobile %s) asks for a staff login at %s. Approve or reject it in Attendance > Staff.', clean_name, mobile, godown), 'unread'
  FROM public.user_roles ur WHERE ur.role = 'admin';
  RETURN 'requested';
END;
$function$;
REVOKE ALL ON FUNCTION public.request_staff_access(text, text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.request_staff_access(text, text, text, text, text) TO anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
