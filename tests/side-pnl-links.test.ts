import { test } from "node:test";
import assert from "node:assert/strict";
import { docFromZoho, type GstDoc } from "../src/lib/gst.ts";
import type { ZohoContactLite } from "../src/lib/purchase-orders.ts";
import { DEFAULT_SIDE_FIELDS, SIDE_FIELDS, compareByPeriod, sideBySide, sideCsv, sideTotals, stockNumbers, type SideInput } from "../src/lib/side-by-side.ts";
import {
  applyLinkChanges, connectChanges, connectMany, disconnectChanges, pairedNow, strongSuggestions, suggestLinks, undoChanges,
} from "../src/lib/side-links.ts";
import { readFilters } from "../src/lib/side-by-side-templates.ts";
import { bill151, inv151, inv169, po151, po169, pr254 } from "./lorry-fixtures.ts";

// Client, 14 Dec 2026, on Sales & purchase side by side: "profit and loses and all this like criteries, and start date -
// payment did and due date [fetch from invoice due date], end date will be the payment received date; and instead of
// that Lorry No in side by side need the Stock No; and PO no and sales no need to get link option ... manually admin need
// to link those ... and need feature to make this connection automatically also".
const TODAY = "2026-12-14";
const contacts = new Map<string, ZohoContactLite>();
const walkIn = { ...docFromZoho({
  invoice_id: "i-walk", invoice_number: "INV-1611260900", date: "2026-11-16", due_date: "2026-11-16", status: "paid", customer_id: "c-walk", customer_name: "WALK IN",
  sub_total: 10000, tax_total: 500, total: 10500, balance: 0, location_name: "Belgaum Eranna", last_payment_date: "2026-11-16",
  line_items: [{ name: "Rice", quantity: 2, rate: 5000, item_total: 10000 }], taxes: [{ tax_name: "CGST2.5", tax_amount: 250 }, { tax_name: "SGST2.5", tax_amount: 250 }],
}, "invoice") } as GstDoc;
const stock = stockNumbers([po151, po169], [bill151], [
  { code: "HO-111126-02", billId: "bill151", poId: "", parentId: "" },
  { code: "HO-111126-01", billId: "bill151", poId: "", parentId: "" },
  { code: "BGM-111126-09", billId: "bill151", poId: "", parentId: "b-sent-on" },
]);
const input: SideInput = { pos: [po151, po169], docs: [inv151, inv169, walkIn], bills: [bill151], payments: [pr254], contacts, stock };
const NOV_DEC = { from: "2026-11-01", to: "2026-12-31" };
const round = (n: number) => Math.round(n * 100) / 100;
const rowOf = (rows: ReturnType<typeof sideBySide>, key: string) => rows.find((r) => r.lorry === key || r.sales[0]?.number === key)!;

test("stock no.: the bill's first line code from the Batches page; lines sent on to another godown are not counted", () => {
  assert.equal(stock.get("po151"), "HO-111126-01");
  assert.equal(stock.has("po169"), false, "lorry 169 has no bill or batch yet");
  // A batch made for the order before its bill (a pre-order) names the order itself.
  assert.equal(stockNumbers([po169], [], [{ code: "CLK-091226-03", billId: "", poId: "po169", parentId: "" }]).get("po169"), "CLK-091226-03");
  const rows = sideBySide(input, NOV_DEC, TODAY);
  assert.equal(rowOf(rows, "151").stockNo, "HO-111126-01");
  assert.equal(rowOf(rows, "169").stockNo, "");
  // Search finds a line by its stock number.
  assert.deepEqual(sideBySide(input, { ...NOV_DEC, search: "111126-01" }, TODAY).map((r) => r.lorry), ["151"]);
});

test("lorry 151: start = paid to vendor 11/11, due = invoice due 16/11, end = payment received 16/11, sold at cost (T.O.T)", () => {
  const r = rowOf(sideBySide(input, NOV_DEC, TODAY), "151");
  assert.deepEqual([r.start, r.due, r.end, r.lastReceived], ["2026-11-11", "2026-11-16", "2026-11-16", "2026-11-16"]);
  assert.deepEqual([r.creditDays, r.daysTaken, r.daysLate], [5, 5, 0]);
  assert.equal(r.profit, 0);
  assert.equal(r.profitWithoutGst, 0);
  assert.equal(r.result, "Rotation (T.O.T)");
  assert.equal(r.moneyDue, false);
});

test("lorry 169: profit ₹788.25 while the customer still owes; no start until the vendor is paid; late after the due date", () => {
  const r = rowOf(sideBySide(input, NOV_DEC, TODAY), "169");
  assert.equal(r.profit, 788.25);
  assert.equal(r.result, "Profit · money due");
  assert.deepEqual([r.start, r.due, r.end], ["", "2026-12-14", ""]);
  assert.deepEqual([r.creditDays, r.daysTaken, r.daysLate], [null, null, 0]);
  const later = rowOf(sideBySide(input, NOV_DEC, "2026-12-20"), "169");
  assert.equal(later.daysLate, 6, "due 14/12, still unpaid on 20/12");
});

