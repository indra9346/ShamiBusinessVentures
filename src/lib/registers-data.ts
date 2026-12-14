/*
 * Admin › Reports › Sales register, Purchase register and Lorry ledger: reading the copies of Zoho kept by the server
 * (zoho_gst_documents, zoho_purchase_orders, zoho_bills_copy, zoho_customer_payments, zoho_contacts_copy; admins have
 * read-only policies) and the admin's own sale-invoice links for lorries (settings key "lorry_invoice_links"). The
 * static demo build keeps a small copy in memory, shaped like the office's lorry book (PO-…0151 sold at cost, PO-…0169
 * with TDS, …).
 */
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";
import { STATIC_DATA_MODE } from "@/lib/demo-mode";
import type { GstDoc } from "@/lib/gst";
import { loadGstDocs } from "@/lib/gst-data";
import type { BillCopy, PaymentApplied, PaymentMade, PaymentReceived, PoBill, PoLine, PurchaseOrder, ZohoContactLite } from "@/lib/purchase-orders";
import { readLorryLinks, type LorryLinks } from "@/lib/registers";
import type { StockBatchLite } from "@/lib/side-by-side";
import { applyLinkChanges, type LinkChanges } from "@/lib/side-links";

type PoRow = Database["public"]["Tables"]["zoho_purchase_orders"]["Row"];
type BillRow = Database["public"]["Tables"]["zoho_bills_copy"]["Row"];
type PaymentRow = Database["public"]["Tables"]["zoho_customer_payments"]["Row"];
export type PurchaseSyncState = { lastRunAt: string; lastRunBy: string; lastError: string; fullCheckAt: string; copyFrom: string };
export const LORRY_LINKS_KEY = "lorry_invoice_links";

const num = (v: unknown) => (typeof v === "number" ? v : Number(v ?? 0) || 0);
const list = <T,>(v: unknown) => (Array.isArray(v) ? v : []) as unknown as T[];

export function poFromRow(r: PoRow): PurchaseOrder {
  return {
    id: r.zoho_id, number: r.number, date: r.doc_date ?? "", deliveryDate: r.delivery_date ?? "", status: r.status, billedStatus: r.billed_status,
    receivedStatus: r.received_status, vendorId: r.vendor_id, vendorName: r.vendor_name, gstin: r.gstin, gstTreatment: r.gst_treatment,
    sourceOfSupply: r.source_of_supply, destinationOfSupply: r.destination_of_supply, location: r.location_name, reference: r.reference_number,
    paymentTerms: r.payment_terms, paymentTermsLabel: r.payment_terms_label, taxable: num(r.taxable), igst: num(r.igst), cgst: num(r.cgst), sgst: num(r.sgst),
    cess: num(r.cess), tds: num(r.tds_amount), tdsName: r.tds_name, roundOff: num(r.round_off), total: num(r.total), quantity: num(r.quantity),
    description: r.description, lines: list<PoLine>(r.lines), bills: list<PoBill>(r.bills), hasDetail: r.has_detail, createdAt: r.zoho_created_at ?? "",
    modifiedAt: r.zoho_modified_at ?? "", detailModifiedAt: r.detail_modified_at ?? "", goneAt: r.gone_from_zoho_at ?? "",
  };
}
export function billFromRow(r: BillRow): BillCopy {
  return {
    id: r.zoho_id, number: r.number, date: r.doc_date ?? "", dueDate: r.due_date ?? "", status: r.status, vendorId: r.vendor_id, vendorName: r.vendor_name,
    total: num(r.total), balance: num(r.balance), reference: r.reference_number, poIds: r.purchaseorder_ids ?? [], payments: list<PaymentMade>(r.payments),
    hasDetail: r.has_detail, createdAt: r.zoho_created_at ?? "", modifiedAt: r.zoho_modified_at ?? "",
  };
}
export function paymentFromRow(r: PaymentRow): PaymentReceived {
  return {
    id: r.zoho_id, number: r.number, date: r.doc_date ?? "", amount: num(r.amount), unused: num(r.unused_amount), tds: num(r.tds_amount), mode: r.payment_mode,
    reference: r.reference_number, account: r.account_name, customerId: r.customer_id, customerName: r.customer_name, location: r.location_name,
    invoices: r.invoice_numbers ?? [], applied: list<PaymentApplied>(r.applied), hasDetail: r.has_detail, createdAt: r.zoho_created_at ?? "", modifiedAt: r.zoho_modified_at ?? "",
  };
}

