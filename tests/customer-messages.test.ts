import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  DEFAULT_CUSTOMER_MESSAGES, cleanCustomerMessageSettings, customerMessageSettingsProblem, fast2smsOrderRequest, indianMobile, invoiceEmail, isEmail,
  orderConfirmDltValues, orderConfirmSms, orderInMessageWindow,
} from "../src/lib/customer-messages.ts";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const order = { orderNo: "CLK-577522-191126-133550", customer: "Sandesh", total: 102.94, godown: "Grain Bazar Challakere Godown", invoiceNumber: "CLKINV1911260381", pickup: true };

// Client, 19 Nov 2026: "emails should go from Zoho Books and SMS order confirmation after marking payment confirmed".
test("settings: off at first; DLT needs its sender ID and message ID", () => {
  assert.deepEqual(DEFAULT_CUSTOMER_MESSAGES, { email: false, sms: false, smsRoute: "q", senderId: "", dltMessageId: "", since: "", deliverySms: false, deliveryDltMessageId: "", deliverySince: "" });
  assert.deepEqual(cleanCustomerMessageSettings({ email: true, sms: "yes", smsRoute: "x", senderId: "gb-baz1r", dltMessageId: "17a2" }),
    { email: true, sms: false, smsRoute: "q", senderId: "GBBAZR", dltMessageId: "172", since: "", deliverySms: false, deliveryDltMessageId: "", deliverySince: "" });
  assert.equal(customerMessageSettingsProblem({ ...DEFAULT_CUSTOMER_MESSAGES, sms: true }), "", "quick route needs nothing more");
  assert.match(customerMessageSettingsProblem({ ...DEFAULT_CUSTOMER_MESSAGES, sms: true, smsRoute: "dlt", senderId: "GRN" }), /6-letter DLT sender ID/);
  assert.match(customerMessageSettingsProblem({ ...DEFAULT_CUSTOMER_MESSAGES, sms: true, smsRoute: "dlt", senderId: "GRNBZR" }), /message ID/);
  assert.equal(customerMessageSettingsProblem({ ...DEFAULT_CUSTOMER_MESSAGES, sms: true, smsRoute: "dlt", senderId: "GRNBZR", dltMessageId: "171234" }), "");
});

test("only orders made since the switch went on (a day before at most), and within 3 days; never a backlog", () => {
  const since = "2026-11-19T12:00:00Z", now = Date.parse("2026-11-19T13:00:00Z");
  assert.equal(orderInMessageWindow("2026-11-19T12:30:00Z", since, now), true);
  assert.equal(orderInMessageWindow("2026-11-18T13:00:00Z", since, now), true, "a checkout made the day before, paid now");
  assert.equal(orderInMessageWindow("2026-11-17T12:00:00Z", since, now), false, "an old order syncing again");
  assert.equal(orderInMessageWindow("2026-11-19T12:30:00Z", "", now), false, "never switched on");
  assert.equal(orderInMessageWindow("2026-11-19T12:30:00Z", since, Date.parse("2026-11-23T12:00:00Z")), false, "older than 3 days");
});

