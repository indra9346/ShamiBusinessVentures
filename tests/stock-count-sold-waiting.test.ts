import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  isBigChange, planStockCount, previewStockCount, soldNotCountedOf, stockCountDescription, unshippedBags, type SoldWaitingOrder,
} from "../src/lib/stock-counts.ts";
import { kn } from "../src/lib/i18n-kn.ts";

/*
 * 8 Dec 2026, owner's screenshots: Challakere's channel partner counted 53 bags of Sugar S1 at 9:58 and the website
 * went to 0 ("Currently out of stock", "Purchase range: 1–0 units"). Live records: Zoho's physical stock was 112, the
 * accounting stock 53; 59 bags of website orders were paid and invoiced but not handed over (Zoho takes them off its
 * physical stock with the shipment at the hand-over). The count set Zoho to 53, then the hand-overs took 59 again.
 */
const SUGAR = "3579709000000834002";
const order = (orderNo: string, bags: number, extra: Partial<SoldWaitingOrder> = {}): SoldWaitingOrder => ({
  orderId: `00000000-0000-4000-8000-${orderNo.slice(-12).padStart(12, "0")}`, orderNo, customer: "vamshi Krishna nj", bags, paid: true,
  placedAt: "2026-12-07T04:23:31Z", handedOverAt: null, ...extra,
});
const waiting = [order("CLK-577522-071226-095245", 18), order("CLK-577522-071226-095312", 18), order("CLK-577522-071226-095331", 18), order("CLK-577522-061226-161133", 5)];

test("8 Dec Sugar S1: the sold bags the partner did not count stay in Zoho; the website keeps 53", () => {
  // Before the fix (nothing known about the sold bags): Zoho −59 and the website 0.
  assert.deepEqual(planStockCount({ counted: 53, physical: 112, accounting: 53, pendingOrders: 0 }), { delta: -59, siteAfter: 0, zohoAfter: 53 });
  // Now: the partner answered "Not counted" for the four orders (59 bags): Zoho keeps 112 until the pickups, website 53.
  const sold = soldNotCountedOf(waiting, waiting.map((o) => ({ orderId: o.orderId, counted: false })));
  assert.deepEqual({ notCounted: sold.notCounted, counted: sold.counted, waitingBags: sold.waitingBags, unanswered: sold.unanswered.length }, { notCounted: 59, counted: 0, waitingBags: 59, unanswered: 0 });
  const plan = planStockCount({ counted: 53, physical: 112, accounting: 53, pendingOrders: 0, soldNotCounted: sold.notCounted });
  assert.deepEqual(plan, { delta: 0, siteAfter: 53, zohoAfter: 112 });
  // Not a big change: Zoho's number is what the godown has with the sold bags.
  assert.equal(isBigChange(112, plan.zohoAfter), false);
  // After the four hand-overs Zoho ships 59: 112 − 59 = 53 on the floor, as counted. The next count changes nothing.
  assert.deepEqual(planStockCount({ counted: 53, physical: 112 - 59, accounting: 53, pendingOrders: 0 }), { delta: 0, siteAfter: 53, zohoAfter: 53 });
});

test("sold bags that were counted (still on the floor, set aside) are not for sale; Zoho already has them", () => {
  // 112 on the floor including 59 sold bags: Zoho 112 is right, the website sells 53 (accounting already took the invoices).
  const sold = soldNotCountedOf(waiting, waiting.map((o) => ({ orderId: o.orderId, counted: true })));
  assert.equal(sold.notCounted, 0);
  assert.deepEqual(planStockCount({ counted: 112, physical: 112, accounting: 53, pendingOrders: 0, soldNotCounted: 0 }), { delta: 0, siteAfter: 53, zohoAfter: 112 });
  assert.deepEqual(previewStockCount(112, waiting, waiting.map((o) => ({ orderId: o.orderId, counted: true }))).canSell, 53);
  // Mixed: 18 bags still here and counted, 41 gone (not counted).
  const answers = waiting.map((o, i) => ({ orderId: o.orderId, counted: i === 0 }));
  const preview = previewStockCount(71, waiting, answers);
  assert.deepEqual({ zohoHolds: preview.zohoHolds, canSell: preview.canSell, notCounted: preview.notCounted }, { zohoHolds: 112, canSell: 53, notCounted: 41 });
  // Orders not in Zoho yet (waiting payment, no sales order): the website keeps them off through pendingOrders as before.
  assert.deepEqual(planStockCount({ counted: 95, physical: 100, accounting: 100, pendingOrders: 2, soldNotCounted: 2 }), { delta: -3, siteAfter: 95, zohoAfter: 97 });
});

