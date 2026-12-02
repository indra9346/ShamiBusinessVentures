import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { sortRows, type SortKey } from "../src/lib/sort-rows.ts";

// Client, 16 Nov 2026: "in channel partner login sort by orders option enable that".
const rows = [
  { no: "CLK-2", at: "2026-11-15T10:00:00Z", total: 2741, who: "pranav" },
  { no: "CLK-10", at: "2026-11-16T09:00:00Z", total: 49338, who: "Bharath" },
  { no: "CLK-3", at: "2026-11-14T08:00:00Z", total: 98.04, who: "Chandana" },
];
const order = (key: SortKey) => sortRows(rows, key, (r) => ({ when: r.at, amount: r.total, customer: r.who, orderNo: r.no })).map((r) => r.no);

test("each sort puts the orders in the right order, and never changes the list it was given", () => {
  assert.deepEqual(order("newest"), ["CLK-10", "CLK-2", "CLK-3"]);
  assert.deepEqual(order("oldest"), ["CLK-3", "CLK-2", "CLK-10"]);
  assert.deepEqual(order("amount_high"), ["CLK-10", "CLK-2", "CLK-3"]);
  assert.deepEqual(order("amount_low"), ["CLK-3", "CLK-2", "CLK-10"]);
  assert.deepEqual(order("customer"), ["CLK-10", "CLK-3", "CLK-2"], "A-Z, any case");
  assert.deepEqual(order("order_no"), ["CLK-2", "CLK-3", "CLK-10"], "numbers in number order");
  assert.deepEqual(rows.map((r) => r.no), ["CLK-2", "CLK-10", "CLK-3"]);
});

test("the partner's order lists have Sort by", () => {
  for (const file of ["src/components/partners/PartnerOrdersToConfirm.tsx", "src/components/panel/PartnerPaymentsPanel.tsx", "src/components/partners/PartnerInvoices.tsx", "src/components/panel/DeliveryNotePanel.tsx"]) {
    const src = readFileSync(file, "utf8");
    assert.match(src, /<SortBy /, file);
    assert.match(src, /sortRows\(/, file);
  }
});
