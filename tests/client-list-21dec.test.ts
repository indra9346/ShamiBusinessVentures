import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { billLinesChange, billPlan, joinLines, joinableGroups, joinedNote, togetherBlocker } from "../src/lib/bill-batches.ts";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const line = (id: string, qty: number, rate: number) => ({ line_item_id: id, item_id: "I-S1", name: "Sugar S1", quantity: qty, rate, item_total: qty * rate, tax_percentage: 5, item_type: "inventory" });
const BILL_45 = billPlan({ bill_id: "B", bill_number: "45", status: "open", tax_specification: "intra", discount_type: "item_level", total: 527100, line_items: [line("L1", 100, 2517.5), line("L2", 100, 2502.5)] });

test("two lines of one product joined: 200 at the average cost; different quantities weigh by value", () => {
  assert.deepEqual(joinLines(BILL_45.lines), { qty: 200, unitExGst: 2510, unitIncGst: 2635.5 });
  assert.equal(joinLines(billPlan({ line_items: [line("A", 300, 10), line("B", 100, 20)] }).lines).unitExGst, 12.5);
  assert.equal(joinedNote("lorry KA16", BILL_45.lines), "lorry KA16 · 2 bill lines in one batch: 100 × ₹2517.50 + 100 × ₹2502.50 before GST");
  assert.ok(joinedNote("x".repeat(300), BILL_45.lines).length <= 300);
});

test("only the same product and Zoho item, still open, with no pre-order waiting, may be joined", () => {
  const l = (lineId: string, over = {}) => ({ lineId, itemId: "I", productId: "P", blocker: "", waiting: false, ...over });
  assert.deepEqual(joinableGroups([l("1"), l("2"), l("3", { productId: "Q", itemId: "J" })]).map((g) => g.map((x) => x.lineId)), [["1", "2"]]);
  assert.deepEqual(joinableGroups([l("1"), l("2", { blocker: "Done: batch X" })]), []);
  assert.deepEqual(joinableGroups([l("1"), l("2", { waiting: true })]), []);
  assert.deepEqual(joinableGroups([l("1"), l("2", { itemId: "J" })]), []);
});

test("a bill that needs an answer is opened on its own", () => {
  const ok = { blocker: "", waiting: false };
  assert.equal(togetherBlocker({ status: "open", lines: [ok] }, null), "");
  assert.match(togetherBlocker({ status: "void", lines: [ok] }, null), /void/);
  assert.match(togetherBlocker({ status: "open", lines: [{ blocker: "Done", waiting: false }] }, null), /Nothing to receive/);
  assert.match(togetherBlocker({ status: "open", lines: [{ blocker: "", waiting: true }] }, null), /pre-order/);
  assert.match(togetherBlocker({ status: "open", lines: [ok] }, { transferNo: "GB-TR-1" }), /GB-TR-1/);
});

test("the bill check compares every line of a joined batch, and flags a changed one", () => {
  const kept = [{ batchCode: "C", lineId: "L1", itemId: "I-S1", quantity: 100, unitExGst: 2517.5 }, { batchCode: "C", lineId: "L2", itemId: "I-S1", quantity: 100, unitExGst: 2502.5 }];
  assert.equal(billLinesChange(kept, BILL_45), "");
  assert.match(billLinesChange(kept, { lines: BILL_45.lines.map((l) => (l.lineId === "L2" ? { ...l, qty: 90 } : l)) }), /quantity for batch C changed/);
});

test("the screens: tick bills, 1 or 2 batches, the UTR question on every form, the footer and the filter panel", () => {
  const receive = read("src/components/batches/ReceiveFromBill.tsx");
  assert.match(receive, /<ManyBillsReview /); assert.match(receive, /<JoinChoice /); assert.match(receive, /type="checkbox"/);
  assert.equal(read("src/components/site/UpiIdPay.tsx").split("<ConfirmUtr ").length - 1, 2);
  assert.match(read("src/components/site/BankTransferPay.tsx"), /<ConfirmUtr /);
  assert.match(read("src/components/panel/PartnerPaymentsPanel.tsx"), /<SendUtrForm forCustomer /);
  assert.match(read("src/components/site/SiteLayout.tsx"), /max-md:min-h-\[calc\(100svh/);
  assert.match(read("src/routes/shop.tsx"), /w-\[74vw\] max-w-\[300px\]/);
});
