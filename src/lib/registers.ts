/*
 * Sales register, purchase register and the lorry (PO) profit report (client, 14 Dec 2026, with the office's
 * hand-kept sheets):
 *   - Sales: "Date, Customer Name, Mob No, Inv No, GST No & GST Treatment, Order amount without GST, Order amount total
 *     with GST, location"; Purchase: the same with the purchase order number.
 *   - The November lorry sheet: PO, date, time (credit) days, end, count, purchase, sales, profit, running profit,
 *     days late, "T.O.T" for a lorry sold at cost, and "total lorry 18 − (7) = 11 lorry".
 *   - On the PO-0912260169 page: purchase = paid to the vendor + the TDS withheld (₹7,93,831 + ₹756.75 =
 *     ₹7,94,587.75); profit = the sale invoice − that (₹7,95,376 − ₹7,94,587.75 = ₹788.25); start date = the PO date,
 *     due date = start + the credit days, end date = the day the customer paid.
 * A lorry's sale invoice is found by its number: PO-0311260148's sale is INV-…0148 (the office numbers them so),
 * else the sales order SO-…00148; an admin can link another invoice by hand. Pure, so the node tests load it.
 */
import { countsForGst, paymentStatus, type GstDoc } from "./gst.ts";
import { addDays, daysBetween, isDay, istStamp } from "./period-buckets.ts";
import {
  contactNumber, countsAsPurchase, poGst, poWithGst, round2, type BillCopy, type PaymentMade, type PaymentReceived, type PurchaseOrder, type ZohoContactLite,
} from "./purchase-orders.ts";

export type ContactBook = ReadonlyMap<string, ZohoContactLite>;

export const GST_TREATMENTS: Record<string, string> = {
  business_gst: "Registered business – regular",
  business_registered_regular: "Registered business – regular",
  business_registered_composition: "Registered business – composition",
  business_none: "Unregistered business",
  consumer: "Consumer",
  overseas: "Overseas",
  business_sez: "Special economic zone",
  sez_developer: "SEZ developer",
  deemed_export: "Deemed export",
  tax_deductor: "Tax deductor",
  tax_collector: "Tax collector",
  input_service_distributor: "Input service distributor",
  non_gst_supply: "Non-GST supply",
  out_of_scope: "Out of scope",
};
export const gstTreatmentText = (code: string) => GST_TREATMENTS[code] ?? (code ? code.replace(/_/g, " ") : "");

const sum = (values: (number | null | undefined)[]) => round2(values.reduce<number>((a, v) => a + (typeof v === "number" && Number.isFinite(v) ? v : 0), 0));
const has = (text: string, q: string) => text.toLowerCase().includes(q);

// ---------------------------------------------------------------- sales register

export type SalesRow = {
  id: string;
  kind: "invoice" | "credit_note";
  date: string;
  number: string;
  customerId: string;
  customer: string;
  mobile: string;
  gstin: string;
  gstTreatment: string;
  /** Before GST; null while Zoho's full invoice is not read yet. Returns are negative. */
  withoutGst: number | null;
  gst: number | null;
  withGst: number;
  location: string;
  status: string;
  balance: number;
  dueDate: string;
  paidOn: string;
  salesOrder: string;
  /** TDS the customer kept back (paid = with GST − this). */
  tds: number;
  /** Made in Zoho, India time ("2026-11-11 22:52"). */
  createdAt: string;
  readFully: boolean;
};
export type SalesFilter = { from: string; to: string; location?: string; search?: string; show?: "all" | "invoices" | "returns" | undefined; status?: string };

