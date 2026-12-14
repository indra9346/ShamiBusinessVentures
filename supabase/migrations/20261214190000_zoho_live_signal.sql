-- Live reports with Zoho (client, 14 Dec 2026: "this also need the best 2-way sync accurately in realtime").
--
-- One small row the open report pages listen to (Supabase Realtime):
--   inbox_at  a Zoho webhook was just parked in zoho_webhook_inbox (Zoho changed an invoice, sales order, purchase
--             order, bill or payment): the open page asks the website to read it now instead of waiting for the
--             15-minute job;
--   copy_at   the website's copy of Zoho really changed (a row added, removed, or a value other than the "synced at"
--             time): the open page reloads its figures. copy_table says which copy.
-- Admins can read it; nobody can write it except these triggers.

CREATE TABLE IF NOT EXISTS public.zoho_live_signal (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  inbox_at timestamptz,
  copy_at timestamptz,
  copy_table text
);
INSERT INTO public.zoho_live_signal (id) VALUES (true) ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.zoho_live_signal ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Admins read the Zoho live signal" ON public.zoho_live_signal;
CREATE POLICY "Admins read the Zoho live signal" ON public.zoho_live_signal
  FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'));
REVOKE ALL ON public.zoho_live_signal FROM anon, authenticated;
GRANT SELECT ON public.zoho_live_signal TO authenticated;

-- A webhook arrived.
CREATE OR REPLACE FUNCTION public.zoho_live_inbox_bump() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE public.zoho_live_signal SET inbox_at = now() WHERE id;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS zoho_live_inbox ON public.zoho_webhook_inbox;
CREATE TRIGGER zoho_live_inbox AFTER INSERT ON public.zoho_webhook_inbox
  FOR EACH STATEMENT EXECUTE FUNCTION public.zoho_live_inbox_bump();

-- Rows added or removed.
CREATE OR REPLACE FUNCTION public.zoho_live_copy_rows() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM changed_rows) THEN
    UPDATE public.zoho_live_signal SET copy_at = now(), copy_table = TG_TABLE_NAME WHERE id;
  END IF;
  RETURN NULL;
END $$;

-- Rows changed: only when something other than the "synced at" time is different (each run touches synced_at).
CREATE OR REPLACE FUNCTION public.zoho_live_copy_update() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF EXISTS (SELECT to_jsonb(n) - 'synced_at' FROM new_rows n EXCEPT SELECT to_jsonb(o) - 'synced_at' FROM old_rows o) THEN
    UPDATE public.zoho_live_signal SET copy_at = now(), copy_table = TG_TABLE_NAME WHERE id;
  END IF;
  RETURN NULL;
END $$;

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['zoho_gst_documents', 'zoho_purchase_orders', 'zoho_bills_copy', 'zoho_customer_payments', 'zoho_contacts_copy'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS zoho_live_insert ON public.%I', t);
    EXECUTE format('DROP TRIGGER IF EXISTS zoho_live_update ON public.%I', t);
    EXECUTE format('DROP TRIGGER IF EXISTS zoho_live_delete ON public.%I', t);
    EXECUTE format('CREATE TRIGGER zoho_live_insert AFTER INSERT ON public.%I REFERENCING NEW TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION public.zoho_live_copy_rows()', t);
    EXECUTE format('CREATE TRIGGER zoho_live_update AFTER UPDATE ON public.%I REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows FOR EACH STATEMENT EXECUTE FUNCTION public.zoho_live_copy_update()', t);
    EXECUTE format('CREATE TRIGGER zoho_live_delete AFTER DELETE ON public.%I REFERENCING OLD TABLE AS changed_rows FOR EACH STATEMENT EXECUTE FUNCTION public.zoho_live_copy_rows()', t);
  END LOOP;
END $$;

REVOKE ALL ON FUNCTION public.zoho_live_inbox_bump() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.zoho_live_copy_rows() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.zoho_live_copy_update() FROM PUBLIC, anon, authenticated;

-- Open report pages hear it at once.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'zoho_live_signal') THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.zoho_live_signal;
    END IF;
  END IF;
END $$;
