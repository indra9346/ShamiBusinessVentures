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
 *   - a lorry belongs to the period of its PO date (client, 14 Dec 2026: "this is only for Purchase No date, only
 *     current monthly wise needed, not like that 30th which is previous month"): its sale counts with it whatever
 *     the invoice date, so a lorry bought on 30/10 and sold on 01/11 is in October, sale and all. A sale or return
 *     with no purchase order goes by its own date;
 *   - a side is COUNTED when its line is in the period and the side passes the side filters (location, payment,
 *     amount, GST treatment, item);
 *   - a line is SHOWN when at least one side is counted and the line passes the line filters (vendor, customer,
 *     paired or not, search);
 *   - the totals add up counted sides only. The other half that does not pass the side filters is shown for
 *     reference and marked, never added.
 * Pure, so the node tests load it.
 */
import type { GstDoc } from "./gst.ts";
import { addDays, daysBetween, groupTotals, isDay, type GroupBy, type GroupRow } from "./period-buckets.ts";
import type { BillCopy, PaymentReceived, PurchaseOrder } from "./purchase-orders.ts";
import {
  delayCost, lorryReport, paymentText, purchaseRows, receiptsByInvoice, salesRows, type ContactBook, type LorryLink, type LorryLinks, type LorryReceipt,
  type PurchaseRow, type SalesRow,
} from "./registers.ts";

export type PayState = "" | "paid" | "part" | "unpaid";
export type MatchKind = "" | "pairs" | "bought" | "sold";
/**
 * Profit and loss and payment criteria (client, 14 Dec 2026: "profit and loses and all this like criteries, and start
 * date - payment did and due date [from the invoice due date], end date will be the payment received date").
 */
export type ResultKind = "" | "profit" | "loss" | "tot" | "due" | "late" | "vendor_unpaid";
export const RESULT_KINDS: { key: Exclude<ResultKind, "">; label: string }[] = [
  { key: "profit", label: "Profit" },
  { key: "loss", label: "Loss" },
  { key: "tot", label: "Rotation (T.O.T, sold at cost)" },
  { key: "due", label: "Money still due from the customer" },
  { key: "late", label: "Paid late or overdue (past the invoice due date)" },
  { key: "vendor_unpaid", label: "Vendor not paid yet (no start date)" },
];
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
  /** Profit, loss, T.O.T, money due, late, vendor not paid. */
  result?: ResultKind;
};

export type SaleSide = SalesRow & { counted: boolean; items: string; receipts: LorryReceipt[]; quantity: number | null; unit: string };
export type PurchaseSide = PurchaseRow & { counted: boolean; unit: string };
export type SideRow = {
  key: string;
  /** The running number shared by the PO and its invoice ("151"); "" when the line has no purchase order. */
  lorry: string;
  /** The purchase's stock number from the Batches page (CLK-131126-02); "" when it has no batch there. */
  stockNo: string;
  purchase: PurchaseSide | null;
  sales: SaleSide[];
  link: LorryLink | "";
  /** Sales with GST − the purchase with GST, when both sides are there (whatever their dates). */
  difference: number | null;
  /** Days from the PO to its first sale invoice. */
  daysApart: number | null;
  /** The PO date (a line with no PO: its sale's date): the line's period and where it sits in date order. */
  day: string;
  /** Start: the day the vendor was paid (the last payment made against the order's bills); "" while not paid. */
  start: string;
  /** The earliest due date on the sale invoices (Zoho's invoice due date). */
  due: string;
  /** End: the day the customer finished paying (all sale invoices paid); "" while money is due. */
  end: string;
  /** The latest money received so far for the sale invoices. */
  lastReceived: string;
  /** Start → due. */
  creditDays: number | null;
  /** Start → end (→ today while money is due). */
  daysTaken: number | null;
  /** Due → end (→ today while money is due); 0 when on time. */
  daysLate: number | null;
  /** Profit ÷ credit days, and × days late: what the late days cost (client's note: ₹4,777 ÷ 5 = ₹955.40 × 4 = ₹3,821.60). */
  profitPerDay: number | null;
  delayCost: number | null;
  /** As the lorry ledger: the sale invoices (less returns against them) − (paid to the vendor + TDS), with GST. */
  profit: number | null;
  profitWithoutGst: number | null;
  /** "Profit", "Loss", "Rotation (T.O.T)", "Not sold yet", "No purchase order"; "· money due" while the customer owes. */
  result: string;
  moneyDue: boolean;
};

