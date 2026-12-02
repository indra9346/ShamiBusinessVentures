import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildBatchReport, gstFactorOf, type BatchOrder, type BatchRecord } from "../src/lib/batches.ts";
import { buildLots, composeLotNo, gradeOf, lotNoProblem, millCode, poDigits, purchaseBatchOf, splitLotNo, stockAverages, suggestLotParts } from "../src/lib/lots.ts";

// The client's note (17 Nov 2026): "Satish Sugars S1 Grade 340 bags, give that lot No SS/S1/340/003".
test("lot numbers: mill / grade / bags / PO No, suggested from the batch, checked like the database", () => {
  assert.equal(composeLotNo({ mill: "ss", grade: "s1", bags: "340", po: "003" }), "SS/S1/340/003");
  assert.equal(composeLotNo({ mill: "SS", grade: "S1", bags: "340", po: "" }), "SS/S1/340", "an empty part is left out");
  assert.equal(composeLotNo({ mill: "S S", grade: "S1/", bags: "340", po: "#3" }), "SS/S1/340/3", "no stray separators");
  assert.equal(millCode("SATISH SUGARS"), "SS");
  assert.equal(millCode("VRISHABH ENTERPRISES"), "V", "company words left out");
  assert.equal(millCode("Sri Renuka Sugars Pvt Ltd"), "SRS");
  assert.equal(gradeOf("Sugar S1"), "S1");
  assert.equal(gradeOf("Rice M30 25kg"), "M30");
  assert.equal(gradeOf("Groundnut Oil 5L Can"), "5L".match(/^[A-Za-z]{1,3}\d/) ? "5L" : "");
  assert.equal(poDigits("PO-00003"), "003");
  assert.equal(poDigits("12"), "012");
  assert.equal(poDigits(""), "");
  // CLK-131126-02 as it is live: the mill is in its note (the bill's supplier is the trader), no PO in Zoho.
  assert.deepEqual(suggestLotParts({ supplier: "VRISHABH ENTERPRISES", notes: "SATISH SUGARS · Bill YET TO COME deleted in Zoho; linked to bill 142615757840", product_name: "Sugar S1", quantity: 340, zoho_po_number: "" }),
    { mill: "SS", grade: "S1", bags: "340", po: "" });
  assert.deepEqual(suggestLotParts({ supplier: "NIRANJANA ENTERPRISES", notes: "", product_name: "M Sambar 17GM", quantity: 6, zoho_po_number: "PO-00012" }),
    { mill: "N", grade: "", bags: "6", po: "012" });
  assert.deepEqual(splitLotNo("SS/S1/340/003"), { mill: "SS", grade: "S1", bags: "340", po: "003" });
  assert.deepEqual(splitLotNo("OLD-LOT-7"), { mill: "OLD-LOT-7", grade: "", bags: "", po: "" });
  assert.equal(lotNoProblem("SS/S1/340/003"), "");
  assert.equal(lotNoProblem(""), "", "clearing is fine");
  assert.match(lotNoProblem("SS/S1#340"), /letters, digits/);
  assert.match(lotNoProblem("/SS"), /letters, digits/, "starts with a letter or digit, like the database check");
  const sql = readFileSync(new URL("../supabase/migrations/20261117190000_batch_lot_numbers.sql", import.meta.url), "utf8");
  assert.match(sql, /\^\[A-Za-z0-9\]\[A-Za-z0-9\/ \._-\]\{0,59\}\$/, "the same rule in the database");
});

