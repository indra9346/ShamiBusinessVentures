import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DEFAULT_UPI_SETTINGS, UPI_LINK_LIMIT, overUpiLinkLimit, settingsProblem } from "../src/lib/upi-pay.ts";
import { PARTNER_REJECT_REASONS, partnerRejectReason } from "../src/lib/partner-reject.ts";
import { emailChangeProblem, passwordChangeProblem } from "../src/lib/admin-credentials.ts";
import { closedInZoho, zohoClosedLabel } from "../src/lib/zoho-numbers.ts";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

// Client, 19 Nov 2026.
test("UPI: ₹2,000 link / gallery-QR limit; extra minutes after the UPI app are the admin's (0 by default)", () => {
  assert.equal(UPI_LINK_LIMIT, 2000);
  assert.equal(overUpiLinkLimit(102.94), false);
  assert.equal(overUpiLinkLimit(2000), false, "exactly ₹2,000 is allowed");
  assert.equal(overUpiLinkLimit(2000.01), true);
  assert.equal(overUpiLinkLimit(2748), true, "a sugar bag");
  assert.equal(DEFAULT_UPI_SETTINGS.extraMinutes, 0);
  const ok = { enabled: true, vpa: "shamibusiness@upi", payeeName: "Shami Business Ventures", payWindowMinutes: 10 };
  assert.equal(settingsProblem({ ...ok, extraMinutes: 0 }), null);
  assert.equal(settingsProblem({ ...ok, extraMinutes: 10 }), null);
  assert.equal(settingsProblem(ok), null, "not set = 0");
  assert.match(settingsProblem({ ...ok, extraMinutes: 31 }) ?? "", /0 to 30/);
  assert.match(settingsProblem({ ...ok, extraMinutes: 2.5 }) ?? "", /0 to 30/);
  const sql = read("supabase/migrations/20261119100000_partner_reject_and_app_minutes.sql");
  assert.match(sql, /value->>'extraMinutes'/);
  assert.doesNotMatch(sql.slice(sql.indexOf("extend_my_payment_hold"), sql.indexOf("partner_reject_payment")), /interval '10 minutes'/, "no fixed 10 minutes");
  const pay = read("src/components/site/HeldCheckoutPay.tsx");
  // 23 Nov 2026 (owner: "no constraints, payable at any amount"): Pay to UPI ID leads for every amount; the app
  // buttons stay as an extra (PhonePe refused a ₹98.04 app-button payment).
  assert.match(pay, /<UpiIdPay primary /, "the checkout leads with the UPI ID");
  assert.match(pay, /<UpiAppButtons uri=\{uri\}/, "app buttons are an extra at every amount");
});

test("channel partner rejects a wrong UTR with a reason", () => {
  assert.equal(PARTNER_REJECT_REASONS.length, 4);
  assert.equal(partnerRejectReason("Money has not come into the bank", ""), "Money has not come into the bank");
  assert.equal(partnerRejectReason("A different amount came in", " ₹100 came, not ₹102.94 "), "A different amount came in: ₹100 came, not ₹102.94");
  assert.equal(partnerRejectReason("Other", "ab"), "", "Other needs a few words");
  assert.equal(partnerRejectReason("Other", "Customer paid another shop"), "Customer paid another shop");
  assert.equal(partnerRejectReason("Something else", "x"), "");
  const panel = read("src/components/panel/PartnerPaymentsPanel.tsx");
  assert.match(panel, /rejectPartnerPayment\(row\.orderNo, row\.utr, reason\)/);
  assert.match(panel, /row\.status === "Awaiting Payment" && \(/, "only on a checkout still waiting");
});

test("admin password and login email changes", () => {
  const base = { current: "OldPass123", next: "NewPass2026x", again: "NewPass2026x", email: "admin@grainbazar.com" };
  assert.equal(passwordChangeProblem(base), "");
  assert.equal(passwordChangeProblem({ ...base, current: "" }), "Enter your current password");
  assert.match(passwordChangeProblem({ ...base, next: "Ab1", again: "Ab1" }), /at least 8/);
  assert.match(passwordChangeProblem({ ...base, next: "abcdefghij", again: "abcdefghij" }), /letter and one number/);
  assert.match(passwordChangeProblem({ ...base, again: "Other2026x" }), /not the same/);
  assert.match(passwordChangeProblem({ ...base, next: "OldPass123", again: "OldPass123" }), /same as the current/);
  assert.match(passwordChangeProblem({ ...base, next: "admin2026", again: "admin2026", email: "admin@grainbazar.com" }), /email name|too easy/);
  assert.match(passwordChangeProblem({ ...base, next: "grainbazar1", again: "grainbazar1", email: "x@y.in" }), /too easy/);
  assert.equal(emailChangeProblem({ current: "a@b.com", next: "office@shamibusiness.com", password: "x" }), "");
  assert.match(emailChangeProblem({ current: "a@b.com", next: "A@B.com", password: "x" }), /already/);
  assert.match(emailChangeProblem({ current: "a@b.com", next: "nope", password: "x" }), /email address/);
  assert.match(emailChangeProblem({ current: "a@b.com", next: "c@d.com", password: "" }), /current password/);
  assert.match(read("src/routes/admin.profile.tsx"), /<AdminCredentials email=/);
  assert.match(read("src/routes/admin.login.tsx"), /Forgot password\? Reset it by email/);
  const ui = read("src/components/panel/AdminCredentials.tsx");
  assert.match(ui, /signOut\(\{ scope: "others" \}\)/, "other browsers signed out after a change");
  assert.match(ui, /signInWithPassword\(\{ email, password \}\)/, "the current password is checked first");
});

test("an order closed in Zoho (sales order void, or invoice voided or deleted) turns red", () => {
  const live = { zohoSalesOrderId: "Z1", zohoOrderStatus: "confirmed" };
  assert.equal(closedInZoho(live, { salesOrder: "CLK-SO-1", invoice: "CLKINV1", invoiceStatus: "paid" }), false);
  assert.equal(closedInZoho({ zohoSalesOrderId: "Z1", zohoOrderStatus: "void" }, undefined), true);
  assert.equal(closedInZoho(live, { salesOrder: "", invoice: "CLKINV1811260380", invoiceStatus: "deleted" }), true);
  assert.equal(closedInZoho(live, { salesOrder: "", invoice: "X", invoiceStatus: "void" }), true);
  assert.equal(closedInZoho({ zohoSalesOrderId: null, zohoOrderStatus: "void" }, undefined), false, "no sales order linked");
  assert.equal(zohoClosedLabel({ zohoSalesOrderId: "Z1", zohoOrderStatus: "void" }, undefined), "Void in Zoho: refund or cancel");
  assert.equal(zohoClosedLabel(live, { salesOrder: "", invoice: "X", invoiceStatus: "deleted" }), "Invoice deleted in Zoho");
  assert.match(read("src/routes/admin.orders.tsx"), /orderToneClass\(closedInZoho\(o, zohoNumbers\.get\(o\.id\)\) \? "Cancelled" : o\.status, "row"\)/);
});
