-- GST reports from Zoho Books (client, 14 Dec 2026, with the CA's "Sales 26 27" GST sheet: "need the 2-way sync all
-- this from zoho and our adminportal ... the best business logic and performance accurately").
--
-- A copy of every Zoho Books sales invoice and credit note with its GST split (per line: HSN, taxable value, IGST,
-- CGST, SGST, cess), so GST reports for any period open at once without calling Zoho, and the website's orders can be
-- checked against Zoho both ways. Zoho Books stays the record: rows here are written only by the server (service
-- role) from what Zoho returns; admins can read them. Nothing is ever deleted: an invoice that disappears from Zoho is
-- marked gone_from_zoho_at.

CREATE TABLE IF NOT EXISTS public.zoho_gst_documents (
  zoho_id text PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('invoice', 'credit_note')),
  number text NOT NULL DEFAULT '',
  doc_date date,
  due_date date,
  status text NOT NULL DEFAULT '',
  customer_id text NOT NULL DEFAULT '',
  customer_name text NOT NULL DEFAULT '',
  phone text NOT NULL DEFAULT '',
  gstin text NOT NULL DEFAULT '',
  gst_treatment text NOT NULL DEFAULT '',
  place_of_supply text NOT NULL DEFAULT '',
  tax_specification text NOT NULL DEFAULT '',
  location_name text NOT NULL DEFAULT '',
  reference_number text NOT NULL DEFAULT '',
  salesorder_number text NOT NULL DEFAULT '',
  against_invoice text NOT NULL DEFAULT '',
  taxable numeric(14,2) NOT NULL DEFAULT 0,
  igst numeric(14,2) NOT NULL DEFAULT 0,
  cgst numeric(14,2) NOT NULL DEFAULT 0,
  sgst numeric(14,2) NOT NULL DEFAULT 0,
  cess numeric(14,2) NOT NULL DEFAULT 0,
  round_off numeric(14,2) NOT NULL DEFAULT 0,
  total numeric(14,2) NOT NULL DEFAULT 0,
  balance numeric(14,2) NOT NULL DEFAULT 0,
  vehicle text NOT NULL DEFAULT '',
  eway_bill text NOT NULL DEFAULT '',
  irn_status text NOT NULL DEFAULT '',
  description text NOT NULL DEFAULT '',
  lines jsonb NOT NULL DEFAULT '[]'::jsonb,
  -- False until the invoice itself (with its lines and taxes) has been read; the list alone has no GST split.
  has_detail boolean NOT NULL DEFAULT false,
  zoho_modified_at timestamptz,
  detail_modified_at timestamptz,
  synced_at timestamptz NOT NULL DEFAULT now(),
  gone_from_zoho_at timestamptz
);

CREATE INDEX IF NOT EXISTS zoho_gst_documents_date_idx ON public.zoho_gst_documents (doc_date);
CREATE INDEX IF NOT EXISTS zoho_gst_documents_pending_idx ON public.zoho_gst_documents (doc_date DESC) WHERE NOT has_detail OR detail_modified_at IS DISTINCT FROM zoho_modified_at;
CREATE INDEX IF NOT EXISTS zoho_gst_documents_so_idx ON public.zoho_gst_documents (salesorder_number) WHERE salesorder_number <> '';

-- One row: how far the copy has got.
CREATE TABLE IF NOT EXISTS public.zoho_gst_sync_state (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  -- Zoho's last-modified time of the newest change already listed, per kind (the next run asks for changes after it).
  invoices_cursor timestamptz,
  credit_notes_cursor timestamptz,
  -- The first day copied (1 April of the previous financial year at the first run).
  copy_from date,
  full_check_at timestamptz,
  last_run_at timestamptz,
  last_run_by text NOT NULL DEFAULT '',
  last_error text NOT NULL DEFAULT '',
  last_result jsonb NOT NULL DEFAULT '{}'::jsonb
);

ALTER TABLE public.zoho_gst_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.zoho_gst_sync_state ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins read GST documents" ON public.zoho_gst_documents;
CREATE POLICY "Admins read GST documents" ON public.zoho_gst_documents
  FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'));
DROP POLICY IF EXISTS "Admins read GST sync state" ON public.zoho_gst_sync_state;
CREATE POLICY "Admins read GST sync state" ON public.zoho_gst_sync_state
  FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'));

-- Only the server writes (from Zoho's own answers); nobody deletes.
REVOKE ALL ON public.zoho_gst_documents FROM anon;
REVOKE ALL ON public.zoho_gst_sync_state FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.zoho_gst_documents FROM authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.zoho_gst_sync_state FROM authenticated;
GRANT SELECT ON public.zoho_gst_documents TO authenticated;
GRANT SELECT ON public.zoho_gst_sync_state TO authenticated;
