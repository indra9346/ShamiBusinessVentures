// Advanced filters on the admin lists and the records in the export dialog (client, 15 Dec 2026: "during exporting the
// filters show custom day ranges, but we need to see the records too by filtering … need the best controls and advanced").
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  ALL_DATES, NO_FILTER, activeCount, boundsDays, conditionLabel, conditionReady, dayLabel, deleteView, filterChips, istBounds, keepItems, pageOf,
  periodDays, periodLabel, readViewStore, removeChip, saveView, shownPeriod, sortRows, viewProblem, type SavedView,
} from "../src/lib/record-filters.ts";

const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const TODAY = "2026-12-15";

const HEADERS = ["Order ID", "Date", "Customer", "Payment Status", "Order Status", "Total (INR)", "Products"];
type O = { id: string; date: string; customer: string; payment: string; status: string; total: number; products: string };
const ORDERS: O[] = [
  { id: "CLK-1", date: "12 Dec 2026", customer: "Varun traders", payment: "Paid", status: "Accepted", total: 48654, products: "Sona Masoori 26 kg × 18" },
  { id: "CLK-2", date: "14 Dec 2026", customer: "Gagan", payment: "Pending", status: "Pending", total: 5406, products: "Sugar S1 50 kg × 2" },
  { id: "CLK-3", date: "15 Dec 2026", customer: "MR Commercials", payment: "Paid", status: "Delivered", total: 27030, products: "Sona Masoori 26 kg × 10" },
  { id: "CLK-4", date: "15 Dec 2026", customer: "Sairam Traders", payment: "Refunded", status: "Cancelled", total: 2748, products: "Toor dal 30 kg × 1" },
];
const rowOf = (o: O) => [o.id, o.date, o.customer, o.payment, o.status, o.total, o.products];

test("tick boxes keep several values at once; conditions must all hold; nothing set keeps every item", () => {
  assert.equal(keepItems(ORDERS, HEADERS, rowOf, NO_FILTER), ORDERS, "no filter: the same list");
  const paidOrPending = keepItems(ORDERS, HEADERS, rowOf, { values: { "Payment Status": ["Paid", "Pending"] }, conditions: [] });
  assert.deepEqual(paidOrPending.map((o) => o.id), ["CLK-1", "CLK-2", "CLK-3"]);
  const bigSona = keepItems(ORDERS, HEADERS, rowOf, {
    values: {},
    conditions: [
      { column: "Total (INR)", op: "between", value: "10000", value2: "50000" },
      { column: "Products", op: "contains", value: "sona" },
      { column: "Customer", op: "contains", value: "" }, // still being typed: passes everything
    ],
  });
  assert.deepEqual(bigSona.map((o) => o.id), ["CLK-1", "CLK-3"]);
  const onDay = keepItems(ORDERS, HEADERS, rowOf, { values: {}, conditions: [{ column: "Date", op: "on", value: "2026-12-15" }] });
  assert.deepEqual(onDay.map((o) => o.id), ["CLK-3", "CLK-4"]);
  const none = keepItems(ORDERS, HEADERS, rowOf, { values: { "Order Status": [] }, conditions: [] });
  assert.deepEqual(none, [], "an empty tick list keeps nothing");
});

test("only finished conditions count in the badge", () => {
  assert.equal(conditionReady({ column: "Customer", op: "contains", value: " " }), false);
  assert.equal(conditionReady({ column: "Email", op: "empty", value: "" }), true);
  assert.equal(conditionReady({ column: "Total (INR)", op: "between", value: "", value2: "500" }), true);
  assert.equal(activeCount({ values: { "Order Status": ["Accepted"] }, conditions: [{ column: "Customer", op: "contains", value: "" }, { column: "Customer", op: "is", value: "Gagan" }] }), 2);
});

test("chips say each filter in words, and removing one leaves the rest", () => {
  const filter = {
    values: { "Payment Status": ["Paid", "Pending"], "Order Status": [] },
    conditions: [
      { column: "Total (INR)", op: "between" as const, value: "10000", value2: "50000" },
      { column: "Customer", op: "contains" as const, value: "" },
      { column: "Date", op: "on" as const, value: "2026-12-15" },
      { column: "Email", op: "empty" as const, value: "" },
    ],
  };
  const kinds = { "Total (INR)": "number" as const, Date: "date" as const, Customer: "text" as const, Email: "text" as const };
  const chips = filterChips(filter, kinds);
  assert.deepEqual(chips.map((c) => c.label), [
    "Payment Status: Paid, Pending",
    "Order Status: none",
    "Total (INR) between 10,000 and 50,000",
    "Date on 15 Dec 2026",
    "Email is empty",
  ]);
  assert.deepEqual(chips.map((c) => c.key), ["v:Payment Status", "v:Order Status", "c:0", "c:2", "c:3"]);
  const without = removeChip(filter, "c:2");
  assert.equal(without.conditions.length, 3);
  assert.ok(!without.conditions.some((c) => c.column === "Date"));
  assert.deepEqual(Object.keys(removeChip(filter, "v:Payment Status").values), ["Order Status"]);
  assert.equal(conditionLabel({ column: "Customer", op: "contains", value: "traders" }, "text"), 'Customer contains "traders"');
  assert.equal(conditionLabel({ column: "Total (INR)", op: "gt", value: "123456.5" }, "number"), "Total (INR) > 1,23,456.5");
});

