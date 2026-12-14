/*
 * The copy of a Zoho purchase order kept for the purchase register and the lorry (PO) profit report (client, 14 Dec
 * 2026). Zoho's own answer is read as it is: the GST split from the order's taxes, the TDS Zoho withheld ("Amount
 * Withheld", e.g. 0.1% on purchases above ₹10 crore turnover) and the vendor's bills against the order.
 * Pure (no app imports), so the node tests load it.
 */

export type PoLine = { name: string; hsn: string; qty: number; unit: string; rate: number; taxable: number; tax: number };
export type PoBill = { id: string; number: string; status: string; date: string; dueDate: string; total: number; balance: number };
export type PurchaseOrder = {
  id: string;
  number: string;
  date: string;
  deliveryDate: string;
  status: string;
  billedStatus: string;
  receivedStatus: string;
  vendorId: string;
  vendorName: string;
  gstin: string;
  gstTreatment: string;
  sourceOfSupply: string;
  destinationOfSupply: string;
  location: string;
  reference: string;
  /** Zoho's payment terms in days (Net 5 = 5, Due on receipt = 0); null when Zoho gave none. */
  paymentTerms: number | null;
  paymentTermsLabel: string;
  /** Before GST (Zoho's sub total less any discount on the whole order). */
  taxable: number;
  igst: number;
  cgst: number;
  sgst: number;
  cess: number;
  /** TDS Zoho withheld from the vendor's payment. */
  tds: number;
  tdsName: string;
  roundOff: number;
  /** Zoho's total: paid to the vendor, after the TDS withheld. */
  total: number;
  quantity: number;
  description: string;
  lines: PoLine[];
  bills: PoBill[];
  hasDetail: boolean;
  /** When the order was made in Zoho (Zoho's own time, e.g. 2026-11-11T22:52:51+0530). */
  createdAt: string;
  modifiedAt: string;
  detailModifiedAt: string;
  goneAt: string;
};

export const round2 = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
const num = (value: unknown) => {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value.replace(/,/g, "")) : NaN;
  return Number.isFinite(n) ? n : 0;
};
const str = (value: unknown) => (typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : "");
const arr = (value: unknown) => (Array.isArray(value) ? (value as Record<string, unknown>[]) : []);

function taxKind(name: string): "igst" | "cgst" | "sgst" | "cess" | null {
  const text = name.toLowerCase();
  if (/igst/.test(text)) return "igst";
  if (/cgst/.test(text)) return "cgst";
  if (/sgst|utgst/.test(text)) return "sgst";
  if (/cess/.test(text)) return "cess";
  return null;
}

/** GST with the TDS added back: the order's value with GST (Zoho's total + the TDS withheld). */
export const poWithGst = (po: Pick<PurchaseOrder, "total" | "tds">) => round2(po.total + po.tds);
/** All the GST on the order. */
export const poGst = (po: Pick<PurchaseOrder, "igst" | "cgst" | "sgst" | "cess">) => round2(po.igst + po.cgst + po.sgst + po.cess);

/**
 * A purchase order as Zoho returns it in full (GET purchaseorders/{id}, Zoho Inventory or Books). The TDS is Zoho's
 * tds_amount (or the sum of its TDS lines); where Zoho gives none but the total is short of sub total + GST + round
 * off, the shortfall is the amount withheld.
 */
