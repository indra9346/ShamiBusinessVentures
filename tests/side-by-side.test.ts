import { test } from "node:test";
import assert from "node:assert/strict";
import { docFromZoho, type GstDoc } from "../src/lib/gst.ts";
import { PERIOD_PRESETS, pickRange, presetOf, presetPick } from "../src/lib/period-buckets.ts";
import type { ZohoContactLite } from "../src/lib/purchase-orders.ts";
import {
  DEFAULT_SIDE_FIELDS, SIDE_FIELDS, chosenFields, compareByPeriod, countedText, loadWindow, sideBySide, sideCsv, sideTotals, type SideInput,
} from "../src/lib/side-by-side.ts";
import { bill151, inv151, inv169, po151, po169, pr254 } from "./lorry-fixtures.ts";

// Client, 14 Dec 2026: "this both also side by side need to be trackable on any specific day and also the fully
// fledged custom selections ... with respect to the fields side by side ... accurately based on filters".
const TODAY = "2026-12-14";
const contacts = new Map<string, ZohoContactLite>();
// A walk-in sale with no purchase order, and a sales return against lorry 151's invoice.
const walkIn = { ...docFromZoho({
  invoice_id: "i-walk", invoice_number: "INV-1611260900", date: "2026-11-16", due_date: "2026-11-16", status: "paid", customer_id: "c-walk", customer_name: "WALK IN",
  sub_total: 10000, tax_total: 500, total: 10500, balance: 0, location_name: "Belgaum Eranna", line_items: [{ name: "Rice", quantity: 2, rate: 5000, item_total: 10000 }],
  taxes: [{ tax_name: "CGST2.5", tax_amount: 250 }, { tax_name: "SGST2.5", tax_amount: 250 }],
}, "invoice") } as GstDoc;
const ret = { ...docFromZoho({
  creditnote_id: "cn1", creditnote_number: "CN-00003", date: "2026-11-18", status: "closed", customer_id: "3579709000000047061", customer_name: "VRISHABH TRADERS",
  sub_total: 4995, tax_total: 249.75, total: 5244.75, balance: 0, invoice_number: "INV-1111260151",
  taxes: [{ tax_name: "CGST2.5", tax_amount: 124.88 }, { tax_name: "SGST2.5", tax_amount: 124.87 }],
}, "credit_note") } as GstDoc;
const input: SideInput = { pos: [po151, po169], docs: [inv151, inv169, walkIn, ret], bills: [bill151], payments: [pr254], contacts };

test("on 11/11 lorry 151 is bought and sold the same day: one line, both sides counted, difference 0", () => {
  const rows = sideBySide(input, { from: "2026-11-11", to: "2026-11-11" }, TODAY);
  assert.equal(rows.length, 1);
  const r = rows[0]!;
  assert.equal(r.lorry, "151");
  assert.equal(r.purchase?.number, "PO-1111260151");
  assert.deepEqual(r.sales.map((s) => [s.number, s.counted]), [["INV-1111260151", true]]);
  assert.equal(r.difference, 0);
  assert.equal(r.daysApart, 0);
  assert.equal(countedText(r), "Both");
  const t = sideTotals(rows);
  assert.deepEqual([t.purchases.count, t.purchases.withGst, t.sales.count, t.sales.withGst, t.difference], [1, 1940558, 1, 1940558, 0]);
  // PR-254's ₹19,38,618 and the ₹1,940 TDS show on the sale side.
  assert.equal(r.sales[0]!.receipts[0]!.amount, 1938618);
  assert.equal(r.sales[0]!.tds, 1940);
});

test("on 16/11 only the walk-in sale is dated that day; lorry 151's sale was on 11/11", () => {
  const rows = sideBySide(input, { from: "2026-11-16", to: "2026-11-16" }, TODAY);
  assert.deepEqual(rows.map((r) => [r.lorry, r.purchase?.number ?? "", r.sales.map((s) => s.number).join()]), [["", "", "INV-1611260900"]]);
  const t = sideTotals(rows);
  assert.deepEqual([t.purchases.count, t.sales.count, t.sales.withGst, t.soldOnly], [0, 1, 10500, 1]);
});

