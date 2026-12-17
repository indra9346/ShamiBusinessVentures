// Head office's New order window (client, 17 Dec 2026: a customer paid and asked head office to make the order; "option
// to create new order ... by selecting list of customers"): the rules of the window. The database's own checks are in
// tests/db/admin-new-order.db-test.mjs, the window itself in tests/e2e/admin-new-order.e2e.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { checkNewCustomer, checkPayment, customerMatches, mobileOf, orderEstimate, PAYMENT_METHODS } from "../src/lib/admin-new-order.ts";
import { kn } from "../src/lib/i18n-kn.ts";

test("a mobile number however it is written", () => {
  for (const typed of ["9845012345", "98450 12345", "+91 98450 12345", "+91-9845012345", "919845012345", "09845012345"]) {
    assert.equal(mobileOf(typed), "9845012345", typed);
  }
  for (const typed of ["", "12345", "5845012345", "98450123456", "9845-01234", "0091 9845012345"]) assert.equal(mobileOf(typed), null, typed);
});

test("a new customer: name and mobile needed, email and GSTIN optional but checked", () => {
  assert.deepEqual(checkNewCustomer({ name: "  Ramesh   Kumar ", mobile: "+91 98450 12345" }),
    { ok: true, name: "Ramesh Kumar", mobile: "9845012345", email: "", gstin: "" });
  assert.deepEqual(checkNewCustomer({ name: "Ramesh", mobile: "9845012345", email: " Ramesh@Example.COM ", gstin: "29abcde1234f1z5" }),
    { ok: true, name: "Ramesh", mobile: "9845012345", email: "ramesh@example.com", gstin: "29ABCDE1234F1Z5" });
  const problem = (input: Parameters<typeof checkNewCustomer>[0]) => { const r = checkNewCustomer(input); return r.ok ? "" : r.problem; };
  assert.match(problem({ name: "R", mobile: "9845012345" }), /name/);
  assert.match(problem({ name: "Ramesh", mobile: "12345" }), /10-digit mobile/);
  assert.match(problem({ name: "Ramesh", mobile: "9845012345", email: "ramesh@" }), /email/);
  assert.match(problem({ name: "Ramesh", mobile: "9845012345", gstin: "29ABCDE1234" }), /GSTIN/);
});

test("the customer list is searched by name, mobile (any way written) or email", () => {
  const ramesh = { name: "Ramesh Kumar", phone: "+91 98450 12345", email: "ramesh@example.com" };
  const sita = { name: "Sita Devi", phone: "9900011122", email: "" };
  const find = (query: string) => [ramesh, sita].filter((c) => customerMatches(c, query)).map((c) => c.name);
  assert.deepEqual(find(""), ["Ramesh Kumar", "Sita Devi"]);
  assert.deepEqual(find("ram"), ["Ramesh Kumar"]);
  assert.deepEqual(find("RAMESH kumar"), ["Ramesh Kumar"]);
  assert.deepEqual(find("devi"), ["Sita Devi"]);
  assert.deepEqual(find("12345"), ["Ramesh Kumar"]);
  assert.deepEqual(find("+91 99000 11122".replace(/\s/g, "")), ["Sita Devi"]);
  assert.deepEqual(find("919845012345"), ["Ramesh Kumar"]);
  assert.deepEqual(find("example.com"), ["Ramesh Kumar"]);
  assert.deepEqual(find("12"), [], "two digits are too few to match a number");
  assert.deepEqual(find("ravi"), []);
});

test("the money already received", () => {
  const today = "2026-12-17";
  const form = { method: "UPI", reference: " 512345678901 ", amount: "", paidOn: "" };
  assert.deepEqual(checkPayment(form, today), { ok: true, method: "UPI", reference: "512345678901", amount: null, paidOn: today });
  assert.deepEqual(checkPayment({ ...form, amount: "₹ 5,482.50", paidOn: "2026-12-16" }, today),
    { ok: true, method: "UPI", reference: "512345678901", amount: 5482.5, paidOn: "2026-12-16" });
  const problem = (patch: Partial<typeof form>) => { const r = checkPayment({ ...form, ...patch }, today); return r.ok ? "" : r.problem; };
  assert.match(problem({ method: "Card" }), /how the customer paid/);
  assert.match(problem({ reference: "12" }), /UTR/);
  assert.match(problem({ method: "Cash", reference: "" }), /cash receipt/);
  assert.match(problem({ amount: "0" }), /amount received/);
  assert.match(problem({ amount: "12.345" }), /amount received/);
  assert.match(problem({ amount: "abc" }), /amount received/);
  assert.match(problem({ paidOn: "2026-12-18" }), /after today/);
  assert.deepEqual([...PAYMENT_METHODS], ["UPI", "NEFT", "RTGS", "IMPS", "Cash", "Cheque"], "the methods the database accepts");
});

test("the total shown before saving: the godown's prices, delivery charged unless pickup or free", () => {
  const lines = [{ price: 2741, qty: 2 }, { price: 130, qty: 3 }, { price: null, qty: 4 }];
  assert.deepEqual(orderEstimate(lines, { pickup: true, fee: 250, freeAbove: 10000 }), { goods: 5872, delivery: 0, total: 5872 });
  assert.deepEqual(orderEstimate(lines, { pickup: false, fee: 250, freeAbove: 10000 }), { goods: 5872, delivery: 250, total: 6122 });
  assert.deepEqual(orderEstimate(lines, { pickup: false, fee: 250, freeAbove: 5000 }), { goods: 5872, delivery: 0, total: 5872 });
  assert.deepEqual(orderEstimate([{ price: 98.04, qty: 3 }], { pickup: false, fee: 0, freeAbove: null }), { goods: 294.12, delivery: 0, total: 294.12 });
});

test("the Orders page opens the new window, and its words are in Kannada", () => {
  const page = readFileSync(new URL("../src/routes/admin.orders.tsx", import.meta.url), "utf8");
  assert.match(page, /<AdminNewOrderDialog open=\{newOrderOpen\} onOpenChange=\{setNewOrderOpen\} \/>/);
  assert.match(page, /\+ New order/);
  assert.doesNotMatch(page, /New \/ WhatsApp Order/, "the old window is gone");
  for (const english of [
    "+ New order", "New order for a customer", "1. Customer", "2. Address", "3. Products", "4. Payment", "Search name, mobile or email",
    "New customer", "Add customer", "The customer has already paid", "Not paid yet (collect later)", "UTR / transfer reference",
    "Amount received (₹)", "Paid on", "Create order and record payment", "Create order", "Order total", "Type a new address",
  ]) assert.ok(kn[english], english);
});