export function poFromZoho(raw: Record<string, unknown>): Omit<PurchaseOrder, "goneAt"> {
  const lineItems = arr(raw["line_items"]);
  const lines: PoLine[] = lineItems.map((line) => {
    const tax = arr(line["line_item_taxes"]).reduce((a, t) => a + num(t["tax_amount"]), 0);
    return {
      name: str(line["name"]) || str(line["description"]),
      hsn: str(line["hsn_or_sac"]),
      qty: num(line["quantity"]),
      unit: str(line["unit"]),
      rate: num(line["rate"]),
      taxable: round2(num(line["item_total"])),
      tax: round2(tax),
    };
  });
  const split = { igst: 0, cgst: 0, sgst: 0, cess: 0 };
  const taxes = arr(raw["taxes"]);
  if (taxes.length) {
    for (const t of taxes) { const k = taxKind(str(t["tax_name"])); if (k) split[k] += num(t["tax_amount"]); }
  } else {
    for (const line of lineItems) for (const t of arr(line["line_item_taxes"])) { const k = taxKind(str(t["tax_name"])); if (k) split[k] += num(t["tax_amount"]); }
  }
  const gst = split.igst + split.cgst + split.sgst + split.cess;
  const taxTotal = num(raw["tax_total"]) || gst;
  const discount = num(raw["discount_total"]) || 0;
  const subTotal = num(raw["sub_total"]) || lines.reduce((a, l) => a + l.taxable, 0);
  const taxable = round2(subTotal - (raw["is_discount_before_tax"] === false ? 0 : discount));
  const roundOff = round2(num(raw["adjustment"]) + num(raw["roundoff_value"]));
  const total = round2(num(raw["total"]));
  let tds = num(raw["tds_amount"]);
  if (!tds) tds = arr(raw["tds_summary"]).reduce((a, t) => a + num(t["tds_amount"]), 0);
  if (!tds) tds = lineItems.reduce((a, l) => a + num(l["tds_tax_amount"]), 0);
  if (!tds) {
    const short = round2(taxable + taxTotal + roundOff - (raw["is_discount_before_tax"] === false ? discount : 0) - total);
    if (short > 0.005 && short < Math.max(1, taxable * 0.05)) tds = short;
  }
  const bills: PoBill[] = arr(raw["bills"]).map((b) => ({
    id: str(b["bill_id"]), number: str(b["bill_number"]), status: str(b["status"]).toLowerCase(), date: str(b["date"]).slice(0, 10),
    dueDate: str(b["due_date"]).slice(0, 10), total: round2(num(b["total"])), balance: round2(num(b["balance"])),
  }));
  const terms = raw["payment_terms"];
  return {
    id: str(raw["purchaseorder_id"]),
    number: str(raw["purchaseorder_number"]),
    date: str(raw["date"]).slice(0, 10),
    deliveryDate: str(raw["delivery_date"]).slice(0, 10),
    status: (str(raw["status"]) || str(raw["order_status"])).toLowerCase(),
    billedStatus: str(raw["billed_status"]).toLowerCase(),
    receivedStatus: str(raw["received_status"]).toLowerCase(),
    vendorId: str(raw["vendor_id"]),
    vendorName: str(raw["vendor_name"]),
    gstin: (str(raw["gst_no"]) || str(raw["tax_reg_no"])).toUpperCase(),
    gstTreatment: str(raw["gst_treatment"]) || str(raw["tax_treatment"]),
    sourceOfSupply: str(raw["source_of_supply"]).toUpperCase(),
    destinationOfSupply: str(raw["destination_of_supply"]).toUpperCase(),
    location: str(raw["location_name"]) || str(raw["branch_name"]),
    reference: str(raw["reference_number"]),
    paymentTerms: terms === undefined || terms === null || terms === "" ? null : Math.round(num(terms)),
    paymentTermsLabel: str(raw["payment_terms_label"]),
    taxable,
    igst: round2(split.igst),
    cgst: round2(split.cgst),
    sgst: round2(split.sgst),
    cess: round2(split.cess),
    tds: round2(tds),
    tdsName: str(raw["tds_tax_name"]) || str(arr(raw["tds_summary"])[0]?.["tds_name"]),
    roundOff,
    total,
    quantity: round2(num(raw["total_quantity"]) || lines.reduce((a, l) => a + l.qty, 0)),
    description: [...new Set(lines.map((l) => l.name).filter(Boolean))].slice(0, 3).join(", "),
    lines,
    bills,
    hasDetail: true,
    createdAt: str(raw["created_time"]),
    modifiedAt: str(raw["last_modified_time"]),
    detailModifiedAt: str(raw["last_modified_time"]),
  };
}

