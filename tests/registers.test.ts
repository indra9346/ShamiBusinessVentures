import { test } from "node:test";
import assert from "node:assert/strict";
import { docFromZoho, type GstDoc } from "../src/lib/gst.ts";
import { addDays, dmyText, groupTotals, istStamp, pickRange, stepAnchor } from "../src/lib/period-buckets.ts";
import { billFromZoho, paymentReceivedFromZoho, poFromZoho, type PurchaseOrder } from "../src/lib/purchase-orders.ts";
import {
  LORRY_HEADERS, PURCHASE_HEADERS, SALES_HEADERS, delayCost, docSeq, lorryCells, lorryMatches, lorryReport, paymentText, purchaseCells, purchaseRows, salesCells, salesRows,
} from "../src/lib/registers.ts";
import { adminNavGroups } from "../src/lib/panel-menu.ts";
import {
  cleanCells, groupRows, istTimeCell, presetRange, stepPeriod, withTotalRow,
} from "../src/lib/export-template.ts";
import { xlsxParts } from "../src/lib/xlsx.ts";

import { bill151, inv151, inv169, po151, po169, pr254 } from "./lorry-fixtures.ts";

test("the lorry's purchase order, sales order and sale invoice share one running number", () => {
  assert.deepEqual(docSeq("PO-1111260151"), { prefix: "PO-", seq: 151 });
  assert.deepEqual(docSeq("INV-1111260151"), { prefix: "INV-", seq: 151 });
  assert.deepEqual(docSeq("SO-11112600151"), { prefix: "SO-", seq: 151 });
  assert.deepEqual(docSeq("PO-00052"), { prefix: "PO-", seq: 52 });
});

test("Zoho's payments: PM-216 against the bill, PR-254 with the TDS the customer kept back", () => {
  assert.deepEqual(bill151.payments, [{ id: "pm216", number: "PM-216", date: "2026-11-11", amount: 1940558, mode: "Cash", reference: "SBINR52026111149918748", account: "SBI BGM - 46818" }]);
  assert.deepEqual(bill151.poIds, ["po151"]);
  assert.equal(pr254.tds, 1940);
  assert.deepEqual(pr254.applied, [{ invoice: "INV-1111260151", amount: 1938618, tds: 1940 }]);
  assert.equal(pr254.hasDetail, true);
  // One payment for two invoices: the list does not say how much went to each, so it waits for the full read.
  const split = paymentReceivedFromZoho({ payment_id: "x", payment_number: "PR-9", invoice_numbers: "INV-1, INV-2", amount: 100, date: "2026-11-20" });
  assert.deepEqual(split.applied, []);
  assert.equal(split.hasDetail, false);
  const full = paymentReceivedFromZoho({ payment_id: "x", payment_number: "PR-9", amount: 100, date: "2026-11-20",
    invoices: [{ invoice_number: "INV-1", amount_applied: 60, tax_amount_withheld: 0 }, { invoice_number: "INV-2", amount_applied: 40, tax_amount_withheld: 1 }] }, true);
  assert.deepEqual(full.applied, [{ invoice: "INV-1", amount: 60, tds: 0 }, { invoice: "INV-2", amount: 40, tds: 1 }]);
  assert.equal(full.hasDetail, true);
  assert.equal(paymentText(bill151.payments[0]!), "PM-216 · 11/11/2026 · ₹19,40,558.00 · Cash · Ref SBINR52026111149918748");
});

