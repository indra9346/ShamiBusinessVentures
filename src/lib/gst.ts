/*
 * GST reports (client, 14 Dec 2026, with the CA's "Sales 26 27" GST sheet: "need the 2-way sync all this from zoho
 * and our adminportal ... the best business logic and performance accurately").
 *
 * Every sales invoice and credit note of Zoho Books is copied with its GST split (see zoho_gst_documents), and the
 * reports below are worked out from that copy:
 *   - the CA's own workbook: "Sales" (one row per invoice, month blocks with totals), "Sum" (month: Gross, IGST, CGST,
 *     SGST, Total), "Povt" (month › date › party › invoice, total and gross) and "State code" (the CA's list);
 *   - the GSTR-1 tables the CA files from it: B2B (4A), B2C large (5) and small (7), credit/debit notes (9B), HSN
 *     summary (12, split B2B / B2C), documents issued (13), and the GSTR-3B 3.1 totals;
 *   - checks before filing, and the two-way check of website orders against Zoho invoices.
 *
 * Where the CA's sample works Gross out as Total × 100 / 118 (18% on everything), here every amount is Zoho's own: the
 * taxable value and the IGST / CGST / SGST / cess of each line (Grain Bazar's goods are mostly 5% or exempt).
 * Pure, so the node tests load it.
 */
import type { XlsxCell, XlsxSheet } from "./xlsx.ts";

// ---------------------------------------------------------------- states

/** The CA's own state list ("State code" tab), with Zoho's two-letter codes. Code 29 is written "29-Karnataka". */
export const GST_STATES: { code: number; name: string; zoho: string[] }[] = [
  { code: 35, name: "Andaman and Nicobar Islands", zoho: ["AN"] },
  { code: 28, name: "Andhra Pradesh", zoho: ["AD"] },
  { code: 37, name: "Andhra Pradesh (New)", zoho: ["AP"] },
  { code: 12, name: "Arunachal Pradesh", zoho: ["AR"] },
  { code: 18, name: "Assam", zoho: ["AS"] },
  { code: 10, name: "Bihar", zoho: ["BR"] },
  { code: 4, name: "Chandigarh", zoho: ["CH"] },
  { code: 22, name: "Chattisgarh", zoho: ["CG", "CT"] },
  { code: 26, name: "Dadra and Nagar Haveli", zoho: ["DN"] },
  { code: 25, name: "Daman and Diu", zoho: ["DD"] },
  { code: 7, name: "Delhi", zoho: ["DL"] },
  { code: 30, name: "Goa", zoho: ["GA"] },
  { code: 24, name: "Gujarat", zoho: ["GJ"] },
  { code: 6, name: "Haryana", zoho: ["HR"] },
  { code: 2, name: "Himachal Pradesh", zoho: ["HP"] },
  { code: 1, name: "Jammu and Kashmir", zoho: ["JK"] },
  { code: 20, name: "Jharkhand", zoho: ["JH"] },
  { code: 29, name: "Karnataka", zoho: ["KA"] },
  { code: 32, name: "Kerala", zoho: ["KL"] },
  { code: 31, name: "Lakshadweep Islands", zoho: ["LD"] },
  { code: 23, name: "Madhya Pradesh", zoho: ["MP"] },
  { code: 27, name: "Maharashtra", zoho: ["MH"] },
  { code: 14, name: "Manipur", zoho: ["MN"] },
  { code: 17, name: "Meghalaya", zoho: ["ML"] },
  { code: 15, name: "Mizoram", zoho: ["MZ"] },
  { code: 13, name: "Nagaland", zoho: ["NL"] },
  { code: 21, name: "Odisha", zoho: ["OD", "OR"] },
  { code: 34, name: "Pondicherry", zoho: ["PY"] },
  { code: 3, name: "Punjab", zoho: ["PB"] },
  { code: 8, name: "Rajasthan", zoho: ["RJ"] },
  { code: 11, name: "Sikkim", zoho: ["SK"] },
  { code: 33, name: "Tamil Nadu", zoho: ["TN"] },
  { code: 36, name: "Telangana", zoho: ["TS", "TG"] },
  { code: 16, name: "Tripura", zoho: ["TR"] },
  { code: 9, name: "Uttar Pradesh", zoho: ["UP"] },
  { code: 5, name: "Uttarakhand", zoho: ["UK", "UT"] },
  { code: 19, name: "West Bengal", zoho: ["WB"] },
  { code: 38, name: "Ladakh", zoho: ["LA"] },
  { code: 97, name: "Other Territory", zoho: ["OT"] },
];

const stateByZoho = new Map(GST_STATES.flatMap((s) => s.zoho.map((z) => [z, s] as const)));
const stateByCode = new Map(GST_STATES.map((s) => [s.code, s] as const));

/** "29-Karnataka" (the CA's way) for Zoho's "KA", or the GSTIN's first two digits; "" when unknown. */
export function stateText(placeOfSupply: string, gstin = ""): string {
  const state = stateByZoho.get(placeOfSupply.trim().toUpperCase()) ?? (GSTIN_RE.test(gstin) ? stateByCode.get(Number(gstin.slice(0, 2))) : undefined);
  return state ? `${state.code}-${state.name}` : "";
}
/** The GST state code number of a place of supply (29 for KA), or null. */
export const stateCodeOf = (placeOfSupply: string) => stateByZoho.get(placeOfSupply.trim().toUpperCase())?.code ?? null;

// ---------------------------------------------------------------- GSTIN

export const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const GSTIN_CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/** The 15th character the GSTN works out from the first 14 (mod-36 check digit). */
export function gstinCheckChar(first14: string): string {
  let sum = 0;
  for (let i = 0; i < 14; i += 1) {
    const value = GSTIN_CHARS.indexOf(first14[i] ?? "");
    const product = value * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(product / 36) + (product % 36);
  }
  return GSTIN_CHARS[(36 - (sum % 36)) % 36]!;
}

/** What is wrong with a GSTIN, or null. */
export function gstinProblem(gstin: string): string | null {
  const g = gstin.trim().toUpperCase();
  if (!g) return "No GSTIN";
  if (!GSTIN_RE.test(g)) return `GSTIN ${g} is not in the 15-character format`;
  if (!stateByCode.has(Number(g.slice(0, 2)))) return `GSTIN ${g} starts with an unknown state code`;
  if (gstinCheckChar(g.slice(0, 14)) !== g[14]) return `GSTIN ${g} has a wrong check character (typing mistake?)`;
  return null;
}

// ---------------------------------------------------------------- the copy of a Zoho document