const ORDER = (id: string, no: string, status: string, paid: boolean, created: string, extra: Partial<BatchOrder> = {}): BatchOrder => ({
  id, order_no: no, created_at: created, order_status: status, payment_status: paid ? "Paid" : "Pending", branch_id: "BR-CLK", user_id: `u-${id}`,
  customer_name: `C ${id}`, customer_email: null, customer_phone: null, shipping_address: null, subtotal: 0, discount: 0, prices_include_gst: true, gst_amount: 0, ...extra,
});
const batch = (id: string, extra: Partial<BatchRecord> = {}): BatchRecord => ({
  id, batch_code: id.toUpperCase(), product_id: "S1", product_name: "Sugar S1", branch_id: "BR-CLK", quantity: 340, remaining_quantity: 330, unit: "pcs",
  unit_cost: 2527.5, purchase_date: "2026-11-13", mfg_date: null, expiry_date: null, status: "Active", source: "website", supplier: "VRISHABH ENTERPRISES",
  purchase_ref: "142615757840", notes: "", received_by_name: "", zoho_batch_id: "", zoho_adjustment_id: "", zoho_balance: null, zoho_checked_at: null,
  depleted_at: null, created_at: "2026-11-13T05:00:00Z", unit_cost_ex_gst: 2527.5, unit_cost_inc_gst: 2653.88, cost_basis: "ex_gst",
  zoho_bill_id: "B1", zoho_bill_number: "142615757840", stage: "received", lot_no: "SS/S1/340/003", ...extra,
});

/** CLK-131126-02 in small: 340 bags at ₹2,527.50 (₹2,653.88 with GST); 10 sold at ₹2,741 with 5% GST (prices include GST), 6 paid. */
function world() { return buildBatchReport(worldInput()); }
function worldInput() {
  const b = batch("lot1");
  const orders = [ORDER("o1", "CLK-1", "Delivered", true, "2026-11-14T05:00:00Z"), ORDER("o2", "CLK-2", "Payment Confirmed", false, "2026-11-15T05:00:00Z")];
  const items = [
    { id: "i1", order_id: "o1", product_id: "S1", product_name: "Sugar S1", qty: 6, unit_price: 2741, gst_rate: 5 },
    { id: "i2", order_id: "o2", product_id: "S1", product_name: "Sugar S1", qty: 4, unit_price: 2741, gst_rate: 5 },
  ];
  const allocations = [
    { id: "a1", order_item_id: "i1", batch_id: "lot1", reserved_quantity: 6, released_quantity: 0, unit_cost: 2527.5, created_at: "2026-11-14T05:00:00Z" },
    { id: "a2", order_item_id: "i2", batch_id: "lot1", reserved_quantity: 4, released_quantity: 0, unit_cost: 2527.5, created_at: "2026-11-15T05:00:00Z" },
  ];
  // Transport ₹9,000 + 18% GST it can't claim back is ₹10,620 counted; hamali ₹1,000 + 5% claimable: ₹1,000 counted, ₹1,050 with GST.
  const costDocuments = [
    { id: 1, source: "manual", zoho_id: "m1", zoho_line_id: "", doc_number: "", doc_date: "2026-11-13", account_id: "", account_name: "Transport", vendor_name: "", description: "",
      amount_before_gst: 9000, gst_amount: 1620, gst_claimable: false, gst_override: null, reverse_charge: false, rebilled: false, cost_amount: 10620, accepted_cost_amount: 10620,
      zoho_status: "", zoho_modified: "", flag: "", flag_at: null, gone_at: null, checked_at: null, category: "transport" },
    { id: 2, source: "manual", zoho_id: "m2", zoho_line_id: "", doc_number: "", doc_date: "2026-11-13", account_id: "", account_name: "Hamali", vendor_name: "", description: "",
      amount_before_gst: 1000, gst_amount: 50, gst_claimable: true, gst_override: null, reverse_charge: false, rebilled: false, cost_amount: 1000, accepted_cost_amount: 1000,
      zoho_status: "", zoho_modified: "", flag: "", flag_at: null, gone_at: null, checked_at: null, category: "hamali" },
  ];
  const costTags = [
    { id: 1, document_id: 1, batch_id: "lot1", amount: 10620, method: "amount", weight: 0, note: "", tagged_by_name: "", tagged_at: "" },
    { id: 2, document_id: 2, batch_id: "lot1", amount: 1000, method: "amount", weight: 0, note: "", tagged_by_name: "", tagged_at: "" },
  ];
  return { batches: [b], allocations, items, orders, adjustments: [], godowns: [{ id: "BR-CLK", name: "Grain Bazar Challakere Godown" }], today: "2026-11-17", costDocuments, costTags };
}

