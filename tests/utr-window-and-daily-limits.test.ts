import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { UTR_WINDOW_CLOSED_TITLE, utrWindowClock, utrWindowEnd, utrWindowOpen } from "../src/lib/payment-hold.ts";
import { reorderPlan } from "../src/lib/payment-rules.ts";
import { allItemsNote, cartLimitNote, cleanMyDailyLimits, dailyLimitProblem, limitText } from "../src/lib/daily-limit-rules.ts";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const at = (iso: string) => Date.parse(iso);

test("UTR: customers and partners can send one until 1 hour after the order, then it is cancelled", () => {
  const placed = "2026-12-07T06:00:00Z"; // 11:30 am in India
  assert.equal(utrWindowEnd(placed), at("2026-12-07T07:00:00Z"));
  assert.equal(utrWindowOpen(placed, null, at("2026-12-07T06:30:00Z")), true, "30 minutes after: still open");
  assert.equal(utrWindowOpen(placed, null, at("2026-12-07T06:59:59Z")), true);
  assert.equal(utrWindowOpen(placed, null, at("2026-12-07T07:00:00Z")), false, "1 hour after: closed");
  assert.equal(utrWindowOpen(placed, null, at("2026-12-08T06:00:00Z")), false);
  // A NEFT checkout given more time stays open until its time ends.
  assert.equal(utrWindowOpen(placed, "2026-12-07T07:20:00Z", at("2026-12-07T07:10:00Z")), true);
  assert.equal(utrWindowOpen(placed, "2026-12-07T07:20:00Z", at("2026-12-07T07:20:00Z")), false);
  // Unknown order time: the screen does not guess; the database decides.
  assert.equal(utrWindowOpen(null, null, at("2030-01-01T00:00:00Z")), true);
  assert.equal(utrWindowClock(placed), "12:30 pm");
  assert.equal(UTR_WINDOW_CLOSED_TITLE, "Order cancelled: not paid within 1 hour");
});

test("Reorder: today's price, and the customer is told which prices changed", () => {
  const today = (id: string) => (id === "SMB" ? { name: "M Sambar 17GM", available: 50, price: 98.04 } : id === "OIL" ? { name: "Oil", available: 5, price: 150 } : null);
  const plan = reorderPlan([{ productId: "SMB", qty: 2, unitPrice: 95 }, { productId: "OIL", qty: 1, unitPrice: 150 }, { productId: "OLD", qty: 1, unitPrice: 10, name: "Gone" }], today);
  assert.deepEqual(plan.items.map((item) => item.productId), ["SMB", "OIL"]);
  assert.deepEqual(plan.repriced, [{ name: "M Sambar 17GM", was: 95, now: 98.04 }], "only the item whose price moved");
  assert.deepEqual(plan.unavailable, ["Gone"]);
  // Old lines without a price (an order read before this change) are just put back.
  assert.deepEqual(reorderPlan([{ productId: "SMB", qty: 1 }], today).repriced, []);
});

test("Daily limits: the words admins and shoppers see", () => {
  assert.equal(limitText({ maxOrders: 2, maxQty: 5 }), "2 orders and 5 units a day");
  assert.equal(limitText({ maxOrders: 1, maxQty: null }), "1 order a day");
  assert.equal(limitText({ maxOrders: null, maxQty: 12.5 }), "12.5 units a day");
  const base = { productId: "SMB", maxOrders: "", maxQty: "", chosen: 0, forChosen: false };
  assert.equal(dailyLimitProblem(base), "Set the orders a day, the units a day, or both");
  assert.equal(dailyLimitProblem({ ...base, maxOrders: "0" }), "Orders a day: 1 to 100");
  assert.equal(dailyLimitProblem({ ...base, maxOrders: "2.5" }), "Orders a day: a whole number from 1 to 100");
  assert.equal(dailyLimitProblem({ ...base, maxQty: "-1" }), "Units a day: more than 0, at most 1,00,000");
  assert.match(dailyLimitProblem({ ...base, productId: null, maxQty: "5" }) ?? "", /units-a-day limit is for one item/);
  assert.match(dailyLimitProblem({ ...base, maxOrders: "2", forChosen: true }) ?? "", /Tick the customers/);
  assert.equal(dailyLimitProblem({ ...base, maxOrders: "2", maxQty: "5", forChosen: true, chosen: 3 }), null);

  const limit = { productId: "SMB", productName: "M Sambar 17GM", maxOrders: 2, maxQty: 10, ordersToday: 1, qtyToday: 8 };
  assert.deepEqual(cartLimitNote(limit, 2), { warn: false, text: "Limit 10 a day · 2 left today · 2 orders a day" });
  assert.deepEqual(cartLimitNote(limit, 3), { warn: true, text: "Limit 10 a day: you can add 2 more today. Lower the quantity to 2." });
  assert.equal(cartLimitNote({ ...limit, qtyToday: 10 }, 1).warn, true);
  assert.match(cartLimitNote({ ...limit, ordersToday: 2 }, 1).text, /You can order this twice a day, and you already have today/);
  assert.equal(cartLimitNote({ ...limit, maxQty: null, ordersToday: 0 }, 99).text, "Limit 2 orders a day with this item");
  assert.equal(allItemsNote(undefined), null);
  assert.deepEqual(allItemsNote({ productId: null, productName: "", maxOrders: 1, maxQty: null, ordersToday: 1, qtyToday: 0 }),
    { warn: true, text: "You can place 1 order a day, and you have placed 1 today. Please order again tomorrow." });
  assert.deepEqual(cleanMyDailyLimits([{ productId: "SMB", productName: "M Sambar", maxOrders: 2, maxQty: "5.00", ordersToday: 1, qtyToday: "2.00" }, { productId: null, maxOrders: null, maxQty: null }, "junk"]),
    [{ productId: "SMB", productName: "M Sambar", maxOrders: 2, maxQty: 5, ordersToday: 1, qtyToday: 2 }]);
});