/** The few fields Zoho's purchase order list gives: enough to see that an order is new or changed. */
export function poStubFromList(row: Record<string, unknown>) {
  return {
    id: str(row["purchaseorder_id"]),
    number: str(row["purchaseorder_number"]),
    date: str(row["date"]).slice(0, 10),
    deliveryDate: str(row["delivery_date"]).slice(0, 10),
    status: (str(row["status"]) || str(row["order_status"])).toLowerCase(),
    billedStatus: str(row["billed_status"]).toLowerCase(),
    receivedStatus: str(row["received_status"]).toLowerCase(),
    vendorId: str(row["vendor_id"]),
    vendorName: str(row["vendor_name"]),
    location: str(row["location_name"]),
    reference: str(row["reference_number"]),
    total: round2(num(row["total"])),
    quantity: round2(num(row["total_quantity"])),
    createdAt: str(row["created_time"]),
    modifiedAt: str(row["last_modified_time"]),
  };
}

export type ZohoContactLite = {
  id: string; type: string; name: string; phone: string; mobile: string; gstin: string; gstTreatment: string;
  paymentTerms: number | null; paymentTermsLabel: string; modifiedAt: string;
};

/** A Zoho contact (GET contacts/{id}): its own phone and mobile, else its first contact person's. */
export function contactFromZoho(raw: Record<string, unknown>): ZohoContactLite {
  const people = arr(raw["contact_persons"]);
  const primary = people.find((p) => p["is_primary_contact"] === true) ?? people[0] ?? {};
  const terms = raw["payment_terms"];
  return {
    id: str(raw["contact_id"]),
    type: str(raw["contact_type"]).toLowerCase(),
    name: str(raw["contact_name"]) || str(raw["company_name"]),
    phone: str(raw["phone"]) || str(primary["phone"]),
    mobile: str(raw["mobile"]) || str(primary["mobile"]),
    gstin: str(raw["gst_no"]).toUpperCase(),
    gstTreatment: str(raw["gst_treatment"]),
    paymentTerms: terms === undefined || terms === null || terms === "" ? null : Math.round(num(terms)),
    paymentTermsLabel: str(raw["payment_terms_label"]),
    modifiedAt: str(raw["last_modified_time"]),
  };
}

/** The number to call: the mobile, else the phone. */
export const contactNumber = (c: Pick<ZohoContactLite, "mobile" | "phone"> | undefined | null) => (c ? c.mobile || c.phone : "");

/** Purchase orders that count as purchases: not draft, not cancelled, not removed from Zoho. */
export const countsAsPurchase = (po: Pick<PurchaseOrder, "status" | "goneAt">) =>
  !po.goneAt && !/^(draft|cancelled|void|rejected)$/.test(po.status);

// ---------------------------------------------------------------- payments made (vendor bills) and received (customers)

/** One payment made against a bill (Zoho: Payments Made, e.g. PM-216, Cash, 11/11/2026). */
export type PaymentMade = { id: string; number: string; date: string; amount: number; mode: string; reference: string; account: string };
export type BillCopy = {
  id: string; number: string; date: string; dueDate: string; status: string; vendorId: string; vendorName: string; total: number;
  balance: number; reference: string; poIds: string[]; payments: PaymentMade[]; hasDetail: boolean; createdAt: string; modifiedAt: string;
};

