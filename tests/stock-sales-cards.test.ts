// Live stock & sales cards (client, 15 Dec 2026): sales of the period and today, stock now with booked units, and on the
// back the purchases of the same period (Zoho purchase orders by item name, website stock numbers).
import { test } from "node:test";
import assert from "node:assert/strict";
import { bucketsFor, buildBoard, gaugePercent, istDay, normName, scopeIds, sortPulses, type PulseOrder, type PulseProduct, type PulsePo } from "../src/lib/stock-sales-cards.ts";

const product = (id: string, name: string, extra: Partial<PulseProduct> = {}): PulseProduct =>
  ({ id, name, category: "Sugar", unit: "bag", image: "", stock: 100, level: 30, price: 2000, active: true, ...extra });
const order = (id: string, at: string, status: string, items: [string, number, number][]): PulseOrder =>
  ({ id, status, createdAt: at, items: items.map(([productId, qty, value]) => ({ productId, name: productId, qty, value })) });

const products = [
  product("s1", "Sugar S1", { stock: 413, level: 30 }),
  product("raw", "Grade A Raw Rice 25kg", { category: "Rice", stock: 25, level: 31, price: 1200 }),
  product("gn", "Groundnut Oil 5L Can", { category: "Oil", unit: "can", stock: 0, level: 30, price: 900 }),
  product("old", "Old item", { active: false, stock: 0, level: 0 }),
];
const orders = [
  order("O1", "2026-12-15T04:00:00.000Z", "Placed", [["s1", 10, 20000], ["raw", 2, 2400]]), // 15 Dec IST, today
  order("O2", "2026-12-14T18:45:00.000Z", "Delivered", [["s1", 5, 10000]]), // 15 Dec 00:15 IST: today
  order("O3", "2026-12-10T06:00:00.000Z", "Accepted", [["s1", 1, 2000]]),
  order("O4", "2026-12-11T06:00:00.000Z", "Cancelled", [["s1", 50, 100000]]),
];
const pos: PulsePo[] = [
  { id: "P1", number: "PO-1", date: "2026-12-05", vendor: "Sandeep Traders", lines: [{ name: "sugar s1", qty: 360, unit: "pcs", taxable: 720000, tax: 36000 }, { name: "Sugar", qty: 100, unit: "qtl", taxable: 400000, tax: 20000 }] },
  { id: "P2", number: "PO-2", date: "2026-12-12", vendor: "Belgaum Sugars", lines: [{ name: "Sugar  S1", qty: 360, unit: "pcs", taxable: 730000, tax: 36500 }] },
  { id: "P3", number: "PO-3", date: "2026-11-20", vendor: "Old", lines: [{ name: "Sugar S1", qty: 999, unit: "pcs", taxable: 1, tax: 0 }] },
];

test("IST days, names matched without case or spacing, chart steps by period length", () => {
  assert.equal(istDay("2026-12-14T18:45:00.000Z"), "2026-12-15");
  assert.equal(normName("Sugar  S1"), normName("sugar-s1"));
  assert.equal(bucketsFor("2026-12-01", "2026-12-15").buckets.length, 15);
  assert.equal(bucketsFor("2026-10-01", "2026-12-15").buckets[1]!.key, "2026-10-08", "weeks");
  assert.deepEqual(bucketsFor("2026-03-05", "2026-12-15").buckets.map((b) => b.key).slice(0, 2), ["2026-03", "2026-04"], "months");
  assert.deepEqual(bucketsFor("", "").buckets, []);
});