test("a sale with no purchase order has no profit; its dates come from the invoice", () => {
  const r = rowOf(sideBySide(input, NOV_DEC, TODAY), "INV-1611260900");
  assert.equal(r.profit, null);
  assert.equal(r.result, "No purchase order");
  assert.deepEqual([r.due, r.end], ["2026-11-16", "2026-11-16"]);
});

test("criteria: profit, loss, T.O.T, money due, late, vendor not paid", () => {
  const lines = (result: string, today = TODAY) => sideBySide(input, { ...NOV_DEC, result: result as never }, today).map((r) => r.lorry || r.sales[0]!.number);
  assert.deepEqual(lines("profit"), ["169"]);
  assert.deepEqual(lines("loss"), []);
  assert.deepEqual(lines("tot"), ["151"]);
  assert.deepEqual(lines("due"), ["169"]);
  assert.deepEqual(lines("late"), []);
  assert.deepEqual(lines("late", "2026-12-20"), ["169"]);
  assert.deepEqual(lines("vendor_unpaid"), ["169"]);
  assert.deepEqual(lines(""), ["151", "INV-1611260900", "169"]);
  // Templates keep the criterion; anything unknown is dropped.
  assert.equal(readFilters({ result: "loss" }).result, "loss");
  assert.equal(readFilters({ result: "everything" }).result, "");
});

test("profit and loss totals: lorries bought in the period that are sold", () => {
  const t = sideTotals(sideBySide(input, NOV_DEC, TODAY));
  assert.deepEqual([t.pnl.lorries, t.pnl.profitCount, t.pnl.profit, t.pnl.lossCount, t.pnl.loss, t.pnl.tot, t.pnl.net], [2, 1, 788.25, 0, 0, 1, 788.25]);
  assert.equal(t.pnl.moneyDue, 1);
  // November only: lorry 169 (December) is not in it.
  assert.equal(sideTotals(sideBySide(input, { from: "2026-11-01", to: "2026-11-30" }, TODAY)).pnl.net, 0);
});

test("the usual fields start with the stock no. and end with the dates, the result and the profit or loss last", () => {
  assert.equal(DEFAULT_SIDE_FIELDS[0], "stock");
  const { headers, rows } = sideCsv(sideBySide(input, { from: "2026-11-11", to: "2026-11-11" }, TODAY), DEFAULT_SIDE_FIELDS);
  assert.deepEqual(headers.slice(0, 1), ["Stock no."]);
  assert.deepEqual(headers.slice(-8), ["Start (paid to vendor)", "Due date (invoice)", "End (payment received)", "Days late", "Delay cost (profit a day × days late)",
    "Result", "Profit / loss (sale − purchase)", "In the totals"]);
  assert.deepEqual(rows[0]!.slice(-8), ["2026-11-11", "2026-11-16", "2026-11-16", 0, 0, "Rotation (T.O.T)", 0, "Both"]);
  assert.equal(rows[0]![0], "HO-111126-01");
});

test("stock no.: a lorry with no batch shows its lorry no. (nothing blank); a sale with no PO has none", () => {
  const rows = sideBySide(input, NOV_DEC, TODAY);
  const stock = SIDE_FIELDS.find((f) => f.key === "stock")!;
  assert.equal(stock.value(rowOf(rows, "151")), "HO-111126-01");
  assert.equal(stock.value(rowOf(rows, "169")), "Serial 169");
  const noPo = rows.find((r) => !r.purchase);
  if (noPo) assert.equal(stock.value(noPo), "");
});

// ---------------------------------------------------------------- linking by hand

test("link a sale with no PO to lorry 169: it joins 169's invoice; the lorry ledger's own links are what is saved", () => {
  const rows = sideBySide(input, NOV_DEC, TODAY);
  const paired = pairedNow(rows);
  assert.deepEqual(paired.get("PO-0912260169"), ["INV-0912260169"]);
  const changes = connectChanges({}, paired, "PO-0912260169", "inv-1611260900");
  assert.deepEqual(changes, { "PO-0912260169": ["INV-0912260169", "INV-1611260900"] });
  const links = applyLinkChanges({}, changes);
  const after = sideBySide({ ...input, links }, NOV_DEC, TODAY);
  assert.deepEqual(after.map((r) => [r.lorry, r.sales.map((s) => s.number).join("+"), r.link]), [
    ["151", "INV-1111260151", "number"], ["169", "INV-0912260169+INV-1611260900", "by hand"],
  ]);
  // Linking the same pair again changes nothing.
  assert.deepEqual(connectChanges(links, pairedNow(after), "PO-0912260169", "INV-1611260900"), {});
});