test("with GST: sales as paid, cost with the bill's GST, expenses with all their GST, money received from paid orders", () => {
  const row = world().rows[0]!;
  assert.equal(gstFactorOf({ unit_cost_ex_gst: 2527.5, unit_cost_inc_gst: 2653.88 }, 18), 1.05, "the bill's own GST rate first (snapped from its rounded prices)");
  assert.equal(gstFactorOf({ unit_cost_ex_gst: null, unit_cost_inc_gst: null }, 5), 1.05, "else the line's rate");
  assert.equal(row.sold, 10);
  assert.equal(row.salesWithGstValue, 27410, "10 × ₹2,741");
  assert.equal(row.sales, 26104.76, "the same before GST");
  assert.equal(row.costOfSoldWithGstValue, 26538.75, "10 × ₹2,527.50 × 1.05");
  assert.equal(row.purchaseWithGstValue, 902317.5, "340 × ₹2,527.50 × 1.05 (no bill total in this world)");
  assert.equal(row.expenseValue, 11620);
  assert.equal(row.expenseWithGstValue, 11670, "₹10,620 + ₹1,050");
  // Spread over 340 units, 10 sold: before GST 11620 × 10/340, with GST 11670 × 10/340.
  assert.equal(row.expenseOnSoldValue, 341.76);
  assert.equal(row.expenseOnSoldWithGstValue, Math.round(341.76 * 11670 / 11620 * 100) / 100);
  assert.equal(row.profitWithGstValue, Math.round((27410 - 26538.75 - row.expenseOnSoldWithGstValue) * 100) / 100);
  assert.equal(row.profit, Math.round((26104.76 - 25275 - 341.76) * 100) / 100, "before GST unchanged");
  assert.deepEqual([row.receivedWithGstValue, row.receivedValue], [16446, 15662.86], "only the paid order (6 bags)");
});

test("a lot: arrival price, sales per day, received, yet to recover, days to recover; P&L lot wise; average price of stock", () => {
  const report = world();
  const [lot] = buildLots(report.rows, "2026-11-17");
  assert.ok(lot);
  assert.deepEqual([lot.lotNo, lot.purchased, lot.sold, lot.available, lot.days], ["SS/S1/340/003", 340, 10, 330, 5], "13 to 17 Nov: 5 days");
  assert.equal(lot.salesPerDay, 2, "10 bags in 5 days");
  assert.equal(lot.arrivalPrice, Math.round((340 * 2527.5 + 11620) / 340 * 100) / 100);
  assert.equal(lot.arrivalPriceWithGst, Math.round((902317.5 + 11670) / 340 * 100) / 100, "transport and hamali are both cost of goods");
  assert.equal(lot.avgSellingPriceWithGst, 2741);
  assert.equal(lot.totalCostWithGst, 913987.5);
  assert.equal(lot.yetToRecoverWithGst, Math.round((913987.5 - 16446) * 100) / 100);
  // ₹16,446 in 5 days is ₹3,289.20 a day.
  assert.equal(lot.daysToRecover, Math.ceil(lot.yetToRecoverWithGst / (16446 / 5)));
  const [avg] = stockAverages([lot]);
  assert.deepEqual([avg!.productName, avg!.available, avg!.lots, avg!.avgArrivalPrice], ["Sugar S1", 330, 1, lot.arrivalPrice]);
  // Without a lot number the purchase batch's number keys the lot; a pre-order waiting for its bill is no lot.
  assert.equal(buildLots(report.rows.map((r) => ({ ...r, batch: { ...r.batch, lot_no: "" } })), "2026-11-17")[0]!.key, "batch:lot1");
  assert.equal(buildLots(report.rows.map((r) => ({ ...r, batch: { ...r.batch, stage: "incoming" } })), "2026-11-17").length, 0);
});