export type GstKind = "invoice" | "credit_note";
export type GstLine = { name: string; hsn: string; qty: number; unit: string; rate: number; taxable: number; igst: number; cgst: number; sgst: number; cess: number };
export type GstDoc = {
  id: string;
  kind: GstKind;
  number: string;
  date: string;
  dueDate: string;
  status: string;
  customerId: string;
  customerName: string;
  phone: string;
  gstin: string;
  gstTreatment: string;
  placeOfSupply: string;
  taxSpecification: string;
  location: string;
  reference: string;
  salesOrder: string;
  againstInvoice: string;
  taxable: number;
  igst: number;
  cgst: number;
  sgst: number;
  cess: number;
  roundOff: number;
  total: number;
  balance: number;
  vehicle: string;
  ewayBill: string;
  irnStatus: string;
  description: string;
  lines: GstLine[];
  hasDetail: boolean;
  modifiedAt: string;
  detailModifiedAt: string;
  goneAt: string;
  /** The day the invoice was last paid (Zoho's last_payment_date): when a paid invoice was settled. */
  lastPaymentDate?: string;
  /** TDS the customer kept back when paying (Zoho's tax_amount_withheld; known once the invoice is read in full). */
  tdsWithheld?: number;
  /** When the document was made in Zoho (its own time, e.g. 2026-11-11T22:52:51+0530). */
  createdAt?: string;
};

export const round2 = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
const num = (value: unknown) => {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value.replace(/,/g, "")) : NaN;
  return Number.isFinite(n) ? n : 0;
};
const str = (value: unknown) => (typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : "");
const arr = (value: unknown) => (Array.isArray(value) ? (value as Record<string, unknown>[]) : []);
const obj = (value: unknown) => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {});

/** The kinds of tax on a Zoho line tax: cgst, sgst (or utgst), igst, cess; from the name when the type is missing. */
function taxKind(tax: Record<string, unknown>): "igst" | "cgst" | "sgst" | "cess" | null {
  const type = str(tax["tax_specific_type"]).toLowerCase();
  const name = str(tax["tax_name"]).toLowerCase();
  const text = type || name;
  if (/igst/.test(text)) return "igst";
  if (/cgst/.test(text)) return "cgst";
  if (/sgst|utgst/.test(text)) return "sgst";
  if (/cess/.test(text)) return "cess";
  return null;
}

/** "Vehicle No : KA40B2602" in the notes, else the e-way bill's vehicle (not Zoho's "NIC1" placeholder). */
export function vehicleOf(notes: string, ewayVehicle: string): string {
  const fromNotes = /vehicle\s*(?:no\.?|number)?\s*[:\-]\s*([A-Z]{2}\s?[0-9]{1,2}\s?[A-Z]{0,3}\s?[0-9]{3,4})/i.exec(notes)?.[1];
  if (fromNotes) return fromNotes.replace(/\s+/g, "").toUpperCase();
  const v = ewayVehicle.replace(/\s+/g, "").toUpperCase();
  return /^[A-Z]{2}[0-9]{1,2}[A-Z]{0,3}[0-9]{3,4}$/.test(v) ? v : "";
}

/**
 * A Zoho Books invoice or credit note (the full record: GET invoices/{id} or creditnotes/{id}) as stored here. Each
 * line's taxable value is its total before tax (tax-inclusive lines have their tax taken out, and a discount given
 * on the whole document before tax is shared across the lines by value). Shipping is a line of its own.
 */
export function docFromZoho(raw: Record<string, unknown>, kind: GstKind): Omit<GstDoc, "goneAt"> {
  const inclusive = raw["is_inclusive_tax"] === true;
  const lineItems = arr(raw["line_items"]);
  const itemTotals = lineItems.map((line) => num(line["item_total"]));
  const linesSum = itemTotals.reduce((a, b) => a + b, 0);
  const entityDiscount = str(raw["discount_type"]) === "entity_level" && raw["is_discount_before_tax"] !== false ? num(raw["discount_total"]) : 0;
  const readLines = (takeTaxOut: boolean): GstLine[] => lineItems.map((line, index) => {
    const taxes = arr(line["line_item_taxes"]);
    const split = { igst: 0, cgst: 0, sgst: 0, cess: 0 };
    for (const tax of taxes) {
      const k = taxKind(tax);
      if (k) split[k] += num(tax["tax_amount"]);
    }
    const taxSum = split.igst + split.cgst + split.sgst + split.cess;
    let taxable = itemTotals[index]! - (takeTaxOut ? taxSum : 0);
    if (entityDiscount && linesSum) taxable -= (entityDiscount * itemTotals[index]!) / linesSum;
    const rate = num(line["tax_percentage"]) || (taxable ? round2(((split.igst + split.cgst + split.sgst) / taxable) * 100) : 0);
    return {
      name: str(line["name"]) || str(line["description"]),
      hsn: str(line["hsn_or_sac"]),
      qty: num(line["quantity"]),
      unit: str(line["unit"]),
      rate,
      taxable: round2(taxable),
      igst: round2(split.igst),
      cgst: round2(split.cgst),
      sgst: round2(split.sgst),
      cess: round2(split.cess),
    };
  });
  // Zoho gives a line's item_total before tax even on a "tax inclusive" invoice (14 Dec 2026: 420 Challakere counter
  // bills). Whichever reading adds up to Zoho's own total is used; tax is taken out only when that is the one.
  const extras = num(raw["roundoff_value"]) + num(raw["adjustment"]) + (num(raw["shipping_charge"]) ? num(raw["shipping_charge"]) : 0);
  const adds = (list: GstLine[]) => Math.abs(list.reduce((a, l) => a + l.taxable + l.igst + l.cgst + l.sgst + l.cess, 0) + extras - num(raw["total"])) <= 1;
  let lines = readLines(false);
  if (inclusive && !adds(lines)) {
    const taxOut = readLines(true);
    if (adds(taxOut)) lines = taxOut;
  }
  const shipping = inclusive ? num(raw["shipping_charge_exclusive_of_tax"]) || num(raw["shipping_charge"]) : num(raw["shipping_charge"]);
  if (shipping) {
    const split = { igst: 0, cgst: 0, sgst: 0, cess: 0 };
    for (const tax of arr(raw["shipping_charge_taxes"])) {
      const k = taxKind(tax);
      if (k) split[k] += num(tax["tax_amount"]);
    }
    lines.push({
      name: "Shipping charge", hsn: str(raw["shipping_charge_sac_code"]) || "996511", qty: 1, unit: "", rate: num(raw["shipping_charge_tax_percentage"]),
      taxable: round2(shipping), igst: round2(split.igst), cgst: round2(split.cgst), sgst: round2(split.sgst), cess: round2(split.cess),
    });
  }
  const sum = (k: "taxable" | "igst" | "cgst" | "sgst" | "cess") => round2(lines.reduce((a, l) => a + l[k], 0));
  const eway = obj(raw["eway_bill_details"]);
  const einvoice = obj(raw["einvoice_details"]);
  const contact = arr(raw["contact_persons_details"])[0] ?? {};
  const billing = obj(raw["billing_address"]);
  const isNote = kind === "credit_note";
  const against = isNote ? arr(raw["invoices"]).map((i) => str(i["invoice_number"])).filter(Boolean).join(", ") || str(raw["reference_invoice_number"]) : "";
  return {
    id: str(raw[isNote ? "creditnote_id" : "invoice_id"]),
    kind,
    number: str(raw[isNote ? "creditnote_number" : "invoice_number"]),
    date: str(raw["date"]).slice(0, 10),
    dueDate: str(raw["due_date"]).slice(0, 10),
    status: str(raw["status"]).toLowerCase(),
    customerId: str(raw["customer_id"]),
    customerName: str(raw["customer_name"]),
    phone: str(contact["mobile"]) || str(contact["phone"]) || str(billing["phone"]),
    gstin: (str(raw["gst_no"]) || str(raw["tax_reg_no"])).toUpperCase(),
    gstTreatment: str(raw["gst_treatment"]) || str(raw["tax_treatment"]),
    placeOfSupply: str(raw["place_of_supply"]).toUpperCase(),
    taxSpecification: str(raw["tax_specification"]),
    location: str(raw["location_name"]) || str(raw["branch_name"]),
    reference: str(raw["reference_number"]),
    salesOrder: str(raw["salesorder_number"]),
    againstInvoice: against,
    taxable: sum("taxable"),
    igst: sum("igst"),
    cgst: sum("cgst"),
    sgst: sum("sgst"),
    cess: sum("cess"),
    roundOff: round2(num(raw["roundoff_value"]) + num(raw["adjustment"])),
    total: round2(num(raw["total"])),
    balance: round2(num(raw[isNote ? "balance" : "balance"])),
    vehicle: vehicleOf(str(raw["notes"]), str(eway["vehicle_number"])),
    ewayBill: str(eway["eway_bill_number"]) || str(raw["ewaybill_number"]),
    irnStatus: str(einvoice["status"]),
    description: lines.map((l) => l.name).filter(Boolean).slice(0, 3).join(", "),
    lines,
    hasDetail: true,
    modifiedAt: str(raw["last_modified_time"]),
    detailModifiedAt: str(raw["last_modified_time"]),
    lastPaymentDate: lastPaymentOf(raw),
    tdsWithheld: round2(num(raw["tax_amount_withheld"])),
    createdAt: str(raw["created_time"]),
  };
}