test("one invoice belongs to one PO: linking it elsewhere takes it off the first", () => {
  const links = { "PO-A": ["INV-9"], "PO-B": ["INV-1", "INV-9"] };
  assert.deepEqual(connectChanges(links, new Map(), "PO-C", "inv-9"), { "PO-A": null, "PO-B": ["INV-1"], "PO-C": ["INV-9"] });
});

test("remove a link found by number: it stays off ('no sale invoice' by hand) until Automatic; Undo puts it back", () => {
  const rows = sideBySide(input, NOV_DEC, TODAY);
  const changes = disconnectChanges({}, pairedNow(rows), "PO-1111260151", "INV-1111260151");
  assert.deepEqual(changes, { "PO-1111260151": [] });
  const links = applyLinkChanges({}, changes);
  const after = sideBySide({ ...input, links }, NOV_DEC, TODAY);
  assert.equal(rowOf(after, "151").sales.length, 0);
  assert.equal(rowOf(after, "151").result, "Not sold yet");
  assert.ok(after.some((r) => !r.purchase && r.sales[0]?.number === "INV-1111260151"), "the invoice now stands on its own line");
  assert.deepEqual(undoChanges({}, changes), { "PO-1111260151": null });
  assert.deepEqual(applyLinkChanges(links, { "PO-1111260151": null }), {}, "Automatic");
  assert.deepEqual(disconnectChanges(links, pairedNow(after), "PO-1111260151", "INV-1111260151"), {}, "nothing left to remove");
});

test("suggested matches: same quantity, same amount, same item, sold the same day → strong; another item is never suggested", () => {
  // Lorry 151's order under a number its invoice does not share, so nothing pairs them by number.
  const po500 = { ...po151, id: "po500", number: "PO-1111260500" };
  const rows = sideBySide({ ...input, pos: [po500, po169], bills: [] }, NOV_DEC, TODAY);
  assert.ok(rowOf(rows, "500").sales.length === 0);
  const list = suggestLinks(rows);
  assert.deepEqual(list.map((m) => [m.po, m.invoice, m.strength]), [["PO-1111260500", "INV-1111260151", "strong"]]);
  assert.deepEqual(list[0]!.reasons, ["Same quantity (370 qtl)", "Same amount", "Same item", "Sold the same day"]);
  // "Link all strong matches" makes it; one already set by hand is left to the admin.
  assert.equal(strongSuggestions(list, {}).length, 1);
  assert.equal(strongSuggestions(list, { "PO-1111260500": [] }).length, 0);
  const links = applyLinkChanges({}, connectMany({}, pairedNow(rows), strongSuggestions(list, {})));
  assert.deepEqual(links, { "PO-1111260500": ["INV-1111260151"] });
  const linked = sideBySide({ ...input, pos: [po500, po169], bills: [], links }, NOV_DEC, TODAY);
  assert.equal(rowOf(linked, "500").sales[0]!.number, "INV-1111260151");
  assert.equal(rowOf(linked, "500").profit, 0);
});

test("suggestions are one to one, within 60 days; a weaker match is only 'possible' and is not linked by Link all", () => {
  const po500 = { ...po151, id: "po500", number: "PO-1111260500" };
  const twin = { ...inv151, id: "i-twin", number: "INV-2011260777", date: "2026-11-20", salesOrder: "", reference: "", total: 1960000 } as GstDoc;
  const far = { ...inv151, id: "i-far", number: "INV-2501270778", date: "2027-01-25", salesOrder: "", reference: "" } as GstDoc;
  const rows = sideBySide({ ...input, pos: [po500], docs: [inv151, twin, far], bills: [] }, { from: "2026-11-01", to: "2027-01-31" }, TODAY);
  const list = suggestLinks(rows);
  assert.equal(list.length, 1, "one PO gets one invoice");
  assert.equal(list[0]!.invoice, "INV-1111260151", "the same-day, same-amount one wins");
  // Without it, the +1% invoice 9 days later is the match; the one 75 days later is never suggested.
  const rest = suggestLinks(sideBySide({ ...input, pos: [po500], docs: [twin, far], bills: [] }, { from: "2026-11-01", to: "2027-01-31" }, TODAY));
  assert.deepEqual(rest.map((m) => [m.invoice, m.strength]), [["INV-2011260777", "strong"]]);
  assert.match(rest[0]!.reasons.join(", "), /Amount \+1%/);
  // No quantity on the invoice and 5% above the purchase: only "possible", so "Link all" leaves it to the admin.
  const loose = { ...inv151, id: "i-loose", number: "INV-2011260779", date: "2026-11-20", salesOrder: "", reference: "", total: 2037586, lines: [] } as GstDoc;
  const weak = suggestLinks(sideBySide({ ...input, pos: [po500], docs: [loose], bills: [] }, NOV_DEC, TODAY));
  assert.deepEqual(weak.map((m) => [m.invoice, m.strength]), [["INV-2011260779", "possible"]]);
  assert.equal(strongSuggestions(weak, {}).length, 0);
});

