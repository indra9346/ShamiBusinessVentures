import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { categoryShare, ordersPlacedIn, paymentsIn, periodSummary, productSales, type StatOrder, type StatPayment } from "../src/lib/admin-report-stats.ts";
import { dayPresets, reportRange } from "../src/lib/report-range.ts";
import { buildGodownReport, SUMMARY_COLUMNS } from "../src/lib/godown-report.ts";
import { buildBatchReport, type BatchRecord } from "../src/lib/batches.ts";
import { matchesOrderStatus, matchesPaymentFilter, NOT_CANCELLED, OPEN_ORDERS, orderStatusFilter, paymentFilterOf } from "../src/lib/panel-filters.ts";

// 2 Dec 2026, 17:30 IST.
const NOW = Date.parse("2026-12-02T12:00:00Z");
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");

const order = (id: string, at: string, over: Partial<StatOrder> = {}): StatOrder => ({
  id, createdAt: at, date: at, status: "Delivered", payment: "Paid", amount: 2646, tax: 126, shipping: 0, paidAmount: 2646,
  customerId: `cust-${id}`, branchId: "BR-CLK", dbOrderId: `db-${id}`,
  items: [{ product: { id: "S1", name: "Sugar S1", sku: "S1", category: "Sugar" }, qty: 1, unitPrice: 2646, gstRate: 5, vendorId: "house", vendor: "Grain Bazar" }],
  ...over,
});

// Shapes of the live data (2 Dec 2026): a paid order delivered today, one placed yesterday and paid today (19 hours
// later), one cancelled after it was paid (₹2,748 not refunded), one refunded, and last month's sale.
const orders: StatOrder[] = [
  order("A", "2026-12-02T05:30:00Z"),
  order("B", "2026-12-01T13:00:00Z", { amount: 5292, paidAmount: 5292, items: [{ product: { id: "S1", name: "Sugar S1", category: "Sugar" }, qty: 2, unitPrice: 2646 }] }),
  order("C", "2026-11-18T09:00:00Z", { status: "Cancelled", payment: "Paid", amount: 2748, paidAmount: 2748 }),
  order("D", "2026-12-01T04:00:00Z", { status: "Cancelled", payment: "Refunded", amount: 2151.45, paidAmount: undefined }),
  order("E", "2026-11-20T06:00:00Z", { amount: 1000, tax: 47.62, paidAmount: 1000, items: [{ product: { id: "OIL", name: "Oil 15L", category: "Oil" }, qty: 1, unitPrice: 1000 }] }),
  order("F", "2026-12-02T03:00:00Z", { status: "Accepted", payment: "Pending", amount: 500, tax: 23.81, paidAmount: 0, items: [{ product: { id: "OIL", name: "Oil 15L", category: "Oil" }, qty: 1, unitPrice: 500 }] }),
];
const payments: StatPayment[] = [
  { orderId: "db-A", amount: 2646, status: "Paid", method: "UPI", createdAt: "2026-12-02T05:40:00Z" },
  { orderId: "db-B", amount: 5292, status: "Paid", method: "NEFT", createdAt: "2026-12-02T08:00:00Z" }, // paid the next day
  { orderId: "db-C", amount: 2748, status: "Paid", method: "UPI", createdAt: "2026-11-18T09:10:00Z" },
  { orderId: "db-D", amount: 2151.45, status: "Refunded", method: "UPI", createdAt: "2026-12-01T04:10:00Z" },
  { orderId: "db-E", amount: 1000, status: "Paid", method: "UPI", createdAt: "2026-11-20T06:05:00Z" },
];

test("Today: money is counted on the day it was paid, sales on the day the order was placed", () => {
  const today = periodSummary(orders, payments, reportRange("Today", NOW));
  assert.equal(today.ordersPlaced, 2, "A and F were placed today");
  assert.equal(today.salesValue, 3146, "A 2,646 + F 500 (not cancelled)");
  assert.equal(today.received, 7938, "A 2,646 + B's 5,292 paid today for yesterday's order");
  assert.deepEqual(today.receivedByMethod, [{ method: "NEFT", amount: 5292 }, { method: "UPI", amount: 2646 }]);
  assert.equal(today.open, 1, "F is not delivered yet");
  assert.equal(today.dueOnPeriodOrders, 500, "F is unpaid");
  const yesterday = periodSummary(orders, payments, reportRange("Yesterday", NOW));
  assert.equal(yesterday.ordersPlaced, 2, "B and the refunded D");
  assert.equal(yesterday.cancelled, 1);
  assert.equal(yesterday.salesValue, 5292, "the cancelled order is not a sale");
  assert.equal(yesterday.received, 0, "B was paid today");
  assert.equal(yesterday.refunded, 2151.45);
});