export type SideInput = {
  pos: readonly PurchaseOrder[];
  docs: readonly GstDoc[];
  bills?: readonly BillCopy[];
  payments?: readonly PaymentReceived[];
  contacts: ContactBook;
  links?: LorryLinks;
  /** Purchase order id -> its stock number (from stockNumbers). */
  stock?: ReadonlyMap<string, string>;
};

/** A purchase line on the Batches page (the bill's first line code is the bill's stock number). */
export type StockBatchLite = { code: string; billId: string; poId: string; parentId: string };
const byCode = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true });
/**
 * Each purchase order's stock number, as the Batches page shows it: "Batch No is Stock No" = whatever came on one bill,
 * named by the bill's first line code. Found through the order's bills (on the order, or the bill naming the order) or a
 * batch made for the order before its bill. Several bills: their numbers joined with " + ".
 */
export function stockNumbers(pos: readonly PurchaseOrder[], bills: readonly BillCopy[], batches: readonly StockBatchLite[]) {
  const byBill = new Map<string, string[]>(), byPo = new Map<string, string[]>();
  const push = (map: Map<string, string[]>, key: string, code: string) => map.set(key, [...(map.get(key) ?? []), code]);
  for (const b of batches) {
    if (b.parentId || !b.code) continue;
    if (b.billId) push(byBill, b.billId, b.code);
    else if (b.poId) push(byPo, b.poId, b.code);
  }
  const billsOfPo = new Map<string, Set<string>>();
  for (const bill of bills) for (const id of bill.poIds) billsOfPo.set(id, new Set([...(billsOfPo.get(id) ?? []), bill.id]));
  const first = (codes: string[] | undefined) => (codes?.length ? [...codes].sort(byCode)[0]! : "");
  const out = new Map<string, string>();
  for (const p of pos) {
    const billIds = [...new Set([...p.bills.map((b) => b.id), ...(billsOfPo.get(p.id) ?? [])])].filter(Boolean);
    const codes = [...new Set([...billIds.map((id) => first(byBill.get(id))), first(byPo.get(p.id))].filter(Boolean))].sort(byCode);
    if (codes.length) out.set(p.id, codes.join(" + "));
  }
  return out;
}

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
/** The side filters; the date is the line's (lineDay). */
function purchasePasses(p: PurchaseRow, f: SideFilter) {
  return (!f.location || p.location === f.location)
    && (!f.pay || purchasePay(p) === f.pay)
    && inAmount(p.withGst ?? p.paid, f)
    && (!f.treatment || p.gstTreatment === f.treatment)
    && (!f.item?.trim() || lower(p.items).includes(lower(f.item).trim()));
}
function salePasses(s: SaleSide, f: SideFilter) {
  return (f.returns !== false || s.kind === "invoice")
    && (!f.location || s.location === f.location)
    && (!f.pay || salePay(s) === f.pay)
    && inAmount(s.withGst, f)
    && (!f.treatment || s.gstTreatment === f.treatment)
    && (!f.item?.trim() || lower(s.items).includes(lower(f.item).trim()));
}
function resultPasses(r: SideRow, kind: ResultKind | undefined) {
  if (!kind) return true;
  const sold = !!r.purchase && r.profit !== null;
  if (kind === "profit") return sold && r.profit! >= 1;
  if (kind === "loss") return sold && r.profit! <= -1;
  if (kind === "tot") return sold && Math.abs(r.profit!) < 1;
  if (kind === "due") return r.moneyDue;
  if (kind === "late") return (r.daysLate ?? 0) > 0;
  return !!r.purchase && !r.start;
}
function rowText(r: SideRow) {
  const p = r.purchase;
  return [
    r.lorry, r.stockNo,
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
    const lines = docById.get(s.id)?.lines ?? [];
    const units = [...new Set(lines.map((l) => l.unit.trim().toLowerCase()))];
    return {
      ...s,
      counted: false,
      items: [...new Set(lines.map((l) => l.name).filter(Boolean))].join(", ") || (docById.get(s.id)?.description ?? ""),
      receipts,
      // Only when every line is in one unit, so bags and quintals are never added together.
      quantity: lines.length && units.length === 1 ? total(lines.map((l) => l.qty)) : null,
      unit: units.length === 1 ? units[0]! : "",
    };
  });
  const poById = new Map(input.pos.map((p) => [p.id, p]));
  const unitOf = (id: string) => {
    const units = [...new Set((poById.get(id)?.lines ?? []).map((l) => l.unit.trim().toLowerCase()))];
    return units.length === 1 ? units[0]! : "";
  };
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
    rows.push(makeRow(`po:${p.id}`, lorry?.seq ?? "", { ...p, counted: false, unit: unitOf(p.id) }, mine, lorry?.link ?? "", today, {
      stockNo: input.stock?.get(p.id) ?? "", start: lorry?.paidToVendorOn ?? "", profit: lorry?.profit ?? null, profitWithoutGst: lorry?.profitWithoutGst ?? null,
    }));
  }
  for (const s of sales) if (!taken.has(s.number.toUpperCase())) rows.push(makeRow(`sale:${s.id}`, "", null, [s], "", today, NO_MONEY));

  const q = lower(filter.search).trim();
  const shown: SideRow[] = [];
  for (const row of rows) {
    // The PO date puts a lorry in its period; a line with no PO goes by its sale's date.
    if (!(row.day >= filter.from && row.day <= filter.to)) continue;
    // Sides are copied per line, so counting one line never changes another.
    const purchase = row.purchase ? { ...row.purchase, counted: purchasePasses(row.purchase, filter) } : null;
    const lineSales = row.sales.map((s) => ({ ...s, counted: salePasses(s, filter) }))
      .filter((s) => filter.returns !== false || s.kind === "invoice");
    const line: SideRow = { ...row, purchase, sales: lineSales };
    if (!purchase?.counted && !lineSales.some((s) => s.counted)) continue;
    if (filter.vendor && purchase?.vendorId !== filter.vendor) continue;
    if (filter.customer && !lineSales.some((s) => s.customerId === filter.customer)) continue;
    if (filter.match === "pairs" && !(purchase && lineSales.length)) continue;
    if (filter.match === "bought" && !(purchase && !lineSales.length)) continue;
    if (filter.match === "sold" && purchase) continue;
    if (!resultPasses(line, filter.result)) continue;
    if (q && !rowText(line).some((t) => t.includes(q))) continue;
    shown.push(line);
  }
  return shown.sort((a, b) => a.day.localeCompare(b.day) || (Number(a.lorry) || 1e12) - (Number(b.lorry) || 1e12) || a.key.localeCompare(b.key));
}

