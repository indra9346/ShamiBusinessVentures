import { test } from "node:test";
import assert from "node:assert/strict";
import { docFromZoho, type GstDoc } from "../src/lib/gst.ts";
import { addDays, dmyText, groupTotals, istStamp, pickRange, stepAnchor } from "../src/lib/period-buckets.ts";
import { billFromZoho, paymentReceivedFromZoho, poFromZoho, type PurchaseOrder } from "../src/lib/purchase-orders.ts";
import {
  LORRY_HEADERS, PURCHASE_HEADERS, SALES_HEADERS, docSeq, lorryCells, lorryReport, paymentText, purchaseCells, purchaseRows, salesCells, salesRows,
} from "../src/lib/registers.ts";
import { adminNavGroups } from "../src/lib/panel-menu.ts";
import {
  cleanCells, groupRows, istTimeCell, presetRange, stepPeriod, withTotalRow,
} from "../src/lib/export-template.ts";
import { xlsxParts } from "../src/lib/xlsx.ts";

// Client, 14 Dec 2026, with the office's lorry book. Lorry 151 as Zoho holds it: PO-1111260151 (JAYESH TRADERS,
// 370 qtl sugar at ₹4,995), paid PM-216 in cash on 11/11; sold on INV-1111260151 (sales order SO-11112600151) to
// VRISHABH TRADERS, who paid ₹19,38,618 on 16/11 and kept ₹1,940 TDS: start 11/11, due 16/11, end 16/11, profit 0.
const po151 = poFromZoho({
  purchaseorder_id: "po151", purchaseorder_number: "PO-1111260151", date: "2026-11-11", status: "billed", vendor_id: "v-jayesh", vendor_name: "JAYESH TRADERS",
  gst_no: "29AACFJ3252H1ZF", gst_treatment: "business_gst", location_name: "Head Office", payment_terms: 0, payment_terms_label: "Due on Receipt",
  sub_total: 1848150, tax_total: 92407.5, total: 1940558, roundoff_value: 0.5, created_time: "2026-11-11T21:40:10+0530", last_modified_time: "2026-11-11T21:45:00+0530",
  line_items: [{ name: "Sugar", hsn_or_sac: "17011490", quantity: 370, unit: "qtl", rate: 4995, item_total: 1848150,
    line_item_taxes: [{ tax_name: "CGST2.5 (2.5%)", tax_amount: 46203.75 }, { tax_name: "SGST2.5 (2.5%)", tax_amount: 46203.75 }] }],
  taxes: [{ tax_name: "CGST2.5", tax_amount: 46203.75 }, { tax_name: "SGST2.5", tax_amount: 46203.75 }],
  bills: [{ bill_id: "bill151", bill_number: "JT/151", status: "paid", date: "2026-11-11", due_date: "2026-11-11", total: 1940558, balance: 0 }],
});
const bill151 = billFromZoho({
  bill_id: "bill151", bill_number: "JT/151", date: "2026-11-11", due_date: "2026-11-11", status: "paid", vendor_id: "v-jayesh", vendor_name: "JAYESH TRADERS",
  total: 1940558, balance: 0, purchaseorder_ids: ["po151"], created_time: "2026-11-11T21:50:00+0530", last_modified_time: "2026-11-11T22:00:00+0530",
  payments: [{ payment_id: "pm216", payment_number: "PM-216", date: "2026-11-11", amount: 1940558, payment_mode: "Cash", reference_number: "SBINR52026111149918748",
    paid_through_account_name: "SBI BGM - 46818" }],
});
const inv151 = { ...docFromZoho({
  invoice_id: "3579709000003639068", invoice_number: "INV-1111260151", date: "2026-11-11", due_date: "2026-11-16", status: "paid", customer_id: "3579709000000047061",
  customer_name: "VRISHABH TRADERS", reference_number: "SO-11112600151", salesorder_number: "SO-11112600151", place_of_supply: "KA", gst_no: "29ACTPH5761Q1ZI",
  gst_treatment: "business_gst", sub_total: 1848150, tax_total: 92407.5, total: 1940558, balance: 0, roundoff_value: 0.5, tax_amount_withheld: 1940,
  last_payment_date: "2026-11-16", created_time: "2026-11-11T22:52:51+0530", last_modified_time: "2026-11-16T16:50:58+0530", location_name: "Head Office",
  taxes: [{ tax_name: "CGST2.5", tax_amount: 46203.75 }, { tax_name: "SGST2.5", tax_amount: 46203.75 }],
  line_items: [{ name: "Sugar", quantity: 370, rate: 4995, item_total: 1848150, hsn_or_sac: "17011490" }],
}, "invoice") } as GstDoc;
// Zoho's own Payments Received row for it (PR-254).
const pr254 = paymentReceivedFromZoho({
  payment_id: "3579709000003725105", payment_number: "PR-254", invoice_numbers: "INV-1111260151", date: "2026-11-16", payment_mode: "Bank Transfer",
  payment_mode_formatted: "Bank Transfer", amount: 1938618, unused_amount: 0, account_name: "SBI BGM - 46818", reference_number: "INDBR22026111600863753",
  location_name: "Head Office", customer_id: "3579709000000047061", customer_name: "VRISHABH TRADERS", created_time: "2026-11-16T16:50:58+0530",
  last_modified_time: "2026-11-16T16:50:58+0530", tax_amount_withheld: 1940,
});