test("months: a paid-then-cancelled order is money in but never a sale", () => {
  const nov = periodSummary(orders, payments, reportRange("Last Month", NOW));
  assert.equal(nov.ordersPlaced, 2);
  assert.equal(nov.salesValue, 1000, "only E: C was cancelled");
  assert.equal(nov.received, 3748, "C's 2,748 came in (and is owed back) + E 1,000");
  assert.equal(nov.gst, 47.62);
  assert.equal(nov.salesBeforeGst, 952.38);
  const dec = periodSummary(orders, payments, reportRange("This Month", NOW));
  assert.equal(dec.salesValue, 2646 + 5292 + 500);
  assert.equal(dec.averageOrder, Math.round(((2646 + 5292 + 500) / 3) * 100) / 100);
  assert.equal(dec.customers, 3);
});

test("a godown filter applies to payments too: only the chosen godown's orders count", () => {
  const hubliOnly = orders.filter((o) => o.branchId === "BR-HBL");
  assert.equal(paymentsIn(hubliOnly, payments, reportRange("This Month", NOW)).received, 0);
});

test("payments not readable: falls back to what each order says it was paid, on the day it was placed", () => {
  const today = paymentsIn(orders, null, reportRange("Today", NOW));
  assert.equal(today.received, 2646, "A only: B's payment date is unknown without the payments list");
});

test("product sales are what each line sold for, not today's catalogue price; categories add up to 100%", () => {
  const rows = productSales(orders, reportRange("This Month", NOW));
  assert.deepEqual(rows.map((r) => [r.productId, r.qty, r.value, r.averagePrice]), [["S1", 3, 7938, 2646], ["OIL", 1, 500, 500]]);
  const share = categoryShare(orders, reportRange("This Month", NOW));
  assert.equal(share.reduce((sum, row) => sum + row.percent, 0), 100);
  assert.deepEqual(share.map((r) => [r.name, r.value]), [["Sugar", 7938], ["Oil", 500]]);
  // Three equal categories round to 33/33/34, not 33/33/33.
  const three = ["a", "b", "c"].map((cat, i) => order(`T${i}`, "2026-12-02T05:00:00Z", { items: [{ product: { id: cat, name: cat, category: cat }, qty: 1, unitPrice: 100 }] }));
  assert.equal(categoryShare(three, reportRange("Today", NOW)).reduce((sum, row) => sum + row.percent, 0), 100);
});

test("a line without its own price falls back to the product's price, never ₹0", () => {
  const old = order("P", "2026-12-02T05:00:00Z", { items: [{ product: { id: "R", name: "Rice", category: "Rice", price: 1500 }, qty: 2 }] });
  assert.deepEqual(productSales([old], reportRange("Today", NOW)).map((r) => r.value), [3000]);
  assert.equal(categoryShare([old], reportRange("Today", NOW))[0]!.percent, 100);
});

test("an order placed at 00:30 IST belongs to that Indian day, not the UTC day before", () => {
  const late = order("L", "2026-12-01T19:00:00Z"); // 2 Dec, 00:30 IST
  assert.equal(ordersPlacedIn([late], reportRange("Today", NOW)).length, 1);
  assert.equal(ordersPlacedIn([late], reportRange("Yesterday", NOW)).length, 0);
});

test("day presets for the godown and partner reports run up to today and include last month and the financial year", () => {
  const presets = Object.fromEntries(dayPresets("2026-12-02").map((p) => [p.label, [p.from, p.to]]));
  assert.deepEqual(presets["Today"], ["2026-12-02", "2026-12-02"]);
  assert.deepEqual(presets["Yesterday"], ["2026-12-01", "2026-12-01"]);
  assert.deepEqual(presets["This month"], ["2026-12-01", "2026-12-02"]);
  assert.deepEqual(presets["Last month"], ["2026-11-01", "2026-11-30"]);
  assert.deepEqual(presets["This year"], ["2026-01-01", "2026-12-02"]);
  assert.deepEqual(presets["Financial year"], ["2026-04-01", "2026-12-02"]);
});

test("Orders list: 'All except cancelled' matches what the Sales card adds up, and a link can ask for it", () => {
  assert.equal(matchesOrderStatus("Delivered", NOT_CANCELLED), true);
  assert.equal(matchesOrderStatus("Accepted", NOT_CANCELLED), true);
  assert.equal(matchesOrderStatus("Cancelled", NOT_CANCELLED), false);
  assert.equal(orderStatusFilter(NOT_CANCELLED, ["Delivered"]), NOT_CANCELLED);
  assert.equal(orderStatusFilter(OPEN_ORDERS, ["Delivered"]), OPEN_ORDERS);
  assert.equal(paymentFilterOf("Refund due"), "Refund due");
  assert.equal(matchesPaymentFilter({ status: "Refund due", payment: "Paid", paid: 2748 }, "Refund due"), true);
});