test("lorry 151 reads like the office's book page: rotation (T.O.T), start 11/11, due 16/11, end 16/11", () => {
  const { rows, totals } = lorryReport([po151], [inv151], {}, { from: "2026-11-01", to: "2026-11-30", series: "PO-" }, "2026-12-14", { bills: [bill151], payments: [pr254] });
  const r = rows[0]!;
  assert.equal(r.poNumber, "PO-1111260151");
  assert.equal(r.seq, "151");
  assert.equal(r.link, "number");
  assert.deepEqual(r.invoices.map((i) => [i.number, i.salesOrder, i.createdAt, i.tds]), [["INV-1111260151", "SO-11112600151", "2026-11-11 22:52", 1940]]);
  assert.equal(r.poCreatedAt, "2026-11-11 21:40");
  assert.equal(r.purchase, 1940558);
  assert.equal(r.sales, 1940558);
  assert.equal(r.profit, 0);
  assert.equal(r.tot, true);
  assert.equal(r.result, "Rotation (T.O.T)");
  assert.equal(r.received, 1938618);
  assert.equal(r.customerTds, 1940);
  assert.equal(r.received + r.customerTds, r.sales);
  assert.deepEqual([r.start, r.due, r.end, r.daysTaken, r.daysLate, r.creditDays], ["2026-11-11", "2026-11-16", "2026-11-16", 5, 0, 5]);
  assert.deepEqual(r.paymentsMade.map((p) => [p.number, p.date, p.amount, p.mode, p.bill]), [["PM-216", "2026-11-11", 1940558, "Cash", "JT/151"]]);
  assert.equal(r.paidToVendorOn, "2026-11-11");
  assert.deepEqual(r.receipts.map((p) => [p.number, p.date, p.amount, p.tds, p.reference]), [["PR-254", "2026-11-16", 1938618, 1940, "INDBR22026111600863753"]]);
  assert.deepEqual([totals.lorries, totals.tot, totals.withProfit], [1, 1, 0]);
  // The file: one row, the headers' length, dates and IST times as the office reads them.
  const cells = lorryCells(r);
  assert.equal(cells.length, LORRY_HEADERS.length);
  const at = (h: string) => cells[LORRY_HEADERS.indexOf(h)];
  assert.equal(at("PO created (IST)"), "2026-11-11 21:40");
  assert.equal(at("End date (paid)"), "2026-11-16");
  assert.equal(at("Result"), "Rotation (T.O.T)");
  assert.match(String(at("Payments received")), /^PR-254 · 16\/11\/2026 · ₹19,38,618\.00 · Bank Transfer · Ref INDBR22026111600863753 · TDS ₹1,940\.00$/);
});

test("lorry 169: purchase = paid + TDS withheld, profit ₹788.25; open while the customer has not paid", () => {
  assert.equal(po169.tds, 756.75);
  const { rows } = lorryReport([po169], [inv169], {}, { from: "2026-12-01", to: "2026-12-31" }, "2026-12-14");
  const r = rows[0]!;
  assert.equal(r.purchase, 794587.75);
  assert.equal(r.paidToVendor, 793831);
  assert.equal(r.sales, 795376);
  assert.equal(r.profit, 788.25);
  assert.equal(r.tot, false);
  assert.equal(r.open, true);
  assert.equal(r.result, "Money due");
  assert.deepEqual([r.start, r.due, r.end, r.daysTaken, r.daysLate], ["2026-12-09", "2026-12-14", "", 5, 0]);
  // Two days later still unpaid: two days late.
  const later = lorryReport([po169], [inv169], {}, { from: "2026-12-01", to: "2026-12-31" }, "2026-12-16").rows[0]!;
  assert.deepEqual([later.daysTaken, later.daysLate], [7, 2]);
});

test("a sale is found by its sales order when the invoice number differs, and an admin can link one by hand", () => {
  const otherNumber = { ...inv151, id: "x", number: "INV-1711260900" } as GstDoc;
  const bySo = lorryReport([po151], [otherNumber], {}, { from: "2026-11-01", to: "2026-11-30" }, "2026-12-14").rows[0]!;
  assert.equal(bySo.link, "sales order");
  assert.equal(bySo.invoices[0]!.number, "INV-1711260900");
  const none = lorryReport([po151], [{ ...otherNumber, salesOrder: "", reference: "" } as GstDoc], {}, { from: "2026-11-01", to: "2026-11-30" }, "2026-12-14").rows[0]!;
  assert.equal(none.sales, null);
  assert.equal(none.result, "No sale invoice");
  const byHand = lorryReport([po151], [{ ...otherNumber, salesOrder: "", reference: "" } as GstDoc], { "PO-1111260151": ["INV-1711260900"] },
    { from: "2026-11-01", to: "2026-11-30" }, "2026-12-14").rows[0]!;
  assert.equal(byHand.link, "by hand");
  assert.equal(byHand.sales, 1940558);
});