export function salesRows(docs: readonly GstDoc[], contacts: ContactBook, filter: SalesFilter, today: string, payments: readonly PaymentReceived[] = []): SalesRow[] {
  const q = (filter.search ?? "").trim().toLowerCase();
  // The TDS a customer kept back is on the invoice once it is read in full; until then, on the payments received.
  const keptBack = new Map<string, number>();
  for (const [invoice, receipts] of receiptsByInvoice(payments)) keptBack.set(invoice, sum(receipts.map((r) => r.tds)));
  return docs
    .filter((d) => countsForGst(d) && d.date >= filter.from && d.date <= filter.to)
    .filter((d) => !filter.location || d.location === filter.location)
    .filter((d) => filter.show !== "invoices" || d.kind === "invoice")
    .filter((d) => filter.show !== "returns" || d.kind === "credit_note")
    .map((d): SalesRow => {
      const c = contacts.get(d.customerId);
      const sign = d.kind === "credit_note" ? -1 : 1;
      const gst = round2(d.igst + d.cgst + d.sgst + d.cess);
      return {
        id: d.id, kind: d.kind, date: d.date, number: d.number, customerId: d.customerId, customer: d.customerName,
        mobile: d.phone || contactNumber(c), gstin: d.gstin || c?.gstin || "", gstTreatment: gstTreatmentText(d.gstTreatment || c?.gstTreatment || ""),
        withoutGst: d.hasDetail ? round2(sign * d.taxable) : null, gst: d.hasDetail ? round2(sign * gst) : null, withGst: round2(sign * d.total),
        location: d.location, status: d.kind === "credit_note" ? "Sales return" : paymentStatus(d, today), balance: d.balance,
        dueDate: d.dueDate, paidOn: d.kind === "invoice" && d.balance <= 0.004 ? d.lastPaymentDate ?? "" : "", salesOrder: d.salesOrder || (/^SO-/i.test(d.reference) ? d.reference : ""),
        tds: d.kind === "invoice" ? d.tdsWithheld || keptBack.get(d.number.toUpperCase()) || 0 : 0, createdAt: istStamp(d.createdAt), readFully: d.hasDetail,
      };
    })
    .filter((r) => !filter.status || r.status === filter.status)
    .filter((r) => !q || [r.number, r.customer, r.mobile, r.gstin, r.location, r.salesOrder].some((t) => has(t, q)))
    .sort((a, b) => a.date.localeCompare(b.date) || a.number.localeCompare(b.number, "en", { numeric: true }));
}

export function salesTotals(rows: readonly SalesRow[]) {
  return {
    invoices: rows.filter((r) => r.kind === "invoice").length,
    returns: rows.filter((r) => r.kind === "credit_note").length,
    withoutGst: sum(rows.map((r) => r.withoutGst)),
    gst: sum(rows.map((r) => r.gst)),
    withGst: sum(rows.map((r) => r.withGst)),
    balance: sum(rows.filter((r) => r.kind === "invoice").map((r) => r.balance)),
    tds: sum(rows.map((r) => r.tds)),
    unread: rows.filter((r) => !r.readFully).length,
  };
}

export const SALES_HEADERS = ["Date", "Created (IST)", "Customer name", "Mobile", "Invoice no.", "Sales order", "GSTIN", "GST treatment", "Amount without GST",
  "GST", "Total with GST", "TDS by customer", "Location", "Status", "Balance due", "Due date", "Paid on"];
export const salesCells = (r: SalesRow) => [r.date, r.createdAt, r.customer, r.mobile, r.number, r.salesOrder, r.gstin, r.gstTreatment, r.withoutGst,
  r.gst, r.withGst, r.tds || null, r.location, r.status, r.kind === "invoice" ? r.balance : null, r.dueDate, r.paidOn];

// ---------------------------------------------------------------- purchase register

export type PurchaseRow = {
  id: string;
  date: string;
  number: string;
  vendorId: string;
  vendor: string;
  mobile: string;
  gstin: string;
  gstTreatment: string;
  withoutGst: number | null;
  gst: number | null;
  tds: number | null;
  /** With GST, before the TDS (paid + TDS): what the order is worth. */
  withGst: number | null;
  /** Zoho's total: paid to the vendor. */
  paid: number;
  location: string;
  status: string;
  bills: string;
  billTotal: number | null;
  billStatus: string;
  quantity: number;
  items: string;
  createdAt: string;
  /** Payments made against the order's bills (Zoho: Payments Made). */
  payments: (PaymentMade & { bill: string })[];
  readFully: boolean;
};
export type PurchaseFilter = { from: string; to: string; location?: string; search?: string };