// ---------------------------------------------------------------- the period is the PO date's

// Client, 14 Dec 2026, on the November screen: lorry 146 (PO 30/10, sold 01/11) stood in November with its sale but
// not its purchase, so "sale with GST" ran ahead and the difference total was ₹18,63,560.05 instead of the lorries'
// ₹55,460.05. "This is only for Purchase No date, only current monthly wise needed, not like that 30th which is previous
// month."
const po146 = { ...po169, id: "po146", number: "PO-3010260146", date: "2026-10-30", vendor: "TG SUGARS LIMITED", vendorId: "v-tg" };
const inv146 = { ...inv169, id: "i146", number: "INV-0111260146", date: "2026-11-01", reference: "SO-01112600146", salesOrder: "SO-01112600146",
  dueDate: "2026-11-06", total: 1812877.5, balance: 0, paidOn: "2026-11-06" } as GstDoc;
// And one bought on 30/11 and sold on 01/12: November's, sale and all.
const po167 = { ...po169, id: "po167", number: "PO-3011260167", date: "2026-11-30" };
const inv167 = { ...inv169, id: "i167", number: "INV-0112260167", date: "2026-12-01", reference: "SO-01122600167", salesOrder: "SO-01122600167" } as GstDoc;
const months: SideInput = { pos: [po146, po151, po167], docs: [inv146, inv151, inv167, walkIn], bills: [bill151], payments: [pr254], contacts };
const NOV = { from: "2026-11-01", to: "2026-11-30" };

test("a lorry is in the month of its PO date, its sale with it whatever the invoice date", () => {
  const nov = sideBySide(months, NOV, TODAY);
  assert.deepEqual(nov.map((r) => [r.lorry || r.sales[0]!.number, r.purchase?.counted ?? null, r.sales.map((s) => s.counted)]), [
    ["151", true, [true]], ["INV-1611260900", null, [true]], ["167", true, [true]],
  ], "146 (PO 30/10) is October's; 167 (PO 30/11, sold 01/12) is November's with its sale");
  const oct = sideBySide(months, { from: "2026-10-01", to: "2026-10-31" }, TODAY);
  assert.deepEqual(oct.map((r) => [r.lorry, r.sales.map((s) => [s.number, s.counted])]), [["146", [["INV-0111260146", true]]]]);
  assert.equal(oct[0]!.difference, round(1812877.5 - 794587.75));
  // December has neither 167 nor its sale.
  assert.deepEqual(sideBySide(months, { from: "2026-12-01", to: "2026-12-31" }, TODAY).map((r) => r.lorry), []);
  // A single day goes by the PO date too: on 01/11 nothing was bought, and 146's sale that day belongs to October.
  assert.deepEqual(sideBySide(months, { from: "2026-11-01", to: "2026-11-01" }, TODAY), []);
  // Totals by month put 167's sale in November with its purchase.
  const byMonth = compareByPeriod(nov, "month", NOV);
  assert.deepEqual(byMonth.map((m) => [m.from, m.sums.pCount, m.sums.sCount]), [["2026-11-01", 2, 3]]);
});

test("totals: the result column adds up each lorry; 'sale total − purchase total' is shown under it, and why they differ", () => {
  const unsold = { ...po169, id: "po170", number: "PO-2511260170", date: "2026-11-25", total: 1054829.6, tdsAmount: 0 };
  const t = sideTotals(sideBySide({ ...months, pos: [...months.pos, unsold] }, NOV, TODAY));
  // Column: lorry 151 (0) + lorry 167 (788.25).
  assert.equal(t.columns.profit, 788.25);
  assert.equal(t.columns.difference, 788.25);
  // Sale total − purchase total also has the walk-in sale and the lorry not sold yet.
  assert.equal(t.difference, round(t.sales.withGst - t.purchases.withGst));
  assert.deepEqual([t.gap.notSold, t.gap.noPo, t.gap.noPoAmount], [1, 1, 10500]);
  assert.equal(round(t.columns.difference + t.gap.noPoAmount - t.gap.notSoldAmount + t.gap.other), t.difference);
  assert.equal(t.gap.other, 0);
  // With every lorry sold and no walk-in, the two are the same.
  const clean = sideTotals(sideBySide({ ...months, docs: [inv146, inv151, inv167] }, NOV, TODAY));
  assert.equal(clean.difference, clean.columns.profit);
});
