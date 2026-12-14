/*
 * Sales and purchases side by side (client, 14 Dec 2026: "this both also side by side need to be trackable on any
 * specific day and also the fully fledged custom selections ... with respect to the fields side by side ... all cases
 * and accurately based on filters here also").
 *
 * One line per lorry: its purchase order on the left and its sale invoice(s) on the right, paired the way the lorry
 * ledger pairs them (the same running number PO-…0151 / INV-…0151 / SO-…00151, or a link made by hand). A purchase not
 * sold yet, and a sale (or sales return) with no purchase order, get a line of their own.
 *
 * Counting rule, so the totals are exact for any day or period and any filters:
 *   - a side is COUNTED when its own date is in the period and it passes the side filters (location, payment,
 *     amount, GST treatment, item);
 *   - a line is SHOWN when at least one side is counted and the line passes the line filters (vendor, customer,
 *     paired or not, search);
 *   - the totals add up counted sides only. The other half of a lorry from another day is shown for reference and
 *     marked, never added.
 * Pure, so the node tests load it.
 */
import type { GstDoc } from "./gst.ts";
import { addDays, daysBetween, groupTotals, isDay, type GroupBy, type GroupRow } from "./period-buckets.ts";
import type { BillCopy, PaymentReceived, PurchaseOrder } from "./purchase-orders.ts";
import {
  lorryReport, paymentText, purchaseRows, receiptsByInvoice, salesRows, type ContactBook, type LorryLink, type LorryLinks, type LorryReceipt,
  type PurchaseRow, type SalesRow,
} from "./registers.ts";

export type PayState = "" | "paid" | "part" | "unpaid";
export type MatchKind = "" | "pairs" | "bought" | "sold";
export type SideFilter = {
  from: string;
  to: string;
  location?: string;
  /** Zoho contact ids. */
  vendor?: string;
  customer?: string;
  pay?: PayState;
  /** With GST, in rupees; either may be left out. */
  min?: number | null;
  max?: number | null;
  /** As shown ("Registered business – regular"). */
  treatment?: string;
  /** Words in the item names ("sugar"). */
  item?: string;
  search?: string;
  match?: MatchKind;
  /** Sales returns (credit notes) on the sale side; default yes. */
  returns?: boolean;
};

export type SaleSide = SalesRow & { counted: boolean; items: string; receipts: LorryReceipt[] };
export type PurchaseSide = PurchaseRow & { counted: boolean };
export type SideRow = {
  key: string;
  /** The running number shared by the PO and its invoice ("151"); "" when the line has no purchase order. */
  lorry: string;
  purchase: PurchaseSide | null;
  sales: SaleSide[];
  link: LorryLink | "";
  /** Sales with GST − the purchase with GST, when both sides are there (whatever their dates). */
  difference: number | null;
  /** Days from the PO to its first sale invoice. */
  daysApart: number | null;
  /** The earliest counted date: where the line sits in date order. */
  day: string;
};

export type SideInput = {
  pos: readonly PurchaseOrder[];
  docs: readonly GstDoc[];
  bills?: readonly BillCopy[];
  payments?: readonly PaymentReceived[];
  contacts: ContactBook;
  links?: LorryLinks;
};

const ALL = { from: "0000-01-01", to: "9999-12-31" };
const round2 = (n: number) => Math.round(n * 100) / 100;
const total = (values: (number | null | undefined)[]) => round2(values.reduce<number>((a, v) => a + (typeof v === "number" && Number.isFinite(v) ? v : 0), 0));
const lower = (text: string | null | undefined) => String(text ?? "").toLowerCase();

/** Paid, part paid or unpaid, for the payment filter. */
export function purchasePay(p: PurchaseRow): PayState {
  if (p.billStatus === "Paid") return "paid";
  if (p.billStatus === "Partly paid") return "part";
  return "unpaid";
}
export function salePay(s: SalesRow): PayState {
  if (s.kind === "credit_note") return "paid";
  if (s.balance <= 0.004) return "paid";
  if (s.balance < s.withGst - 0.004) return "part";
  return "unpaid";
}

