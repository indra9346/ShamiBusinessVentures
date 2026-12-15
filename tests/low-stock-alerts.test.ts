// Low-stock alerts said aloud until stopped, one line of Orders filters, and live stock & sales cards (client, 15 Dec
// 2026: "when the stock reaching the low-alert value set for that product by admin … voice … repeatedly until the admin
// clicked stop … stock already may be booked"; "make the search bar bit small … all filters fit in one line"; "live
// data-cards … sales … purchased data … turning those data-cards to back").
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  DEFAULT_LEVEL, bookedUnits, cleanLowStockSettings, dueToSpeak, isLow, lowStockItems, lowStockSpeech, qtyWords, readSilenceStore, rearm,
  silenceItem, stockRow, unsilenceItem, type StockRow,
} from "../src/lib/low-stock-alerts.ts";

// Some source files are stored with CRLF line endings; compare as LF.
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const row = (id: string, stock: number, level: number, extra: Partial<StockRow> = {}): StockRow => ({ id, name: id, active: true, stock, level, unit: "bag", ...extra });

test("low means at or below the level the admin set; no level, no alert", () => {
  assert.equal(isLow(30, 30), true, "reaching the level alerts");
  assert.equal(isLow(29, 30), true);
  assert.equal(isLow(31, 30), false);
  assert.equal(isLow(0, 0), false, "a level of 0 never alerts here (out of stock reaches the bell)");
  // From catalogue text, and the default the database uses when no level was saved.
  assert.deepEqual(stockRow({ id: "p", active: true, name: " Sugar S1 ", stock: "413.00", level: "30", unit: "bag" }),
    { id: "p", active: true, name: "Sugar S1", stock: 413, level: 30, unit: "bag" });
  assert.equal(stockRow({ id: "p", stock: "5", level: null }).level, DEFAULT_LEVEL);
  assert.equal(stockRow({ id: "p", stock: "5", level: "" }).level, DEFAULT_LEVEL);
  assert.equal(stockRow({ id: "p", stock: "5", level: "0" }).level, 0);
});

test("the list: empty products first, then furthest below the level; switched-off products left out; booked shown", () => {
  const rows = [row("A", 25, 30), row("B", 0, 30), row("C", 10, 50), row("D", 100, 30), row("E", 2, 30, { active: false })];
  const items = lowStockItems(rows, {}, new Map([["A", 6]]));
  assert.deepEqual(items.map((i) => i.productId), ["B", "C", "A"]);
  assert.equal(items.find((i) => i.productId === "A")!.booked, 6);
  assert.equal(items[0]!.out, true);
  assert.deepEqual([...bookedUnits([
    { productId: "A", qty: 4, status: "Placed" }, { productId: "A", qty: 2, status: "Accepted" },
    { productId: "A", qty: 9, status: "Delivered" }, { productId: "A", qty: 9, status: "Cancelled" }, { productId: "A", qty: 9, status: "Payment Expired" },
    { productId: null, qty: 1, status: "Placed" },
  ])], [["A", 6]], "only orders not yet handed over count as booked");
});

test("Stop is per product and ends once the product is no longer low", () => {
  const rows = [row("A", 25, 30), row("B", 0, 30)];
  let store = silenceItem({}, { productId: "A", free: 25, level: 30 }, "Sandesh", "2026-12-15T10:00:00.000Z");
  assert.deepEqual(store["A"], { at: "2026-12-15T10:00:00.000Z", by: "Sandesh", free: 25, level: 30, mode: "restock", until: null, lowSince: null });
  const items = lowStockItems(rows, store);
  assert.equal(items.find((i) => i.productId === "A")!.silenced?.by, "Sandesh");
  assert.equal(items.find((i) => i.productId === "B")!.silenced, null, "the other product keeps alerting");
  // Still low: kept. Restocked above the level: dropped, so the next fall is said again.
  assert.deepEqual(rearm(store, rows).dropped, []);
  assert.deepEqual(rearm(store, [row("A", 31, 30), row("B", 0, 30)]).dropped, ["A"]);
  assert.deepEqual(rearm(store, [row("A", 10, 30, { active: false })]).dropped, ["A"], "switched off");
  assert.deepEqual(rearm(store, []).dropped, [], "stock that could not be read changes nothing");
  store = unsilenceItem(store, "A");
  assert.deepEqual(store, {});
  // What was saved is checked when read.
  assert.deepEqual(readSilenceStore({ A: { at: "2026-12-15T10:00:00Z", by: "X", free: "3", level: 30 }, B: { by: "no time" }, "": { at: "x" } }),
    { A: { at: "2026-12-15T10:00:00Z", by: "X", free: 3, level: 30, mode: "restock", until: null, lowSince: null } });
  assert.deepEqual(readSilenceStore(null), {});
});

