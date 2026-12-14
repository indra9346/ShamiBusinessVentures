-- Purchase & sales registers and the lorry (PO) profit report (client, 14 Dec 2026, with the office's hand-kept
-- sheets: "need this under reports ... all the exports of the data need filters accurately day, week, monthly ...
-- for all the purchase sales ... those last 2 pics shows the manually they are tracking reports").
--
-- 1. zoho_purchase_orders: a copy of every Zoho purchase order with its GST, the TDS Zoho withheld ("Amount Withheld")
--    and its bills, so the purchase register and the lorry report open at once without calling Zoho.
-- 2. zoho_contacts_copy: the mobile number, GSTIN and terms of the Zoho customers and vendors these reports name
--    (Zoho's invoice and purchase order often carry no phone).
-- 3. zoho_gst_documents.last_payment_date: the day an invoice was last paid (the lorry's "end" date), its
--    tds_withheld (the TDS the customer kept back, e.g. ₹1,940 on INV-1111260151) and zoho_created_at (date and time).
-- 4. zoho_bills_copy: the vendor bills of those purchase orders with their payments made (PM-216, Cash, 11/11/2026).
-- 5. zoho_customer_payments: payments received (PR-254, 16/11/2026, bank reference/UTR) and which invoices they paid,
--    so a lorry's ledger shows the money in, the TDS kept back and the day it ended, as the office's book does.
-- Zoho stays the record: only the server (service role) writes these rows, admins read them; nothing is deleted
-- (a purchase order that disappears from Zoho is marked gone_from_zoho_at).

ALTER TABLE public.zoho_gst_documents ADD COLUMN IF NOT EXISTS last_payment_date date;
ALTER TABLE public.zoho_gst_documents ADD COLUMN IF NOT EXISTS tds_withheld numeric(14,2) NOT NULL DEFAULT 0;
ALTER TABLE public.zoho_gst_documents ADD COLUMN IF NOT EXISTS zoho_created_at timestamptz;

CREATE TABLE IF NOT EXISTS public.zoho_purchase_orders (
  zoho_id text PRIMARY KEY,
  number text NOT NULL DEFAULT '',
  doc_date date,
  delivery_date date,
  status text NOT NULL DEFAULT '',
  billed_status text NOT NULL DEFAULT '',
  received_status text NOT NULL DEFAULT '',
  vendor_id text NOT NULL DEFAULT '',
  vendor_name text NOT NULL DEFAULT '',
  gstin text NOT NULL DEFAULT '',
  gst_treatment text NOT NULL DEFAULT '',
  source_of_supply text NOT NULL DEFAULT '',
  destination_of_supply text NOT NULL DEFAULT '',
  location_name text NOT NULL DEFAULT '',
  reference_number text NOT NULL DEFAULT '',
  payment_terms integer,
  payment_terms_label text NOT NULL DEFAULT '',
  taxable numeric(14,2) NOT NULL DEFAULT 0,
  igst numeric(14,2) NOT NULL DEFAULT 0,
  cgst numeric(14,2) NOT NULL DEFAULT 0,
  sgst numeric(14,2) NOT NULL DEFAULT 0,
  cess numeric(14,2) NOT NULL DEFAULT 0,
  tds_amount numeric(14,2) NOT NULL DEFAULT 0,
  tds_name text NOT NULL DEFAULT '',
  round_off numeric(14,2) NOT NULL DEFAULT 0,
  -- Zoho's total: what is paid to the vendor (after the TDS withheld).
  total numeric(14,2) NOT NULL DEFAULT 0,
  quantity numeric(14,3) NOT NULL DEFAULT 0,
  description text NOT NULL DEFAULT '',
  lines jsonb NOT NULL DEFAULT '[]'::jsonb,
  bills jsonb NOT NULL DEFAULT '[]'::jsonb,
  -- False until the purchase order itself (lines, taxes, TDS, bills) has been read; the list alone has none of them.
  has_detail boolean NOT NULL DEFAULT false,
  zoho_created_at timestamptz,
  zoho_modified_at timestamptz,
  detail_modified_at timestamptz,
  synced_at timestamptz NOT NULL DEFAULT now(),
  gone_from_zoho_at timestamptz,
  CONSTRAINT zoho_purchase_orders_amounts CHECK (tds_amount >= 0 AND quantity >= 0)
);

CREATE INDEX IF NOT EXISTS zoho_purchase_orders_date_idx ON public.zoho_purchase_orders (doc_date);
CREATE INDEX IF NOT EXISTS zoho_purchase_orders_number_idx ON public.zoho_purchase_orders (number);

CREATE TABLE IF NOT EXISTS public.zoho_purchase_sync_state (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  -- Zoho's last-modified time of the newest purchase order change already listed.
  purchase_orders_cursor timestamptz,
  bills_cursor timestamptz,
  payments_full_at timestamptz,
  copy_from date,
  full_check_at timestamptz,
  last_run_at timestamptz,
  last_run_by text NOT NULL DEFAULT '',
  last_error text NOT NULL DEFAULT '',
  last_result jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS public.zoho_contacts_copy (
  contact_id text PRIMARY KEY,
  contact_type text NOT NULL DEFAULT '',
  name text NOT NULL DEFAULT '',
  phone text NOT NULL DEFAULT '',
  mobile text NOT NULL DEFAULT '',
  gstin text NOT NULL DEFAULT '',
  gst_treatment text NOT NULL DEFAULT '',
  payment_terms integer,
  payment_terms_label text NOT NULL DEFAULT '',
  zoho_modified_at timestamptz,
  synced_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.zoho_bills_copy (
  zoho_id text PRIMARY KEY,
  number text NOT NULL DEFAULT '',
  doc_date date,
  due_date date,
  status text NOT NULL DEFAULT '',
  vendor_id text NOT NULL DEFAULT '',
  vendor_name text NOT NULL DEFAULT '',
  total numeric(14,2) NOT NULL DEFAULT 0,
  balance numeric(14,2) NOT NULL DEFAULT 0,
  reference_number text NOT NULL DEFAULT '',
  purchaseorder_ids text[] NOT NULL DEFAULT '{}',
  -- Payments made against this bill: [{id, number, date, amount, mode, reference, account}].
  payments jsonb NOT NULL DEFAULT '[]'::jsonb,
  has_detail boolean NOT NULL DEFAULT false,
  zoho_created_at timestamptz,
  zoho_modified_at timestamptz,
  detail_modified_at timestamptz,
  synced_at timestamptz NOT NULL DEFAULT now(),
  gone_from_zoho_at timestamptz
);
CREATE INDEX IF NOT EXISTS zoho_bills_copy_date_idx ON public.zoho_bills_copy (doc_date);

CREATE TABLE IF NOT EXISTS public.zoho_customer_payments (
  zoho_id text PRIMARY KEY,
  number text NOT NULL DEFAULT '',
  doc_date date,
  amount numeric(14,2) NOT NULL DEFAULT 0,
  unused_amount numeric(14,2) NOT NULL DEFAULT 0,
  -- TDS the customer kept back on this payment (Zoho: "Tax deducted", into TDS Receivable).
  tds_amount numeric(14,2) NOT NULL DEFAULT 0,
  payment_mode text NOT NULL DEFAULT '',
  reference_number text NOT NULL DEFAULT '',
  account_name text NOT NULL DEFAULT '',
  customer_id text NOT NULL DEFAULT '',
  customer_name text NOT NULL DEFAULT '',
  location_name text NOT NULL DEFAULT '',
  invoice_numbers text[] NOT NULL DEFAULT '{}',
  -- [{invoice, amount, tds}]: how much went to each invoice (read in full when one payment pays several).
  applied jsonb NOT NULL DEFAULT '[]'::jsonb,
  has_detail boolean NOT NULL DEFAULT false,
  zoho_created_at timestamptz,
  zoho_modified_at timestamptz,
  synced_at timestamptz NOT NULL DEFAULT now(),
  gone_from_zoho_at timestamptz
);
CREATE INDEX IF NOT EXISTS zoho_customer_payments_date_idx ON public.zoho_customer_payments (doc_date);
CREATE INDEX IF NOT EXISTS zoho_customer_payments_invoices_idx ON public.zoho_customer_payments USING gin (invoice_numbers);

ALTER TABLE public.zoho_purchase_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.zoho_bills_copy ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.zoho_customer_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.zoho_purchase_sync_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.zoho_contacts_copy ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins read purchase orders copy" ON public.zoho_purchase_orders;
CREATE POLICY "Admins read purchase orders copy" ON public.zoho_purchase_orders
  FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'));
DROP POLICY IF EXISTS "Admins read purchase sync state" ON public.zoho_purchase_sync_state;
CREATE POLICY "Admins read purchase sync state" ON public.zoho_purchase_sync_state
  FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'));
DROP POLICY IF EXISTS "Admins read bills copy" ON public.zoho_bills_copy;
CREATE POLICY "Admins read bills copy" ON public.zoho_bills_copy
  FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'));
DROP POLICY IF EXISTS "Admins read customer payments copy" ON public.zoho_customer_payments;
CREATE POLICY "Admins read customer payments copy" ON public.zoho_customer_payments
  FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'));
DROP POLICY IF EXISTS "Admins read Zoho contacts copy" ON public.zoho_contacts_copy;
CREATE POLICY "Admins read Zoho contacts copy" ON public.zoho_contacts_copy
  FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'));

-- Only the server writes (from Zoho's own answers); nobody deletes.
REVOKE ALL ON public.zoho_purchase_orders FROM anon;
REVOKE ALL ON public.zoho_purchase_sync_state FROM anon;
REVOKE ALL ON public.zoho_contacts_copy FROM anon;
REVOKE ALL ON public.zoho_bills_copy FROM anon;
REVOKE ALL ON public.zoho_customer_payments FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.zoho_purchase_orders FROM authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.zoho_purchase_sync_state FROM authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.zoho_contacts_copy FROM authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.zoho_bills_copy FROM authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.zoho_customer_payments FROM authenticated;
GRANT SELECT ON public.zoho_purchase_orders TO authenticated;
GRANT SELECT ON public.zoho_purchase_sync_state TO authenticated;
GRANT SELECT ON public.zoho_contacts_copy TO authenticated;
GRANT SELECT ON public.zoho_bills_copy TO authenticated;
GRANT SELECT ON public.zoho_customer_payments TO authenticated;

NOTIFY pgrst, 'reload schema';