async function pages<R>(read: (from: number, to: number) => PromiseLike<{ data: R[] | null; error: { message: string } | null }>, max = 20) {
  const out: R[] = [];
  for (let page = 0; page < max; page += 1) {
    const { data, error } = await read(page * 1000, page * 1000 + 999);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if ((data ?? []).length < 1000) break;
  }
  return out;
}

/** Purchase orders dated in the period (both ends included). */
export async function loadPurchaseOrders(from: string, to: string): Promise<PurchaseOrder[]> {
  if (STATIC_DATA_MODE) return demoPos().filter((p) => p.date >= from && p.date <= to);
  const rows = await pages((a, b) => supabase.from("zoho_purchase_orders").select("*").gte("doc_date", from).lte("doc_date", to)
    .order("doc_date", { ascending: true }).order("zoho_id", { ascending: true }).range(a, b));
  return rows.map(poFromRow);
}

/** Sales invoices and returns dated in the period (the GST copy), with their last payment day. */
export async function loadSalesDocs(from: string, to: string): Promise<GstDoc[]> {
  if (STATIC_DATA_MODE) return demoDocs().filter((d) => d.date >= from && d.date <= to);
  return loadGstDocs(from, to);
}

/** Vendor bills from a day on (a lorry's bill comes on or after its order), with their payments made. */
export async function loadBills(from: string): Promise<BillCopy[]> {
  if (STATIC_DATA_MODE) return demoBills().filter((b) => b.date >= from);
  const rows = await pages((a, b) => supabase.from("zoho_bills_copy").select("*").gte("doc_date", from).is("gone_from_zoho_at", null)
    .order("doc_date", { ascending: true }).order("zoho_id", { ascending: true }).range(a, b));
  return rows.map(billFromRow);
}

/** Payments received from a day on (a lorry's sale is paid on or after its order). */
export async function loadPaymentsReceived(from: string): Promise<PaymentReceived[]> {
  if (STATIC_DATA_MODE) return demoPayments().filter((p) => p.date >= from);
  const rows = await pages((a, b) => supabase.from("zoho_customer_payments").select("*").gte("doc_date", from).is("gone_from_zoho_at", null)
    .order("doc_date", { ascending: true }).order("zoho_id", { ascending: true }).range(a, b));
  return rows.map(paymentFromRow);
}

/** The copied Zoho contacts (mobile number, GSTIN), by Zoho contact id. */
export async function loadContacts(): Promise<Map<string, ZohoContactLite>> {
  if (STATIC_DATA_MODE) return new Map(DEMO_CONTACTS.map((c) => [c.id, c]));
  const rows = await pages((a, b) => supabase.from("zoho_contacts_copy").select("*").range(a, b), 10);
  return new Map(rows.map((c) => [c.contact_id, {
    id: c.contact_id, type: c.contact_type, name: c.name, phone: c.phone, mobile: c.mobile, gstin: c.gstin, gstTreatment: c.gst_treatment,
    paymentTerms: c.payment_terms, paymentTermsLabel: c.payment_terms_label, modifiedAt: c.zoho_modified_at ?? "",
  }]));
}

export async function loadPurchaseState(): Promise<PurchaseSyncState | null> {
  if (STATIC_DATA_MODE) return demoState;
  const { data, error } = await supabase.from("zoho_purchase_sync_state").select("*").eq("id", true).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  return { lastRunAt: data.last_run_at ?? "", lastRunBy: data.last_run_by, lastError: data.last_error, fullCheckAt: data.full_check_at ?? "", copyFrom: data.copy_from ?? "" };
}

const LOCAL_LINKS = "gb-lorry-links";
export async function loadLorryLinks(): Promise<LorryLinks> {
  if (STATIC_DATA_MODE) {
    try { return readLorryLinks(JSON.parse(localStorage.getItem(LOCAL_LINKS) ?? "{}")); } catch { return {}; }
  }
  const { data } = await supabase.from("settings").select("value").eq("key", LORRY_LINKS_KEY).maybeSingle();
  return readLorryLinks(data?.value);
}