test("the month's count: total lorries − T.O.T = lorries with profit, with a running profit", () => {
  const mk = (seq: number, day: number, total: number, sale: number | null): [PurchaseOrder, GstDoc | null] => {
    const date = `2026-11-${String(day).padStart(2, "0")}`;
    const po = { ...po151, id: `p${seq}`, number: `PO-${date.slice(8, 10)}1126${String(seq).padStart(4, "0")}`, date, total, tds: 0, bills: [] } as PurchaseOrder;
    const inv = sale === null ? null : { ...inv151, id: `i${seq}`, number: `INV-${date.slice(8, 10)}1126${String(seq).padStart(4, "0")}`, date, total: sale, salesOrder: "", reference: "" } as GstDoc;
    return [po, inv];
  };
  const set = [mk(148, 2, 1000, 1500), mk(151, 11, 2000, 2000), mk(152, 12, 3000, 3000.4), mk(153, 13, 1000, 1200), mk(154, 14, 500, null)];
  const { rows, totals } = lorryReport(set.map(([p]) => p), set.map(([, d]) => d).filter((d): d is GstDoc => !!d), {}, { from: "2026-11-01", to: "2026-11-30" }, "2026-12-14");
  assert.deepEqual([totals.lorries, totals.sold, totals.tot, totals.withProfit, totals.waiting], [5, 4, 2, 2, 1]);
  assert.deepEqual(rows.map((r) => r.running), [500, 500, 500.4, 700.4, null]);
  assert.equal(totals.profit, 700.4);
});

test("sales and purchase registers: created time (IST), sales order, TDS and payments made go in the file", () => {
  const sales = salesRows([inv151], new Map(), { from: "2026-11-01", to: "2026-11-30" }, "2026-12-14");
  const s = salesCells(sales[0]!);
  assert.equal(s.length, SALES_HEADERS.length);
  assert.equal(s[SALES_HEADERS.indexOf("Created (IST)")], "2026-11-11 22:52");
  assert.equal(s[SALES_HEADERS.indexOf("Sales order")], "SO-11112600151");
  assert.equal(s[SALES_HEADERS.indexOf("TDS by customer")], 1940);
  assert.equal(s[SALES_HEADERS.indexOf("Paid on")], "2026-11-16");
  const purchases = purchaseRows([po151], new Map(), { from: "2026-11-01", to: "2026-11-30" }, [bill151]);
  const p = purchaseCells(purchases[0]!);
  assert.equal(p.length, PURCHASE_HEADERS.length);
  assert.equal(p[PURCHASE_HEADERS.indexOf("Paid on")], "2026-11-11");
  assert.match(String(p[PURCHASE_HEADERS.indexOf("Payments made")]), /^PM-216 · 11\/11\/2026 · ₹19,40,558\.00 · Cash/);
  assert.equal(p[PURCHASE_HEADERS.indexOf("Created (IST)")], "2026-11-11 21:40");
});

test("day, week and month periods (weeks Monday to Sunday, quarters of the financial year)", () => {
  assert.deepEqual(pickRange("week", "2026-12-14"), { from: "2026-12-14", to: "2026-12-20", label: pickRange("week", "2026-12-14").label });
  assert.equal(pickRange("week", "2026-12-13").from, "2026-12-07");
  assert.deepEqual([pickRange("month", "2026-11-18").from, pickRange("month", "2026-11-18").to], ["2026-11-01", "2026-11-30"]);
  assert.deepEqual([pickRange("quarter", "2026-12-14").from, pickRange("quarter", "2026-12-14").to], ["2026-10-01", "2026-12-31"]);
  assert.deepEqual([pickRange("fy", "2027-02-01").from, pickRange("fy", "2027-02-01").to], ["2026-04-01", "2027-03-31"]);
  assert.equal(stepAnchor("month", "2026-12-14", -1).slice(0, 7), "2026-11");
  assert.equal(stepAnchor("day", "2026-12-01", -1), "2026-11-30");
  const groups = groupTotals([{ d: "2026-12-01", v: 10 }, { d: "2026-12-03", v: 5 }], (x) => x.d, "day", ["v"] as const, (x) => ({ v: x.v }), { from: "2026-12-01", to: "2026-12-03" });
  assert.deepEqual(groups.map((g) => [g.from, g.count, g.sums.v]), [["2026-12-01", 1, 10], ["2026-12-02", 0, 0], ["2026-12-03", 1, 5]]);
  assert.equal(istStamp("2026-11-16T11:20:58.000Z"), "2026-11-16 16:50");
  assert.equal(istStamp("2026-11-11T22:52:51+0530"), "2026-11-11 22:52");
  assert.equal(istStamp(""), "");
  assert.equal(dmyText("2026-11-16 16:50"), "16/11/2026 16:50");
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
});

