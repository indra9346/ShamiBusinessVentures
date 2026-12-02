/*
 * The whole business from Zoho Books (2 Dec 2026). The website's own reports only see website and godown orders,
 * while most of the company's sales are invoiced in Zoho Books at Head Office (November 2026: ₹2.88 crore at Head
 * Office against ₹5.77 lakh at Challakere). This adds up Zoho Books invoices and customer payments for a period,
 * per location, customer, day and status. Pure, so the node tests load it.
 *
 * Money (₹, to the paisa, every amount with GST, as Zoho shows it):
 *   Invoiced     invoice totals, void and draft invoices left out
 *   Collected    invoiced − balance (what was paid against those invoices, by any date)
 *   Outstanding  balance still due on those invoices; Overdue = the part of it past its due date
 *   Received     customer payments dated in the period (any invoice, any date)
 */

export type ZohoInvoiceRow = {
  invoice_id: string;
  invoice_number: string;
  date: string;
  due_date: string;
  status: string;
  customer_name: string;
  customer_id: string;
  location_name: string;
  total: number;
  balance: number;
  reference_number: string;
  salesperson_name: string;
};

export type ZohoPaymentRow = {
  payment_id: string;
  date: string;
  amount: number;
  payment_mode: string;
  customer_name: string;
  location_name: string;
};

const round2 = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
const text = (value: unknown) => (typeof value === "string" ? value : value === null || value === undefined ? "" : String(value));
const amount = (value: unknown) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};

/** The fields this report keeps from a Zoho Books invoice list row. */
export function invoiceRowOf(raw: Record<string, unknown>): ZohoInvoiceRow {
  return {
    invoice_id: text(raw["invoice_id"]),
    invoice_number: text(raw["invoice_number"]),
    date: text(raw["date"]).slice(0, 10),
    due_date: text(raw["due_date"]).slice(0, 10),
    status: text(raw["status"]).toLowerCase(),
    customer_name: text(raw["customer_name"]),
    customer_id: text(raw["customer_id"]),
    location_name: text(raw["location_name"] ?? raw["branch_name"]) || "No location",
    total: amount(raw["total"]),
    balance: amount(raw["balance"]),
    reference_number: text(raw["reference_number"]),
    salesperson_name: text(raw["salesperson_name"]),
  };
}

/** The fields this report keeps from a Zoho Books customer payment list row. */
export function paymentRowOf(raw: Record<string, unknown>): ZohoPaymentRow {
  return {
    payment_id: text(raw["payment_id"]),
    date: text(raw["date"]).slice(0, 10),
    amount: amount(raw["amount"]),
    payment_mode: text(raw["payment_mode"]) || "Other",
    customer_name: text(raw["customer_name"]),
    location_name: text(raw["location_name"] ?? raw["branch_name"]),
  };
}

/** Invoices that are real sales: not void, not a draft. */
export const countsAsSale = (invoice: Pick<ZohoInvoiceRow, "status">) => invoice.status !== "void" && invoice.status !== "draft";

/** Is an invoice past its due date with money still due on `today` (YYYY-MM-DD)? */
export const isOverdue = (invoice: Pick<ZohoInvoiceRow, "status" | "balance" | "due_date">, today: string) =>
  countsAsSale(invoice) && invoice.balance > 0 && (invoice.status === "overdue" || (Boolean(invoice.due_date) && invoice.due_date < today));

type Totals = { invoices: number; invoiced: number; collected: number; outstanding: number; overdue: number };
const empty = (): Totals => ({ invoices: 0, invoiced: 0, collected: 0, outstanding: 0, overdue: 0 });
function add(t: Totals, invoice: ZohoInvoiceRow, today: string) {
  t.invoices += 1;
  t.invoiced = round2(t.invoiced + invoice.total);
  t.collected = round2(t.collected + invoice.total - invoice.balance);
  t.outstanding = round2(t.outstanding + invoice.balance);
  if (isOverdue(invoice, today)) t.overdue = round2(t.overdue + invoice.balance);
}

export type BusinessReportFilter = { location?: string; status?: "all" | "paid" | "unpaid" | "overdue"; customer?: string };

/** Does an invoice pass the page's location, status and customer filters? */
export function matchesBusinessFilter(invoice: ZohoInvoiceRow, filter: BusinessReportFilter, today: string) {
  if (filter.location && filter.location !== "all" && invoice.location_name !== filter.location) return false;
  const status = filter.status ?? "all";
  if (status === "paid" && invoice.balance > 0) return false;
  if (status === "unpaid" && invoice.balance <= 0) return false;
  if (status === "overdue" && !isOverdue(invoice, today)) return false;
  const q = (filter.customer ?? "").trim().toLowerCase();
  if (q && !`${invoice.customer_name} ${invoice.invoice_number} ${invoice.reference_number}`.toLowerCase().includes(q)) return false;
  return true;
}

/** Everything the Business Report shows, from the period's invoices and payments. */
export function buildBusinessReport(input: { invoices: ZohoInvoiceRow[]; payments: ZohoPaymentRow[] | null; today: string; filter?: BusinessReportFilter }) {
  const filter = input.filter ?? {};
  const sales = input.invoices.filter(countsAsSale);
  const shown = sales.filter((invoice) => matchesBusinessFilter(invoice, filter, input.today));
  const all = empty();
  const byLocation = new Map<string, Totals>();
  const byCustomer = new Map<string, Totals & { name: string }>();
  const byDay = new Map<string, Totals>();
  for (const invoice of shown) {
    add(all, invoice, input.today);
    const loc = byLocation.get(invoice.location_name) ?? empty();
    add(loc, invoice, input.today);
    byLocation.set(invoice.location_name, loc);
    const key = invoice.customer_id || invoice.customer_name;
    const cust = byCustomer.get(key) ?? { ...empty(), name: invoice.customer_name };
    add(cust, invoice, input.today);
    byCustomer.set(key, cust);
    const day = byDay.get(invoice.date) ?? empty();
    add(day, invoice, input.today);
    byDay.set(invoice.date, day);
  }
  const location = filter.location && filter.location !== "all" ? filter.location : "";
  const payments = input.payments?.filter((payment) => !location || !payment.location_name || payment.location_name === location) ?? null;
  const byMode = new Map<string, number>();
  for (const payment of payments ?? []) byMode.set(payment.payment_mode, round2((byMode.get(payment.payment_mode) ?? 0) + payment.amount));
  return {
    all,
    locations: [...byLocation].map(([name, t]) => ({ name, ...t })).sort((a, b) => b.invoiced - a.invoiced),
    customers: [...byCustomer.values()].sort((a, b) => b.invoiced - a.invoiced),
    days: [...byDay].map(([date, t]) => ({ date, ...t })).sort((a, b) => a.date.localeCompare(b.date)),
    unpaid: shown.filter((invoice) => invoice.balance > 0)
      .sort((a, b) => Number(isOverdue(b, input.today)) - Number(isOverdue(a, input.today)) || a.due_date.localeCompare(b.due_date) || b.balance - a.balance),
    invoices: [...shown].sort((a, b) => b.date.localeCompare(a.date) || b.invoice_number.localeCompare(a.invoice_number)),
    received: payments ? round2(payments.reduce((sum, payment) => sum + payment.amount, 0)) : null,
    receivedByMode: [...byMode].map(([mode, value]) => ({ mode, amount: value })).sort((a, b) => b.amount - a.amount),
    voidOrDraft: input.invoices.length - sales.length,
    allLocations: [...new Set(sales.map((invoice) => invoice.location_name))].sort(),
  };
}

export type BusinessReport = ReturnType<typeof buildBusinessReport>;