/** A vendor bill as Zoho gives it in full (GET bills/{id}): its payments and the purchase orders it bills. */
export function billFromZoho(raw: Record<string, unknown>): BillCopy {
  const poIds = [
    ...(Array.isArray(raw["purchaseorder_ids"]) ? (raw["purchaseorder_ids"] as unknown[]).map(str) : []),
    ...arr(raw["purchaseorders"]).map((p) => str(p["purchaseorder_id"])),
    str(raw["purchaseorder_id"]),
  ].filter(Boolean);
  return {
    id: str(raw["bill_id"]), number: str(raw["bill_number"]), date: str(raw["date"]).slice(0, 10), dueDate: str(raw["due_date"]).slice(0, 10),
    status: str(raw["status"]).toLowerCase(), vendorId: str(raw["vendor_id"]), vendorName: str(raw["vendor_name"]), total: round2(num(raw["total"])),
    balance: round2(num(raw["balance"])), reference: str(raw["reference_number"]), poIds: [...new Set(poIds)],
    payments: arr(raw["payments"]).map((p) => ({
      id: str(p["payment_id"]) || str(p["bill_payment_id"]), number: str(p["payment_number"]), date: str(p["date"]).slice(0, 10), amount: round2(num(p["amount"])),
      mode: str(p["payment_mode"]), reference: str(p["reference_number"]), account: str(p["paid_through_account_name"]) || str(p["account_name"]),
    })).filter((p) => p.amount > 0),
    hasDetail: true, createdAt: str(raw["created_time"]), modifiedAt: str(raw["last_modified_time"]),
  };
}
/** The few fields of Zoho's bill list. */
export function billStubFromList(row: Record<string, unknown>) {
  return {
    id: str(row["bill_id"]), number: str(row["bill_number"]), date: str(row["date"]).slice(0, 10), dueDate: str(row["due_date"]).slice(0, 10),
    status: str(row["status"]).toLowerCase(), vendorId: str(row["vendor_id"]), vendorName: str(row["vendor_name"]), total: round2(num(row["total"])),
    balance: round2(num(row["balance"])), reference: str(row["reference_number"]), createdAt: str(row["created_time"]), modifiedAt: str(row["last_modified_time"]),
  };
}

/** How much of a customer payment went to one invoice, and the TDS the customer kept back on it. */
export type PaymentApplied = { invoice: string; amount: number; tds: number };
/** One payment received (Zoho: Payments Received, e.g. PR-254, bank transfer, UTR INDBR2…). */
export type PaymentReceived = {
  id: string; number: string; date: string; amount: number; unused: number; tds: number; mode: string; reference: string; account: string;
  customerId: string; customerName: string; location: string; invoices: string[]; applied: PaymentApplied[]; hasDetail: boolean;
  createdAt: string; modifiedAt: string;
};

/**
 * A customer payment from Zoho's list (GET customerpayments) or in full (GET customerpayments/{id}). From the list a
 * payment for one invoice is all applied to it (less any unused amount); one for several invoices needs the full read.
 */
export function paymentReceivedFromZoho(raw: Record<string, unknown>, full = false): PaymentReceived {
  const amount = round2(num(raw["amount"]));
  const unused = round2(num(raw["unused_amount"]));
  const tds = round2(num(raw["tax_amount_withheld"]));
  const listed = str(raw["invoice_numbers"]).split(",").map((n) => n.trim()).filter(Boolean);
  const detail = arr(raw["invoices"]).map((i) => ({
    invoice: str(i["invoice_number"]), amount: round2(num(i["amount_applied"])), tds: round2(num(i["tax_amount_withheld"])),
  })).filter((i) => i.invoice);
  const invoices = [...new Set([...listed, ...detail.map((i) => i.invoice)])];
  const applied = full || detail.length ? detail
    : invoices.length === 1 ? [{ invoice: invoices[0]!, amount: round2(amount - unused), tds }] : [];
  return {
    id: str(raw["payment_id"]), number: str(raw["payment_number"]), date: str(raw["date"]).slice(0, 10), amount, unused, tds,
    mode: str(raw["payment_mode_formatted"]) || str(raw["payment_mode"]), reference: str(raw["reference_number"]),
    account: str(raw["account_name"]) || str(raw["deposit_to"]), customerId: str(raw["customer_id"]), customerName: str(raw["customer_name"]),
    location: str(raw["location_name"]) || str(raw["branch_name"]), invoices, applied, hasDetail: full || detail.length > 0 || invoices.length <= 1,
    createdAt: str(raw["created_time"]), modifiedAt: str(raw["last_modified_time"]),
  };
}