test("exports: more ready periods and one day / week / month moved with ◀ ▶", () => {
  assert.deepEqual(presetRange("last_week", "2026-12-14"), { from: "2026-12-07", to: "2026-12-13" });
  assert.deepEqual(presetRange("last_7_days", "2026-12-14"), { from: "2026-12-08", to: "2026-12-14" });
  assert.deepEqual(presetRange("last_30_days", "2026-12-14"), { from: "2026-11-15", to: "2026-12-14" });
  assert.deepEqual(presetRange("last_quarter", "2026-12-14"), { from: "2026-07-01", to: "2026-09-30" });
  assert.deepEqual(presetRange("last_quarter", "2027-02-10"), { from: "2026-10-01", to: "2026-12-31" });
  const week = stepPeriod("week", "2026-12-17");
  assert.deepEqual([week.from, week.to], ["2026-12-14", "2026-12-20"]);
  const before = stepPeriod("week", week.anchor, -1);
  assert.deepEqual([before.from, before.to], ["2026-12-07", "2026-12-13"]);
  const month = stepPeriod("month", "2026-12-17", 1);
  assert.deepEqual([month.from, month.to], ["2027-01-01", "2027-01-31"]);
  assert.deepEqual([stepPeriod("day", "2026-12-14", -1).from], ["2026-12-13"]);
});

test("exports: amounts become numbers, times India time, phone numbers stay text; Total row and totals by period", () => {
  const headers = ["Date", "Placed at", "Customer", "Mobile", "Invoice no.", "Rate", "Amount", "GST %"];
  const rows = [
    ["2026-12-01", "2026-12-01T05:00:00.000Z", "A", "9876543210", "INV-1", "₹4,995.00", "₹1,23,456.50", "5%"],
    ["2026-12-01", "2026-12-01T20:00:00Z", "B", "9876500000", "INV-2", "₹5,000.00", "₹1,000.00", "5%"],
    ["2026-12-09", "2026-12-09T10:00:00+05:30", "C", "", "INV-3", "₹5,045.00", "₹7,95,376.00", "5%"],
  ];
  assert.equal(istTimeCell("2026-12-01T20:00:00Z"), "2026-12-02 01:30");
  assert.equal(istTimeCell("2026-12-01"), null);
  const clean = cleanCells(headers, rows);
  assert.deepEqual(clean[0], ["2026-12-01", "2026-12-01 10:30", "A", "9876543210", "INV-1", 4995, 123456.5, "5%"]);
  const total = withTotalRow(headers, clean).at(-1)!;
  assert.deepEqual(total, ["Total (3 rows)", null, null, null, null, null, 919832.5, null]);
  const byDay = groupRows(headers, clean, "Date", "day");
  assert.deepEqual(byDay.headers, ["Day", "From", "To", "Rows", "Amount"]);
  assert.deepEqual(byDay.rows.map((r) => [r[1], r[3], r[4]]), [["2026-12-01", 2, 124456.5], ["2026-12-09", 1, 795376]]);
  const byWeek = groupRows(headers, clean, "Date", "week");
  assert.deepEqual(byWeek.rows.map((r) => [r[1], r[2], r[3]]), [["2026-11-30", "2026-12-06", 2], ["2026-12-07", "2026-12-13", 1]]);
  const byMonth = groupRows(headers, clean, "Date", "month");
  assert.deepEqual(byMonth.rows.map((r) => [r[0], r[3], r[4]]), [["Dec 2026", 3, 919832.5]]);
});