test("sales of the period (not cancelled), today live, stock now with booked units", () => {
  const board = buildBoard({ products, orders, openOrders: orders, pos, scope: { kind: "all" }, fromDay: "2026-12-01", toDay: "2026-12-15", todayDay: "2026-12-15" });
  const s1 = board.items.find((p) => p.id === "s1")!;
  assert.deepEqual(s1.sales, { units: 16, value: 32000, orders: 3 }, "the cancelled order is left out");
  assert.deepEqual(s1.today, { units: 15, value: 30000, orders: 2 });
  assert.equal(s1.stock.booked, 11, "Placed 10 + Accepted 1; delivered and cancelled are not booked");
  assert.equal(s1.stock.low, false);
  assert.equal(s1.series.find((b) => b.key === "2026-12-15")!.value, 30000);
  const raw = board.items.find((p) => p.id === "raw")!;
  assert.equal(raw.stock.low, true, "25 at a level of 31");
  assert.deepEqual(board.items.map((p) => p.id).sort(), ["gn", "raw", "s1"], "switched-off products with no sales are not shown");
  assert.deepEqual(board.all.sales, { units: 18, value: 34400, orders: 3 });
  assert.deepEqual(board.all.today, { units: 17, value: 32400, orders: 2 });
  assert.equal(board.all.lowCount, 1);
  assert.equal(board.all.outCount, 1);
  assert.equal(board.all.stock.value, 413 * 2000 + 25 * 1200);
});

test("purchases of the same period: matched by name per product, every line on the all-products card", () => {
  const board = buildBoard({ products, orders, pos, scope: { kind: "all" }, fromDay: "2026-12-01", toDay: "2026-12-15", todayDay: "2026-12-15",
    batches: [{ productId: "s1", quantity: 720, unitCost: 1900, purchaseDate: "2026-12-06" }, { productId: "s1", quantity: 5, unitCost: 1, purchaseDate: "2026-11-01" }] });
  const s1 = board.items.find((p) => p.id === "s1")!.purchases;
  assert.equal(s1.pos, 2);
  assert.deepEqual(s1.byUnit, [{ unit: "pcs", qty: 720 }]);
  assert.equal(s1.taxable, 1450000);
  assert.equal(s1.withTax, 1522500);
  assert.deepEqual(s1.last, { date: "2026-12-12", vendor: "Belgaum Sugars", number: "PO-2" });
  assert.deepEqual(s1.batches, { count: 1, qty: 720, cost: 1368000 }, "the November stock number is outside the period");
  const all = board.all.purchases;
  assert.equal(all.pos, 2);
  assert.deepEqual(all.byUnit, [{ unit: "pcs", qty: 720 }, { unit: "qtl", qty: 100 }], "the unmatched Sugar (qtl) line counts on all products");
  assert.equal(all.taxable, 1850000);
  // A category scope counts only its own matched lines.
  const rice = buildBoard({ products, orders, pos, scope: { kind: "category", category: "Rice" }, fromDay: "2026-12-01", toDay: "2026-12-15", todayDay: "2026-12-15" });
  assert.deepEqual(rice.items.map((p) => p.id), ["raw"]);
  assert.equal(rice.all.purchases.pos, 0);
  assert.equal(rice.all.name, "Rice");
});

test("scopes: the orders listed, a category, chosen products; sort orders; the stock gauge", () => {
  assert.deepEqual(scopeIds({ kind: "listed" }, products, orders.slice(2)).sort(), ["s1"], "products in these orders only (cancelled lines left out)");
  assert.deepEqual(scopeIds({ kind: "products", ids: ["gn", "nope"] }, products, orders), ["gn"]);
  const board = buildBoard({ products, orders, scope: { kind: "all" }, fromDay: "", toDay: "", todayDay: "2026-12-15" });
  assert.equal(board.items[0]!.series.length > 0, true, "all dates start at the first order");
  const allTime = buildBoard({ products, orders, pos, scope: { kind: "all" }, fromDay: "", toDay: "", todayDay: "2026-12-15" });
  assert.equal(allTime.all.purchases.pos, 3, "all dates take purchases from before the first order too");
  assert.deepEqual(sortPulses(board.items, "sales").map((p) => p.id), ["s1", "raw", "gn"]);
  assert.deepEqual(sortPulses(board.items, "stock").map((p) => p.id), ["gn", "raw", "s1"], "empty first, then nearest the level");
  assert.deepEqual(sortPulses(board.items, "name").map((p) => p.id), ["raw", "gn", "s1"]);
  assert.equal(gaugePercent(0, 30), 0);
  assert.equal(gaugePercent(30, 30), 33);
  assert.equal(gaugePercent(500, 30), 100);
  assert.equal(gaugePercent(5, 0), 100);
});