// Lorry 169 (the PO-0912260169 page): 150 qtl at ₹5,045, Zoho withheld ₹756.75 TDS (0.1% above ₹10 crore turnover),
// paid ₹7,93,831 (PM-243, RTGS); sold on INV-0912260169 for ₹7,95,376: profit ₹7,95,376 − ₹7,94,587.75 = ₹788.25.
const po169 = poFromZoho({
  purchaseorder_id: "po169", purchaseorder_number: "PO-0912260169", date: "2026-12-09", status: "billed", vendor_id: "v-vrishabh", vendor_name: "VRISHABH TRADERS",
  payment_terms: 5, sub_total: 756750, tax_total: 37837.5, total: 793831, tds_amount: 756.75, tds_tax_name: "0.1% on Purchases Above 10CR Turnover",
  line_items: [{ name: "Sugar", quantity: 150, rate: 5045, item_total: 756750 }], taxes: [{ tax_name: "CGST2.5", tax_amount: 18918.75 }, { tax_name: "SGST2.5", tax_amount: 18918.75 }],
  created_time: "2026-12-09T11:02:00+0530", last_modified_time: "2026-12-09T11:30:00+0530",
});
const inv169 = { ...docFromZoho({
  invoice_id: "i169", invoice_number: "INV-0912260169", date: "2026-12-09", due_date: "2026-12-14", status: "sent", customer_id: "c-allday", customer_name: "ALL DAY SUPER MARKET",
  reference_number: "SO-09122600169", sub_total: 757500, tax_total: 37875, total: 795376, balance: 795376, roundoff_value: 1, last_modified_time: "2026-12-09T12:00:00+0530",
  taxes: [{ tax_name: "CGST2.5", tax_amount: 18937.5 }, { tax_name: "SGST2.5", tax_amount: 18937.5 }],
}, "invoice") } as GstDoc;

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
  const pages = ["/admin/reports", "/admin/business-report", "/admin/sales-register", "/admin/purchase-register", "/admin/lorry-ledger", "/admin/gst",
    "/admin/tds", "/admin/godown-report", "/admin/partner-report", "/admin/partners"];
  const groups = adminNavGroups(pages.map((to) => ({ to })));
  const reports = groups.find((g) => g.key === "reports")!;
  assert.deepEqual(reports.items.map((i) => i.to), pages.slice(0, 9));
});