test("every waiting order needs an answer; one that appeared since the list was shown is unanswered", () => {
  const answers = waiting.slice(0, 3).map((o) => ({ orderId: o.orderId, counted: false }));
  const sold = soldNotCountedOf(waiting, answers);
  assert.deepEqual(sold.unanswered.map((o) => o.orderNo), ["CLK-577522-061226-161133"]);
  // An answer for an order no longer waiting (picked up meanwhile) is ignored.
  const extra = soldNotCountedOf(waiting.slice(0, 1), [{ orderId: waiting[0]!.orderId, counted: false }, { orderId: waiting[1]!.orderId, counted: false }]);
  assert.equal(extra.notCounted, 18);
  // No orders waiting: nothing to answer, nothing changes.
  assert.deepEqual(soldNotCountedOf([], []), { unanswered: [], notCounted: 0, counted: 0, waitingBags: 0 });
  assert.deepEqual(planStockCount({ counted: 95, physical: 100, accounting: 100, pendingOrders: 0 }), { delta: -5, siteAfter: 95, zohoAfter: 95 });
});

test("bags Zoho has not shipped yet, from the order's Zoho sales order", () => {
  const so = (status: string, lines: Record<string, unknown>[]) => ({ status, line_items: lines });
  // No sales order in Zoho (not paid yet): all the order's bags.
  assert.equal(unshippedBags(18, null, SUGAR), 18);
  // Invoiced, not shipped (the 8 Dec orders before their hand-over): Zoho's line, nothing shipped.
  assert.equal(unshippedBags(18, so("invoiced", [{ item_id: SUGAR, quantity: 18, quantity_shipped: 0 }]), SUGAR), 18);
  // Draft sales order: nothing shipped.
  assert.equal(unshippedBags(5, so("draft", [{ item_id: SUGAR, quantity: 5 }]), SUGAR), 5);
  // Shipped at the hand-over (live 8 Dec: quantity_shipped 18): none left.
  assert.equal(unshippedBags(18, so("invoiced", [{ item_id: SUGAR, quantity: 18, quantity_shipped: 18, quantity_delivered: 18 }]), SUGAR), 0);
  // Part shipped, part cancelled.
  assert.equal(unshippedBags(20, so("open", [{ item_id: SUGAR, quantity: 20, quantity_shipped: 8, quantity_cancelled: 2 }]), SUGAR), 10);
  // The office changed the quantity in Zoho: Zoho's number wins.
  assert.equal(unshippedBags(18, so("open", [{ item_id: SUGAR, quantity: 15, quantity_shipped: 0 }]), SUGAR), 15);
  // Two lines of the item.
  assert.equal(unshippedBags(10, so("open", [{ item_id: SUGAR, quantity: 6 }, { item_id: SUGAR, quantity: 4, quantity_shipped: 1 }, { item_id: "other", quantity: 9 }]), SUGAR), 9);
  // Void in Zoho: nothing held.
  assert.equal(unshippedBags(18, so("void", [{ item_id: SUGAR, quantity: 18 }]), SUGAR), 0);
  // The sales order has no line for the item: the website's bags.
  assert.equal(unshippedBags(7, so("open", [{ item_id: "other", quantity: 3 }]), SUGAR), 7);
  // Over-shipped never goes negative.
  assert.equal(unshippedBags(5, so("open", [{ item_id: SUGAR, quantity: 5, quantity_shipped: 6 }]), SUGAR), 0);
});

test("Zoho's adjustment says the sold bags were left out of the count", () => {
  const text = stockCountDescription({ godown: "Grain Bazar Challakere Godown", employee: "Vamshi (channel partner)", counted: 53, physical: 112, reason: "daily_count", note: "", soldNotCounted: 59 });
  assert.match(text, /counted 53 \+ 59 sold bags waiting for pickup, not counted, Zoho had 112/);
  assert.doesNotMatch(stockCountDescription({ godown: "G", employee: "E", counted: 5, physical: 5, reason: "daily_count", note: "" }), /sold bags/);
});

const server = fs.readFileSync(new URL("../src/lib/zoho-commerce.functions.ts", import.meta.url), "utf8");
const handler = server.slice(server.indexOf("export const submitStockCount"), server.indexOf("/** Admin → Godowns: Zoho sales price lists"));