test("Godown Report: each unit costs what its batch cost, the purchase rate only without a batch", () => {
  const report = buildGodownReport({
    godowns: [{ id: "BR-CLK", name: "Challakere" }],
    orders: [
      { id: "o1", order_no: "CLK-1", branch_id: "BR-CLK", created_at: "2026-11-21T05:00:00Z", order_status: "Delivered", payment_status: "Paid", customer_name: "A",
        subtotal: 5160, discount: 0, gst_amount: 258, shipping: 0, total: 5418, paid_amount: 5418 },
      { id: "o2", order_no: "CLK-2", branch_id: "BR-CLK", created_at: "2026-11-18T05:00:00Z", order_status: "Cancelled", payment_status: "Paid", customer_name: "B",
        subtotal: 2617.14, discount: 0, gst_amount: 130.86, shipping: 0, total: 2748, paid_amount: 2748 },
    ],
    items: [
      { id: "i1", order_id: "o1", product_id: "S1", product_name: "Sugar S1", qty: 2, unit_price: 2646, line_total: 5040 },
      { id: "i2", order_id: "o1", product_id: "NB", product_name: "No batch", qty: 1, unit_price: 126, line_total: 120 },
      { id: "i3", order_id: "o2", product_id: "S1", product_name: "Sugar S1", qty: 1, unit_price: 2748, line_total: 2617.14 },
    ],
    costs: { S1: 2491.23, NB: 100 },
    batchCosts: { i1: { qty: 2, cost: 5055 } },
    commissions: {},
  });
  const clk = report.godowns[0]!;
  assert.equal(clk.cost, 5155, "2 × 2,527.50 from the batch + 100 by rate");
  assert.equal(clk.grossProfit, 5, "5,160 − 5,155 (with the old current rate it read 2 × 28.77 + 20 = 77.54)");
  assert.equal(clk.toRefund, 2748, "paid, then cancelled, not refunded");
  assert.equal(clk.collected, 5418, "the cancelled order's money is not counted as collected");
  const lines = Object.fromEntries(report.lines.map((l) => [l.itemId, l.costSource]));
  assert.equal(lines["i1"], "batch");
  assert.equal(lines["i2"], "rate");
  assert.ok(SUMMARY_COLUMNS.some(([label]) => label === "Paid on cancelled orders, to refund (₹)"));
  assert.ok(SUMMARY_COLUMNS.some(([label]) => /before profit share/.test(label)), "net profit says it is before a monthly profit share");
});

const batch = (over: Partial<BatchRecord>): BatchRecord => ({
  id: "b1", batch_code: "CLK-031126-05", product_id: "SMB", product_name: "M Sambar 17GM", branch_id: "BR-CLK", quantity: 6, remaining_quantity: 500,
  unit: "pcs", unit_cost: 96.82, purchase_date: "2026-11-03", mfg_date: null, expiry_date: null, status: "Active", source: "website", supplier: "", purchase_ref: "",
  notes: "", received_by_name: "", zoho_batch_id: "", zoho_adjustment_id: "", zoho_balance: null, zoho_checked_at: null, depleted_at: null, created_at: "2026-11-06T10:00:00Z",
  ...over,
});
const adjustment = (id: string, qty: number, at: string) => ({ id, batch_id: "b1", qty, reason: "correction", note: "Godown stock set by head office", unit_cost: 96.82, created_at: at, created_by_name: "Admin" });

test("Batches: stock typed in by head office beyond the units lost is extra stock, never profit (M Sambar, 2 Dec 2026)", () => {
  const report = buildBatchReport({
    batches: [batch({})], allocations: [], items: [], orders: [], godowns: [{ id: "BR-CLK", name: "Challakere" }], today: "2026-12-02",
    adjustments: [adjustment("a1", 5, "2026-12-02T11:02:32Z"), adjustment("a2", 495, "2026-12-02T11:03:40Z")],
  });
  const row = report.rows[0]!;
  assert.equal(row.gained, 500);
  assert.equal(row.extraFound, 500);
  assert.equal(row.extraFoundValue, 48410);
  assert.equal(row.lossValue, 0, "no profit booked from the 500 units");
  assert.equal(row.profitBeforeExpenses, 0);
});