test("the SMS, the DLT values, the email, the numbers", () => {
  const sms = orderConfirmSms(order);
  assert.equal(sms, "Grain Bazar: Payment received. Order CLK-577522-191126-133550 for Rs 102.94 is confirmed. Collect at Grain Bazar Challakere Godown. Invoice CLKINV1911260381. Thank you.");
  assert.match(orderConfirmSms({ ...order, pickup: false, total: 2748 }), /for Rs 2,748\.00 is confirmed\. We will deliver soon\./);
  assert.deepEqual(orderConfirmDltValues(order), ["CLK-577522-191126-133550", "Rs 102.94", "CLKINV1911260381"]);
  const email = invoiceEmail(order);
  assert.equal(email.subject, "Grain Bazar order CLK-577522-191126-133550 confirmed: invoice CLKINV1911260381");
  assert.match(email.body, /^Dear Sandesh,<br><br>Thank you for your payment\. Your order CLK-577522-191126-133550 for Rs 102\.94 is confirmed\./);
  assert.equal(indianMobile("+91 90352 59996"), "9035259996");
  assert.equal(indianMobile("09035259996"), "9035259996");
  assert.equal(indianMobile("12345"), "");
  assert.equal(indianMobile("5035259996"), "", "Indian mobiles start 6-9");
  assert.ok(isEmail("info@grainbazar.com"));
  assert.ok(!isEmail("not an email"));
  const quick = JSON.parse(String(fast2smsOrderRequest("KEY", "9035259996", { smsRoute: "q", senderId: "", dltMessageId: "" }, order).init.body));
  assert.deepEqual(quick, { route: "q", message: sms, language: "english", numbers: "9035259996", flash: "0" });
  const dlt = JSON.parse(String(fast2smsOrderRequest("KEY", "9035259996", { smsRoute: "dlt", senderId: "GRNBZR", dltMessageId: "171234" }, order).init.body));
  assert.deepEqual(dlt, { route: "dlt", sender_id: "GRNBZR", message: "171234", variables_values: "CLK-577522-191126-133550|Rs 102.94|CLKINV1911260381", numbers: "9035259996", flash: "0" });
});

test("wired in: after the invoice is recorded, once per order; the Supabase function is a copy and checks the caller", () => {
  assert.equal(read("supabase/functions/order-sms/customer-messages.ts"), read("src/lib/customer-messages.ts"), "the function's copy is the same");
  const fn = read("supabase/functions/order-sms/index.ts");
  assert.match(fn, /const known = isOwnServer\(shown, serverKeys\(/, "only the website's server can send (tests/order-sms-caller.test.ts)");
  assert.match(read("supabase/config.toml"), /\[functions\.order-sms\]\s*verify_jwt = false/);
  const zoho = read("src/lib/zoho-commerce.functions.ts");
  assert.match(zoho, /await tellCustomerOrderConfirmed\(db, region, organizationId, token, order, invoice\);/);
  assert.match(zoho, /if \(order\.payment_status !== "Paid"\) return;/, "only a paid order");
  assert.match(zoho, /`invoices\/\$\{encodeURIComponent\(str\(invoice\.invoice_id\)\)\}\/email`/, "Zoho Books emails the invoice");
  assert.match(zoho, /from\("order_customer_messages"\)\.insert\(/, "claimed first: once per order");
  const sql = read("supabase/migrations/20261119180000_customer_messages.sql");
  assert.match(sql, /UNIQUE \(order_id, kind\)/);
  assert.match(read("src/routes/admin.settings.tsx"), /<CustomerMessagesPanel \/>/);
});

// 19 Nov 2026, found live: order CLK-577522-191126-133550 (pickup) had no phone on the order, so its SMS was skipped;
// the customer's saved address had a mobile. 7 of 25 pickup orders in 30 days had no phone on the order.
test("SMS number: the order's, else the customer's profile, else their saved addresses", async () => {
  const { firstIndianMobile } = await import("../src/lib/customer-messages.ts");
  assert.equal(firstIndianMobile("", null, "+91 90352 59996"), "9035259996");
  assert.equal(firstIndianMobile("12345", "09035259996"), "9035259996", "a number that is not a mobile is passed over");
  assert.equal(firstIndianMobile(undefined, ""), "");
  const zoho = read("src/lib/zoho-commerce.functions.ts");
  assert.match(zoho, /if \(!mobile && order\.user_id\) \{/);
  assert.match(zoho, /db\.from\("addresses"\)\.select\("phone"\)\.eq\("user_id", order\.user_id\)\.order\("is_default", \{ ascending: false \}\)/);
  assert.match(zoho, /firstIndianMobile\(profile\?\.phone, \.\.\.\(addresses \?\? \[\]\)\.map\(\(a\) => a\.phone\)\)/);
});
