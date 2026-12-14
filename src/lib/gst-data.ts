/*
 * Admin › GST reports: reading the GST copy of Zoho Books (zoho_gst_documents), its sync state and the website's own
 * orders (for the website ↔ Zoho check). Admins read these tables directly (read-only policies); only the server
 * writes the copy (see runGstSync in zoho-commerce.functions.ts). The static demo build keeps a small copy in memory.
 */
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";
import { STATIC_DATA_MODE } from "@/lib/demo-mode";
import type { GstDoc, GstLine, SiteOrderLite } from "@/lib/gst";

type DocRow = Database["public"]["Tables"]["zoho_gst_documents"]["Row"];
export type GstSyncState = { lastRunAt: string; lastRunBy: string; lastError: string; fullCheckAt: string; copyFrom: string; result: Record<string, unknown> };

const num = (v: unknown) => (typeof v === "number" ? v : Number(v ?? 0) || 0);
export function docFromRow(r: DocRow): GstDoc {
  return {
    id: r.zoho_id, kind: r.kind === "credit_note" ? "credit_note" : "invoice", number: r.number, date: r.doc_date ?? "", dueDate: r.due_date ?? "",
    status: r.status, customerId: r.customer_id, customerName: r.customer_name, phone: r.phone, gstin: r.gstin, gstTreatment: r.gst_treatment,
    placeOfSupply: r.place_of_supply, taxSpecification: r.tax_specification, location: r.location_name, reference: r.reference_number,
    salesOrder: r.salesorder_number, againstInvoice: r.against_invoice, taxable: num(r.taxable), igst: num(r.igst), cgst: num(r.cgst), sgst: num(r.sgst),
    cess: num(r.cess), roundOff: num(r.round_off), total: num(r.total), balance: num(r.balance), vehicle: r.vehicle, ewayBill: r.eway_bill,
    irnStatus: r.irn_status, description: r.description, lines: (Array.isArray(r.lines) ? r.lines : []) as unknown as GstLine[], hasDetail: r.has_detail,
    modifiedAt: r.zoho_modified_at ?? "", detailModifiedAt: r.detail_modified_at ?? "", goneAt: r.gone_from_zoho_at ?? "",
    lastPaymentDate: r.last_payment_date ?? "", tdsWithheld: Number(r.tds_withheld ?? 0) || 0, createdAt: r.zoho_created_at ?? "",
  };
}

/** Every copied document dated in the period (both ends included), in pages of 1,000. */
export async function loadGstDocs(from: string, to: string): Promise<GstDoc[]> {
  if (STATIC_DATA_MODE) return DEMO_DOCS.filter((d) => d.date >= from && d.date <= to);
  const out: GstDoc[] = [];
  for (let page = 0; page < 50; page += 1) {
    const { data, error } = await supabase.from("zoho_gst_documents").select("*").gte("doc_date", from).lte("doc_date", to)
      .order("doc_date", { ascending: true }).order("zoho_id", { ascending: true }).range(page * 1000, page * 1000 + 999);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []).map(docFromRow));
    if ((data ?? []).length < 1000) break;
  }
  return out;
}

export async function loadGstState(): Promise<GstSyncState | null> {
  if (STATIC_DATA_MODE) return demoState;
  const { data, error } = await supabase.from("zoho_gst_sync_state").select("*").eq("id", true).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  return { lastRunAt: data.last_run_at ?? "", lastRunBy: data.last_run_by, lastError: data.last_error, fullCheckAt: data.full_check_at ?? "", copyFrom: data.copy_from ?? "",
    result: (data.last_result ?? {}) as Record<string, unknown> };
}

/** Website orders placed in the period (India dates), with their Zoho sales order and invoice. */
export async function loadSiteOrders(from: string, to: string): Promise<SiteOrderLite[]> {
  if (STATIC_DATA_MODE) return DEMO_ORDERS.filter((o) => o.createdAt.slice(0, 10) >= from && o.createdAt.slice(0, 10) <= to);
  const start = new Date(Date.parse(`${from}T00:00:00+05:30`)).toISOString();
  const end = new Date(Date.parse(`${to}T23:59:59.999+05:30`)).toISOString();
  const orders: { id: string; order_no: string; order_status: string; total: number; created_at: string }[] = [];
  for (let page = 0; page < 20; page += 1) {
    const { data, error } = await supabase.from("orders").select("id,order_no,order_status,total,created_at").gte("created_at", start).lte("created_at", end)
      .order("created_at", { ascending: true }).range(page * 1000, page * 1000 + 999);
    if (error) throw new Error(error.message);
    orders.push(...((data ?? []) as typeof orders));
    if ((data ?? []).length < 1000) break;
  }
  const ids = orders.map((o) => o.id);
  const so = new Map<string, string>();
  const inv = new Map<string, { id: string; number: string }>();
  for (let i = 0; i < ids.length; i += 200) {
    const part = ids.slice(i, i + 200);
    const [a, b] = await Promise.all([
      supabase.from("order_zoho_numbers").select("order_id,salesorder_number").in("order_id", part),
      supabase.from("zoho_order_invoices").select("order_id,zoho_invoice_id,invoice_number").in("order_id", part),
    ]);
    for (const r of a.data ?? []) if (r.salesorder_number) so.set(r.order_id, r.salesorder_number);
    for (const r of b.data ?? []) inv.set(r.order_id, { id: r.zoho_invoice_id ?? "", number: r.invoice_number ?? "" });
  }
  return orders.map((o) => {
    const istDay = new Date(Date.parse(o.created_at) + 5.5 * 3600_000).toISOString().slice(0, 10);
    return { orderNo: o.order_no, status: o.order_status, total: num(o.total), createdAt: `${istDay}T00:00:00`, salesOrderNumber: so.get(o.id) ?? "",
      invoiceId: inv.get(o.id)?.id ?? "", invoiceNumber: inv.get(o.id)?.number ?? "" };
  });
}