function inAmount(value: number | null, f: SideFilter) {
  const v = Math.abs(value ?? 0);
  return (f.min === null || f.min === undefined || v >= f.min) && (f.max === null || f.max === undefined || v <= f.max);
}
function purchasePasses(p: PurchaseRow, f: SideFilter) {
  return p.date >= f.from && p.date <= f.to
    && (!f.location || p.location === f.location)
    && (!f.pay || purchasePay(p) === f.pay)
    && inAmount(p.withGst ?? p.paid, f)
    && (!f.treatment || p.gstTreatment === f.treatment)
    && (!f.item?.trim() || lower(p.items).includes(lower(f.item).trim()));
}
function salePasses(s: SaleSide, f: SideFilter) {
  return s.date >= f.from && s.date <= f.to
    && (f.returns !== false || s.kind === "invoice")
    && (!f.location || s.location === f.location)
    && (!f.pay || salePay(s) === f.pay)
    && inAmount(s.withGst, f)
    && (!f.treatment || s.gstTreatment === f.treatment)
    && (!f.item?.trim() || lower(s.items).includes(lower(f.item).trim()));
}
function rowText(r: SideRow) {
  const p = r.purchase;
  return [
    r.lorry,
    ...(p ? [p.number, p.vendor, p.mobile, p.gstin, p.location, p.items, p.bills, ...p.payments.map((x) => `${x.number} ${x.reference}`)] : []),
    ...r.sales.flatMap((s) => [s.number, s.salesOrder, s.customer, s.mobile, s.gstin, s.location, s.items, ...s.receipts.map((x) => `${x.number} ${x.reference}`)]),
  ].map(lower);
}

/** Every line for the period and filters, in date order (then lorry number). */
export function sideBySide(input: SideInput, filter: SideFilter, today: string): SideRow[] {
  const purchases = purchaseRows(input.pos, input.contacts, ALL, input.bills ?? []);
  const docById = new Map(input.docs.map((d) => [d.id, d]));
  const receiptsOf = receiptsByInvoice(input.payments ?? []);
  // The TDS a customer kept back: on the invoice, else on the payments received against it (as the lorry ledger).
  const sales: SaleSide[] = salesRows(input.docs, input.contacts, { ...ALL, show: "all" }, today, input.payments ?? []).map((s) => {
    const receipts = s.kind === "invoice" ? receiptsOf.get(s.number.toUpperCase()) ?? [] : [];
    return {
      ...s,
      counted: false,
      items: [...new Set((docById.get(s.id)?.lines ?? []).map((l) => l.name).filter(Boolean))].join(", ") || (docById.get(s.id)?.description ?? ""),
      receipts,
    };
  });
  const saleByNumber = new Map(sales.map((s) => [s.number.toUpperCase(), s]));

  // Pairs exactly as the lorry ledger makes them (number, sales order, or by hand), over everything loaded.
  const lorries = lorryReport(input.pos, input.docs, input.links ?? {}, { ...ALL, series: "" }, today, { bills: input.bills ?? [], payments: input.payments ?? [] }).rows;
  const pairOf = new Map(lorries.map((l) => [l.poId, l]));
  const taken = new Set<string>();

  const rows: SideRow[] = [];
  for (const p of purchases) {
    const lorry = pairOf.get(p.id);
    const mine = (lorry?.invoices ?? []).map((i) => saleByNumber.get(i.number.toUpperCase())).filter((s): s is SaleSide => !!s);
    for (const s of mine) taken.add(s.number.toUpperCase());
    rows.push(makeRow(`po:${p.id}`, lorry?.seq ?? "", { ...p, counted: false }, mine, lorry?.link ?? ""));
  }
  for (const s of sales) if (!taken.has(s.number.toUpperCase())) rows.push(makeRow(`sale:${s.id}`, "", null, [s], ""));

  const q = lower(filter.search).trim();
  const shown: SideRow[] = [];
  for (const row of rows) {
    // Sides are copied per line, so counting one line never changes another.
    const purchase = row.purchase ? { ...row.purchase, counted: purchasePasses(row.purchase, filter) } : null;
    const lineSales = row.sales.map((s) => ({ ...s, counted: salePasses(s, filter) }))
      .filter((s) => filter.returns !== false || s.kind === "invoice");
    const line: SideRow = { ...row, purchase, sales: lineSales };
    const counted = [purchase?.counted ? purchase.date : "", ...lineSales.filter((s) => s.counted).map((s) => s.date)].filter(Boolean).sort();
    if (!counted.length) continue;
    if (filter.vendor && purchase?.vendorId !== filter.vendor) continue;
    if (filter.customer && !lineSales.some((s) => s.customerId === filter.customer)) continue;
    if (filter.match === "pairs" && !(purchase && lineSales.length)) continue;
    if (filter.match === "bought" && !(purchase && !lineSales.length)) continue;
    if (filter.match === "sold" && purchase) continue;
    if (q && !rowText(line).some((t) => t.includes(q))) continue;
    shown.push({ ...line, day: counted[0]! });
  }
  return shown.sort((a, b) => a.day.localeCompare(b.day) || (Number(a.lorry) || 1e12) - (Number(b.lorry) || 1e12) || a.key.localeCompare(b.key));
}

