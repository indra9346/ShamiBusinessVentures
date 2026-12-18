import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chooseStockKind, defaultStockKind, lineStockKind, orderLineStock, readyUnits, unitsOf, upcomingUnits, type StockKind } from "../src/lib/stock-kind.ts";
import { lineProblemText } from "../src/lib/checkout-address.ts";
import { preorderText } from "../src/lib/preorder.ts";
import { loadKannada, translateText } from "../src/lib/i18n-core.ts";

// Client, 14 Dec 2026, on the Sugar S1 page ("7 ready to collect · 596 arriving by 16 Dec", "Purchase range: 1–18
// units"): "Do separately upcoming stock". Ready stock and upcoming stock are two choices; a cart line is one of them.
await loadKannada();
const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");

// The screenshot's numbers: 7 ready, 596 arriving, at most 18 per order.
const sugar = { stock: 9, reserved: 2, incoming: 596, maxPurchaseQuantity: 18 };
const limit = (product: typeof sugar) => (kind: StockKind) => Math.min(unitsOf(product, kind), product.maxPurchaseQuantity);

// ---------------------------------------------------------------- the rules

test("ready and upcoming stock are counted apart", () => {
  assert.equal(readyUnits(sugar), 7);
  assert.equal(upcomingUnits(sugar), 596);
  assert.equal(unitsOf(sugar, "ready"), 7);
  assert.equal(unitsOf(sugar, "upcoming"), 596);
  assert.equal(unitsOf(sugar), 603, "older callers still get both together");
  // One order: 7 of ready stock, or up to the per-order maximum of upcoming stock; never 18 mixed.
  assert.equal(limit(sugar)("ready"), 7);
  assert.equal(limit(sugar)("upcoming"), 18);
  assert.equal(readyUnits({ stock: 3, reserved: 5 }), 0, "never below 0");
  assert.equal(upcomingUnits({ incoming: 12.7 }), 12, "whole units");
});

test("ready stock is offered first; upcoming when nothing is ready; nothing when neither", () => {
  assert.equal(defaultStockKind(sugar), "ready");
  assert.equal(defaultStockKind({ stock: 0, reserved: 0, incoming: 40 }), "upcoming");
  assert.equal(defaultStockKind({ stock: 5, reserved: 5, incoming: 0 }), null);
  assert.equal(defaultStockKind({ stock: 10, reserved: 0, incoming: 0 }), "ready");
});

test("the shopper's choice stands while that stock has some; else it falls back", () => {
  assert.equal(chooseStockKind(sugar, "upcoming", limit(sugar)), "upcoming");
  assert.equal(chooseStockKind(sugar, "ready", limit(sugar)), "ready");
  assert.equal(chooseStockKind(sugar, null, limit(sugar)), "ready");
  const soldOut = { stock: 4, reserved: 4, incoming: 30, maxPurchaseQuantity: 18 };
  assert.equal(chooseStockKind(soldOut, "ready", limit(soldOut)), "upcoming", "ready sold out: upcoming");
  const nothingComing = { stock: 8, reserved: 0, incoming: 0, maxPurchaseQuantity: 18 };
  assert.equal(chooseStockKind(nothingComing, "upcoming", limit(nothingComing)), "ready", "nothing coming: ready");
});

test("a cart line is ready stock unless it says upcoming, and the order says which", () => {
  assert.equal(lineStockKind({}), "ready", "saved carts from before 14 Dec are ready stock");
  assert.equal(lineStockKind({ upcoming: false }), "ready");
  assert.equal(lineStockKind({ upcoming: true }), "upcoming");
  assert.equal(orderLineStock({}), "ready");
  assert.equal(orderLineStock({ upcoming: true }), "upcoming");
});

// ---------------------------------------------------------------- checkout messages