export type GstSyncResult = { listed?: number; changed?: number; read?: number; failed?: number; gone?: number; pending?: number; full?: boolean; errors?: string[]; skipped?: string };
/** Admin › Sync with Zoho: new and changed documents (a full check also finds documents deleted in Zoho). */
export async function syncGstNow(full: boolean): Promise<GstSyncResult> {
  if (STATIC_DATA_MODE) {
    for (const d of DEMO_DOCS) { d.hasDetail = true; d.detailModifiedAt = d.modifiedAt; }
    demoState.lastRunAt = new Date().toISOString();
    demoState.lastRunBy = "Office Admin";
    return { listed: DEMO_DOCS.length, changed: 1, read: 1, failed: 0, gone: 0, pending: 0, full };
  }
  const { syncZohoGst } = await import("@/lib/zoho-commerce.functions");
  return (await syncZohoGst({ data: { full } })) as GstSyncResult;
}

// ---------------------------------------------------------------- static demo copy

const line = (name: string, hsn: string, qty: number, unit: string, rate: number, taxable: number, intra = true): GstLine => {
  const tax = Math.round(taxable * rate) / 100;
  return { name, hsn, qty, unit, rate, taxable, igst: intra ? 0 : tax, cgst: intra ? tax / 2 : 0, sgst: intra ? tax / 2 : 0, cess: 0 };
};
const demo = (d: Partial<GstDoc> & Pick<GstDoc, "id" | "number" | "date" | "customerName" | "lines">): GstDoc => {
  const taxable = Math.round(d.lines.reduce((a, l) => a + l.taxable, 0) * 100) / 100;
  const igst = d.lines.reduce((a, l) => a + l.igst, 0), cgst = d.lines.reduce((a, l) => a + l.cgst, 0), sgst = d.lines.reduce((a, l) => a + l.sgst, 0);
  const exact = taxable + igst + cgst + sgst;
  const total = Math.round(exact);
  return {
    kind: "invoice", dueDate: d.date, status: "paid", customerId: "", phone: "", gstin: "", gstTreatment: "consumer", placeOfSupply: "KA", taxSpecification: igst ? "inter" : "intra",
    location: "Head Office", reference: "", salesOrder: "", againstInvoice: "", taxable, igst, cgst, sgst, cess: 0, roundOff: Math.round((total - exact) * 100) / 100, total, balance: 0,
    vehicle: "", ewayBill: "", irnStatus: "", description: d.lines.map((l) => l.name).join(", "), hasDetail: true, modifiedAt: `${d.date}T10:00:00+0530`,
    detailModifiedAt: `${d.date}T10:00:00+0530`, goneAt: "", ...d,
  };
};
const now = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const thisMonth = now.slice(0, 7);
const DEMO_DOCS: GstDoc[] = [
  demo({ id: "z1", number: "INV-0912260169", date: `${thisMonth}-02`, customerName: "ALL DAY SUPER MARKET", gstin: "29ALGPA6891E2ZY", gstTreatment: "business_gst",
    location: "Belgaum Eranna", salesOrder: "SO-09122600169", irnStatus: "pushed", vehicle: "KA40B2602", lines: [line("Sugar", "17011490", 150, "qtl", 5, 757500)] }),
  demo({ id: "z2", number: "CLKINV0212260412", date: `${thisMonth}-02`, customerName: "vamshi Krishna nj", location: "CLK Shami Business Ventures",
    salesOrder: "CLK-SO-0212260500", lines: [line("Sona Masoori Rice 26 kg", "10063020", 20, "bag", 5, 26000)] }),
  demo({ id: "z3", number: "INV-0312260170", date: `${thisMonth}-03`, customerName: "Magneto Healthcare Industries LLP", gstin: "27ABXFM3389E1ZL", gstTreatment: "business_gst",
    placeOfSupply: "MH", status: "sent", balance: 7788, dueDate: `${thisMonth}-04`, lines: [line("Toor Dal", "07136000", 1, "qtl", 5, 7417.14, false)] }),
  demo({ id: "z4", number: "CN-00001", kind: "credit_note", date: `${thisMonth}-03`, customerName: "vamshi Krishna nj", againstInvoice: "CLKINV0212260412",
    location: "CLK Shami Business Ventures", lines: [line("Sona Masoori Rice 26 kg", "10063020", 1, "bag", 5, 1300)] }),
  demo({ id: "z5", number: "CLKINV0312260413", date: `${thisMonth}-03`, customerName: "Raghu Guptha", location: "CLK Shami Business Ventures", hasDetail: false, total: 2724, lines: [] }),
];
const DEMO_ORDERS: SiteOrderLite[] = [
  { orderNo: "CLK-577522-021226-101500", status: "Delivered", total: 27300, createdAt: `${thisMonth}-02T00:00:00`, salesOrderNumber: "CLK-SO-0212260500", invoiceId: "z2", invoiceNumber: "CLKINV0212260412" },
  { orderNo: "CLK-577522-031226-111000", status: "Delivered", total: 5406, createdAt: `${thisMonth}-03T00:00:00`, salesOrderNumber: "CLK-SO-0312260501", invoiceId: "", invoiceNumber: "" },
];
const demoState: GstSyncState = { lastRunAt: `${now}T07:00:00.000Z`, lastRunBy: "Automatic (every 30 minutes)", lastError: "", fullCheckAt: `${now}T07:00:00.000Z`, copyFrom: "2025-04-01", result: {} };
