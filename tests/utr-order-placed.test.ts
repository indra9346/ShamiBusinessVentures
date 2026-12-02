import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { holdView } from "../src/lib/payment-hold.ts";
import { kn } from "../src/lib/i18n-kn.ts";

// Client, 18 Nov 2026 (checkout screenshot): "After update the UTR number customer get order has been placed".
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("once the UTR is sent, the checkout shows the order as placed", () => {
  const future = new Date(Date.now() + 600_000).toISOString();
  // A UTR sent on a checkout waiting for payment is the "verifying" view…
  assert.equal(holdView({ status: "Awaiting Payment", holdUntil: future, outcome: null }, true), "verifying");
  assert.equal(holdView({ status: "Awaiting Payment", holdUntil: future, outcome: null }, false), "pay");
  // …which now says the order has been placed, with its number, amount and UTR.
  const pay = read("src/components/site/HeldCheckoutPay.tsx");
  const verifying = pay.slice(pay.indexOf(') : view === "verifying" ? ('), pay.indexOf(') : byBank ? ('));
  assert.match(verifying, /Your order has been placed/);
  assert.match(verifying, /`Order \$\{orderNo\} · \$\{inrShop\(amount\)\}`/);
  // 21 Nov 2026: the UTR shown is the one just sent, before the UTR list is read again.
  assert.match(verifying, /UTR \$\{shownUtr\} received/);
  assert.match(verifying, /Please do not pay again/);
  assert.doesNotMatch(verifying, /Your order is placed once/, "no longer 'placed once confirmed'");
  assert.match(pay, /view === "verifying" \? "Order placed · payment being checked"/);
});

test("the toast on Send UTR and My Orders say the same; a late UTR on an ended checkout does not", () => {
  const upi = read("src/components/site/UpiIdPay.tsx");
  assert.match(upi, /toast\.success\("Your order has been placed", \{ description: `UTR received for \$\{orderNo\}/);
  // The ended-checkout form (paid after the time ran out) still says it is checked first: that order is not kept.
  assert.match(upi, /toast\.success\("UTR sent", \{ description: "We check it with our bank\. If the money came, the order is placed and you are told\." \}\)/);
  assert.match(read("src/components/site/BankTransferPay.tsx"), /toast\.success\("Your order has been placed"/);
  assert.match(read("src/routes/account.orders.tsx"), /title: "Your order has been placed"/);
});

test("a checkout with a UTR is kept 24 hours while it is checked (why 'placed' is true)", () => {
  const sql = read("supabase/migrations/20261106220000_bank_credit_auto_match.sql");
  assert.match(sql, /o\.payment_hold_until < now\(\) - interval '24 hours'\s+OR \(o\.payment_hold_until < now\(\) AND NOT EXISTS \(\s+SELECT 1 FROM public\.upi_payment_submissions s WHERE s\.order_id = o\.id AND s\.status = 'submitted'\)\)/);
});

test("Kannada for the new words", () => {
  for (const text of ["Your order has been placed", "Order placed · payment being checked", "UTR {0} received.",
    "UTR received for {0}. We are confirming the payment with our bank; you will get a notification."]) assert.ok(kn[text], text);
});