function makeRow(key: string, lorry: string, purchase: PurchaseSide | null, sales: SaleSide[], link: LorryLink | ""): SideRow {
  const saleTotal = sales.length ? total(sales.map((s) => s.withGst)) : null;
  const buy = purchase ? (purchase.withGst ?? purchase.paid) : null;
  const firstSale = sales.map((s) => s.date).filter(isDay).sort()[0];
  return {
    key, lorry, purchase, sales, link,
    difference: buy !== null && saleTotal !== null ? round2(saleTotal - buy) : null,
    daysApart: purchase && firstSale ? daysBetween(purchase.date, firstSale) : null,
    day: purchase?.date ?? firstSale ?? "",
  };
}

/** Totals of the counted sides only. */
export function sideTotals(rows: readonly SideRow[]) {
  const buys = rows.map((r) => r.purchase).filter((p): p is PurchaseSide => !!p?.counted);
  const sells = rows.flatMap((r) => r.sales.filter((s) => s.counted));
  const invoices = sells.filter((s) => s.kind === "invoice");
  const purchases = {
    count: buys.length,
    quantity: total(buys.map((p) => p.quantity)),
    withoutGst: total(buys.map((p) => p.withoutGst)),
    gst: total(buys.map((p) => p.gst)),
    withGst: total(buys.map((p) => p.withGst ?? p.paid)),
    tds: total(buys.map((p) => p.tds)),
    paid: total(buys.map((p) => p.paid)),
  };
  const sales = {
    count: invoices.length,
    returns: sells.length - invoices.length,
    withoutGst: total(sells.map((s) => s.withoutGst)),
    gst: total(sells.map((s) => s.gst)),
    withGst: total(sells.map((s) => s.withGst)),
    tds: total(sells.map((s) => s.tds)),
    balance: total(sells.map((s) => s.balance)),
  };
  return {
    lines: rows.length,
    pairs: rows.filter((r) => r.purchase && r.sales.length).length,
    boughtOnly: rows.filter((r) => r.purchase && !r.sales.length).length,
    soldOnly: rows.filter((r) => !r.purchase).length,
    purchases,
    sales,
    difference: round2(sales.withGst - purchases.withGst),
    gstDifference: round2(sales.gst - purchases.gst),
  };
}

/** Purchases and sales per day, week or month (counted sides), with the difference and its running total. */
export type CompareRow = GroupRow<"purchases" | "sales" | "pCount" | "sCount"> & { difference: number; running: number };
export function compareByPeriod(rows: readonly SideRow[], by: GroupBy, range: { from: string; to: string }): CompareRow[] {
  type Item = { date: string; purchases: number; sales: number; pCount: number; sCount: number };
  const items: Item[] = [];
  for (const r of rows) {
    if (r.purchase?.counted) items.push({ date: r.purchase.date, purchases: r.purchase.withGst ?? r.purchase.paid, sales: 0, pCount: 1, sCount: 0 });
    for (const s of r.sales) if (s.counted) items.push({ date: s.date, purchases: 0, sales: s.withGst, pCount: 0, sCount: s.kind === "invoice" ? 1 : 0 });
  }
  const fill = isDay(range.from) && isDay(range.to) && daysBetween(range.from, range.to) <= 3700 ? range : undefined;
  let running = 0;
  return groupTotals(items, (i) => i.date, by, ["purchases", "sales", "pCount", "sCount"] as const, (i) => i, fill).map((g) => {
    const difference = round2(g.sums.sales - g.sums.purchases);
    running = round2(running + difference);
    return { ...g, difference, running };
  });
}