test("the screens follow the 1-hour rule and show the daily limits (source checks)", () => {
  const held = read("src/components/site/HeldCheckoutPay.tsx");
  assert.match(held, /const utrOpen = utrWindowOpen\(placedAt, null, now\);/);
  assert.match(held, /if \(!utrOpen && row\?\.status !== "submitted"\)/, "no UTR box after the hour");
  const orders = read("src/routes/account.orders.tsx");
  assert.match(orders, /if \(!utrWindowOpen\(hold\.createdAt, null\)\)/);
  const partner = read("src/components/panel/PartnerPaymentsPanel.tsx");
  assert.match(partner, /!utrWindowOpen\(row\.placedAt, row\.holdUntil\) \? \(/, "the partner gets no UTR box after the hour");
  assert.match(read("src/components/site/ReorderButton.tsx"), /result\.repriced\.length/);
  const cart = read("src/routes/cart.tsx");
  assert.match(cart, /useMyDailyLimits\(user\?\.id\)/);
  assert.match(cart, /cartLimitNote\(limit, qty\)/);
  assert.match(read("src/routes/admin.customers.tsx"), /<DailyLimitsPanel chosen=\{selectedPeople\} people=\{people\} \/>/);
  const sql = read("supabase/migrations/20261207120000_utr_one_hour_and_daily_limits.sql");
  for (const name of ["upi_payment_submissions_utr_window", "orders_daily_limit", "order_items_daily_limit", "public.my_daily_limits()", "public.admin_set_daily_limit(", "public.admin_remove_daily_limit("]) {
    assert.ok(sql.includes(name), name);
  }
});

test("Kannada: the new words, and the database's refusals with their numbers", async () => {
  const { kn } = await import("../src/lib/i18n-kn.ts");
  const { loadKannada, translateText } = await import("../src/lib/i18n-core.ts");
  for (const word of [UTR_WINDOW_CLOSED_TITLE, "Daily order limits", "New daily limit", "Save limit", "Orders a day", "Units a day", "Prices are today's", "Cancelled · not paid in 1 hour"]) {
    assert.ok(kn[word], word);
  }
  await loadKannada();
  const kannada = (text: string) => translateText(text, "kn");
  const noEnglish = (text: string) => !/[A-Za-z]{4,}/.test(text.replace(/Grain Bazar|UTR|UPI|TEST[-\w]*|M Sambar 17GM/g, ""));
  for (const text of [
    "More than 1 hour has passed since CLK-577522-071226-120000 was placed, so it is cancelled. If the money already left the account, call Grain Bazar on 9876500000 with the UTR: only our office can add the payment now.",
    "You can place 1 order a day, and you have placed 1 today. Please order again tomorrow.",
    "You can place 3 orders a day, and you have placed 3 today. Please order again tomorrow.",
    "You can order M Sambar 17GM at most twice a day, and you have ordered it twice today. Please order it again tomorrow, or take it out of your cart.",
    "You can buy at most 5 of M Sambar 17GM a day. You can add 2 more today: lower the quantity in your cart.",
    "Limit 10 a day: you can add 2 more today. Lower the quantity to 2.",
    "Limit 10 a day · 2 left today · 2 orders a day",
    "Paid already? Send the UTR by 12:30 pm",
    limitText({ maxOrders: 2, maxQty: 5 }),
  ]) {
    const out = kannada(text);
    assert.ok(out !== text && noEnglish(out), `${text} => ${out}`);
  }
});
