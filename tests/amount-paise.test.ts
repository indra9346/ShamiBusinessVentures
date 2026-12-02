import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { inr, inrPrecise } from "../src/lib/money.ts";
import { pasteSafeAmount, rupeesAndPaise, toWholePaise, upiLinkAmount, upiPaymentUri, upiAppLinks } from "../src/lib/upi-pay.ts";
import { kn } from "../src/lib/i18n-kn.ts";
import { loadKannada, translateText } from "../src/lib/i18n-core.ts";
import { matchStatement } from "../src/lib/bank-statement.ts";

// 17 Nov 2026, the owner: checkout CLK-577522-171126-110251 was ₹98.04. The product, cart and lists showed "₹98"
// (inr rounded to whole rupees), the copied "98.04" pasted into PhonePe as ₹9,804, and the bank got ₹98.00.

test("display keeps the paise and never changes the value", () => {
  assert.equal(inr(98.04), "₹98.04");
  assert.equal(inr(2747.99), "₹2,747.99");
  assert.equal(inr(2650), "₹2,650.00", "19 Nov 2026 (owner): always 2 decimals");
  assert.equal(inr(43.5), "₹43.50");
  assert.equal(inr(0), "₹0.00");
  assert.equal(inr(-0), "₹0.00", "never ₹-0");
  assert.equal(inr(-8405.79), "-₹8,405.79", "the minus before the ₹");
  assert.equal(inr(-0.001), "₹0.00");
  assert.equal(inr(293763), "₹2,93,763.00");
  assert.equal(inr(0.1 + 0.2), "₹0.30");
  assert.equal(inr(98.04 * 3), "₹294.12");
  assert.equal(inrPrecise(98.04), inr(98.04));
});

test("the UPI link carries rupees with 2 decimals, never paise", () => {
  assert.equal(toWholePaise(98.04), 9804);
  assert.equal(upiLinkAmount(98.04), "98.04");
  assert.equal(upiLinkAmount(2650), "2650.00");
  assert.equal(upiLinkAmount(0.07), "0.07");
  const uri = upiPaymentUri({ vpa: "shamibusiness111@idfcbank", payeeName: "Shami Business Ventures" }, 98.04, "CLK-577522-171126-110251");
  assert.match(uri, /[?&]am=98\.04&/);
  assert.doesNotMatch(uri, /am=9804/);
  const phonePe = upiAppLinks(uri).find((link) => link.app === "PhonePe")!;
  assert.match(phonePe.href, /^phonepe:\/\/pay\?.*am=98\.04&/);
});

test("Copy amount only copies what a UPI app's paste can't break", async () => {
  assert.equal(pasteSafeAmount(2650), "2650", "no .00: PhonePe would read 265000");
  assert.equal(pasteSafeAmount(98), "98");
  assert.equal(pasteSafeAmount(98.04), null, "98.04 is typed, not pasted");
  assert.deepEqual(rupeesAndPaise(98.04), { rupees: 98, paise: 4 });
  const box = readFileSync("src/components/site/UpiIdPay.tsx", "utf8");
  assert.match(box, /const amountText = pasteSafeAmount\(amount\)/);
  assert.match(box, /\{amountText !== null && button\("amount", "Copy amount"\)\}/);
  assert.doesNotMatch(box, /toFixed\(2\)/);
  const note = "Type it yourself with the point: 98 rupees 4 paise. Do not paste it: some UPI apps, such as PhonePe, drop the point and ask for ₹9,804. Check your app shows ₹98.04 before you pay.";
  assert.match(box, /Type it yourself with the point: \$\{split\.rupees\} rupees \$\{split\.paise\} paise/);
  assert.ok(kn["Type it yourself with the point: {0} rupees {1} paise. Do not paste it: some UPI apps, such as PhonePe, drop the point and ask for {2}. Check your app shows {3} before you pay."]);
  await loadKannada();
  const translated = translateText(note, "kn");
  assert.notEqual(translated, note);
  assert.ok(translated.includes("₹98.04") && translated.includes("₹9,804"));
});

test("reconciliation: ₹98.00 in the bank does not match a ₹98.04 order; ₹98.04 does", () => {
  const credit = (amount: number) => ({ row: 2, date: "2026-11-17", text: "UPI/CR/827834744502/NARESH B/HDFC", amount, refs: ["827834744502"], method: "UPI" });
  const sent = [{ orderNo: "CLK-577522-171126-110251", utr: "827834744502", amount: 98.04, status: "submitted" }];
  assert.equal(matchStatement([credit(98)], sent, [], [])[0]!.kind, "amount_differs");
  assert.equal(matchStatement([credit(98.04)], sent, [], [])[0]!.kind, "utr");
  assert.equal(matchStatement([credit(9804)], sent, [], [])[0]!.kind, "amount_differs");
});

test("checkout summary: Pickup reads ₹0, home delivery still Free", () => {
  const page = readFileSync("src/routes/checkout.tsx", "utf8");
  // 25 Nov 2026 (owner): shop prices without decimals, so the summary uses inrShop.
  assert.match(page, /summary\.shipCost === 0 \? \(fulfil === "Delivery" \? "Free" : inrShop\(0\)\)/);
});