/** The fields an admin can show on each side (and in the file). */
export type SideFieldKey = string;
export type SideField = { key: SideFieldKey; label: string; side: "purchase" | "sale" | "line"; money?: boolean; value: (r: SideRow) => string | number | null };

const saleText = (r: SideRow, f: (s: SaleSide) => string) => r.sales.map(f).filter(Boolean).join(" + ");
const saleSum = (r: SideRow, f: (s: SaleSide) => number | null) => (r.sales.length ? total(r.sales.map(f)) : null);
const p = <T,>(r: SideRow, f: (x: PurchaseSide) => T, empty: T) => (r.purchase ? f(r.purchase) : empty);

export const SIDE_FIELDS: SideField[] = [
  { key: "lorry", label: "Lorry no.", side: "line", value: (r) => r.lorry || "" },
  { key: "p_date", label: "PO date", side: "purchase", value: (r) => p(r, (x) => x.date, "") },
  { key: "p_created", label: "PO made in Zoho (IST)", side: "purchase", value: (r) => p(r, (x) => x.createdAt, "") },
  { key: "p_number", label: "PO no.", side: "purchase", value: (r) => p(r, (x) => x.number, "") },
  { key: "p_vendor", label: "Vendor", side: "purchase", value: (r) => p(r, (x) => x.vendor, "") },
  { key: "p_mobile", label: "Vendor mobile", side: "purchase", value: (r) => p(r, (x) => x.mobile, "") },
  { key: "p_gstin", label: "Vendor GSTIN", side: "purchase", value: (r) => p(r, (x) => x.gstin, "") },
  { key: "p_treatment", label: "Vendor GST treatment", side: "purchase", value: (r) => p(r, (x) => x.gstTreatment, "") },
  { key: "p_location", label: "Purchase location", side: "purchase", value: (r) => p(r, (x) => x.location, "") },
  { key: "p_items", label: "Items bought", side: "purchase", value: (r) => p(r, (x) => x.items, "") },
  { key: "p_qty", label: "Quantity", side: "purchase", value: (r) => p<number | null>(r, (x) => x.quantity, null) },
  { key: "p_without", label: "Purchase without GST", side: "purchase", money: true, value: (r) => p(r, (x) => x.withoutGst, null) },
  { key: "p_gst", label: "GST on purchase", side: "purchase", money: true, value: (r) => p(r, (x) => x.gst, null) },
  { key: "p_tds", label: "TDS withheld", side: "purchase", money: true, value: (r) => p(r, (x) => x.tds, null) },
  { key: "p_with", label: "Purchase with GST", side: "purchase", money: true, value: (r) => p<number | null>(r, (x) => x.withGst ?? x.paid, null) },
  { key: "p_paid", label: "Paid to vendor", side: "purchase", money: true, value: (r) => p<number | null>(r, (x) => x.paid, null) },
  { key: "p_status", label: "Bill status", side: "purchase", value: (r) => p(r, (x) => x.billStatus, "") },
  { key: "p_bills", label: "Vendor bills", side: "purchase", value: (r) => p(r, (x) => x.bills, "") },
  { key: "p_payments", label: "Payments made", side: "purchase", value: (r) => p(r, (x) => x.payments.map((m) => paymentText(m)).join("; "), "") },
  { key: "s_date", label: "Invoice date", side: "sale", value: (r) => saleText(r, (s) => s.date) },
  { key: "s_created", label: "Invoice made in Zoho (IST)", side: "sale", value: (r) => saleText(r, (s) => s.createdAt) },
  { key: "s_number", label: "Invoice no.", side: "sale", value: (r) => saleText(r, (s) => s.number) },
  { key: "s_so", label: "Sales order", side: "sale", value: (r) => saleText(r, (s) => s.salesOrder) },
  { key: "s_customer", label: "Customer", side: "sale", value: (r) => [...new Set(r.sales.map((s) => s.customer))].join(", ") },
  { key: "s_mobile", label: "Customer mobile", side: "sale", value: (r) => [...new Set(r.sales.map((s) => s.mobile).filter(Boolean))].join(", ") },
  { key: "s_gstin", label: "Customer GSTIN", side: "sale", value: (r) => [...new Set(r.sales.map((s) => s.gstin).filter(Boolean))].join(", ") },
  { key: "s_treatment", label: "Customer GST treatment", side: "sale", value: (r) => [...new Set(r.sales.map((s) => s.gstTreatment).filter(Boolean))].join(", ") },
  { key: "s_location", label: "Sale location", side: "sale", value: (r) => [...new Set(r.sales.map((s) => s.location).filter(Boolean))].join(", ") },
  { key: "s_items", label: "Items sold", side: "sale", value: (r) => [...new Set(r.sales.map((s) => s.items).filter(Boolean))].join(", ") },
  { key: "s_without", label: "Sale without GST", side: "sale", money: true, value: (r) => saleSum(r, (s) => s.withoutGst) },
  { key: "s_gst", label: "GST on sale", side: "sale", money: true, value: (r) => saleSum(r, (s) => s.gst) },
  { key: "s_with", label: "Sale with GST", side: "sale", money: true, value: (r) => saleSum(r, (s) => s.withGst) },
  { key: "s_tds", label: "TDS by customer", side: "sale", money: true, value: (r) => saleSum(r, (s) => s.tds) },
  { key: "s_balance", label: "Balance due", side: "sale", money: true, value: (r) => saleSum(r, (s) => s.balance) },
  { key: "s_status", label: "Invoice status", side: "sale", value: (r) => saleText(r, (s) => s.status) },
  { key: "s_due", label: "Due date", side: "sale", value: (r) => saleText(r, (s) => s.dueDate) },
  { key: "s_paid_on", label: "Paid on", side: "sale", value: (r) => saleText(r, (s) => s.paidOn) },
  { key: "s_receipts", label: "Payments received", side: "sale", value: (r) => r.sales.flatMap((s) => s.receipts.map((x) => paymentText(x))).join("; ") },
  { key: "difference", label: "Difference (sale − purchase)", side: "line", money: true, value: (r) => r.difference },
  { key: "days", label: "Days PO → sale", side: "line", value: (r) => r.daysApart },
];
// The usual set fits a laptop screen with both amounts in view; the rest are a tick away.
export const DEFAULT_SIDE_FIELDS: SideFieldKey[] = ["lorry", "p_date", "p_number", "p_vendor", "p_with", "s_date", "s_number", "s_customer", "s_with", "s_balance", "difference"];