const titleCase = (text: string) => text.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
export function poStatusText(po: Pick<PurchaseOrder, "status" | "billedStatus" | "receivedStatus">) {
  const parts = [titleCase(po.status)];
  if (po.receivedStatus && !/^(billed|closed)$/.test(po.status)) parts.push(titleCase(po.receivedStatus));
  return parts.filter(Boolean).join(" · ");
}
function billStatusText(bills: PurchaseOrder["bills"]) {
  if (!bills.length) return "No bill";
  if (bills.every((b) => b.status === "paid" || b.balance <= 0.004)) return "Paid";
  if (bills.some((b) => b.balance > 0 && b.balance < b.total)) return "Partly paid";
  return bills.some((b) => b.status === "overdue") ? "Overdue" : "Unpaid";
}

/** The bills of each purchase order (by the order's own bill list and the bill's purchase orders). */
export function billsByOrder(pos: readonly PurchaseOrder[], bills: readonly BillCopy[]) {
  const byId = new Map(bills.map((b) => [b.id, b]));
  const out = new Map<string, BillCopy[]>();
  for (const p of pos) {
    const mine = new Map<string, BillCopy>();
    for (const b of p.bills) { const copy = byId.get(b.id); if (copy) mine.set(copy.id, copy); }
    out.set(p.id, [...mine.values()]);
  }
  for (const b of bills) for (const id of b.poIds) {
    const list = out.get(id);
    if (list && !list.some((x) => x.id === b.id)) list.push(b);
  }
  return out;
}
const paymentsOf = (bills: readonly BillCopy[]) => bills.filter((b) => b.status !== "void")
  .flatMap((b) => b.payments.map((p) => ({ ...p, bill: b.number })))
  .sort((a, b) => a.date.localeCompare(b.date) || a.number.localeCompare(b.number, "en", { numeric: true }));