type RowMoney = { stockNo: string; start: string; profit: number | null; profitWithoutGst: number | null };
const NO_MONEY: RowMoney = { stockNo: "", start: "", profit: null, profitWithoutGst: null };

function makeRow(key: string, lorry: string, purchase: PurchaseSide | null, sales: SaleSide[], link: LorryLink | "", today: string, money: RowMoney): SideRow {
  const saleTotal = sales.length ? total(sales.map((s) => s.withGst)) : null;
  const buy = purchase ? (purchase.withGst ?? purchase.paid) : null;
  const firstSale = sales.map((s) => s.date).filter(isDay).sort()[0];
  // Dates from the sale invoices (a return has no due date or payments of its own).
  const invoices = sales.filter((s) => s.kind === "invoice");
  const due = invoices.map((s) => s.dueDate).filter(isDay).sort()[0] ?? "";
  const moneyDue = invoices.some((s) => s.balance > 0.5);
  const paidDays = invoices.map((s) => s.paidOn);
  const end = invoices.length && !moneyDue && paidDays.every(isDay) ? [...paidDays].sort().pop()! : "";
  const lastReceived = [...invoices.flatMap((s) => s.receipts.map((x) => x.date)), ...paidDays].filter(isDay).sort().pop() ?? "";
  const start = isDay(money.start) ? money.start : "";
  const until = end || (moneyDue ? today : "");
  const creditDays = start && due ? daysBetween(start, due) : null;
  const daysLate = due && until ? Math.max(0, daysBetween(due, until)) : null;
  const delay = delayCost(purchase ? money.profit : null, creditDays, daysLate);
  const sold = !!purchase && money.profit !== null;
  const outcome = !purchase ? "No purchase order" : !invoices.length ? "Not sold yet" : !sold ? "" : Math.abs(money.profit!) < 1 ? "Rotation (T.O.T)" : money.profit! > 0 ? "Profit" : "Loss";
  return {
    key, lorry, stockNo: money.stockNo, purchase, sales, link,
    difference: buy !== null && saleTotal !== null ? round2(saleTotal - buy) : null,
    daysApart: purchase && firstSale ? daysBetween(purchase.date, firstSale) : null,
    // The line's date: the PO date, else the sale's (lineDay).
    day: purchase ? purchase.date : sales[0]?.date ?? "",
    start, due, end, lastReceived,
    creditDays,
    daysTaken: start && until ? Math.max(0, daysBetween(start, until)) : null,
    daysLate,
    profitPerDay: delay.perDay,
    delayCost: delay.cost,
    profit: purchase ? money.profit : null,
    profitWithoutGst: purchase ? money.profitWithoutGst : null,
    result: [outcome, moneyDue ? "money due" : ""].filter(Boolean).join(" · "),
    moneyDue,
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
  // Profit and loss as the lorry ledger counts it: each lorry bought in the period (its purchase counted) that is sold.
  const sold = rows.filter((r) => r.purchase?.counted && r.profit !== null);
  const gains = sold.filter((r) => r.profit! >= 1), losses = sold.filter((r) => r.profit! <= -1);
  const pnl = {
    lorries: sold.length,
    profitCount: gains.length,
    profit: total(gains.map((r) => r.profit)),
    lossCount: losses.length,
    loss: total(losses.map((r) => r.profit)),
    tot: sold.length - gains.length - losses.length,
    net: total(sold.map((r) => r.profit)),
    netWithoutGst: sold.every((r) => r.profitWithoutGst !== null) ? total(sold.map((r) => r.profitWithoutGst)) : null,
    moneyDue: rows.filter((r) => r.moneyDue).length,
    late: rows.filter((r) => (r.daysLate ?? 0) > 0).length,
  };
  // Client, 14 Dec 2026: the last column's total is that column added up (each lorry's own result), and "sale total −
  // purchase total" is shown under it on its own line. They differ only by lorries not sold yet, sales with no
  // purchase order, and halves outside the side filters; `gap` says by how much each.
  const notSold = rows.filter((r) => r.purchase?.counted && !r.sales.length);
  const noPo = rows.filter((r) => !r.purchase);
  const columns = {
    difference: total(rows.map((r) => r.difference)),
    profit: total(rows.map((r) => r.profit)),
    delayCost: total(rows.map((r) => r.delayCost)),
    profitWithoutGst: rows.every((r) => r.profit === null || r.profitWithoutGst !== null) ? total(rows.map((r) => r.profitWithoutGst)) : null,
  };
  const difference = round2(sales.withGst - purchases.withGst);
  const gap = {
    notSold: notSold.length,
    notSoldAmount: total(notSold.map((r) => r.purchase!.withGst ?? r.purchase!.paid)),
    noPo: noPo.length,
    noPoAmount: total(noPo.flatMap((r) => r.sales.filter((s) => s.counted).map((s) => s.withGst))),
    other: 0,
  };
  gap.other = round2(difference - columns.difference - gap.noPoAmount + gap.notSoldAmount);
  return {
    lines: rows.length,
    pairs: rows.filter((r) => r.purchase && r.sales.length).length,
    boughtOnly: rows.filter((r) => r.purchase && !r.sales.length).length,
    soldOnly: rows.filter((r) => !r.purchase).length,
    purchases,
    sales,
    /** Sale total − purchase total (the two columns' totals). */
    difference,
    /** Each line's own result added up, as the column shows it. */
    columns,
    gap,
    gstDifference: round2(sales.gst - purchases.gst),
    pnl,
  };
}

/** Purchases and sales per day, week or month (counted sides), with the difference and its running total. */
export type CompareRow = GroupRow<"purchases" | "sales" | "pCount" | "sCount"> & { difference: number; running: number };
export function compareByPeriod(rows: readonly SideRow[], by: GroupBy, range: { from: string; to: string }): CompareRow[] {
  type Item = { date: string; purchases: number; sales: number; pCount: number; sCount: number };
  const items: Item[] = [];
  for (const r of rows) {
    if (r.purchase?.counted) items.push({ date: r.day, purchases: r.purchase.withGst ?? r.purchase.paid, sales: 0, pCount: 1, sCount: 0 });
    // A lorry's sale goes in with its purchase (the PO date), as the lines are counted.
    for (const s of r.sales) if (s.counted) items.push({ date: r.day, purchases: 0, sales: s.withGst, pCount: 0, sCount: s.kind === "invoice" ? 1 : 0 });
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

const LINK_TEXT: Record<string, string> = { number: "By number", "sales order": "By sales order", "by hand": "By hand", none: "" };

export const SIDE_FIELDS: SideField[] = [
  // Client, 14 Dec 2026: "instead of that Lorry No in side by side need the Stock No".
  // A lorry with no batch on the Batches page (the PO-… lorries sold straight on) shows its lorry no. instead of a blank.
  { key: "stock", label: "Stock no.", side: "line", value: (r) => r.stockNo || (r.lorry ? `Serial ${r.lorry}` : "") },
  { key: "lorry", label: "Serial no.", side: "line", value: (r) => r.lorry || "" },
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
  { key: "start", label: "Start (paid to vendor)", side: "line", value: (r) => r.start },
  { key: "due", label: "Due date (invoice)", side: "line", value: (r) => r.due },
  { key: "end", label: "End (payment received)", side: "line", value: (r) => r.end },
  { key: "last_received", label: "Last money received", side: "line", value: (r) => r.lastReceived },
  { key: "credit_days", label: "Credit days (start → due)", side: "line", value: (r) => r.creditDays },
  { key: "days_taken", label: "Days (start → end)", side: "line", value: (r) => r.daysTaken },
  { key: "days_late", label: "Days late", side: "line", value: (r) => r.daysLate },
  { key: "profit_day", label: "Profit a day (profit ÷ credit days)", side: "line", money: true, value: (r) => r.profitPerDay },
  { key: "delay_cost", label: "Delay cost (profit a day × days late)", side: "line", money: true, value: (r) => r.delayCost },
  { key: "days", label: "Days PO → sale", side: "line", value: (r) => r.daysApart },
  { key: "linked_by", label: "Linked by", side: "line", value: (r) => (r.purchase && r.sales.length ? LINK_TEXT[r.link] ?? "" : r.purchase && r.link === "by hand" ? "By hand (no sale)" : "") },
  { key: "result", label: "Result", side: "line", value: (r) => r.result },
  { key: "profit_wo", label: "Profit / loss without GST", side: "line", money: true, value: (r) => r.profitWithoutGst },
  { key: "difference", label: "Difference (sale − purchase)", side: "line", money: true, value: (r) => r.difference },
  { key: "profit", label: "Profit / loss (sale − purchase)", side: "line", money: true, value: (r) => r.profit },
];
// The usual set: the stock number, both sides' amounts, the payment dates, the result, and the profit or loss last
// (the "final result" column; client, 14 Dec 2026).
export const DEFAULT_SIDE_FIELDS: SideFieldKey[] = [
  "stock", "p_date", "p_number", "p_vendor", "p_with", "s_date", "s_number", "s_customer", "s_with", "s_balance", "start", "due", "end", "days_late",
  "delay_cost", "result", "profit",
];
/** Dates (shown dd/mm/yyyy on screen). */
export const SIDE_DATE_KEYS = new Set(["p_date", "s_date", "s_due", "s_paid_on", "start", "due", "end", "last_received"]);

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