test("XLSX: a date with a time is a real Excel date-time", () => {
  const sheet = xlsxParts([{ name: "S", rows: [[{ date: "2026-11-16", time: "16:50" }, { date: "2026-11-16" }]] }]).find(([p]) => p.endsWith("sheet1.xml"))![1];
  assert.match(sheet, /<c r="A1" s="5"><v>46342\.70138889<\/v><\/c>/);
  assert.match(sheet, /<c r="B1" s="4"><v>46342<\/v><\/c>/);
  const styles = xlsxParts([{ name: "S", rows: [] }]).find(([p]) => p === "xl/styles.xml")![1];
  assert.match(styles, /formatCode="dd\\-mmm\\-yyyy hh:mm"/);
});

test("every report sits under Reports in the admin menu", () => {
  const pages = ["/admin/reports", "/admin/business-report", "/admin/sales-register", "/admin/purchase-register", "/admin/sales-purchase", "/admin/stock-ledger", "/admin/gst",
    "/admin/tds", "/admin/godown-report", "/admin/partner-report", "/admin/partners"];
  const groups = adminNavGroups(pages.map((to) => ({ to })));
  const reports = groups.find((g) => g.key === "reports")!;
  assert.deepEqual(reports.items.map((i) => i.to), pages.slice(0, 10));
});

// ---------------------------------------------------------------- delay cost (client's note, 14 Dec 2026, PO-0211260148)

test("delay cost: profit ÷ credit days × days late, exactly as the client's note (₹4,777 ÷ 5 = ₹955.40 × 4 = ₹3,821.60)", () => {
  assert.deepEqual(delayCost(4777, 5, 4), { perDay: 955.4, cost: 3821.6 });
  assert.deepEqual(delayCost(9556, 5, 3), { perDay: 1911.2, cost: 5733.6 }, "PO-0312260167 on live: 03/12 → 08/12, paid 11/12");
  assert.deepEqual(delayCost(4777, 5, 0), { perDay: 955.4, cost: 0 }, "on time: nothing lost");
  assert.deepEqual(delayCost(0, 5, 3), { perDay: 0, cost: 0 }, "T.O.T: no profit a day to lose");
  assert.deepEqual(delayCost(-500, 5, 3), { perDay: 0, cost: 0 }, "a loss: no profit lost");
  assert.deepEqual(delayCost(4777, 0, 3), { perDay: null, cost: null }, "due the day it started: cannot be worked out");
  assert.deepEqual(delayCost(null, 5, 3), { perDay: null, cost: null }, "not sold yet");
});

test("lorry 169 paid late: profit a day and delay cost on the row, in the totals and the file; stock no. and search", () => {
  const range = { from: "2026-12-01", to: "2026-12-31" };
  const r = lorryReport([po169], [inv169], {}, range, "2026-12-16", { stock: new Map([[po169.id, "CLK-091226-01"]]) }).rows[0]!;
  assert.deepEqual([r.creditDays, r.daysLate, r.profit], [5, 2, 788.25]);
  assert.deepEqual([r.profitPerDay, r.delayCost], [157.65, 315.3], "₹788.25 ÷ 5 = ₹157.65 a day × 2 days late so far");
  assert.equal(r.stockNo, "CLK-091226-01");
  const cells = lorryCells(r);
  const at = (h: string) => cells[LORRY_HEADERS.indexOf(h)];
  assert.equal(LORRY_HEADERS[0], "Stock no.");
  assert.equal(at("Stock no."), "CLK-091226-01");
  assert.equal(at("Profit a day"), 157.65);
  assert.equal(at("Delay cost (profit missed)"), 315.3);
  assert.deepEqual(lorryMatches(r, "091226-01").map((m) => m.field), ["Stock no."]);
  assert.deepEqual(lorryMatches(r, "sugar").map((m) => m.field), ["Product"]);
  assert.deepEqual(lorryMatches(r, "zzz"), []);
  assert.equal(lorryReport([po169], [inv169], {}, { ...range, search: "091226" }, "2026-12-16", { stock: new Map([[po169.id, "CLK-091226-01"]]) }).rows.length, 1);
  const onTime = lorryReport([po169], [inv169], {}, range, "2026-12-14").rows[0]!;
  assert.equal(onTime.delayCost, 0);
});