test("checkout says which stock is short", () => {
  const base = { id: "P1", name: "Sugar S1", qty: 10, arriving: 596, ready: 7 };
  assert.equal(lineProblemText({ ...base, kind: "short", stock: "ready", available: 7 }, "Challakere"),
    "Sugar S1: only 7 ready at the Challakere godown, you have 10");
  assert.equal(lineProblemText({ ...base, kind: "short", stock: "ready", available: 0 }, "Challakere"),
    "Sugar S1: out of stock at the Challakere godown");
  assert.equal(lineProblemText({ ...base, qty: 20, kind: "short", stock: "upcoming", available: 18 }, "Challakere"),
    "Sugar S1: only 18 coming to the Challakere godown, you have 20");
  assert.equal(lineProblemText({ ...base, kind: "short", stock: "upcoming", available: 0 }, "Challakere"),
    "Sugar S1: no upcoming stock at the Challakere godown");
  // Older callers (no stock given) keep the old sentence.
  assert.match(lineProblemText({ ...base, qty: 700, kind: "short", available: 603 }, "Challakere"), /7 ready, 596 on pre-order/);
});

// ---------------------------------------------------------------- words, in English and Kannada

test("the new words read right and all have Kannada", () => {
  assert.equal(preorderText.readyCount(7), "7 ready now");
  assert.equal(preorderText.upcomingCount(596, "16 Dec"), "596 arriving by 16 Dec");
  assert.equal(preorderText.rangeOf(7, 18, false), "Purchase range: 1–7 units of ready stock (maximum 18 per order).");
  assert.equal(preorderText.rangeOf(18, 18, true), "Purchase range: 1–18 units of upcoming stock (maximum 18 per order).");
  assert.equal(preorderText.cardUpcoming(596, "16 Dec"), "Upcoming: 596 by 16 Dec");
  assert.equal(preorderText.needsTick("Sugar S1", "16 Dec"), "Sugar S1 is upcoming stock, arriving by 16 Dec. Tick the pre-order box to continue.");
  const english = [
    preorderText.chooseStock, preorderText.readyTitle, preorderText.readyCount(7), preorderText.readyNone, preorderText.readyHint,
    preorderText.upcomingTitle, preorderText.upcomingCount(596, "16 Dec"), preorderText.upcomingHint,
    preorderText.rangeOf(7, 18, false), preorderText.rangeOf(18, 18, true), preorderText.cardUpcoming(596, "16 Dec"),
    preorderText.pickHintKind(7, 18, false, 7, "16 Dec"), preorderText.pickHintKind(18, 18, true, 596, "16 Dec"),
    preorderText.pickTooManyKind(7, false), preorderText.pickTooManyKind(18, true), preorderText.toUpcoming, preorderText.toReady,
    preorderText.needsTick("Sugar S1", "16 Dec"), "Upcoming stock · arriving by 16 Dec",
    "Sugar S1: only 7 ready at the Challakere godown, you have 10", "Sugar S1: only 18 coming to the Challakere godown, you have 20",
    "Sugar S1: no upcoming stock at the Challakere godown", "Sugar S1 in your cart is now upcoming stock", "Sugar S1 in your cart is now ready stock",
    "No upcoming stock of this product right now", "Only 3 units coming",
    // The database's own refusals reach the shopper as they are.
    "Only 7 of Sugar S1 ready now. Order the rest as upcoming stock.", "Only 5 of Sugar S1 is coming. Refresh and try again.",
  ];
  for (const text of english) {
    const kannada = translateText(text, "kn");
    assert.notEqual(kannada, text, `Kannada for: ${text}`);
    assert.doesNotMatch(kannada, /\b(ready|upcoming|stock|arriving|coming|godown)\b/i, `no English left in: ${kannada}`);
  }
});

// ---------------------------------------------------------------- the screens use it

