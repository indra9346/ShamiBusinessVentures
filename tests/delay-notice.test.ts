import { test } from "node:test";
import assert from "node:assert/strict";
import { delayBar, delayMessage, delayNoticeSlug, delaySnapshot, readSnapshot, slugTitle, snapshotIsOld, whatsappLink, whatsappNumber } from "../src/lib/delay-notice.ts";
import { lorryReport } from "../src/lib/registers.ts";
import { inv169, po169 } from "./lorry-fixtures.ts";

// Lorry 169: start 09/12, due 14/12 (5 credit days), still due on 16/12 → 2 days late so far, profit ₹788.25.
const range = { from: "2026-12-01", to: "2026-12-31" };
const late = lorryReport([po169], [inv169], {}, range, "2026-12-16").rows[0]!;

test("delay link address: invoice date, product, invoice and a random part; read back for the title", () => {
  const slug = delayNoticeSlug(late, "k3x9q2mf");
  assert.match(slug, /^09-dec-2026-sugar-inv\d{10}-k3x9q2mf$/);
  assert.deepEqual(slugTitle(slug), { product: "Sugar", date: "09 Dec 2026", invoice: slug.split("-").at(-2)!.toUpperCase() });
  assert.equal(delayNoticeSlug({ ...late, items: "Sugar S1 (50 Kg), Rice" }, "aaaaaaaa").split("-").slice(3, -2).join("-"), "sugar-s1-50-kg");
  assert.match(delayNoticeSlug(late), /-[a-z2-9]{8}$/, "random part by default");
  assert.notEqual(delayNoticeSlug(late), delayNoticeSlug(late));
  assert.equal(slugTitle("not-a-notice"), null);
  assert.match(slug, /^[a-z0-9]+(-[a-z0-9]+)*$/, "fits the database check");
});

test("the page carries the customer's side only, with the days and the loss; the working can be left out", () => {
  const s = delaySnapshot(late, { showWorking: true, today: "2026-12-16", madeAt: "2026-12-16T10:00:00.000Z" });
  assert.equal(s.customer, late.customer);
  assert.deepEqual([s.start, s.due, s.end, s.stillDue, s.creditDays, s.daysLate], ["2026-12-09", "2026-12-14", "", true, 5, 2]);
  assert.deepEqual([s.perDay, s.delayCost], [157.65, 315.3]);
  const text = JSON.stringify(s);
  for (const secret of [late.vendor, "paidToVendor", "purchase", String(late.purchase), "PM-"]) assert.equal(text.includes(secret), false, `never on the page: ${secret}`);
  const plain = delaySnapshot(late, { showWorking: false, today: "2026-12-16", madeAt: "x" });
  assert.equal(plain.perDay, null);
  assert.equal(plain.delayCost, 315.3);
  assert.deepEqual(readSnapshot(JSON.parse(text)), s);
  assert.equal(readSnapshot({ v: 2 }), null);
  assert.equal(readSnapshot(null), null);
});

test("WhatsApp message and number; the bar; Update page when the ledger moved on", () => {
  const s = delaySnapshot(late, { showWorking: true, today: "2026-12-16", madeAt: "x" });
  const text = delayMessage(s, "https://grainbazar.com/delay/abc");
  assert.match(text, /^Dear .+,\nPayment delay on invoice INV-\d{10} \(Sugar · 150\) dated 09\/12\/2026\.\nDue 14\/12\/2026, ₹7,95,376\.00 still to pay: 2 days late so far\.\nOur loss from the delay: ₹315\.30 \(₹157\.65 a day × 2 days\)\.\nDetails: https:\/\/grainbazar\.com\/delay\/abc\n— Grain Bazar/);
  assert.match(delayMessage({ ...s, showWorking: false, perDay: null }, "u"), /Our loss from the delay: ₹315\.30\.\n/);
  assert.equal(whatsappNumber("98450 12345"), "919845012345");
  assert.equal(whatsappNumber("+91 98450-12345"), "919845012345");
  assert.equal(whatsappNumber("2222 3333"), "", "not a mobile number");
  assert.equal(whatsappNumber(""), "");
  assert.equal(whatsappLink("", "a b"), "https://wa.me/?text=a%20b");
  assert.deepEqual(delayBar({ creditDays: 5, daysLate: 4 }), { credit: 55.6, late: 44.4 });
  assert.deepEqual(delayBar({ creditDays: null, daysLate: 0 }), { credit: 100, late: 0 });
  const later = lorryReport([po169], [inv169], {}, range, "2026-12-18").rows[0]!;
  assert.equal(snapshotIsOld(s, late), false);
  assert.equal(snapshotIsOld(s, later), true, "4 days late now");
});