test("periods: ready ones move with the calendar, custom days stay; words for the button", () => {
  assert.equal(dayLabel("2026-12-05"), "5 Dec 2026");
  assert.deepEqual(periodDays({ preset: "this_month", from: "", to: "" }, TODAY), { from: "2026-12-01", to: "2026-12-15" });
  assert.deepEqual(periodDays({ preset: "this_month", from: "", to: "" }, "2027-01-03"), { from: "2027-01-01", to: "2027-01-03" });
  assert.equal(periodLabel({ preset: "this_month", from: "", to: "" }, TODAY), "This month (1 Dec – 15 Dec 2026)");
  assert.equal(periodLabel({ preset: "today", from: "", to: "" }, TODAY), "Today (15 Dec 2026)");
  assert.equal(periodLabel({ preset: "", from: "2026-11-20", to: "2027-01-10" }, TODAY), "20 Nov 2026 – 10 Jan 2027");
  assert.equal(periodLabel({ preset: "", from: "2026-12-01", to: "" }, TODAY), "From 1 Dec 2026");
  assert.equal(periodLabel({ preset: "", from: "", to: "2026-12-10" }, TODAY), "Up to 10 Dec 2026");
  assert.equal(periodLabel(ALL_DATES, TODAY), "All dates");
});

test("the link keeps the period as India's day bounds; open ends go far away and come back empty", () => {
  const bounds = istBounds("2026-12-01", "2026-12-15");
  assert.deepEqual(bounds, { from: "2026-12-01T00:00:00.000+05:30", to: "2026-12-15T23:59:59.999+05:30" });
  // 1 Dec 00:00 in India is 30 Nov 18:30 UTC: still 1 Dec back in India.
  assert.equal(new Date(bounds.from).toISOString(), "2026-11-30T18:30:00.000Z");
  assert.deepEqual(boundsDays(bounds.from, bounds.to), { from: "2026-12-01", to: "2026-12-15" });
  const open = istBounds("2026-12-01", "");
  assert.deepEqual(boundsDays(open.from, open.to), { from: "2026-12-01", to: "" });
  const openStart = istBounds("", "2026-12-10");
  assert.deepEqual(boundsDays(openStart.from, openStart.to), { from: "", to: "2026-12-10" });
  // A dashboard card's range in UTC times reads as India's days.
  assert.deepEqual(boundsDays("2026-11-30T18:30:00.000Z", "2026-12-15T18:29:59.999Z"), { from: "2026-12-01", to: "2026-12-15" });
});

test("the button names the ready period while the link still has its days", () => {
  assert.deepEqual(shownPeriod("this_month", { from: "2026-12-01", to: "2026-12-15" }, TODAY), { preset: "this_month", from: "2026-12-01", to: "2026-12-15" });
  assert.deepEqual(shownPeriod("this_month", { from: "2026-12-02", to: "2026-12-15" }, TODAY), { preset: "", from: "2026-12-02", to: "2026-12-15" });
  assert.deepEqual(shownPeriod("this_month", null, TODAY), ALL_DATES);
});