/** "PM-216 · 11/11/2026 · ₹19,40,558.00 · Cash" for a file cell. */
export const paymentText = (p: { number: string; date: string; amount: number; mode: string; reference: string; tds?: number }) =>
  [p.number, p.date ? `${p.date.slice(8, 10)}/${p.date.slice(5, 7)}/${p.date.slice(0, 4)}` : "", `₹${p.amount.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
    p.mode, p.reference ? `Ref ${p.reference}` : "", p.tds ? `TDS ₹${p.tds.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : ""].filter(Boolean).join(" · ");

export function purchaseRows(pos: readonly PurchaseOrder[], contacts: ContactBook, filter: PurchaseFilter, billCopies: readonly BillCopy[] = []): PurchaseRow[] {
  const q = (filter.search ?? "").trim().toLowerCase();
  const billsOf = billsByOrder(pos, billCopies);
  return pos
    .filter((p) => countsAsPurchase(p) && p.date >= filter.from && p.date <= filter.to)
    .filter((p) => !filter.location || p.location === filter.location)
    .map((p): PurchaseRow => {
      const c = contacts.get(p.vendorId);
      const bills = p.bills.filter((b) => b.status !== "void");
      return {
        id: p.id, date: p.date, number: p.number, vendorId: p.vendorId, vendor: p.vendorName, mobile: contactNumber(c),
        gstin: p.gstin || c?.gstin || "", gstTreatment: gstTreatmentText(p.gstTreatment || c?.gstTreatment || ""),
        withoutGst: p.hasDetail ? p.taxable : null, gst: p.hasDetail ? poGst(p) : null, tds: p.hasDetail ? p.tds : null,
        withGst: p.hasDetail ? poWithGst(p) : null, paid: p.total, location: p.location, status: poStatusText(p),
        bills: bills.map((b) => b.number).join(", "), billTotal: bills.length ? sum(bills.map((b) => b.total)) : null, billStatus: p.hasDetail ? billStatusText(bills) : "",
        quantity: p.quantity, items: p.description, createdAt: istStamp(p.createdAt), payments: paymentsOf(billsOf.get(p.id) ?? []), readFully: p.hasDetail,
      };
    })
    .filter((r) => !q || [r.number, r.vendor, r.mobile, r.gstin, r.location, r.bills, r.items, ...r.payments.map((x) => `${x.number} ${x.reference}`)].some((t) => has(t, q)))
    .sort((a, b) => a.date.localeCompare(b.date) || a.number.localeCompare(b.number, "en", { numeric: true }));
}

export function purchaseTotals(rows: readonly PurchaseRow[]) {
  return {
    orders: rows.length,
    withoutGst: sum(rows.map((r) => r.withoutGst)),
    gst: sum(rows.map((r) => r.gst)),
    tds: sum(rows.map((r) => r.tds)),
    withGst: sum(rows.map((r) => r.withGst ?? r.paid)),
    paid: sum(rows.map((r) => r.paid)),
    quantity: sum(rows.map((r) => r.quantity)),
    unread: rows.filter((r) => !r.readFully).length,
  };
}

export const PURCHASE_HEADERS = ["Date", "Created (IST)", "Vendor name", "Mobile", "Purchase order no.", "GSTIN", "GST treatment", "Amount without GST", "GST",
  "Total with GST", "TDS withheld", "Paid to vendor (after TDS)", "Location", "Status", "Bill no.", "Bill total", "Bill status", "Paid on",
  "Payments made", "Quantity", "Items"];
export const purchaseCells = (r: PurchaseRow) => [r.date, r.createdAt, r.vendor, r.mobile, r.number, r.gstin, r.gstTreatment, r.withoutGst, r.gst,
  r.withGst, r.tds, r.paid, r.location, r.status, r.bills, r.billTotal, r.billStatus, r.payments.map((p) => p.date).filter(Boolean).sort().pop() ?? "",
  r.payments.map(paymentText).join("; "), r.quantity, r.items];

// ---------------------------------------------------------------- lorry (PO) profit

/** "PO-0211260148" -> { prefix "PO-", seq 148 }: the number's own running count (after the DDMMYY date when there is one). */
export function docSeq(number: string): { prefix: string; seq: number } | null {
  const m = /^(.*?)(\d+)$/.exec(number.trim());
  if (!m) return null;
  const digits = m[2]!;
  const seq = Number(digits.length >= 10 ? digits.slice(6) : digits);
  return Number.isFinite(seq) ? { prefix: m[1]!.toUpperCase(), seq } : null;
}
/** The purchase order's series ("PO-", "CLK-PO-"). */
export const poSeries = (number: string) => docSeq(number)?.prefix ?? "";

export type LorryInvoice = {
  id: string; number: string; date: string; dueDate: string; customer: string; customerId: string; total: number; taxable: number; balance: number;
  status: string; paidOn: string; salesOrder: string; tds: number; createdAt: string;
};
/** Money received for a lorry's invoice (Zoho: Payments Received): the part applied to it and the TDS kept back. */
export type LorryReceipt = { number: string; date: string; amount: number; tds: number; mode: string; reference: string; account: string; invoice: string; createdAt: string };
export type LorryLink = "number" | "sales order" | "by hand" | "none";
export type LorryRow = {
  poId: string;
  poNumber: string;
  /** The stock no. from the Batches page (CLK-121226-01 …); blank when the lorry has no batch. */
  stockNo: string;
  seq: string;
  start: string;
  /** The purchase order was made in Zoho at (India time). */
  poCreatedAt: string;
  vendor: string;
  location: string;
  quantity: number;
  items: string;
  rate: number | null;
  /** Paid to the vendor + the TDS withheld (with GST). */
  purchase: number;
  purchaseWithoutGst: number | null;
  tds: number;
  paidToVendor: number;
  /** Payments made against the order's bills (PM-216 …) and the vendor's bills. */
  paymentsMade: (PaymentMade & { bill: string })[];
  bills: string;
  paidToVendorOn: string;
  vendorBalance: number | null;
  invoices: LorryInvoice[];
  returns: number;
  customer: string;
  /** Sale invoices with GST, less any sales return against them; null when no sale invoice is linked yet. */
  sales: number | null;
  salesWithoutGst: number | null;
  /** Money in for the sale invoices and the TDS the customer kept back (received + TDS = the invoice once paid). */
  receipts: LorryReceipt[];
  received: number;
  customerTds: number;
  profit: number | null;
  profitWithoutGst: number | null;
  running: number | null;
  creditDays: number | null;
  due: string;
  /** The day the customer finished paying (blank while money is still due). */
  end: string;
  /** End − start; while unpaid, today − start. */
  daysTaken: number | null;
  daysLate: number | null;
  /** Profit ÷ credit days (the client's note: ₹4,777 over 5 days = ₹955.40 a day); null when either is not known. */
  profitPerDay: number | null;
  /** Profit a day × days late: what the money could still have earned in the late days (₹955.40 × 4 = ₹3,821.60). */
  delayCost: number | null;
  open: boolean;
  /** Sold at cost (profit 0): the office marks these "T.O.T" (rotation). */
  tot: boolean;
  /** "Rotation (T.O.T)", "Profit", "Loss", "Money due", "No sale invoice". */
  result: string;
  link: LorryLink;
  note: string;
  readFully: boolean;
};
export type LorryFilter = { from: string; to: string; series?: string; location?: string; search?: string };
/** Admin links by hand: purchase order number -> sale invoice numbers (an empty list = no sale for this order). */
export type LorryLinks = Record<string, string[]>;
/** The money copies the ledger adds: vendor bills (payments made) and payments received. */
export type LorryMoney = { bills?: readonly BillCopy[]; payments?: readonly PaymentReceived[]; stock?: ReadonlyMap<string, string> };

/**
 * The cost of a late payment (client's note, 14 Dec 2026, on PO-0211260148): "5 days given credit time, profit in this
 * PO is 4777, so 4777/5 = 955.4/day, late by 4 days, so 955.4 × 4 days = 3821.6" — the profit the same money could
 * still have made in the late days. A lorry with no profit (T.O.T or a loss) costs nothing a day; with no credit days
 * (due the day it started) or no sale yet it cannot be worked out.
 */
export function delayCost(profit: number | null, creditDays: number | null, daysLate: number | null) {
  if (profit === null || creditDays === null || creditDays <= 0) return { perDay: null, cost: null };
  const earns = profit > 0 ? profit : 0;
  return { perDay: round2(earns / creditDays), cost: daysLate === null ? null : round2((earns * daysLate) / creditDays) };
}

/** Where a search finds a lorry: each field that holds the words, with its name (for the search's list). */
export function lorryMatches(r: LorryRow, search: string): { field: string; text: string }[] {
  const q = search.trim().toLowerCase();
  if (!q) return [];
  const fields: [string, string][] = [
    ["Stock no.", r.stockNo], ["PO", r.poNumber], ...r.invoices.map((i): [string, string] => ["Invoice", i.number]),
    ...r.invoices.filter((i) => i.salesOrder).map((i): [string, string] => ["Sales order", i.salesOrder]),
    ["Vendor", r.vendor], ["Customer", r.customer], ["Product", r.items], ["Location", r.location], ["Vendor bill", r.bills],
    ...r.paymentsMade.map((x): [string, string] => ["Payment made", `${x.number} ${x.reference}`.trim()]),
    ...r.receipts.map((x): [string, string] => ["Payment received", `${x.number} ${x.reference}`.trim()]),
  ];
  return fields.filter(([, text]) => text && has(text, q)).map(([field, text]) => ({ field, text }));
}

export function readLorryLinks(value: unknown): LorryLinks {
  const out: LorryLinks = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return out;
  for (const [po, list] of Object.entries(value as Record<string, unknown>)) {
    if (!Array.isArray(list)) continue;
    out[po.slice(0, 60)] = [...new Set(list.filter((n): n is string => typeof n === "string" && n.trim() !== "").map((n) => n.trim().slice(0, 60)))].slice(0, 20);
  }
  return out;
}

/** Receipts per invoice number (upper case) from the payments received copy. */
/** Money received per invoice number (upper case): the part applied to it and the TDS kept back. */
export function receiptsByInvoice(payments: readonly PaymentReceived[]) {
  const out = new Map<string, LorryReceipt[]>();
  for (const p of payments) for (const a of p.applied) {
    const key = a.invoice.toUpperCase();
    out.set(key, [...(out.get(key) ?? []), {
      number: p.number, date: p.date, amount: a.amount, tds: a.tds, mode: p.mode, reference: p.reference, account: p.account, invoice: a.invoice, createdAt: istStamp(p.createdAt),
    }]);
  }
  return out;
}

export function lorryReport(pos: readonly PurchaseOrder[], docs: readonly GstDoc[], links: LorryLinks, filter: LorryFilter, today: string, money: LorryMoney = {}) {
  const invoices = docs.filter((d) => d.kind === "invoice" && countsForGst(d));
  const byNumber = new Map(invoices.map((d) => [d.number.toUpperCase(), d]));
  const returnsAgainst = new Map<string, GstDoc[]>();
  for (const d of docs) {
    if (d.kind !== "credit_note" || !countsForGst(d) || !d.againstInvoice) continue;
    for (const n of d.againstInvoice.split(",").map((x) => x.trim().toUpperCase()).filter(Boolean)) returnsAgainst.set(n, [...(returnsAgainst.get(n) ?? []), d]);
  }
  const index = (key: (d: GstDoc) => string[]) => {
    const map = new Map<string, GstDoc[]>();
    for (const d of invoices) for (const k of key(d)) map.set(k, [...(map.get(k) ?? []), d]);
    return map;
  };
  const byInvSeq = index((d) => { const s = docSeq(d.number); return s ? [`${s.prefix}|${s.seq}`] : []; });
  const bySoSeq = index((d) => [d.salesOrder, d.reference].map((n) => docSeq(n)).filter((s): s is { prefix: string; seq: number } => !!s).map((s) => `${s.prefix}|${s.seq}`));
  const handLinked = new Set(Object.values(links).flat().map((n) => n.toUpperCase()));
  const used = new Set<string>(handLinked);
  const nearest = (list: GstDoc[] | undefined, start: string) => (list ?? [])
    .filter((d) => !used.has(d.number.toUpperCase()) && isDay(d.date) && daysBetween(start, d.date) >= -7 && daysBetween(start, d.date) <= 60)
    .sort((a, b) => Math.abs(daysBetween(start, a.date)) - Math.abs(daysBetween(start, b.date)))[0];
  const billsOf = billsByOrder(pos, money.bills ?? []);
  const receiptsOf = receiptsByInvoice((money.payments ?? []));

  const q = (filter.search ?? "").trim().toLowerCase();
  const orders = pos
    .filter((p) => countsAsPurchase(p) && p.date >= filter.from && p.date <= filter.to)
    .filter((p) => !filter.series || poSeries(p.number) === filter.series)
    .filter((p) => !filter.location || p.location === filter.location)
    .sort((a, b) => a.date.localeCompare(b.date) || a.number.localeCompare(b.number, "en", { numeric: true }));

  const rows: LorryRow[] = [];
  let running = 0;
  for (const p of orders) {
    const seq = docSeq(p.number);
    let linked: GstDoc[] = [];
    let link: LorryLink = "none";
    let note = "";
    const byHand = links[p.number];
    if (byHand) {
      linked = byHand.map((n) => byNumber.get(n.toUpperCase())).filter((d): d is GstDoc => !!d);
      link = "by hand";
      if (!byHand.length) note = "Marked by hand: no sale invoice";
      else if (linked.length < byHand.length) note = `Invoice ${byHand.filter((n) => !byNumber.has(n.toUpperCase())).join(", ")} not found in Zoho`;
    } else if (seq) {
      const inv = nearest(byInvSeq.get(`${seq.prefix.replace(/PO(-?)$/i, "INV$1")}|${seq.seq}`), p.date);
      const so = inv ? undefined : nearest(bySoSeq.get(`${seq.prefix.replace(/PO(-?)$/i, "SO$1")}|${seq.seq}`), p.date);
      const found = inv ?? so;
      if (found) { linked = [found]; link = inv ? "number" : "sales order"; used.add(found.number.toUpperCase()); }
    }
    const receipts = linked.flatMap((d) => receiptsOf.get(d.number.toUpperCase()) ?? [])
      .sort((a, b) => a.date.localeCompare(b.date) || a.number.localeCompare(b.number, "en", { numeric: true }));
    const lorryInvoices: LorryInvoice[] = linked.map((d) => {
      const mine = receipts.filter((r) => r.invoice.toUpperCase() === d.number.toUpperCase());
      const lastReceipt = mine.map((r) => r.date).filter(isDay).sort().pop() ?? "";
      return {
        id: d.id, number: d.number, date: d.date, dueDate: d.dueDate, customer: d.customerName, customerId: d.customerId, total: d.total, taxable: d.taxable,
        balance: d.balance, status: paymentStatus(d, today), paidOn: d.balance <= 0.004 ? (d.lastPaymentDate || lastReceipt) : "",
        salesOrder: d.salesOrder || (/^SO-/i.test(d.reference) ? d.reference : ""), tds: d.tdsWithheld || sum(mine.map((r) => r.tds)), createdAt: istStamp(d.createdAt),
      };
    });
    const returnDocs = linked.flatMap((d) => returnsAgainst.get(d.number.toUpperCase()) ?? []);
    const returns = sum(returnDocs.map((d) => d.total));
    const purchase = poWithGst(p);
    const sales = lorryInvoices.length ? round2(sum(lorryInvoices.map((i) => i.total)) - returns) : null;
    const salesWithoutGst = lorryInvoices.length && linked.every((d) => d.hasDetail)
      ? round2(sum(linked.map((d) => d.taxable)) - sum(returnDocs.map((d) => d.taxable))) : null;
    const profit = sales === null ? null : round2(sales - purchase);
    const profitWithoutGst = salesWithoutGst === null || !p.hasDetail ? null : round2(salesWithoutGst - p.taxable);
    if (profit !== null) running = round2(running + profit);
    const open = lorryInvoices.some((i) => i.balance > 0.5);
    const due = lorryInvoices.map((i) => i.dueDate).filter(isDay).sort()[0]
      ?? (p.paymentTerms !== null && isDay(p.date) ? addDays(p.date, p.paymentTerms) : "");
    const paidDays = lorryInvoices.map((i) => i.paidOn);
    const end = lorryInvoices.length && !open && paidDays.every(isDay) ? paidDays.sort().pop()! : "";
    if (lorryInvoices.length && !open && !end && !note) note = "Paid; the payment date is still being read from Zoho";
    const startOk = isDay(p.date);
    const creditDays = due && startOk ? daysBetween(p.date, due) : p.paymentTerms;
    const until = end || (lorryInvoices.length && open ? today : "");
    const myBills = (billsOf.get(p.id) ?? []).filter((b) => b.status !== "void");
    const paymentsMade = paymentsOf(myBills);
    const tot = profit !== null && Math.abs(profit) < 1;
    const daysLate = until && due ? Math.max(0, daysBetween(due, until)) : null;
    const delay = delayCost(profit, creditDays, daysLate);
    rows.push({
      poId: p.id, poNumber: p.number, stockNo: money.stock?.get(p.id) ?? "", seq: seq ? String(seq.seq) : p.number, start: p.date, poCreatedAt: istStamp(p.createdAt), vendor: p.vendorName,
      location: p.location, quantity: p.quantity, items: p.description, rate: p.lines.length === 1 ? p.lines[0]!.rate : null,
      purchase, purchaseWithoutGst: p.hasDetail ? p.taxable : null, tds: p.tds, paidToVendor: p.total,
      paymentsMade, bills: (myBills.length ? myBills.map((b) => b.number) : p.bills.filter((b) => b.status !== "void").map((b) => b.number)).join(", "),
      paidToVendorOn: paymentsMade.map((x) => x.date).filter(isDay).sort().pop() ?? "",
      vendorBalance: myBills.length ? sum(myBills.map((b) => b.balance)) : p.bills.length ? sum(p.bills.filter((b) => b.status !== "void").map((b) => b.balance)) : null,
      invoices: lorryInvoices, returns, customer: [...new Set(lorryInvoices.map((i) => i.customer))].join(", "),
      sales, salesWithoutGst, receipts, received: sum(receipts.map((r) => r.amount)), customerTds: sum(lorryInvoices.map((i) => i.tds)),
      profit, profitWithoutGst, running: profit === null ? null : running,
      creditDays, due, end, daysTaken: until && startOk ? Math.max(0, daysBetween(p.date, until)) : null,
      daysLate, profitPerDay: delay.perDay, delayCost: delay.cost, open, tot,
      result: sales === null ? "No sale invoice" : tot ? "Rotation (T.O.T)" : open ? "Money due" : (profit ?? 0) > 0 ? "Profit" : "Loss",
      link, note, readFully: p.hasDetail && linked.every((d) => d.hasDetail),
    });
  }
  const shown = q ? rows.filter((r) => lorryMatches(r, q).length > 0) : rows;
  return { rows: shown, totals: lorryTotals(shown) };
}

export function lorryTotals(rows: readonly LorryRow[]) {
  const sold = rows.filter((r) => r.sales !== null);
  const tot = sold.filter((r) => r.tot);
  const withProfit = sold.filter((r) => !r.tot);
  const ended = sold.filter((r) => r.end);
  return {
    lorries: rows.length,
    sold: sold.length,
    tot: tot.length,
    withProfit: withProfit.length,
    waiting: rows.length - sold.length,
    open: sold.filter((r) => r.open).length,
    late: sold.filter((r) => (r.daysLate ?? 0) > 0).length,
    purchase: sum(rows.map((r) => r.purchase)),
    purchaseSold: sum(sold.map((r) => r.purchase)),
    tds: sum(rows.map((r) => r.tds)),
    paidToVendor: sum(rows.map((r) => r.paidToVendor)),
    sales: sum(sold.map((r) => r.sales)),
    received: sum(rows.map((r) => r.received)),
    customerTds: sum(rows.map((r) => r.customerTds)),
    profit: sum(sold.map((r) => r.profit)),
    profitWithoutGst: sum(sold.map((r) => r.profitWithoutGst)),
    creditDays: withProfit.reduce((a, r) => a + (r.creditDays ?? 0), 0),
    daysTaken: ended.reduce((a, r) => a + (r.daysTaken ?? 0), 0),
    daysLate: sold.reduce((a, r) => a + (r.daysLate ?? 0), 0),
    /** What the late days cost: each lorry's profit a day × its days late. */
    delayCost: sum(sold.map((r) => r.delayCost)),
    averageDays: ended.length ? Math.round((ended.reduce((a, r) => a + (r.daysTaken ?? 0), 0) / ended.length) * 10) / 10 : null,
    openBalance: sum(sold.flatMap((r) => r.invoices.map((i) => i.balance))),
  };
}

/** The ledger as a file: one row per lorry, in the order of the office's book (dates as YYYY-MM-DD, times in IST). */
export const LORRY_HEADERS = ["Stock no.", "Serial no.", "PO no.", "PO date (start)", "PO created (IST)", "Vendor", "Location", "Items", "Quantity", "Rate",
  "Purchase without GST", "Purchase with GST (paid + TDS)", "TDS withheld by us", "Paid to vendor", "Vendor bill", "Paid to vendor on", "Payments made",
  "Sale invoice", "Invoice date", "Invoice created (IST)", "Sales order", "Customer", "Sales without GST", "Sales with GST", "TDS by customer",
  "Received", "Payments received", "Credit days", "Due date", "End date (paid)", "Days taken", "Days late", "Profit a day", "Delay cost (profit missed)", "Profit", "Running profit",
  "Profit without GST", "Result", "Balance due", "Note"];
export const lorryCells = (r: LorryRow) => [r.stockNo, r.seq, r.poNumber, r.start, r.poCreatedAt, r.vendor, r.location, r.items, r.quantity, r.rate,
  r.purchaseWithoutGst, r.purchase, r.tds, r.paidToVendor, r.bills, r.paidToVendorOn, r.paymentsMade.map(paymentText).join("; "),
  r.invoices.map((i) => i.number).join(", "), r.invoices.map((i) => i.date).join(", "), r.invoices.map((i) => i.createdAt).join(", "),
  r.invoices.map((i) => i.salesOrder).filter(Boolean).join(", "), r.customer, r.salesWithoutGst, r.sales, r.invoices.length ? r.customerTds : null,
  r.invoices.length ? r.received : null, r.receipts.map((x) => paymentText({ ...x, reference: x.reference })).join("; "), r.creditDays, r.due, r.end,
  r.daysTaken, r.daysLate, r.profitPerDay, r.delayCost, r.profit, r.running, r.profitWithoutGst, r.result, r.invoices.length ? sum(r.invoices.map((i) => i.balance)) : null, r.note];