test("the product page offers ready stock and upcoming stock as two choices", () => {
  const page = read("src/routes/product.$id.tsx");
  assert.match(page, /data-stock-choice=""/);
  assert.match(page, /<StockOption\n\s+kind="ready"/);
  assert.match(page, /<StockOption\n\s+kind="upcoming"/);
  assert.match(page, /role="radio"\n\s+aria-checked=\{selected\}/);
  // Add to Cart and Buy Now take the chosen stock (one more at a time once it is in the cart, 18 Dec 2026).
  assert.match(page, /addToCart\(product\.id, inCart > 0 \? 1 : qty, stockKind \?\? undefined\)/);
  assert.match(page, /if \(inCart === 0\) addToCart\(product\.id, qty, stockKind \?\? undefined\);/);
  // The explanation (pay now, collect after arrival) is shown for upcoming stock only.
  assert.match(page, /\{stockKind === "upcoming" && \(\n\s+<div [^>]*data-upcoming-note=""/);
  assert.doesNotMatch(page, /preorderText\.readyAndArriving\(/, "no more one box mixing both");
});

test("cart, picker, review sheet and checkout keep each line's own stock", () => {
  const store = read("src/lib/store.tsx");
  assert.match(store, /export type CartLine = \{ id: string; qty: number; upcoming\?: boolean \};/);
  assert.match(store, /addToCart: \(id: string, qty\?: number, kind\?: StockKind\) => AddToCartResult;/);
  assert.match(store, /const available = product \? getAvailablePurchaseQuantity\(product, kind\) : null;/);
  assert.match(store, /const limit = getAvailablePurchaseQuantity\(product, lineStockKind\(line\)\);/);
  assert.match(store, /_items: lines\.map\(\(line\) => \(\{ product_id: line\.product\.id, qty: line\.qty, stock: orderLineStock\(line\),/);
  const cart = read("src/routes/cart.tsx");
  assert.match(cart, /getAvailablePurchaseQuantity\(product, upcoming \? "upcoming" : "ready"\)/);
  assert.match(cart, /onClick=\{\(\) => addToCart\(product\.id, qty, otherKind\)\}/);
  assert.match(read("src/components/site/AddToCartPicker.tsx"), /const orderLimit = stockKind \? getAvailablePurchaseQuantity\(product, stockKind\) : 0;/);
  assert.match(read("src/components/site/CartReviewSheet.tsx"), /\?\.upcoming \? "upcoming" : "ready"\)/);
  const checkout = read("src/routes/checkout.tsx");
  assert.match(checkout, /available: product \? getAvailablePurchaseQuantity\(product, stock\) : null/);
  assert.match(checkout, /<PreorderSplit product=\{product\} qty=\{qty\} upcoming=\{upcoming\} \/>/);
  const split = read("src/components/site/PreorderSplit.tsx");
  assert.match(split, /if \(!upcoming \|\| qty <= 0\) return null;/);
  assert.match(split, /if \(!line\.upcoming \|\| line\.qty <= 0\) continue;/, "only upcoming lines need the pre-order tick");
});

// ---------------------------------------------------------------- the database change

test("migration: per-line stock, ready never waits, old signature gone, private only", () => {
  const raw = readFileSync(new URL("../supabase/migrations/20261214100000_upcoming_stock_separate.sql", import.meta.url), "utf8");
  assert.ok(!raw.includes("\r\n"), "LF like the other migrations");
  assert.match(raw, /^BEGIN;$/m);
  assert.match(raw, /^COMMIT;$/m);
  assert.match(raw, /DROP FUNCTION IF EXISTS private\.take_order_line\(uuid,\s*text,\s*text,\s*numeric,\s*boolean,\s*numeric,\s*text\);/);
  assert.match(raw, /_upcoming_only boolean DEFAULT false/);
  assert.match(raw, /REVOKE ALL ON FUNCTION private\.take_order_line\(uuid, text, text, numeric, boolean, numeric, text, boolean\) FROM PUBLIC, anon, authenticated, service_role;/);
  assert.match(raw, /'Invalid stock choice'/);
  assert.match(raw, /Only % of % ready now\. Order the rest as upcoming stock\./);
  assert.match(raw, /Only % of % is coming\. Refresh and try again\./);
  assert.match(raw, /NOTIFY pgrst, 'reload schema';/);
  assert.doesNotMatch(raw, /GRANT [^;]*take_order_line/);
});