test("for November the return counts on the sale side (negative), and lorry 169 (December) is not there", () => {
  const rows = sideBySide(input, { from: "2026-11-01", to: "2026-11-30" }, TODAY);
  assert.deepEqual(rows.map((r) => r.lorry || r.sales[0]!.number), ["151", "INV-1611260900", "CN-00003"]);
  const t = sideTotals(rows);
  assert.equal(t.sales.count, 2);
  assert.equal(t.sales.returns, 1);
  assert.equal(t.sales.withGst, 1940558 + 10500 - 5244.75);
  assert.equal(t.purchases.withGst, 1940558);
  // Without returns the credit note is gone from the lines and the totals.
  const noReturns = sideTotals(sideBySide(input, { from: "2026-11-01", to: "2026-11-30", returns: false }, TODAY));
  assert.equal(noReturns.sales.withGst, 1940558 + 10500);
});

test("lorry 169: bought for ₹7,94,587.75 (paid + TDS), sold for ₹7,95,376 → ₹788.25, money still due", () => {
  const rows = sideBySide(input, { from: "2026-12-09", to: "2026-12-09" }, TODAY);
  const r = rows[0]!;
  assert.equal(r.purchase?.withGst, 794587.75);
  assert.equal(r.difference, 788.25);
  assert.equal(r.sales[0]!.balance, 795376);
  // Payment filter: unpaid sales only keeps the sale side; the purchase (paid) is not counted then.
  const unpaid = sideBySide(input, { from: "2026-12-01", to: "2026-12-31", pay: "unpaid" }, TODAY);
  assert.deepEqual(unpaid.map((x) => [x.purchase?.counted, x.sales.map((s) => s.counted)]), [[true, [true]]]);
  const paid = sideBySide(input, { from: "2026-12-01", to: "2026-12-31", pay: "paid" }, TODAY);
  assert.equal(paid.length, 0, "PO-…0169 has no bill yet (unpaid) and its invoice is unpaid");
});

test("filters: vendor, customer, paired or not, location, amount, item, search", () => {
  const nov = { from: "2026-11-01", to: "2026-12-31" };
  const lines = (f: object) => sideBySide(input, { ...nov, ...f }, TODAY).map((r) => r.lorry || r.sales[0]!.number);
  assert.deepEqual(lines({ vendor: "v-jayesh" }), ["151"]);
  assert.deepEqual(lines({ customer: "c-walk" }), ["INV-1611260900"]);
  assert.deepEqual(lines({ match: "pairs" }), ["151", "169"]);
  assert.deepEqual(lines({ match: "sold" }), ["INV-1611260900", "CN-00003"]);
  assert.deepEqual(lines({ match: "bought" }), []);
  assert.deepEqual(lines({ location: "Belgaum Eranna" }), ["INV-1611260900"]);
  assert.deepEqual(lines({ min: 100000, returns: false }), ["151", "169"]);
  assert.deepEqual(lines({ max: 11000 }), ["INV-1611260900", "CN-00003"]);
  assert.deepEqual(lines({ item: "rice" }), ["INV-1611260900"]);
  assert.deepEqual(lines({ search: "PM-216" }), ["151"]);
  assert.deepEqual(lines({ search: "INDBR22026111600863753" }), ["151"], "the UTR of the payment received");
});

test("day by day: purchases, sales, difference and running difference, every day of the period listed", () => {
  const rows = sideBySide(input, { from: "2026-11-10", to: "2026-11-18" }, TODAY);
  const days = compareByPeriod(rows, "day", { from: "2026-11-10", to: "2026-11-18" });
  assert.equal(days.length, 9);
  const d11 = days.find((d) => d.from === "2026-11-11")!;
  assert.deepEqual([d11.sums.pCount, d11.sums.purchases, d11.sums.sCount, d11.sums.sales, d11.difference], [1, 1940558, 1, 1940558, 0]);
  const d18 = days.find((d) => d.from === "2026-11-18")!;
  assert.equal(d18.difference, -5244.75);
  assert.equal(days.at(-1)!.running, 10500 - 5244.75);
});