/** Links a lorry to its sale invoices by hand (null = back to finding it by number). Read first: another admin may have linked one meanwhile. */
export async function saveLorryLink(poNumber: string, invoices: string[] | null): Promise<LorryLinks> {
  const links = { ...(await loadLorryLinks()) };
  if (invoices === null) delete links[poNumber];
  else links[poNumber] = [...new Set(invoices.map((n) => n.trim().toUpperCase()).filter(Boolean))];
  if (STATIC_DATA_MODE) {
    localStorage.setItem(LOCAL_LINKS, JSON.stringify(links));
    return links;
  }
  const { error } = await supabase.from("settings").upsert(
    { key: LORRY_LINKS_KEY, value: links as never, is_public: false, updated_at: new Date().toISOString() }, { onConflict: "key" });
  if (error) throw new Error(error.message);
  return links;
}

/** Several links at once (Sales & purchase side by side): read first, so another admin's link made meanwhile is kept. */
export async function saveLorryLinks(changes: LinkChanges): Promise<LorryLinks> {
  const links = applyLinkChanges(await loadLorryLinks(), changes);
  if (STATIC_DATA_MODE) {
    localStorage.setItem(LOCAL_LINKS, JSON.stringify(links));
    return links;
  }
  const { error } = await supabase.from("settings").upsert(
    { key: LORRY_LINKS_KEY, value: links as never, is_public: false, updated_at: new Date().toISOString() }, { onConflict: "key" });
  if (error) throw new Error(error.message);
  return links;
}

/** The purchase lines on the Batches page (each bill's first line code is its stock number). */
export async function loadStockBatches(): Promise<StockBatchLite[]> {
  if (STATIC_DATA_MODE) return demoBatches();
  const { data, error } = await supabase.from("batches").select("batch_code, zoho_bill_id, zoho_po_id, parent_batch_id").is("parent_batch_id", null).limit(5000);
  if (error) throw new Error(error.message);
  return (data ?? []).map((b) => ({ code: b.batch_code ?? "", billId: b.zoho_bill_id ?? "", poId: b.zoho_po_id ?? "", parentId: b.parent_batch_id ?? "" }));
}

type Counts = { listed?: number; changed?: number; read?: number; pending?: number };
export type PurchaseSyncResult = {
  purchases?: Counts & { failed?: number; gone?: number; contacts?: number; errors?: string[]; skipped?: string; bills?: Counts; payments?: Counts };
  sales?: { changed?: number; read?: number; pending?: number; errors?: string[]; skipped?: string } | null;
};

/** The message after Sync with Zoho on the purchase and lorry pages. */
export function purchaseSyncMessage(r: PurchaseSyncResult) {
  const p = r.purchases ?? {};
  if (p.skipped) return { ok: true, text: p.skipped };
  if (p.errors?.length) return { ok: false, text: `Zoho: ${p.errors[0]}` };
  const pending = (p.pending ?? 0) + (p.bills?.pending ?? 0) + (p.payments?.pending ?? 0);
  return {
    ok: true,
    text: `Synced with Zoho: ${p.changed ?? 0} purchase orders, ${p.bills?.changed ?? 0} bills, ${p.payments?.changed ?? 0} payments received and ${r.sales?.changed ?? 0} invoices new or changed${pending ? `; ${pending} still to read (press again)` : ""}`,
  };
}

/** Admin › Sync with Zoho: purchase orders, bills, payments received (and the contacts they name), then the sales invoices. */
export async function syncPurchasesNow(full: boolean, onOpen = false): Promise<PurchaseSyncResult> {
  if (STATIC_DATA_MODE) {
    demoState.lastRunAt = new Date().toISOString();
    demoState.lastRunBy = "Office Admin";
    return { purchases: { listed: LORRIES.length, changed: 0, read: 0, failed: 0, gone: 0, pending: 0, contacts: 0, bills: { changed: 0 }, payments: { changed: 0 } }, sales: { changed: 0, read: 0 } };
  }
  const { syncZohoPurchases } = await import("@/lib/zoho-commerce.functions");
  return (await syncZohoPurchases({ data: { full, onOpen } })) as PurchaseSyncResult;
}

// ---------------------------------------------------------------- static demo copy (the office's lorry book, moved to this month)

