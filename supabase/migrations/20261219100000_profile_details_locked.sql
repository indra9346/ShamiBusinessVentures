-- A customer cannot change the name, email or phone on their account (client, 19 Dec 2026: "we shouldn't allow users to
-- edit email / phone / customer id. Let them reach out to support. Disable edits for all PII details"). The profile page
-- no longer has the boxes; this keeps the same rule for anyone calling the database directly.
--   * Only the customer's own change is held back, and quietly: the old value stays, so signing up again with another name
--     (save_profile, the upsert after the code is checked) still works and simply keeps what is there.
--   * An empty name, email or phone can still be filled (sign-up does), and the same phone may be written another way
--     ("9876543210" to "+919876543210").
--   * The office (Admin > Customers), Zoho, checkout's GST details and deleting an account run as someone else or touch
--     other columns, so they work as before. Vendors and admins keep editing their own profile.
-- Safe to run twice.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE SCHEMA IF NOT EXISTS private;

CREATE OR REPLACE FUNCTION private.keep_customer_details()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  IF auth.uid() IS NULL OR auth.uid() <> OLD.id THEN
    RETURN NEW;
  END IF;
  IF OLD.vendor_id IS NOT NULL
     OR EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = OLD.id AND r.role <> 'customer'::public.app_role) THEN
    RETURN NEW;
  END IF;

  IF COALESCE(trim(OLD.full_name), '') <> '' THEN
    NEW.full_name := OLD.full_name;
  END IF;
  IF COALESCE(trim(OLD.email), '') <> '' THEN
    NEW.email := OLD.email;
  END IF;
  IF COALESCE(trim(OLD.phone), '') <> ''
     AND right(regexp_replace(COALESCE(NEW.phone, ''), '\D', '', 'g'), 10) <> right(regexp_replace(OLD.phone, '\D', '', 'g'), 10) THEN
    NEW.phone := OLD.phone;
  END IF;
  RETURN NEW;
END $function$;

REVOKE ALL ON FUNCTION private.keep_customer_details() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS profiles_keep_customer_details ON public.profiles;
CREATE TRIGGER profiles_keep_customer_details
  BEFORE UPDATE OF full_name, email, phone ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION private.keep_customer_details();

COMMIT;