/** Keeps known keys in the fixed order (left side, then right, then the line's own), whatever order they were ticked. */
export function chosenFields(keys: readonly string[]): SideField[] {
  const want = new Set(keys);
  const list = SIDE_FIELDS.filter((f) => want.has(f.key));
  return list.length ? list : SIDE_FIELDS.filter((f) => DEFAULT_SIDE_FIELDS.includes(f.key));
}

/** Which sides of the line are in the totals: "Both", "Purchase", "Sale" (the file's last column). */
export function countedText(r: SideRow) {
  const buy = !!r.purchase?.counted, sell = r.sales.some((s) => s.counted);
  return buy && sell ? "Both" : buy ? "Purchase" : "Sale";
}

/** The file: the chosen fields side by side (their names say which side), then which sides are in the totals. */
export function sideCsv(rows: readonly SideRow[], keys: readonly string[]) {
  const fields = chosenFields(keys);
  return {
    headers: [...fields.map((f) => f.label), "In the totals"],
    rows: rows.map((r) => [...fields.map((f) => f.value(r)), countedText(r)]),
  };
}

/** The dates to read: 60 days either side of the period, so the other half of a lorry bought or sold on another day is there. */
export const loadWindow = (range: { from: string; to: string }, today: string) => {
  const to = addDays(range.to, 60);
  return { from: addDays(range.from, -60), to: to < today ? to : (range.to > today ? range.to : today) };
};