test("batches sent on to another godown are the same lot, with its number", () => {
  const parent = batch("p", { quantity: 100, remaining_quantity: 60, sent_quantity: 40 });
  const child = batch("c", { parent_batch_id: "p", quantity: 40, remaining_quantity: 40, branch_id: "BR-HBL", lot_no: "", unit_cost: 2527.5 });
  const report = buildBatchReport({ batches: [parent, child], allocations: [], items: [], orders: [], adjustments: [],
    godowns: [{ id: "BR-CLK", name: "Challakere Godown" }, { id: "BR-HBL", name: "Hubli Godown" }], today: "2026-11-17" });
  const lots = buildLots(report.rows, "2026-11-17");
  assert.equal(lots.length, 1);
  assert.deepEqual([lots[0]!.lotNo, lots[0]!.purchased, lots[0]!.available, lots[0]!.godowns.length], ["SS/S1/340/003", 100, 100, 2]);
  assert.equal(purchaseBatchOf(child, [parent, child]).id, "p");
});

test("wired in: the menu, the batch page, the P&L sections, the Excel columns", () => {
  const nav = readFileSync(new URL("../src/lib/panel-nav.ts", import.meta.url), "utf8");
  assert.match(nav, /label: "Lots & Average Price", to: "\/admin\/lots"/);
  const menu = readFileSync(new URL("../src/lib/panel-menu.ts", import.meta.url), "utf8");
  assert.match(menu, /"\/admin\/batches", "\/admin\/lots"/);
  const page = readFileSync(new URL("../src/routes/admin.batches.tsx", import.meta.url), "utf8");
  assert.match(page, /<LotNumberLine batch=\{b\}/);
  const pl = readFileSync(new URL("../src/components/batches/BatchExpenses.tsx", import.meta.url), "utf8");
  assert.match(pl, /title="Before GST"/);
  assert.match(pl, /title="With GST"/);
  assert.match(pl, /localStorage\.setItem\(PL_SECTIONS_KEY/, "the open/closed choice is kept");
});

// Client, 18 Nov 2026: "transport cost and amali comes under cost of goods sold … give option to update expenses which
// are cost of goods sold and which are not".
test("cost of goods sold vs operating expenses: by type, or set per expense; net profit unchanged", async () => {
  const { costKindOf, DEFAULT_COST_KIND } = await import("../src/lib/batch-costs.ts");
  assert.deepEqual(DEFAULT_COST_KIND, { transport: "cogs", hamali: "cogs", driver_commission: "cogs", partner_commission: "operating", other: "operating" }, "client's sheet: driver incentive is cost of goods");
  assert.equal(costKindOf({ category: "transport" }), "cogs");
  assert.equal(costKindOf({ category: "", account_name: "Amali Charges - Loading and Unloading" }), "cogs", "Zoho's hamali account");
  assert.equal(costKindOf({ category: "", account_name: "Channel Partner - Challakere - Commission" }), "operating");
  assert.equal(costKindOf({ category: "transport", cost_kind: "operating" }), "operating", "set per expense");
  assert.equal(costKindOf({ category: "other", cost_kind: "cogs" }), "cogs");
  // The world: transport ₹10,620 and hamali ₹1,000 (both cost of goods), 10 of 340 bags sold.
  const all = world().rows[0]!;
  assert.equal(all.expenseOnSoldCogsValue, all.expenseOnSoldValue, "everything is cost of goods");
  assert.equal(all.expenseOnSoldCogsWithGstValue, all.expenseOnSoldWithGstValue);
  // Transport set to operating: only hamali stays cost of goods (1,000 of 11,620 before GST; 1,050 of 11,670 with GST).
  const mixed = buildBatchReportWith((docs) => docs.map((d) => (d.id === 1 ? { ...d, cost_kind: "operating" } : d))).rows[0]!;
  assert.equal(mixed.profit, all.profit, "net profit is the same");
  assert.equal(mixed.expenseOnSoldCogsValue, Math.round(all.expenseOnSoldValue * 1000 / 11620 * 100) / 100);
  assert.equal(mixed.expenseOnSoldCogsWithGstValue, Math.round(all.expenseOnSoldWithGstValue * 1050 / 11670 * 100) / 100);
  // Gross profit = profit before expenses − cost-of-goods expenses; net = gross − operating.
  const gross = Math.round((mixed.profitBeforeExpenses - mixed.expenseOnSoldCogsValue) * 100) / 100;
  const operating = Math.round((mixed.expenseOnSoldValue - mixed.expenseOnSoldCogsValue) * 100) / 100;
  assert.equal(Math.round((gross - operating) * 100) / 100, mixed.profit);
  const sql = readFileSync(new URL("../supabase/migrations/20261118140000_expense_cost_kind.sql", import.meta.url), "utf8");
  assert.match(sql, /CHECK \(cost_kind IN \('', 'cogs', 'operating'\)\)/);
});

function buildBatchReportWith(change: (docs: Parameters<typeof buildBatchReport>[0]["costDocuments"] & object) => NonNullable<Parameters<typeof buildBatchReport>[0]["costDocuments"]>) {
  const base = worldInput();
  return buildBatchReport({ ...base, costDocuments: change(base.costDocuments!) });
}

// The client's sheet (18 Nov 2026) for CLK-131126-02, lot SS/S1/340/008, bill VE/2026-27/366 (e-way 142615757840):
// bill ₹9,02,318 with GST (₹8,59,350 + 5% ₹42,967.50 + round-off ₹0.50) + transport ₹24,310 + amali ₹2,400 + driver
// incentive ₹350 (all cost of goods, no GST) = ₹9,29,378 ÷ 340 bags = ₹2,733.4647 a bag.
test("client's sheet: bag cost with GST = (bill total + cost-of-goods expenses) ÷ bags = ₹2,733.4647", async () => {
  const { gstFactorOf: factor, purchaseWithGstOf } = await import("../src/lib/batches.ts");
  assert.equal(factor({ unit_cost_ex_gst: 2527.5, unit_cost_inc_gst: 2653.88 }, null), 1.05, "snapped to the 5% slab, not 2653.88/2527.5");
  assert.equal(purchaseWithGstOf({ unit_cost: 2527.5, unit_cost_ex_gst: 2527.5, unit_cost_inc_gst: 2653.88, cost_basis: "ex_gst", zoho_bill_total: 902318 }, 340, true), 902318, "the bill's own total");
  assert.equal(purchaseWithGstOf({ unit_cost: 2527.5, unit_cost_ex_gst: 2527.5, unit_cost_inc_gst: 2653.88, cost_basis: "ex_gst", zoho_bill_total: 902318 }, 340, false), 902317.5, "a bill with other batches: bags × price × 5%");
  assert.equal(purchaseWithGstOf({ unit_cost: 2527.5, unit_cost_ex_gst: 2527.5, unit_cost_inc_gst: 2653.88, cost_basis: "ex_gst", zoho_bill_total: 950000 }, 340, true), 902317.5, "a bill total with more than a round-off in it is not used");
  const doc = (id: number, account: string, amount: number) => ({ id, source: "expense", zoho_id: `E${id}`, zoho_line_id: "", doc_number: "", doc_date: "2026-11-13", account_id: "", account_name: account,
    vendor_name: "", description: "", amount_before_gst: amount, gst_amount: 0, gst_claimable: true, gst_override: null, reverse_charge: false, rebilled: false, cost_amount: amount,
    accepted_cost_amount: amount, zoho_status: "", zoho_modified: "", flag: "", flag_at: null, gone_at: null, checked_at: null, category: "" });
  const docs = [doc(1, "Transportation Charges Freight Charges", 24310), doc(2, "Amali Charges - Loading and Unloading", 2400), { ...doc(3, "", 350), source: "manual", category: "driver_commission" }];
  const base = worldInput();
  const b = { ...base.batches[0]!, zoho_bill_total: 902318, lot_no: "SS/S1/340/008" };
  const report = buildBatchReport({ ...base, batches: [b], costDocuments: docs,
    costTags: docs.map((d) => ({ id: d.id, document_id: d.id, batch_id: "lot1", amount: d.cost_amount, method: "amount", weight: 0, note: "", tagged_by_name: "", tagged_at: "" })) });
  const row = report.rows[0]!;
  assert.deepEqual([row.purchaseWithGstValue, row.expenseCogsWithGstValue, row.expenseCogsValue], [902318, 27060, 27060], "all three are cost of goods");
  const perBag = (row.purchaseWithGstValue + row.expenseCogsWithGstValue) / row.purchased;
  assert.equal(perBag.toFixed(4), "2733.4647");
  const [lot] = buildLots(report.rows, "2026-11-18");
  assert.equal(lot!.arrivalPriceWithGst, 2733.46, "the Lots page's arrival price with GST");
  assert.equal(lot!.arrivalPrice, Math.round((859350 + 27060) / 340 * 100) / 100, "and before GST");
});

// Client, 19 Nov 2026: the lot at today's market price; normal or custom averaging; days until the stock runs out.
test("market-price outlook: lot profit/loss, average sales a day (normal or custom), days to finish", async () => {
  const { lotDailySales, averagePerDay, marketOutlook, cleanAverageMode } = await import("../src/lib/lots.ts");
  const report = world();
  const [lot] = buildLots(report.rows, "2026-11-17");
  // Sales: 6 bags on 14 Nov (IST), 4 on 15 Nov; the lot arrived 13 Nov.
  const daily = lotDailySales(lot!, report.sales);
  assert.deepEqual([...daily.entries()].sort(), [["2026-11-14", 6], ["2026-11-15", 4]]);
  assert.deepEqual(averagePerDay(daily, { kind: "normal" }, lot!.purchaseDate, "2026-11-17"), { from: "2026-11-13", days: 5, units: 10, perDay: 2 });
  assert.deepEqual(averagePerDay(daily, { kind: "custom", from: "2026-11-14", exclude: [] }, lot!.purchaseDate, "2026-11-17"), { from: "2026-11-14", days: 4, units: 10, perDay: 2.5 });
  assert.deepEqual(averagePerDay(daily, { kind: "custom", from: "2026-11-14", exclude: ["2026-11-14"] }, lot!.purchaseDate, "2026-11-17"), { from: "2026-11-14", days: 3, units: 4, perDay: 1.33 },
    "a left-out day counts neither its day nor its sales");
  assert.deepEqual(averagePerDay(daily, { kind: "custom", from: "2026-11-17", exclude: [] }, lot!.purchaseDate, "2026-11-17"), { from: "2026-11-17", days: 1, units: 0, perDay: 0 },
    "from today: starts at 0 and builds from here");
  // 330 left at ₹2,705 a bag with 5% GST, 2 a day.
  const out = marketOutlook(lot!, 2705, 5, 2, "2026-11-17");
  assert.equal(out.units, 330);
  assert.equal(out.stockValueWithGst, 330 * 2705);
  assert.equal(out.stockValue, Math.round(330 * 2705 / 1.05 * 100) / 100);
  assert.equal(out.profitWithGst, Math.round((lot!.salesWithGstValue + 330 * 2705 - lot!.totalCostWithGst) * 100) / 100);
  assert.equal(out.profit, Math.round((lot!.sales + out.stockValue - lot!.totalCost) * 100) / 100);
  assert.equal(out.daysToFinish, 165);
  assert.equal(out.finishDate, "2027-05-01");
  assert.equal(out.breakEvenWithGst, Math.round((lot!.totalCostWithGst - lot!.salesWithGstValue) / 330 * 100) / 100);
  // At the break-even price the lot neither gains nor loses (to the paisa).
  assert.ok(Math.abs(marketOutlook(lot!, out.breakEvenWithGst, 5, 2, "2026-11-17").profitWithGst) <= 2);
  assert.equal(marketOutlook(lot!, 2705, 5, 0, "2026-11-17").daysToFinish, null, "no sales yet: no finish day");
  // Saved choices are checked.
  assert.deepEqual(cleanAverageMode({ kind: "custom", from: "2099-01-01", exclude: ["2026-11-10", "x", "2026-11-16", "2026-11-16"] }, "2026-11-17"), { kind: "custom", from: "2026-11-17", exclude: [] });
  assert.deepEqual(cleanAverageMode({ kind: "custom", from: "2026-11-14", exclude: ["2026-11-16", "2026-11-10", "2026-11-16"] }, "2026-11-17"), { kind: "custom", from: "2026-11-14", exclude: ["2026-11-16"] });
  assert.deepEqual(cleanAverageMode(null, "2026-11-17"), { kind: "normal" });
});