test("fields: chosen in a fixed order; the file has the chosen fields and which sides are in the totals", () => {
  assert.deepEqual(chosenFields(["s_with", "p_number", "lorry"]).map((f) => f.key), ["lorry", "p_number", "s_with"]);
  assert.deepEqual(chosenFields([]).map((f) => f.key), DEFAULT_SIDE_FIELDS);
  assert.equal(new Set(SIDE_FIELDS.map((f) => f.key)).size, SIDE_FIELDS.length);
  const rows = sideBySide(input, { from: "2026-11-11", to: "2026-11-16" }, TODAY);
  const { headers, rows: cells } = sideCsv(rows, ["lorry", "p_number", "p_with", "p_payments", "s_number", "s_with", "s_tds", "s_receipts", "difference"]);
  assert.deepEqual(headers, ["Serial no.", "PO no.", "Purchase with GST", "Payments made", "Invoice no.", "Sale with GST", "TDS by customer", "Payments received",
    "Difference (sale − purchase)", "In the totals"]);
  assert.deepEqual(cells[0], ["151", "PO-1111260151", 1940558, "PM-216 · 11/11/2026 · ₹19,40,558.00 · Cash · Ref SBINR52026111149918748", "INV-1111260151", 1940558, 1940,
    "PR-254 · 16/11/2026 · ₹19,38,618.00 · Bank Transfer · Ref INDBR22026111600863753 · TDS ₹1,940.00", 0, "Both"]);
  assert.deepEqual(cells[1]!.slice(0, 2), ["", ""]);
  assert.equal(cells[1]!.at(-1), "Sale");
});

test("customer TDS comes from the payment received when the invoice copy has none yet", () => {
  const bare = { ...inv151, tdsWithheld: 0 } as GstDoc;
  const rows = sideBySide({ ...input, docs: [bare] }, { from: "2026-11-11", to: "2026-11-11" }, TODAY);
  assert.equal(rows[0]!.sales[0]!.tds, 1940, "PR-254 kept back ₹1,940");
  assert.equal(sideTotals(rows).sales.tds, 1940);
  const unpaid = sideBySide({ ...input, docs: [bare], payments: [] }, { from: "2026-11-11", to: "2026-11-11" }, TODAY);
  assert.equal(unpaid[0]!.sales[0]!.tds, 0);
});

test("the other half of a lorry from another day is loaded (60 days either side)", () => {
  assert.deepEqual(loadWindow({ from: "2026-11-16", to: "2026-11-16" }, TODAY), { from: "2026-09-17", to: "2026-12-14" });
  assert.deepEqual(loadWindow({ from: "2026-12-01", to: "2026-12-31" }, TODAY), { from: "2026-10-02", to: "2026-12-31" });
  assert.deepEqual(loadWindow({ from: "2026-08-01", to: "2026-08-31" }, TODAY), { from: "2026-06-02", to: "2026-10-30" });
});

test("quick picks: today, yesterday, last week, last 7 days, last month, last quarter, last financial year", () => {
  const range = (key: (typeof PERIOD_PRESETS)[number]["key"]) => { const p = presetPick(key, TODAY); const r = pickRange(p.mode, p.anchor, p.custom); return [r.from, r.to]; };
  assert.deepEqual(range("today"), ["2026-12-14", "2026-12-14"]);
  assert.deepEqual(range("yesterday"), ["2026-12-13", "2026-12-13"]);
  assert.deepEqual(range("last_week"), ["2026-12-07", "2026-12-13"]);
  assert.deepEqual(range("last_7"), ["2026-12-08", "2026-12-14"]);
  assert.deepEqual(range("last_month"), ["2026-11-01", "2026-11-30"]);
  assert.deepEqual(range("last_30"), ["2026-11-15", "2026-12-14"]);
  assert.deepEqual(range("last_quarter"), ["2026-07-01", "2026-09-30"]);
  assert.deepEqual(range("this_fy"), ["2026-04-01", "2027-03-31"]);
  assert.deepEqual(range("last_fy"), ["2025-04-01", "2026-03-31"]);
  assert.equal(presetOf({ from: "2026-11-01", to: "2026-11-30" }, TODAY), "last_month");
  assert.equal(presetOf({ from: "2026-11-02", to: "2026-11-30" }, TODAY), "");
});