test("the server reads Zoho's item before the sold orders, needs an answer for each, and keeps the answers", () => {
  assert.ok(handler.length > 1000);
  assert.ok(handler.indexOf("`items/${encodeURIComponent(link.zoho_item_id)}`") < handler.indexOf("await soldWaitingAt("), "item read first (errs low)");
  assert.match(handler, /sold: z\.array\(z\.object\(\{ orderId: z\.string\(\)\.uuid\(\), counted: z\.boolean\(\) \}\)\)/);
  assert.match(handler, /if \(sold\.unanswered\.length\) \{\s*throw new Error\(`Orders waiting for pickup changed while you counted/);
  assert.match(handler, /soldNotCounted: sold\.notCounted \}\);/);
  assert.match(handler, /if \(lot && plan\.delta > 0\) throw/);
  assert.match(handler, /isBigChange\(zoho\.physical, plan\.zohoAfter\)/);
  assert.match(handler, /sold_waiting: sold\.waitingBags, sold_not_counted: sold\.notCounted,/);
  // Who counts is the same rule for the list and the save.
  assert.match(handler, /const employee = await stockCounterOf\(db, context\.userId\);/);
  const list = server.slice(server.indexOf("export const getStockCountWaiting"), server.indexOf("export const submitStockCount"));
  assert.match(list, /const counter = await stockCounterOf\(db, context\.userId\);/);
  assert.match(list, /waitingOrderRows\(db, counter\.branch_id\)/);
  // Only the counter's own godown; cancelled and expired orders never wait; closed / void ones in Zoho don't either.
  const rows = server.slice(server.indexOf("async function waitingOrderRows"), server.indexOf("async function soldWaitingAt"));
  assert.match(rows, /\.not\("order_status", "in", "\(\\"Cancelled\\",\\"Payment Expired\\"\)"\)/);
  assert.match(rows, /\["closed", "void"\]\.includes/);
  assert.match(rows, /\(order\.branch_id \|\| defaultBranch\?\.id \|\| ""\) === branchId/);
});

test("the count screen asks about the sold bags and shows what the website can sell", () => {
  const ui = fs.readFileSync(new URL("../src/components/attendance/StaffStockCount.tsx", import.meta.url), "utf8");
  for (const textPart of ["on website", "Sold, waiting for pickup: ${sold.bags}", "Counted them", "Not counted", "All counted", "None counted",
    "Zoho will keep ${preview.zohoHolds} until the pickups", "Website can sell ${preview.canSell}.", "+ ${notCounted} sold, waiting for pickup (not counted)"]) {
    assert.ok(ui.includes(textPart), textPart);
  }
  assert.ok(ui.includes(`disabled={busy || (sold === null && !soldError) || unanswered > 0}`), "Save waits for the list, unless it failed to load (the server still checks every order)");
  assert.match(ui, /submitStockCount\(\{ data: \{ productId: item\.id, counted, reason, note: note\.trim\(\), sold: answerList \} \}\)/);
  // Order numbers and customer names are never machine-translated.
  assert.match(ui, /<span data-no-translate="">\{order\.orderNo\}<\/span>/);
  assert.match(ui, /<span data-no-translate="">\{order\.customer\}<\/span>/);
});

test("the product page shows no purchase range when nothing can be bought", () => {
  const page = fs.readFileSync(new URL("../src/routes/product.$id.tsx", import.meta.url), "utf8");
  assert.match(page, /\{purchaseLimit > 0 && <p className="mt-1 text-xs text-slate">Purchase range: 1–\{purchaseLimit\} units/);
});

test("migration: three columns on stock_counts, nothing else", () => {
  const sql = fs.readFileSync(new URL("../supabase/migrations/20261208100000_stock_count_sold_waiting.sql", import.meta.url), "utf8");
  assert.ok(!sql.includes("\r\n"), "LF like the other migrations");
  for (const column of ["sold_waiting numeric(14,3) NOT NULL DEFAULT 0", "sold_not_counted numeric(14,3) NOT NULL DEFAULT 0", "sold_orders jsonb NOT NULL DEFAULT '[]'::jsonb"]) {
    assert.ok(sql.includes(column), column);
  }
  assert.doesNotMatch(sql, /CREATE (OR REPLACE )?FUNCTION|DROP |GRANT |POLICY/);
  assert.match(sql, /^BEGIN;$/m);
  assert.match(sql, /^COMMIT;$/m);
});

test("Kannada for the new count text", () => {
  for (const key of [
    "on website", "Sold, waiting for pickup: {0}", "+ {0} sold, waiting for pickup (not counted)", "Counted them", "Not counted", "All counted", "None counted",
    "Quantity: {0}", "Paid", "Not paid yet", "Handed over {0} {1}",
    "Zoho will keep {0} until the pickups ({1} counted + {2} sold, not counted). Website can sell {3}.",
    "Zoho will be set to {0}. Website can sell {1}.",
    "Zoho keeps {0} until the pickups: {1} sold, waiting for pickup, come off when they are handed over.",
    "Orders waiting for pickup changed while you counted ({0}). Check the list and save again.",
    "Zoho still has these bags at your godown until they are handed over. Did your count include them?",
  ]) {
    assert.ok(typeof kn[key] === "string" && kn[key]!.length > 0, key);
    if (key.includes("{0}")) assert.ok(kn[key]!.includes("{0}"), `${key} keeps {0}`);
  }
});