/** The day an invoice was last paid: Zoho's last_payment_date, else the latest of its payments. */
function lastPaymentOf(raw: Record<string, unknown>) {
  const given = str(raw["last_payment_date"]).slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(given)) return given;
  return arr(raw["payments"]).map((p) => str(p["date"]).slice(0, 10)).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort().pop() ?? "";
}

/** The few fields Zoho's list gives (no lines, no GST split): enough to see that a document changed. */
export function stubFromZohoList(row: Record<string, unknown>, kind: GstKind) {
  const isNote = kind === "credit_note";
  return {
    id: str(row[isNote ? "creditnote_id" : "invoice_id"]),
    number: str(row[isNote ? "creditnote_number" : "invoice_number"]),
    date: str(row["date"]).slice(0, 10),
    dueDate: str(row["due_date"]).slice(0, 10),
    status: str(row["status"]).toLowerCase(),
    customerId: str(row["customer_id"]),
    customerName: str(row["customer_name"]),
    location: str(row["location_name"]),
    reference: str(row["reference_number"]),
    total: round2(num(row["total"])),
    balance: round2(num(row["balance"])),
    modifiedAt: str(row["last_modified_time"]),
    lastPaymentDate: isNote ? "" : lastPaymentOf(row),
    createdAt: str(row["created_time"]),
  };
}

/** Zoho's time text ("2026-12-12T16:16:31+0530") as an instant in ms, or NaN. */
export const zohoTime = (text: string) => Date.parse(text.replace(/([+-]\d{2})(\d{2})$/, "$1:$2"));
/** Does the stored copy need the full record read again? */
export const needsDetail = (doc: Pick<GstDoc, "hasDetail" | "modifiedAt" | "detailModifiedAt">) =>
  !doc.hasDetail || (doc.modifiedAt !== "" && zohoTime(doc.modifiedAt) !== zohoTime(doc.detailModifiedAt));

// ---------------------------------------------------------------- what counts

/** Documents in GST: not void, not draft, not removed from Zoho. */
export const countsForGst = (doc: Pick<GstDoc, "status" | "goneAt">) => !doc.goneAt && doc.status !== "void" && doc.status !== "draft";
/** Registered buyer (B2B): a GSTIN, and Zoho's treatment is a GST business or SEZ / deemed export. */
export const isB2B = (doc: Pick<GstDoc, "gstin" | "gstTreatment">) =>
  !!doc.gstin && !["consumer", "business_none", "overseas"].includes(doc.gstTreatment);
/** +1 for an invoice, −1 for a credit note (a return lowers sales and tax). */
export const signOf = (doc: Pick<GstDoc, "kind">) => (doc.kind === "credit_note" ? -1 : 1);
export const gstOf = (doc: Pick<GstDoc, "igst" | "cgst" | "sgst" | "cess">) => round2(doc.igst + doc.cgst + doc.sgst + doc.cess);

export type GstFilter = { from: string; to: string; location?: string | undefined; b2b?: "b2b" | "b2c" | undefined; search?: string | undefined };

/** The documents of a period (dates inclusive), oldest first. Void, draft and removed documents are left out. */
export function docsIn(docs: readonly GstDoc[], filter: GstFilter): GstDoc[] {
  const q = (filter.search ?? "").trim().toLowerCase();
  return docs
    .filter((d) => countsForGst(d) && d.date >= filter.from && d.date <= filter.to)
    .filter((d) => !filter.location || d.location === filter.location)
    .filter((d) => !filter.b2b || (filter.b2b === "b2b") === isB2B(d))
    .filter((d) => !q || [d.number, d.customerName, d.gstin, d.salesOrder, d.reference].some((t) => t.toLowerCase().includes(q)))
    .sort((a, b) => a.date.localeCompare(b.date) || a.number.localeCompare(b.number, "en", { numeric: true }));
}