test("Batches: a count that finds units lost earlier makes good that loss, only up to what was lost", () => {
  const report = buildBatchReport({
    batches: [batch({ remaining_quantity: 4 })], allocations: [], items: [], orders: [], godowns: [], today: "2026-12-02",
    adjustments: [adjustment("a1", -3, "2026-11-10T05:00:00Z"), adjustment("a2", 5, "2026-11-20T05:00:00Z")],
  });
  const row = report.rows[0]!;
  assert.equal(row.lost, 3);
  assert.equal(row.gained, 5);
  assert.equal(row.lossValue, 0, "3 lost then 3 found back: no loss, no profit");
  assert.equal(row.extraFound, 2, "the other 2 are extra stock");
});

test("Batches: a test +500 then −500 nets to nothing, not 500 lost (M Sambar, 3 Dec 2026)", () => {
  // The live rows: +5 and +495 on 2 Dec, −500 on 3 Dec, on a batch of 6 bought and 6 sold.
  const report = buildBatchReport({
    batches: [batch({ remaining_quantity: 0 })], allocations: [], items: [], orders: [], godowns: [{ id: "BR-CLK", name: "Challakere" }], today: "2026-12-03",
    adjustments: [adjustment("a1", 5, "2026-12-02T11:02:32Z"), adjustment("a2", 495, "2026-12-02T11:03:40Z"), adjustment("a3", -500, "2026-12-03T12:34:42Z")],
  });
  const row = report.rows[0]!;
  assert.equal(row.lost, 0, "nothing lost");
  assert.equal(row.gained, 0, "nothing found");
  assert.equal(row.extraFound, 0);
  assert.equal(row.extraFoundValue, 0);
  assert.equal(row.lossValue, 0, "it read ₹46,105 lost");
  assert.equal(row.lossWithGstValue, 0);
  assert.equal(row.available, 0);
  assert.equal(report.all.lossValue, 0, "the page's Stock lost card");
});

test("Batches: a fall takes back extra stock first; only the units the batch really had count as lost", () => {
  // 6 bought, 2 sold, 4 on the floor. Head office adds 10 by mistake, then sets it 3 below the real 4.
  const report = buildBatchReport({
    batches: [batch({ remaining_quantity: 1 })], allocations: [], items: [], orders: [], godowns: [], today: "2026-12-03",
    adjustments: [adjustment("a1", 10, "2026-12-02T05:00:00Z"), adjustment("a2", -13, "2026-12-03T05:00:00Z")],
  });
  const row = report.rows[0]!;
  assert.equal(row.extraFound, 0, "the 10 typed in are taken back");
  assert.equal(row.gained, 0);
  assert.equal(row.lost, 3, "the 3 real units missing");
  assert.equal(row.lossValue, 290.46, "3 × 96.82, the test batch's cost");
  // A loss, then units found again, then the extra taken back once more: each step stays even.
  const again = buildBatchReport({
    batches: [batch({ remaining_quantity: 4 })], allocations: [], items: [], orders: [], godowns: [], today: "2026-12-03",
    adjustments: [adjustment("a1", -2, "2026-11-10T05:00:00Z"), adjustment("a2", 7, "2026-11-20T05:00:00Z"), adjustment("a3", -5, "2026-11-21T05:00:00Z")],
  }).rows[0]!;
  assert.equal(again.lost, 2, "the first 2 lost, later found back");
  assert.equal(again.lossValue, 0, "found back in full");
  assert.equal(again.extraFound, 0, "the 5 extra taken back out");
});

test("the dashboard and reports use the shared IST period and payment-date figures (source checks)", () => {
  const dashboard = read("src/routes/admin.dashboard.tsx");
  assert.match(dashboard, /periodSummary\(orders, payments, dateRange\)/);
  assert.match(dashboard, /<ReportFilterBar/);
  assert.ok(!dashboard.includes("new Date(now.getFullYear()"), "no browser-clock date maths left");
  const reports = read("src/routes/admin.reports.tsx");
  assert.match(reports, /bucketSeries\(range, paid/);
  assert.match(reports, /productSales\(orders, range\)/);
  assert.ok(!reports.includes("p.price * p.sold"), "product revenue is not today's price × units");
  const orders = read("src/routes/admin.orders.tsx");
  assert.match(orders, /const cardOrders = orders\.filter\(\(o\) => inOrderRange\(o, range\.from, range\.to\)\)/);
  const store = read("src/lib/store.tsx");
  assert.match(store, /batches: value\.batches\.filter\(\(batch\) => \(batch\.branchId \?\? defaultBranch\?\.id\) === adminBranchId\)/);
  const stock = read("src/lib/zoho-commerce.functions.ts");
  assert.match(stock, /handedAt\.get\(orderId!\) \?\? deliveredAt\.get\(orderId!\) \?\? order\.updated_at/);
  const attendance = read("src/components/attendance/AttendanceManager.tsx");
  assert.ok(!/\.limit\((10|20)_000\)/.test(attendance), "attendance reports read every row, 1,000 at a time");
});
