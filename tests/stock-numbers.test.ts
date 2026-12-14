import { test } from "node:test";
import assert from "node:assert/strict";
import { sumTotals, type BatchRecord, type BatchReportRow } from "../src/lib/batches.ts";
import { profitLines, stockBatchOf, stockBatches, stockKeyOf } from "../src/lib/stock-numbers.ts";

// Client's note, 19 Nov 2026: "Batch No means whatever we receive in 1 bill … make S1, S2 & these as separate lot Nos.
// Profit & loss should show batch wise & according to lots also. Batch No is Stock No."
const batch = (id: string, code: string, extra: Partial<BatchRecord> = {}) => ({
  id, batch_code: code, product_id: `P-${id}`, product_name: `Sugar ${id}`, branch_id: "BR-CLK", quantity: 100, supplier: "SATISH SUGARS",
  purchase_date: "2026-11-13", zoho_bill_id: "", zoho_bill_number: "", zoho_po_id: "", zoho_po_number: "", parent_batch_id: null, lot_no: "", ...extra,
}) as unknown as BatchRecord;
const row = (b: BatchRecord, t: Partial<BatchReportRow> = {}) => ({ ...sumTotals([]), batch: b, godown: "Challakere", ...t }) as BatchReportRow;

const s1 = batch("S1", "CLK-131126-03", { zoho_bill_id: "B1", zoho_bill_number: "142615757840", lot_no: "SS/S1/340/008" });
const s2 = batch("S2", "CLK-131126-04", { zoho_bill_id: "B1", zoho_bill_number: "142615757840" });
const m1 = batch("M1", "CLK-131126-05", { zoho_bill_id: "B1", zoho_bill_number: "142615757840" });
const sent = batch("S1H", "HBL-151126-01", { parent_batch_id: "S1", branch_id: "BR-HBL" });
const oil = batch("OIL", "CLK-031126-08", { zoho_bill_id: "B2", zoho_bill_number: "VS903", purchase_date: "2026-11-03" });
const pre = batch("PRE", "CLK-191126-01", { zoho_po_id: "PO9", zoho_po_number: "PO-00009", purchase_date: "2026-11-19" });
const all = [s1, s2, m1, sent, oil, pre];

test("one bill = one batch; its stock number is the bill's first line code; each line a lot", () => {
  const rows = [
    row(s2, { sales: 1000, costOfSold: 900, profitBeforeExpenses: 100, profit: 80, purchased: 50, sold: 10 }),
    row(s1, { sales: 2000, costOfSold: 1700, profitBeforeExpenses: 300, profit: 250, expenseOnSoldCogsValue: 20, purchased: 100, sold: 20 }),
    row(m1, { sales: 500, costOfSold: 520, profitBeforeExpenses: -20, profit: -30, purchased: 30, sold: 5 }),
    row(sent, { sales: 300, costOfSold: 250, profitBeforeExpenses: 50, profit: 45, purchased: 0, received: 10, sold: 3 }),
    row(oil, { sales: 100, profit: 5 }),
    row(pre),
  ];
  const groups = stockBatches(rows, all);
  assert.deepEqual(groups.map((g) => [g.stockNo, g.billNumber || g.poNumber, g.lots.length]), [
    ["CLK-191126-01", "PO-00009", 1], ["CLK-131126-03", "142615757840", 4], ["CLK-031126-08", "VS903", 1],
  ]);
  const bill = groups[1]!;
  assert.deepEqual(bill.lots.map((r) => r.batch.batch_code), ["CLK-131126-03", "HBL-151126-01", "CLK-131126-04", "CLK-131126-05"], "units sent to Hubli stay in their bill's batch");
  assert.equal(bill.totals.sales, 3800);
  assert.equal(bill.totals.profit, 345);
  assert.equal(bill.totals.purchased, 180, "units sent on are not bought twice");
  assert.deepEqual(profitLines(bill.totals), {
    sales: 3800, costOfGoodsSold: 3390, grossProfit: 410, netProfit: 345,
    salesWithGst: 0, costOfGoodsSoldWithGst: 0, grossProfitWithGst: 0, netProfitWithGst: 0,
  });
  // Filtered to the S2 line only, the batch keeps its stock number.
  assert.equal(stockBatches([rows[0]!], all)[0]!.stockNo, "CLK-131126-03");
  assert.equal(stockBatchOf(rows[3]!, rows, all).lots.length, 4);
  assert.equal(stockKeyOf(sent, all), "bill:B1");
  assert.equal(stockKeyOf(batch("X", "CLK-1"), all), "lot:X", "no bill and no PO: the batch is its own");
});

test("wired into Admin › Batches: list grouped by bill, batch P&L on each lot's page", async () => {
  const { readFileSync } = await import("node:fs");
  const page = readFileSync(new URL("../src/routes/admin.batches.tsx", import.meta.url), "utf8");
  // Paged by whole bill groups (14 Dec 2026: per-page menu on every list).
  assert.match(page, /const stocks = stockBatches\(rows, data\.batches\);/);
  assert.match(page, /usePaged\(stocks, "batches", 50\)/);
  assert.match(page, /paged\.rows\.map\(\(stock\) => \[/);
  assert.match(page, /<StockBatchPanel stock=\{stockBatchOf\(row, report\.rows, data\.batches\)\}/);
});