/** Documents of the period that the copy has not read in full yet (their GST split is unknown). */
export const pendingIn = (docs: readonly GstDoc[], filter: Pick<GstFilter, "from" | "to">) =>
  docs.filter((d) => countsForGst(d) && d.date >= filter.from && d.date <= filter.to && needsDetail(d));

// ---------------------------------------------------------------- dates

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const monthNo = (day: string) => Number(day.slice(5, 7));
export const monthName = (day: string) => `${MONTHS[monthNo(day) - 1] ?? ""} ${day.slice(0, 4)}`;
export const dayText = (day: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return day;
  return `${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}`;
};
export const fyStartOf = (day: string) => (monthNo(day) >= 4 ? Number(day.slice(0, 4)) : Number(day.slice(0, 4)) - 1);
export const fyLabel = (start: number) => `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
/** The months (YYYY-MM) a period covers, in order. */
export function monthsBetween(from: string, to: string): string[] {
  const out: string[] = [];
  let y = Number(from.slice(0, 4)), m = Number(from.slice(5, 7));
  const endY = Number(to.slice(0, 4)), endM = Number(to.slice(5, 7));
  while ((y < endY || (y === endY && m <= endM)) && out.length < 240) {
    out.push(`${y}-${String(m).padStart(2, "0")}`);
    m += 1;
    if (m > 12) { m = 1; y += 1; }
  }
  return out;
}

/** "Paid", "Overdue", "Partly paid" or "Unpaid", as the CA's sheet writes it (credit notes: "Adjusted" / "Open"). */
export function paymentStatus(doc: Pick<GstDoc, "kind" | "balance" | "total" | "dueDate" | "status">, today: string): string {
  if (doc.kind === "credit_note") return doc.balance > 0 ? "Open" : "Adjusted";
  if (doc.balance <= 0.004) return "Paid";
  if (doc.dueDate && doc.dueDate < today) return "Overdue";
  return doc.balance < doc.total ? "Partly paid" : "Unpaid";
}

// ---------------------------------------------------------------- totals

export type GstTotals = { count: number; taxable: number; igst: number; cgst: number; sgst: number; cess: number; gst: number; total: number; received: number; balance: number };
export const EMPTY_TOTALS: GstTotals = { count: 0, taxable: 0, igst: 0, cgst: 0, sgst: 0, cess: 0, gst: 0, total: 0, received: 0, balance: 0 };

/** Totals with returns taken off (credit notes count negative). */
export function totalsOf(docs: readonly GstDoc[]): GstTotals {
  const t = { ...EMPTY_TOTALS };
  for (const d of docs) {
    const s = signOf(d);
    t.count += 1;
    t.taxable += s * d.taxable;
    t.igst += s * d.igst;
    t.cgst += s * d.cgst;
    t.sgst += s * d.sgst;
    t.cess += s * d.cess;
    t.total += s * d.total;
    if (d.kind === "invoice") { t.received += d.total - d.balance; t.balance += d.balance; }
  }
  for (const k of ["taxable", "igst", "cgst", "sgst", "cess", "total", "received", "balance"] as const) t[k] = round2(t[k]);
  t.gst = round2(t.igst + t.cgst + t.sgst + t.cess);
  return t;
}

export type MonthRow = GstTotals & { month: string; invoices: number; creditNotes: number };
/** One row per month of the period (months without sales included, as in the CA's "Sum" tab). */
export function monthSummary(docs: readonly GstDoc[], from: string, to: string): MonthRow[] {
  return monthsBetween(from, to).map((month) => {
    const mine = docs.filter((d) => d.date.startsWith(month));
    return { month, ...totalsOf(mine), invoices: mine.filter((d) => d.kind === "invoice").length, creditNotes: mine.filter((d) => d.kind === "credit_note").length };
  });
}

export type PartyRow = GstTotals & { key: string; name: string; gstin: string; state: string };
/** Party-wise (GSTIN, else the customer): what each bought and owes. Biggest first. */
export function partySummary(docs: readonly GstDoc[]): PartyRow[] {
  const groups = new Map<string, GstDoc[]>();
  for (const d of docs) {
    const key = d.gstin || `name:${d.customerName.toLowerCase()}`;
    groups.set(key, [...(groups.get(key) ?? []), d]);
  }
  return [...groups.entries()]
    .map(([key, list]) => ({ key, name: list[list.length - 1]!.customerName, gstin: list[0]!.gstin, state: stateText(list[0]!.placeOfSupply, list[0]!.gstin), ...totalsOf(list) }))
    .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
}

export type RateRow = { rate: number; taxable: number; igst: number; cgst: number; sgst: number; cess: number };
/** Lines of documents grouped by tax rate (returns negative). */
export function rateSummary(docs: readonly GstDoc[]): RateRow[] {
  const map = new Map<number, RateRow>();
  for (const d of docs) for (const l of d.lines) {
    const row = map.get(l.rate) ?? { rate: l.rate, taxable: 0, igst: 0, cgst: 0, sgst: 0, cess: 0 };
    const s = signOf(d);
    row.taxable += s * l.taxable; row.igst += s * l.igst; row.cgst += s * l.cgst; row.sgst += s * l.sgst; row.cess += s * l.cess;
    map.set(l.rate, row);
  }
  return [...map.values()].map((r) => ({ rate: r.rate, taxable: round2(r.taxable), igst: round2(r.igst), cgst: round2(r.cgst), sgst: round2(r.sgst), cess: round2(r.cess) }))
    .sort((a, b) => a.rate - b.rate);
}

export type HsnRow = { supply: "B2B" | "B2C"; hsn: string; description: string; uqc: string; qty: number; value: number; rate: number; taxable: number; igst: number; cgst: number; sgst: number; cess: number };
/** UQC (GST unit code) for Zoho's unit. */
export function uqcOf(unit: string): string {
  const u = unit.trim().toLowerCase().replace(/\.$/, "");
  if (["kg", "kgs", "kilogram", "kilograms"].includes(u)) return "KGS";
  if (["qtl", "quintal", "quintals"].includes(u)) return "QTL";
  if (["bag", "bags"].includes(u)) return "BAG";
  if (["ton", "tons", "tonne", "tonnes", "mt"].includes(u)) return "MTS";
  if (["g", "gm", "gms", "gram", "grams"].includes(u)) return "GMS";
  if (["l", "ltr", "ltrs", "litre", "litres"].includes(u)) return "LTR";
  if (["pcs", "pc", "piece", "pieces", "nos", "no", "unit", "units"].includes(u)) return "NOS";
  if (["box", "boxes"].includes(u)) return "BOX";
  if (["pkt", "packet", "packets"].includes(u)) return "PAC";
  return u ? "OTH" : "NA";
}
/** GSTR-1 table 12: per HSN, unit and rate, B2B and B2C apart (returns taken off). */
export function hsnSummary(docs: readonly GstDoc[]): HsnRow[] {
  const map = new Map<string, HsnRow>();
  for (const d of docs) for (const l of d.lines) {
    const supply = isB2B(d) ? "B2B" : "B2C";
    const uqc = uqcOf(l.unit);
    const key = `${supply}|${l.hsn}|${uqc}|${l.rate}`;
    const row = map.get(key) ?? { supply, hsn: l.hsn, description: l.name, uqc, qty: 0, value: 0, rate: l.rate, taxable: 0, igst: 0, cgst: 0, sgst: 0, cess: 0 };
    const s = signOf(d);
    row.qty += s * l.qty;
    row.taxable += s * l.taxable;
    row.igst += s * l.igst; row.cgst += s * l.cgst; row.sgst += s * l.sgst; row.cess += s * l.cess;
    row.value += s * (l.taxable + l.igst + l.cgst + l.sgst + l.cess);
    map.set(key, row);
  }
  return [...map.values()]
    .map((r) => ({ ...r, qty: round2(r.qty), value: round2(r.value), taxable: round2(r.taxable), igst: round2(r.igst), cgst: round2(r.cgst), sgst: round2(r.sgst), cess: round2(r.cess) }))
    .sort((a, b) => a.supply.localeCompare(b.supply) || a.hsn.localeCompare(b.hsn) || a.rate - b.rate);
}

export type SeriesRow = { series: string; nature: string; from: string; to: string; total: number; cancelled: number; net: number };
/** "CLKINV1212260438" → "CLKINV"; "SB2026-27-7918" → "SB2026-27-"; the running number is the last run of digits. */
export const seriesOf = (number: string) => /^(.*?)(\d+)([A-Z]?)$/.exec(number)?.[1] ?? number;
/** GSTR-1 table 13 (documents issued): per series, first and last number, how many, how many cancelled (void). */
export function documentsIssued(allDocs: readonly GstDoc[], from: string, to: string): SeriesRow[] {
  const map = new Map<string, GstDoc[]>();
  for (const d of allDocs) {
    if (d.goneAt || d.status === "draft" || d.date < from || d.date > to) continue;
    const key = `${d.kind}|${seriesOf(d.number)}`;
    map.set(key, [...(map.get(key) ?? []), d]);
  }
  return [...map.entries()].map(([key, list]) => {
    const sorted = [...list].sort((a, b) => a.number.localeCompare(b.number, "en", { numeric: true }));
    const cancelled = list.filter((d) => d.status === "void").length;
    return {
      series: key.split("|")[1] ?? "", nature: key.startsWith("credit_note") ? "Credit Note" : "Invoices for outward supply",
      from: sorted[0]!.number, to: sorted[sorted.length - 1]!.number, total: list.length, cancelled, net: list.length - cancelled,
    };
  }).sort((a, b) => a.nature.localeCompare(b.nature) || a.series.localeCompare(b.series));
}

/** B2C large: inter-state supply to an unregistered buyer above ₹1,00,000 (GSTR-1 table 5, from 1 Aug 2024). */
export const B2CL_LIMIT = 100_000;
export const isB2CL = (doc: Pick<GstDoc, "kind" | "gstin" | "gstTreatment" | "taxSpecification" | "igst" | "total">) =>
  doc.kind === "invoice" && !isB2B(doc) && (doc.taxSpecification === "inter" || doc.igst > 0) && doc.total > B2CL_LIMIT;

/** GSTR-3B 3.1: (a) taxable outward supplies, (c) nil-rated and exempt, both net of credit notes. */
export function gstr3b(docs: readonly GstDoc[]) {
  const a = { taxable: 0, igst: 0, cgst: 0, sgst: 0, cess: 0 };
  let nilExempt = 0;
  for (const d of docs) for (const l of d.lines) {
    const s = signOf(d);
    if (l.rate > 0 || l.igst + l.cgst + l.sgst > 0) { a.taxable += s * l.taxable; a.igst += s * l.igst; a.cgst += s * l.cgst; a.sgst += s * l.sgst; a.cess += s * l.cess; }
    else nilExempt += s * l.taxable;
  }
  return { taxable: round2(a.taxable), igst: round2(a.igst), cgst: round2(a.cgst), sgst: round2(a.sgst), cess: round2(a.cess), nilExempt: round2(nilExempt) };
}

// ---------------------------------------------------------------- checks before filing

export type GstCheck = { level: "error" | "warning"; text: string; docs: string[] };

/** What the CA would query: unread documents, wrong GSTINs, wrong tax type, totals that do not add up, HSN codes. */
export function gstChecks(allDocs: readonly GstDoc[], filter: Pick<GstFilter, "from" | "to">): GstCheck[] {
  const docs = docsIn(allDocs, filter);
  const out: GstCheck[] = [];
  const add = (level: GstCheck["level"], text: string, list: GstDoc[]) => { if (list.length) out.push({ level, text, docs: list.map((d) => d.number) }); };
  const pending = pendingIn(allDocs, filter);
  add("error", `${pending.length} document${pending.length === 1 ? " is" : "s are"} not read from Zoho yet, so their GST is not in these totals. Press Sync with Zoho.`, pending);
  add("error", "GSTIN looks wrong (format or check character)", docs.filter((d) => d.gstin && gstinProblem(d.gstin)));
  add("error", "Marked as a registered business in Zoho, but no GSTIN", docs.filter((d) => !d.gstin && /business_gst|business_registered_composition|business_sez|deemed_export/.test(d.gstTreatment)));
  add("error", "Same-state sale charged IGST (should be CGST + SGST)", docs.filter((d) => d.taxSpecification === "intra" && d.igst > 0));
  add("error", "Other-state sale charged CGST + SGST (should be IGST)", docs.filter((d) => d.taxSpecification === "inter" && d.cgst + d.sgst > 0));
  add("error", "CGST and SGST are not equal", docs.filter((d) => Math.abs(d.cgst - d.sgst) > 0.02));
  add("error", "Taxable value + GST + round off is not the document total", docs.filter((d) => d.hasDetail && Math.abs(d.taxable + gstOf(d) + d.roundOff - d.total) > 1));
  add("warning", "Buyer's GSTIN is of another state than the place of supply", docs.filter((d) => d.gstin && GSTIN_RE.test(d.gstin) && stateCodeOf(d.placeOfSupply) !== null && stateCodeOf(d.placeOfSupply) !== Number(d.gstin.slice(0, 2))));
  add("warning", "Line without HSN code", docs.filter((d) => d.lines.some((l) => !l.hsn)));
  add("warning", "HSN code shorter than 6 digits (6 needed on B2B invoices above ₹5 crore turnover)", docs.filter((d) => isB2B(d) && d.lines.some((l) => l.hsn && l.hsn.replace(/\D/g, "").length < 6)));
  add("warning", "B2B invoice without an e-invoice (IRN) in Zoho", docs.filter((d) => d.kind === "invoice" && isB2B(d) && d.hasDetail && d.irnStatus !== "pushed" && d.irnStatus !== "generated"));
  add("warning", "Credit note not linked to an invoice", docs.filter((d) => d.kind === "credit_note" && !d.againstInvoice));
  return out;
}

// ---------------------------------------------------------------- website orders ↔ Zoho (both ways)

export type SiteOrderLite = { orderNo: string; status: string; total: number; createdAt: string; salesOrderNumber: string; invoiceId: string; invoiceNumber: string };
export type ReconRow = { kind: "no_invoice" | "amount" | "void_open" | "unlinked" | "gone"; orderNo: string; invoice: string; date: string; site: number; zoho: number; text: string };
const SHIPPED = new Set(["Dispatched", "Out for Delivery", "Delivered"]);

/**
 * Website → Zoho: a dispatched or delivered order has a Zoho invoice, of the same amount (₹1 rounding allowed), not
 * void unless the order is cancelled. Zoho → website: an invoice made from a website sales order is linked to it.
 * Sales billed only in Zoho (Head Office, godown counters) are not problems and are not listed.
 */
export function reconcile(orders: readonly SiteOrderLite[], allDocs: readonly GstDoc[], from: string, to: string): ReconRow[] {
  const byId = new Map(allDocs.filter((d) => d.kind === "invoice").map((d) => [d.id, d] as const));
  const bySo = new Map<string, GstDoc>();
  for (const d of allDocs) if (d.kind === "invoice" && d.salesOrder && d.status !== "void" && !d.goneAt) bySo.set(d.salesOrder, d);
  const out: ReconRow[] = [];
  const linked = new Set<string>();
  for (const o of orders) {
    const day = o.createdAt.slice(0, 10);
    const invoice = (o.invoiceId && byId.get(o.invoiceId)) || (o.salesOrderNumber ? bySo.get(o.salesOrderNumber) : undefined);
    if (invoice) linked.add(invoice.id);
    if (day < from || day > to) continue;
    if (o.status === "Cancelled") continue;
    if (!invoice) {
      if (SHIPPED.has(o.status)) out.push({ kind: "no_invoice", orderNo: o.orderNo, invoice: o.invoiceNumber, date: day, site: o.total, zoho: 0,
        text: o.invoiceNumber ? `Zoho invoice ${o.invoiceNumber} is not in the copy (deleted in Zoho?)` : `${o.status} on the website, no Zoho invoice yet` });
      continue;
    }
    if (invoice.goneAt) out.push({ kind: "gone", orderNo: o.orderNo, invoice: invoice.number, date: day, site: o.total, zoho: invoice.total, text: "The Zoho invoice was deleted in Zoho" });
    else if (invoice.status === "void") out.push({ kind: "void_open", orderNo: o.orderNo, invoice: invoice.number, date: day, site: o.total, zoho: invoice.total, text: "Void in Zoho, but the order is not cancelled on the website" });
    else if (Math.abs(invoice.total - o.total) > 1) out.push({ kind: "amount", orderNo: o.orderNo, invoice: invoice.number, date: day, site: o.total, zoho: invoice.total, text: `Amounts differ by ₹${round2(Math.abs(invoice.total - o.total)).toLocaleString("en-IN")}` });
  }
  const siteSo = new Set(orders.map((o) => o.salesOrderNumber).filter(Boolean));
  for (const d of allDocs) {
    if (d.kind !== "invoice" || !countsForGst(d) || d.date < from || d.date > to || linked.has(d.id)) continue;
    if (d.salesOrder && siteSo.has(d.salesOrder)) out.push({ kind: "unlinked", orderNo: "", invoice: d.number, date: d.date, site: 0, zoho: d.total, text: `Another Zoho invoice for website sales order ${d.salesOrder} (made twice?)` });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

// ---------------------------------------------------------------- the CA's workbook + GSTR-1 tabs

const d8 = (day: string): XlsxCell => (day ? { date: day } : "");
const money = (n: number) => round2(n);

/** "Sales" tab, the CA's columns first (Month … State code), then the split Zoho gives. Month blocks with totals. */
export const SALES_HEADERS = [
  "Month", "Date", "Party Name", "Phone No.", "Party's GSTIN No.", "Order No.", "Invoice No.", "Transaction Type", "Due Date", "Payment Status",
  "Total Amount", "Received Amount", "Balance Amount", "Description", "Vehicle Number", "Location", "Gross", "GST", "State code",
  "IGST", "CGST", "SGST", "Cess", "Round off", "HSN", "B2B / B2C", "Against invoice",
];

export function salesSheet(docs: readonly GstDoc[], today: string, title: string): XlsxSheet {
  const rows: XlsxCell[][] = [[title], SALES_HEADERS];
  const bold = [0, 1];
  const totalRow = (label: string, t: GstTotals) => {
    bold.push(rows.length);
    rows.push([label, "", "", "", "", "", "", "", "", "", t.total, t.received, t.balance, "", "", "", t.taxable, t.gst, "", t.igst, t.cgst, t.sgst, t.cess]);
  };
  let block: GstDoc[] = [];
  const flush = () => { if (block.length) totalRow(`Total ${monthName(block[0]!.date)}`, totalsOf(block)); block = []; };
  for (const d of docs) {
    if (block.length && block[0]!.date.slice(0, 7) !== d.date.slice(0, 7)) flush();
    block.push(d);
    const s = signOf(d);
    rows.push([
      monthNo(d.date), d8(d.date), d.customerName, d.phone, d.gstin, d.salesOrder || d.reference, d.number, d.kind === "credit_note" ? "Sale Return" : "Sale",
      d8(d.dueDate), paymentStatus(d, today), money(s * d.total), d.kind === "invoice" ? money(d.total - d.balance) : 0, d.kind === "invoice" ? d.balance : 0,
      d.description, d.vehicle, d.location, money(s * d.taxable), money(s * gstOf(d)), stateText(d.placeOfSupply, d.gstin) || (isB2B(d) ? "" : "B2c"),
      money(s * d.igst), money(s * d.cgst), money(s * d.sgst), money(s * d.cess), money(s * d.roundOff),
      [...new Set(d.lines.map((l) => l.hsn).filter(Boolean))].join(", "), isB2B(d) ? "B2B" : "B2C", d.againstInvoice,
    ]);
  }
  flush();
  totalRow("Grand total", totalsOf(docs));
  return { name: "Sales", rows, boldRows: bold, widths: [7, 11, 34, 15, 18, 18, 18, 12, 11, 12, 14, 14, 14, 28, 13, 22, 14, 12, 16, 12, 12, 12, 9, 9, 18, 8, 16] };
}

/** "Sum" tab: the CA's "GST 1" table (Month, Gross, IGST, CGST, SGST, Total), plus cess and counts. */
export function sumSheet(docs: readonly GstDoc[], from: string, to: string): XlsxSheet {
  const months = monthSummary(docs, from, to);
  const rows: XlsxCell[][] = [["GST 1"], ["Month", "Gross", "IGST", "CGST", "SGST", "Total", "Cess", "Invoices", "Credit notes", "Month name"]];
  for (const m of months) rows.push([monthNo(`${m.month}-01`), m.taxable, m.igst, m.cgst, m.sgst, m.total, m.cess, m.invoices, m.creditNotes, monthName(`${m.month}-01`)]);
  const t = totalsOf(docs);
  rows.push(["Total", t.taxable, t.igst, t.cgst, t.sgst, t.total, t.cess, months.reduce((a, m) => a + m.invoices, 0), months.reduce((a, m) => a + m.creditNotes, 0)]);
  return { name: "Sum", rows, boldRows: [0, 1, rows.length - 1], widths: [8, 16, 14, 14, 14, 16, 10, 10, 12, 16] };
}

/** "Povt" tab: the CA's pivot (Month › Date › Party › GSTIN › Invoice › State code, Sum of Total, Sum of Gross). */
export function povtSheet(docs: readonly GstDoc[]): XlsxSheet {
  const rows: XlsxCell[][] = [["", "", "", "", "", "", "Values", ""], ["Month", "Date", "Party Name", "Party's GSTIN No.", "Invoice No.", "State code", "Sum of Total Amount", "Sum of Gross"]];
  const bold = [0, 1];
  let lastMonth = "", lastDate = "";
  for (const d of docs) {
    const month = d.date.slice(0, 7);
    if (lastMonth && month !== lastMonth) {
      const t = totalsOf(docs.filter((x) => x.date.startsWith(lastMonth)));
      bold.push(rows.length);
      rows.push([`${monthNo(`${lastMonth}-01`)} Total`, "", "", "", "", "", t.total, t.taxable]);
    }
    const s = signOf(d);
    rows.push([month !== lastMonth ? monthNo(d.date) : "", d.date !== lastDate ? dayText(d.date) : "", d.customerName, d.gstin, d.number,
      stateText(d.placeOfSupply, d.gstin), money(s * d.total), money(s * d.taxable)]);
    lastMonth = month;
    lastDate = d.date;
  }
  if (lastMonth) {
    const t = totalsOf(docs.filter((x) => x.date.startsWith(lastMonth)));
    bold.push(rows.length);
    rows.push([`${monthNo(`${lastMonth}-01`)} Total`, "", "", "", "", "", t.total, t.taxable]);
  }
  const t = totalsOf(docs);
  bold.push(rows.length);
  rows.push(["Grand Total", "", "", "", "", "", t.total, t.taxable]);
  return { name: "Povt", rows, boldRows: bold, widths: [12, 12, 34, 18, 18, 18, 18, 16] };
}

export const stateCodeSheet = (): XlsxSheet => ({
  name: "State code",
  rows: [["State code"], ...[...GST_STATES].sort((a, b) => a.name.localeCompare(b.name)).map((s) => [`${s.code}-${s.name}`])],
  boldRows: [0],
  widths: [36],
});

/** GSTR-1 4A (B2B): one row per invoice and tax rate, as the GST portal's B2B sheet. */
export function b2bSheet(docs: readonly GstDoc[]): XlsxSheet {
  const rows: XlsxCell[][] = [["GSTIN/UIN of Recipient", "Receiver Name", "Invoice Number", "Invoice date", "Invoice Value", "Place Of Supply", "Reverse Charge",
    "Applicable % of Tax Rate", "Invoice Type", "E-Commerce GSTIN", "Rate", "Taxable Value", "IGST", "CGST", "SGST", "Cess Amount"]];
  for (const d of docs) {
    if (d.kind !== "invoice" || !isB2B(d)) continue;
    for (const r of rateSummary([d])) rows.push([d.gstin, d.customerName, d.number, d8(d.date), d.total, stateText(d.placeOfSupply, d.gstin), "N", "",
      /sez/.test(d.gstTreatment) ? "SEZ supplies with payment" : /deemed/.test(d.gstTreatment) ? "Deemed Exp" : "Regular B2B", "", r.rate, r.taxable, r.igst, r.cgst, r.sgst, r.cess]);
  }
  return { name: "B2B", rows, boldRows: [0], widths: [18, 30, 18, 12, 14, 20, 8, 8, 16, 14, 6, 14, 12, 12, 12, 10] };
}

/** GSTR-1 5 (B2C large) and 7 (B2C small: by place of supply and rate), returns to unregistered buyers taken off. */
export function b2cSheet(docs: readonly GstDoc[]): XlsxSheet {
  const rows: XlsxCell[][] = [["B2C large (table 5): inter-state, unregistered, invoice above ₹1,00,000"],
    ["Invoice Number", "Invoice date", "Invoice Value", "Place Of Supply", "Rate", "Taxable Value", "IGST", "Cess Amount"]];
  const bold = [0, 1];
  const large = docs.filter(isB2CL);
  for (const d of large) for (const r of rateSummary([d])) rows.push([d.number, d8(d.date), d.total, stateText(d.placeOfSupply), r.rate, r.taxable, r.igst, r.cess]);
  rows.push([]);
  bold.push(rows.length, rows.length + 1);
  rows.push(["B2C small (table 7): by place of supply and rate"]);
  rows.push(["Type", "Place Of Supply", "Rate", "Taxable Value", "IGST", "CGST", "SGST", "Cess Amount"]);
  const small = new Map<string, RateRow & { pos: string }>();
  for (const d of docs) {
    if (isB2B(d) || isB2CL(d)) continue;
    for (const r of rateSummary([d])) {
      const pos = stateText(d.placeOfSupply) || "29-Karnataka";
      const key = `${pos}|${r.rate}`;
      const row = small.get(key) ?? { pos, rate: r.rate, taxable: 0, igst: 0, cgst: 0, sgst: 0, cess: 0 };
      row.taxable += r.taxable; row.igst += r.igst; row.cgst += r.cgst; row.sgst += r.sgst; row.cess += r.cess;
      small.set(key, row);
    }
  }
  for (const r of [...small.values()].sort((a, b) => a.pos.localeCompare(b.pos) || a.rate - b.rate))
    rows.push(["OE", r.pos, r.rate, money(r.taxable), money(r.igst), money(r.cgst), money(r.sgst), money(r.cess)]);
  return { name: "B2C", rows, boldRows: bold, widths: [20, 20, 14, 20, 8, 14, 12, 12] };
}

/** GSTR-1 9B: credit notes (registered and unregistered buyers). */
export function notesSheet(docs: readonly GstDoc[]): XlsxSheet {
  const rows: XlsxCell[][] = [["GSTIN/UIN of Recipient", "Receiver Name", "Note Number", "Note Date", "Note Type", "Against invoice", "Place Of Supply", "Reverse Charge",
    "Note Supply Type", "Note Value", "Rate", "Taxable Value", "IGST", "CGST", "SGST", "Cess Amount", "Registered"]];
  for (const d of docs) {
    if (d.kind !== "credit_note") continue;
    for (const r of rateSummary([{ ...d, kind: "invoice" }])) rows.push([d.gstin, d.customerName, d.number, d8(d.date), "C", d.againstInvoice, stateText(d.placeOfSupply, d.gstin), "N",
      "Regular B2B", d.total, r.rate, r.taxable, r.igst, r.cgst, r.sgst, r.cess, isB2B(d) ? "Yes (CDNR)" : "No (CDNUR)"]);
  }
  return { name: "Credit notes", rows, boldRows: [0], widths: [18, 30, 18, 12, 8, 18, 20, 8, 12, 14, 6, 14, 12, 12, 12, 10, 12] };
}

export function hsnSheet(docs: readonly GstDoc[]): XlsxSheet {
  const rows: XlsxCell[][] = [["Supply", "HSN", "Description", "UQC", "Total Quantity", "Total Value", "Rate", "Taxable Value", "Integrated Tax Amount", "Central Tax Amount", "State/UT Tax Amount", "Cess Amount"]];
  for (const r of hsnSummary(docs)) rows.push([r.supply, r.hsn, r.description, r.uqc, r.qty, r.value, r.rate, r.taxable, r.igst, r.cgst, r.sgst, r.cess]);
  return { name: "HSN", rows, boldRows: [0], widths: [8, 12, 30, 8, 14, 16, 6, 16, 16, 16, 16, 12] };
}

export function docsSheet(allDocs: readonly GstDoc[], from: string, to: string): XlsxSheet {
  const rows: XlsxCell[][] = [["Nature of Document", "Series", "Sr. No. From", "Sr. No. To", "Total Number", "Cancelled", "Net issued"]];
  for (const s of documentsIssued(allDocs, from, to)) rows.push([s.nature, s.series, s.from, s.to, s.total, s.cancelled, s.net]);
  return { name: "Documents", rows, boldRows: [0], widths: [28, 14, 20, 20, 12, 10, 10] };
}

export function summarySheet(docs: readonly GstDoc[], allDocs: readonly GstDoc[], filter: GstFilter, company: string, periodText: string): XlsxSheet {
  const t = totalsOf(docs);
  const b2b = totalsOf(docs.filter(isB2B));
  const b2c = totalsOf(docs.filter((d) => !isB2B(d)));
  const r3b = gstr3b(docs);
  const checks = gstChecks(allDocs, filter);
  const rows: XlsxCell[][] = [
    [`${company} — GST report`], [periodText], ["Read from Zoho Books; every amount is Zoho's own (returns taken off)."], [],
    ["", "Documents", "Taxable (Gross)", "IGST", "CGST", "SGST", "Cess", "Total"],
    ["B2B (registered buyers)", b2b.count, b2b.taxable, b2b.igst, b2b.cgst, b2b.sgst, b2b.cess, b2b.total],
    ["B2C (unregistered buyers)", b2c.count, b2c.taxable, b2c.igst, b2c.cgst, b2c.sgst, b2c.cess, b2c.total],
    ["Total", t.count, t.taxable, t.igst, t.cgst, t.sgst, t.cess, t.total], [],
    ["GSTR-3B 3.1", "", "Taxable value", "IGST", "CGST", "SGST", "Cess"],
    ["(a) Outward taxable supplies", "", r3b.taxable, r3b.igst, r3b.cgst, r3b.sgst, r3b.cess],
    ["(c) Nil rated and exempted", "", r3b.nilExempt], [],
    ["Rate", "", "Taxable value", "IGST", "CGST", "SGST", "Cess"],
    ...rateSummary(docs).map((r): XlsxCell[] => [`${r.rate}%`, "", r.taxable, r.igst, r.cgst, r.sgst, r.cess]), [],
    ["Checks before filing"],
    ...(checks.length ? checks.map((c): XlsxCell[] => [c.level === "error" ? "Fix" : "Look", c.text, c.docs.slice(0, 30).join(", ") + (c.docs.length > 30 ? ` … +${c.docs.length - 30}` : "")]) : [["OK", "No problems found"]]),
  ];
  const bold = [0, 4, 7, 9, 13];
  bold.push(rows.findIndex((r) => r[0] === "Checks before filing"));
  return { name: "Summary", rows, boldRows: bold, widths: [30, 12, 16, 14, 14, 14, 10, 16] };
}

/** The whole workbook: Summary, the CA's Sales / Sum / Povt / State code, then the GSTR-1 tabs and Documents. */
export function gstWorkbook(allDocs: readonly GstDoc[], filter: GstFilter, company: string, periodText: string, today: string): XlsxSheet[] {
  const docs = docsIn(allDocs, filter);
  return [
    summarySheet(docs, allDocs, filter, company, periodText),
    salesSheet(docs, today, `${company} — Sales ${periodText}`),
    sumSheet(docs, filter.from, filter.to),
    povtSheet(docs),
    b2bSheet(docs),
    b2cSheet(docs),
    notesSheet(docs),
    hsnSheet(docs),
    docsSheet(allDocs, filter.from, filter.to),
    stateCodeSheet(),
  ];
}

export const gstFileName = (slug: string) => `GST-report-${slug}.xlsx`;