test("said again every few minutes, at once for a product that has just become low, never when all are stopped", () => {
  const now = Date.parse("2026-12-15T10:30:00Z");
  const base = { active: 2, newlyLow: 0, lastSaidAt: now - 10 * 60_000, everyMinutes: 15, now };
  assert.equal(dueToSpeak(base), false, "10 of 15 minutes");
  assert.equal(dueToSpeak({ ...base, lastSaidAt: now - 15 * 60_000 }), true);
  assert.equal(dueToSpeak({ ...base, newlyLow: 1 }), true, "a new one is said at once");
  assert.equal(dueToSpeak({ ...base, active: 0, newlyLow: 1, lastSaidAt: 0 }), false, "nothing left to say once stopped");
  assert.deepEqual(cleanLowStockSettings({ everyMinutes: 30 }), { everyMinutes: 30 });
  assert.deepEqual(cleanLowStockSettings({ everyMinutes: 7 }), { everyMinutes: 15 }, "only the offered choices");
  assert.deepEqual(cleanLowStockSettings(null), { everyMinutes: 15 });
});

test("what is said, in English and Kannada", () => {
  const items = lowStockItems([row("Groundnut Oil 5L Can", 0, 30, { unit: "can" }), row("Grade A Raw Rice 25kg", 25, 31)], {});
  assert.equal(lowStockSpeech(items, "en"),
    "Low stock alert for 2 products. Groundnut Oil 5L Can is out of stock. Grade A Raw Rice 25kg, only 25 bags left, alert level 31. Please restock, or stop this alert.");
  assert.equal(lowStockSpeech(items.slice(1), "en"), "Low stock alert. Grade A Raw Rice 25kg, only 25 bags left, alert level 31. Please restock, or stop this alert.");
  assert.match(lowStockSpeech(items, "kn"), /^ಕಡಿಮೆ ಸ್ಟಾಕ್ ಎಚ್ಚರಿಕೆ, 2 ಉತ್ಪನ್ನಗಳು\. Groundnut Oil 5L Can ಸ್ಟಾಕ್ ಖಾಲಿಯಾಗಿದೆ\./);
  const many = lowStockItems(["a", "b", "c", "d", "e", "f"].map((id) => row(id, 1, 30)), {});
  assert.match(lowStockSpeech(many, "en"), /And 2 more\./);
  assert.equal(lowStockSpeech([], "en"), "");
  assert.equal(qtyWords(1, "bag"), "1 bag");
  assert.equal(qtyWords(12, "bag"), "12 bags");
  assert.equal(qtyWords(0.5, "qtl"), "0.5 qtl");
  assert.equal(qtyWords(8, ""), "8");
});

test("the panel: alerts button and banner on admin pages; the bell fires at the level (migration)", () => {
  const layout = read("src/components/panel/PanelLayout.tsx");
  assert.match(layout, /tone === "admin" && <LowStockAlerts \/>/);
  assert.match(layout, /tone === "admin" && <LowStockBanner \/>/);
  const panel = read("src/components/panel/LowStockAlerts.tsx");
  for (const bit of ["LOW_STOCK_SILENCED_KEY", "LOW_STOCK_SETTINGS_KEY", "catalog_products", "payload->>minimumStock", "dueToSpeak", "data-low-stock-stop", "data-low-stock-interval"]) {
    assert.ok(panel.includes(bit), bit);
  }
  const sql = read("supabase/migrations/20261215170000_low_stock_at_level.sql");
  assert.match(sql, /new_reorder > 0 AND new_stock <= new_reorder AND \(TG_OP = 'INSERT' OR old_stock > old_reorder\)/);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.notify_low_stock_participants\(\) FROM PUBLIC, anon, authenticated;/);
});

test("Orders: search and every filter in one row, the live cards above the column headings", () => {
  const page = read("src/routes/admin.orders.tsx");
  const row = page.slice(page.indexOf('data-orders-filter-row=""'), page.indexOf("{moreOpen && ("));
  for (const bit of ['aria-label="Search orders"', 'aria-label="Order status"', 'aria-label="Payment method"', 'aria-label="Stock state"', 'aria-label="Sort orders"', "<PeriodPicker", "data-more-filters", "<SavedViewsMenu"]) {
    assert.ok(row.includes(bit), bit);
  }
  assert.match(page, /sm:max-w-\[17rem\]/, "a smaller search box");
  const cards = page.indexOf('<LiveStockSalesCards mode="orders" orders={filtered}');
  assert.ok(cards > 0 && cards < page.indexOf("<DataTable\n          paged={false}"), "cards sit just above the table");
  assert.match(read("src/routes/admin.dashboard.tsx"), /<LiveStockSalesCards mode="dashboard" orders=\{filteredOrders\} todayOrders=\{orders\} openOrders=\{orders\}/);
});