test("saved views: read safely, one name once, replaced by id, sorted by name, deleted", () => {
  const store = readViewStore({
    orders: [
      { id: "v1", name: " Paid this month ", period: { preset: "this_month" }, filter: { values: { "Payment Status": ["Paid", 3] }, conditions: [{ column: "Total (INR)", op: "gt", value: "1000" }, { column: "X", op: "drop table" }] }, quick: { status: "all", bad: 1 } },
      { id: "", name: "no id" },
      { id: "v2", name: "" },
      "junk",
    ],
    payments: "junk",
  });
  assert.deepEqual(Object.keys(store), ["orders"]);
  const view = store["orders"]![0]!;
  assert.equal(view.name, "Paid this month");
  assert.deepEqual(view.period, { preset: "this_month", from: "", to: "" });
  assert.deepEqual(view.filter, { values: { "Payment Status": ["Paid"] }, conditions: [{ column: "Total (INR)", op: "gt", value: "1000" }] });
  assert.deepEqual(view.quick, { status: "all" });
  assert.deepEqual(readViewStore(null), {});
  assert.deepEqual(readViewStore([1, 2]), {});

  const views = store["orders"]!;
  assert.equal(viewProblem("  ", views, "new"), "Enter a name for this view");
  assert.equal(viewProblem("paid THIS month", views, "new"), 'A view named "paid THIS month" is already saved');
  assert.equal(viewProblem("Paid this month", views, "v1"), null, "its own name is fine when replacing it");
  assert.equal(viewProblem("x".repeat(61), views, "new"), "Keep the name under 60 letters");

  const added: SavedView = { id: "v9", name: "Big orders", period: ALL_DATES, filter: NO_FILTER, quick: {} };
  const next = saveView(store, "orders", added);
  assert.deepEqual(next["orders"]!.map((v) => v.name), ["Big orders", "Paid this month"]);
  const replaced = saveView(next, "orders", { ...added, name: "Biggest orders" });
  assert.deepEqual(replaced["orders"]!.map((v) => v.id), ["v9", "v1"]);
  assert.equal(replaced["orders"]!.length, 2);
  assert.deepEqual(Object.keys(deleteView(deleteView(replaced, "orders", "v9"), "orders", "v1")), []);
});

test("records table: sort by amount, date and words (blanks last), and pages", () => {
  const rows = [["A", "₹1,200.00", "14 Dec 2026, 10:05 am"], ["b", "", "2026-12-15 09:00"], ["C", "₹950", "14 Dec 2026, 9:30 am"], ["a2", "₹12,000", ""]];
  assert.deepEqual(sortRows(rows, 1, "number", "desc").map((r) => r[0]), ["a2", "A", "C", "b"]);
  assert.deepEqual(sortRows(rows, 1, "number", "asc").map((r) => r[0]), ["C", "A", "a2", "b"]);
  assert.deepEqual(sortRows(rows, 2, "date", "asc").map((r) => r[0]), ["C", "A", "b", "a2"]);
  assert.deepEqual(sortRows(rows, 0, "text", "asc").map((r) => r[0]), ["A", "a2", "b", "C"]);
  const list = Array.from({ length: 53 }, (_, i) => i + 1);
  assert.deepEqual(pageOf(list, 3, 25), { rows: [51, 52, 53], page: 3, pages: 3, first: 51, last: 53 });
  assert.equal(pageOf(list, 9, 25).page, 3, "kept within the pages");
  assert.deepEqual(pageOf([], 1, 25), { rows: [], page: 1, pages: 1, first: 0, last: 0 });
});

test("wiring: Orders list has the period, advanced filters, chips and saved views; its export carries them", () => {
  const page = read("src/routes/admin.orders.tsx");
  for (const part of ["<PeriodPicker", "data-more-filters", "<ValueTicks", "<ConditionList", "<ActiveFilterChips", '<SavedViewsMenu kind="orders"', "advancedKept.has(o)"]) {
    assert.ok(page.includes(part), part);
  }
  assert.match(page, /const FILTER_COLUMNS = \[\.\.\.ORDER_COLUMNS, "Products", "Quantity", "Balance \(INR\)", "UTR", "Order source"\]/);
  // The file keeps the export's own 19 columns, with what the list's filters were.
  assert.match(page, /downloadCSV\(\s*"Orders_Export",\s*ORDER_COLUMNS,\s*filtered\.map\(\(o\) => \(filterRowsByOrder\.get\(o\) \?\? orderCells\(o\)\)\.slice\(0, ORDER_COLUMNS\.length\)\),\s*chips\.length \?/);
  // A period picked keeps the status in the link.
  assert.match(page, /search: \{ \.\.\.\(routeSearch\.status \? \{ status: routeSearch\.status \} : \{\}\), \.\.\.\(days\.from \|\| days\.to \? istBounds\(days\.from, days\.to\) : \{\}\) \}/);

  const dialog = read("src/components/panel/ExportDialog.tsx");
  for (const part of ["data-export-records", "data-export-sort=", "data-export-tick-page", "data-export-sums", "data-export-note", "sortRows(matching", "left.has(row)"]) {
    assert.ok(dialog.includes(part), part);
  }
  // The file is made from the kept rows (sorted, minus the ones left out by hand), not filtered twice.
  assert.match(dialog, /buildExport\(headers, kept, \{ \.\.\.exportChoices, period: null, values: \{\}, conditions: \[\], search: "" \}\)/);
  assert.match(read("src/lib/export-host.ts"), /note\?: string \| undefined/);
});