const istNow = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const demoState: PurchaseSyncState = { lastRunAt: `${istNow()}T07:00:00.000Z`, lastRunBy: "Automatic (every 30 minutes)", lastError: "", fullCheckAt: `${istNow()}T07:00:00.000Z`, copyFrom: "2025-04-01" };
const DEMO_CONTACTS: ZohoContactLite[] = [
  { id: "v-sandeep", type: "vendor", name: "SANDEEP TRADERS", phone: "", mobile: "90000 00001", gstin: "29AAAFS0001A1Z5", gstTreatment: "business_gst", paymentTerms: 5, paymentTermsLabel: "Net 5", modifiedAt: "" },
  { id: "v-jayesh", type: "vendor", name: "JAYESH TRADERS", phone: "90000 00002", mobile: "", gstin: "29AACFJ3252H1ZF", gstTreatment: "business_gst", paymentTerms: 0, paymentTermsLabel: "Due on Receipt", modifiedAt: "" },
  { id: "c-vrishabh", type: "customer", name: "VRISHABH TRADERS", phone: "", mobile: "90000 00003", gstin: "29ACTPH5761Q1ZI", gstTreatment: "business_gst", paymentTerms: 5, paymentTermsLabel: "Net 5", modifiedAt: "" },
];

/** Day `n` of this month (days kept ≤ 28 so every month has them). */
const demoDay = (n: number) => `${istNow().slice(0, 7)}-${String(n).padStart(2, "0")}`;
const seqNo = (day: string, seq: number, width = 4) => `${day.slice(8, 10)}${day.slice(5, 7)}${day.slice(2, 4)}${String(seq).padStart(width, "0")}`;
type DemoLorry = { seq: number; day: number; vendorId: string; vendor: string; qty: number; rate: number; tds: number; paidDay: number; mode: string; location?: string };
const LORRIES: DemoLorry[] = [
  { seq: 148, day: 2, vendorId: "v-sandeep", vendor: "SANDEEP TRADERS", qty: 350, rate: 5135, tds: 0, paidDay: 2, mode: "Bank Transfer" },
  { seq: 151, day: 11, vendorId: "v-jayesh", vendor: "JAYESH TRADERS", qty: 370, rate: 4995, tds: 0, paidDay: 11, mode: "Cash" },
  { seq: 162, day: 23, vendorId: "v-jayesh", vendor: "JAYESH TRADERS", qty: 350, rate: 4895, tds: 1713.25, paidDay: 23, mode: "Bank Transfer" },
  { seq: 169, day: 9, vendorId: "v-jayesh", vendor: "JAYESH TRADERS", qty: 150, rate: 5045, tds: 756.75, paidDay: 9, mode: "Bank Transfer", location: "Belgaum Eranna" },
  { seq: 170, day: 25, vendorId: "v-sandeep", vendor: "SANDEEP TRADERS", qty: 200, rate: 5023, tds: 1004.6, paidDay: 25, mode: "Bank Transfer" },
];
const half = (taxable: number) => Math.round(taxable * 0.025 * 100) / 100;
const poTotal = (l: DemoLorry) => { const taxable = l.qty * l.rate; return Math.round(taxable + 2 * half(taxable) - l.tds); };
const demoPos = (): PurchaseOrder[] => LORRIES.map((l) => {
  const date = demoDay(l.day);
  const taxable = l.qty * l.rate;
  const exact = taxable + 2 * half(taxable) - l.tds;
  const total = poTotal(l);
  return {
    id: `po-${l.seq}`, number: `PO-${seqNo(date, l.seq)}`, date, deliveryDate: "", status: "billed", billedStatus: "billed", receivedStatus: "received", vendorId: l.vendorId,
    vendorName: l.vendor, gstin: DEMO_CONTACTS.find((c) => c.id === l.vendorId)?.gstin ?? "", gstTreatment: "business_gst", sourceOfSupply: "KA", destinationOfSupply: "KA",
    location: l.location ?? "Head Office", reference: "", paymentTerms: 5, paymentTermsLabel: "Net 5", taxable, igst: 0, cgst: half(taxable), sgst: half(taxable), cess: 0,
    tds: l.tds, tdsName: l.tds ? "0.1% on Purchases Above 10CR Turnover" : "", roundOff: Math.round((total - exact) * 100) / 100, total, quantity: l.qty, description: "Sugar",
    lines: [{ name: "Sugar", hsn: "17011490", qty: l.qty, unit: "qtl", rate: l.rate, taxable, tax: 2 * half(taxable) }],
    bills: [{ id: `b-${l.seq}`, number: `JT/26-27/${2000 + l.seq}`, status: "paid", date, dueDate: date, total, balance: 0 }],
    hasDetail: true, createdAt: `${date}T10:15:00+0530`, modifiedAt: `${date}T10:15:00+0530`, detailModifiedAt: `${date}T10:15:00+0530`, goneAt: "",
  };
});
/** Lorry 148's bill went into the godown: its line is on the Batches page, so the lorry has a stock number. */
const demoBatches = (): StockBatchLite[] => [{ code: `HO-${seqNo(demoDay(2), 1, 2).slice(0, 6)}-01`, billId: "b-148", poId: "", parentId: "" }];
const demoBills = (): BillCopy[] => LORRIES.map((l, i) => {
  const date = demoDay(l.day);
  const total = poTotal(l);
  return {
    id: `b-${l.seq}`, number: `JT/26-27/${2000 + l.seq}`, date, dueDate: date, status: "paid", vendorId: l.vendorId, vendorName: l.vendor, total, balance: 0, reference: "",
    poIds: [`po-${l.seq}`], hasDetail: true, createdAt: `${date}T11:00:00+0530`, modifiedAt: `${date}T11:00:00+0530`,
    payments: [{ id: `pm-${l.seq}`, number: `PM-${210 + i}`, date: demoDay(l.paidDay), amount: total, mode: l.mode, reference: l.mode === "Cash" ? "" : `SBINR5${seqNo(date, l.seq)}`, account: "SBI BGM - 46818" }],
  };
});
/** Sale invoice: [seq, day, due day, sale total, taxable, paid day or null, customer TDS, location]. */
const SALES: [number, number, number, number, number, number | null, number, string][] = [
  [148, 3, 7, 1891890, 1801800, 11, 0, "Head Office"],
  [151, 11, 16, 1940558, 1848150, 16, 1940, "Head Office"],
  [162, 23, 28, 1803690, 1717800, 27, 1717.8, "Head Office"],
  [169, 9, 14, 795376, 757500, null, 0, "Belgaum Eranna"],
];
const demoDocs = (): GstDoc[] => SALES.map(([seq, day, dueDay, total, taxable, paidDay, tds, location]) => {
  const date = demoDay(day);
  const gst = Math.round((total - taxable) * 100) / 100;
  return {
    id: `inv-${seq}`, kind: "invoice", number: `INV-${seqNo(date, seq)}`, date, dueDate: demoDay(dueDay), status: paidDay ? "paid" : "sent", customerId: "c-vrishabh",
    customerName: "VRISHABH TRADERS", phone: "", gstin: "29ACTPH5761Q1ZI", gstTreatment: "business_gst", placeOfSupply: "KA", taxSpecification: "intra", location,
    reference: `SO-${seqNo(date, seq, 5)}`, salesOrder: `SO-${seqNo(date, seq, 5)}`, againstInvoice: "", taxable, igst: 0, cgst: gst / 2, sgst: gst / 2, cess: 0, roundOff: 0,
    total, balance: paidDay ? 0 : total, vehicle: "KA22AB2275", ewayBill: "", irnStatus: "pushed", description: "Sugar", lines: [], hasDetail: true,
    modifiedAt: `${date}T22:52:51+0530`, detailModifiedAt: `${date}T22:52:51+0530`, goneAt: "", lastPaymentDate: paidDay ? demoDay(paidDay) : "", tdsWithheld: tds,
    createdAt: `${date}T22:52:51+0530`,
  };
});
/** Payments received: lorry 151 in two bank credits (₹19,02,654 + ₹35,964) with ₹1,940 TDS kept back, as on the office's page. */
const demoPayments = (): PaymentReceived[] => {
  const out: PaymentReceived[] = [];
  let n = 250;
  for (const [seq, day, , total, , paidDay, tds] of SALES) {
    if (!paidDay) continue;
    const invoice = `INV-${seqNo(demoDay(day), seq)}`;
    const parts = seq === 151 ? [1902654, 35964] : [Math.round((total - tds) * 100) / 100];
    parts.forEach((amount, i) => {
      n += 1;
      const partTds = i === parts.length - 1 ? tds : 0;
      out.push({
        id: `pr-${n}`, number: `PR-${n}`, date: demoDay(paidDay), amount, unused: 0, tds: partTds, mode: "Bank Transfer", reference: `INDBR2${seqNo(demoDay(paidDay), n)}`,
        account: "SBI BGM - 46818", customerId: "c-vrishabh", customerName: "VRISHABH TRADERS", location: "Head Office", invoices: [invoice],
        applied: [{ invoice, amount, tds: partTds }], hasDetail: true, createdAt: `${demoDay(paidDay)}T16:50:58+0530`, modifiedAt: `${demoDay(paidDay)}T16:50:58+0530`,
      });
    });
  }
  return out;
};
