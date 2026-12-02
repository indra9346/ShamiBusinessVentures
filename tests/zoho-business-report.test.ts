import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildBusinessReport, invoiceRowOf, isOverdue, paymentRowOf, type ZohoInvoiceRow } from "../src/lib/zoho-business-report.ts";

const inv = (over: Partial<ZohoInvoiceRow>): ZohoInvoiceRow => ({
  invoice_id: "1", invoice_number: "INV-1", date: "2026-11-10", due_date: "2026-11-10", status: "paid", customer_name: "A Traders", customer_id: "c1",
  location_name: "Head Office", total: 1000, balance: 0, reference_number: "", salesperson_name: "", ...over,
});
const TODAY = "2026-12-02";

// Shapes of the live November 2026 data: Head Office wholesale invoices (some unpaid), Challakere website invoices,
// a voided test invoice and a draft.
const invoices = [
  inv({ invoice_id: "h1", invoice_number: "HO-1", total: 1_500_000, customer_id: "big", customer_name: "Big Mill" }),
  inv({ invoice_id: "h2", invoice_number: "HO-2", total: 2_000_000, balance: 2_000_000, status: "sent", due_date: "2026-11-20", customer_id: "big", customer_name: "Big Mill" }),
  inv({ invoice_id: "h3", invoice_number: "HO-3", total: 400_000, balance: 100_000, status: "partially_paid", due_date: "2026-12-15", customer_id: "c2", customer_name: "C Stores" }),
  inv({ invoice_id: "c1", invoice_number: "CLKINV1", location_name: "CLK Shami Business Ventures", total: 2748, customer_id: "w1", customer_name: "Web Buyer" }),
  inv({ invoice_id: "c2", invoice_number: "CLKINV2", location_name: "CLK Shami Business Ventures", total: 149.1, balance: 149.1, status: "void" }),
  inv({ invoice_id: "d1", invoice_number: "DRAFT", total: 999, balance: 999, status: "draft" }),
];

test("whole business: void and draft invoices are left out; collected = invoiced − balance; overdue only past due", () => {
  const report = buildBusinessReport({ invoices, payments: null, today: TODAY });
  assert.equal(report.voidOrDraft, 2);
  assert.equal(report.all.invoices, 4);
  assert.equal(report.all.invoiced, 3_902_748);
  assert.equal(report.all.collected, 1_802_748);
  assert.equal(report.all.outstanding, 2_100_000);
  assert.equal(report.all.overdue, 2_000_000, "HO-2 was due 20 Nov; HO-3 is due 15 Dec");
  assert.deepEqual(report.locations.map((l) => [l.name, l.invoiced]), [["Head Office", 3_900_000], ["CLK Shami Business Ventures", 2748]]);
  assert.equal(report.customers[0]!.name, "Big Mill");
  assert.equal(report.customers[0]!.invoices, 2);
  assert.deepEqual(report.unpaid.map((i) => i.invoice_number), ["HO-2", "HO-3"], "overdue first");
  assert.equal(report.received, null, "payments not read");
});

test("filters: location, status and customer search", () => {
  const clk = buildBusinessReport({ invoices, payments: null, today: TODAY, filter: { location: "CLK Shami Business Ventures" } });
  assert.equal(clk.all.invoiced, 2748);
  const overdue = buildBusinessReport({ invoices, payments: null, today: TODAY, filter: { status: "overdue" } });
  assert.deepEqual(overdue.invoices.map((i) => i.invoice_number), ["HO-2"]);
  const unpaid = buildBusinessReport({ invoices, payments: null, today: TODAY, filter: { status: "unpaid" } });
  assert.equal(unpaid.all.outstanding, 2_100_000);
  const paid = buildBusinessReport({ invoices, payments: null, today: TODAY, filter: { status: "paid" } });
  assert.equal(paid.all.invoices, 2);
  const search = buildBusinessReport({ invoices, payments: null, today: TODAY, filter: { customer: "c stor" } });
  assert.deepEqual(search.invoices.map((i) => i.invoice_number), ["HO-3"]);
  assert.deepEqual(buildBusinessReport({ invoices, payments: null, today: TODAY, filter: { customer: "clkinv1" } }).invoices.map((i) => i.invoice_id), ["c1"]);
});

test("money received: customer payments in the period by mode, and by location when one is chosen", () => {
  const payments = [
    paymentRowOf({ payment_id: "p1", date: "2026-11-11", amount: "1500000", payment_mode: "Bank Transfer", location_name: "Head Office" }),
    paymentRowOf({ payment_id: "p2", date: "2026-11-12", amount: 2748, payment_mode: "UPI", location_name: "CLK Shami Business Ventures" }),
    paymentRowOf({ payment_id: "p3", date: "2026-11-13", amount: 300000, payment_mode: "Bank Transfer", location_name: "Head Office" }),
  ];
  const report = buildBusinessReport({ invoices, payments, today: TODAY });
  assert.equal(report.received, 1_802_748);
  assert.deepEqual(report.receivedByMode, [{ mode: "Bank Transfer", amount: 1_800_000 }, { mode: "UPI", amount: 2748 }]);
  assert.equal(buildBusinessReport({ invoices, payments, today: TODAY, filter: { location: "Head Office" } }).received, 1_800_000);
});

test("Zoho list rows are read safely (strings, missing fields)", () => {
  const row = invoiceRowOf({ invoice_id: 5, invoice_number: "X", date: "2026-11-01", status: "Overdue", total: "10.50", balance: "10.5", branch_name: "Hubli" });
  assert.equal(row.total, 10.5);
  assert.equal(row.status, "overdue");
  assert.equal(row.location_name, "Hubli");
  assert.equal(invoiceRowOf({ total: "x" }).total, 0);
  assert.equal(invoiceRowOf({}).location_name, "No location");
  assert.equal(isOverdue(row, TODAY), true, "Zoho's own overdue status counts");
});

test("the dashboard shows the whole business and the menu has the Business Report (source checks)", () => {
  const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
  assert.match(read("src/routes/admin.dashboard.tsx"), /<BusinessSummaryStrip range=\{dateRange\} \/>/);
  assert.match(read("src/lib/panel-nav.ts"), /\{ label: "Business Report", to: "\/admin\/business-report"/);
  const server = read("src/lib/zoho-commerce.functions.ts");
  assert.match(server, /export const zohoBusinessReport = createServerFn/);
  assert.match(server, /await ensureAdmin\(context\.supabase, context\.userId\);\s+if \(data\.to < data\.from\)/, "admins only");
  assert.ok(!/booksRequest[^;]*"business[^;]*"(POST|PUT|DELETE)"/.test(server), "read-only");
});
