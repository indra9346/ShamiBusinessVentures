import { test } from "node:test";
import assert from "node:assert/strict";
import {
  docFromZoho, docsIn, documentsIssued, gstChecks, gstinCheckChar, gstinProblem, gstr3b, gstWorkbook, hsnSummary, isB2CL, monthSummary, needsDetail,
  partySummary, paymentStatus, povtSheet, reconcile, salesSheet, seriesOf, stateText, stubFromZohoList, sumSheet, totalsOf, vehicleOf, type GstDoc,
} from "../src/lib/gst.ts";

// Client, 14 Dec 2026, with the CA's "Sales 26 27" GST sheet. The invoice below is Zoho Books' own answer for
// INV-0912260169 (ALL DAY SUPER MARKET, 150 qtl sugar at ₹5,050, GST 5% as CGST 2.5% + SGST 2.5%, rounded up ₹1).
const zohoInvoice = {
  invoice_id: "3579709000004348014", invoice_number: "INV-0912260169", date: "2026-12-09", due_date: "2026-12-14", status: "paid",
  customer_id: "3579709000004343012", customer_name: "ALL DAY SUPER MARKET", place_of_supply: "KA", reference_number: "SO-09122600169",
  line_items: [{ name: "Sugar", description: "QUINTAL PRICE", unit: "qtl", quantity: 150, rate: 5050, tax_percentage: 5, item_total: 757500, hsn_or_sac: "17011490",
    line_item_taxes: [{ tax_name: "CGST2.5 (2.5%)", tax_amount: 18937.5, tax_percentage: 2.5, tax_specific_type: "cgst" }, { tax_name: "SGST2.5 (2.5%)", tax_amount: 18937.5, tax_percentage: 2.5, tax_specific_type: "sgst" }] }],
  sub_total: 757500, tax_total: 37875, discount_total: 0, discount_type: "item_level", is_discount_before_tax: true, adjustment: 0, shipping_charge: 0,
  total: 795376, balance: 0, roundoff_value: 1, is_inclusive_tax: false, tax_specification: "intra", gst_no: "29ALGPA6891E2ZY", gst_treatment: "business_gst",
  notes: "Vehicle No : KA40B2602", eway_bill_details: { eway_bill_number: "192639968577", vehicle_number: "NIC1" }, einvoice_details: { status: "pushed" },
  location_name: "Belgaum Eranna", salesorder_number: "SO-09122600169", contact_persons_details: [{ mobile: "+91-9008129326" }],
  last_modified_time: "2026-12-12T16:16:31+0530",
};

const make = (d: Partial<GstDoc> & Pick<GstDoc, "id" | "number" | "date">): GstDoc => ({
  kind: "invoice", dueDate: d.date, status: "paid", customerId: "", customerName: "Cash customer", phone: "", gstin: "", gstTreatment: "consumer", placeOfSupply: "KA",
  taxSpecification: "intra", location: "CLK Shami Business Ventures", reference: "", salesOrder: "", againstInvoice: "", taxable: 1000, igst: 0, cgst: 25, sgst: 25, cess: 0,
  roundOff: 0, total: 1050, balance: 0, vehicle: "", ewayBill: "", irnStatus: "", description: "Rice",
  lines: [{ name: "Rice", hsn: "10063020", qty: 2, unit: "bag", rate: 5, taxable: 1000, igst: 0, cgst: 25, sgst: 25, cess: 0 }],
  hasDetail: true, modifiedAt: "", detailModifiedAt: "", goneAt: "", ...d,
});

test("a Zoho invoice is read with Zoho's own GST split", () => {
  const doc = docFromZoho(zohoInvoice, "invoice");
  assert.equal(doc.number, "INV-0912260169");
  assert.deepEqual([doc.taxable, doc.cgst, doc.sgst, doc.igst, doc.roundOff, doc.total], [757500, 18937.5, 18937.5, 0, 1, 795376]);
  assert.deepEqual(doc.lines, [{ name: "Sugar", hsn: "17011490", qty: 150, unit: "qtl", rate: 5, taxable: 757500, igst: 0, cgst: 18937.5, sgst: 18937.5, cess: 0 }]);
  assert.equal(doc.vehicle, "KA40B2602", "from the notes, not Zoho's NIC1 placeholder");
  assert.equal(doc.phone, "+91-9008129326");
  assert.equal(stateText(doc.placeOfSupply, doc.gstin), "29-Karnataka", "the CA's way of writing it");
  assert.equal(stateText("DL"), "7-Delhi");
  assert.equal(needsDetail(doc), false);
  const stub = stubFromZohoList({ invoice_id: "1", invoice_number: "X1", date: "2026-12-01", status: "sent", total: 10, balance: 10, last_modified_time: "2026-12-02T10:00:00+0530" }, "invoice");
  assert.equal(needsDetail({ hasDetail: false, modifiedAt: stub.modifiedAt, detailModifiedAt: "" }), true);
  assert.equal(needsDetail({ hasDetail: true, modifiedAt: "2026-12-02T10:00:00+0530", detailModifiedAt: "2026-12-02T04:30:00.000Z" }), false, "same instant, two spellings");
});

test("whole-document discount before tax, and IGST", () => {
  const doc = docFromZoho({
    invoice_id: "2", invoice_number: "INV-2", date: "2026-12-10", status: "sent", is_inclusive_tax: false, discount_type: "entity_level", discount_total: 100,
    is_discount_before_tax: true, tax_specification: "inter", place_of_supply: "MH", gst_no: "27ABXFM3389E1ZL", gst_treatment: "business_gst", total: 1995, balance: 1995,
    line_items: [{ name: "Dal", hsn_or_sac: "0713", quantity: 1, unit: "kg", tax_percentage: 5, item_total: 2000, line_item_taxes: [{ tax_name: "IGST5", tax_amount: 95, tax_specific_type: "igst" }] }],
  }, "invoice");
  assert.deepEqual([doc.taxable, doc.igst, doc.cgst, doc.total], [1900, 95, 0, 1995], "discount on the whole bill shared before tax");
  assert.equal(stateText(doc.placeOfSupply), "27-Maharashtra");
});

test("a tax-inclusive counter bill: Zoho's item_total is already before tax (CLKINV0107260011)", () => {
  const doc = docFromZoho({
    invoice_id: "3", invoice_number: "CLKINV0107260011", date: "2026-07-01", status: "paid", is_inclusive_tax: true, tax_specification: "intra", place_of_supply: "KA",
    total: 12795, balance: 0, roundoff_value: 0, adjustment: 0, shipping_charge: 0,
    line_items: [{ name: "Sona Masoori", hsn_or_sac: "10063020", quantity: 5, unit: "bag", tax_percentage: 5, item_total: 12185.72,
      line_item_taxes: [{ tax_name: "CGST2.5", tax_amount: 304.64, tax_specific_type: "cgst" }, { tax_name: "SGST2.5", tax_amount: 304.64, tax_specific_type: "sgst" }] }],
  }, "invoice");
  assert.deepEqual([doc.taxable, doc.cgst, doc.sgst, doc.total], [12185.72, 304.64, 304.64, 12795]);
});

test("GSTIN check character and problems", () => {
  assert.equal(gstinProblem("29ALGPA6891E2ZY"), null);
  assert.equal(gstinCheckChar("29AAHCF1058P1Z"), "3", "FURATOR's GSTIN from the CA's sheet");
  assert.match(gstinProblem("29ALGPA6891E2ZX") ?? "", /check character/);
  assert.match(gstinProblem("29ALGPA6891E2") ?? "", /format/);
  assert.match(gstinProblem("") ?? "", /No GSTIN/);
});

test("totals, month-wise and party-wise with returns taken off", () => {
  const docs = [
    docFromZoho(zohoInvoice, "invoice") as GstDoc,
    make({ id: "a", number: "CLKINV1012260001", date: "2026-12-10", total: 1050, balance: 1050, dueDate: "2026-12-11", status: "overdue" }),
    make({ id: "b", number: "CN-00001", kind: "credit_note", date: "2026-12-11", taxable: 500, cgst: 12.5, sgst: 12.5, total: 525, againstInvoice: "CLKINV1012260001",
      lines: [{ name: "Rice", hsn: "10063020", qty: 1, unit: "bag", rate: 5, taxable: 500, igst: 0, cgst: 12.5, sgst: 12.5, cess: 0 }] }),
    make({ id: "v", number: "CLKINV1012260002", date: "2026-12-10", status: "void" }),
    make({ id: "g", number: "CLKINV1012260003", date: "2026-12-10", goneAt: "2026-12-12" }),
    make({ id: "n", number: "INV-1112260099", date: "2026-11-30" }),
  ].map((d) => ({ ...d, goneAt: d.goneAt ?? "" }));
  const shown = docsIn(docs, { from: "2026-12-01", to: "2026-12-31" });
  assert.deepEqual(shown.map((d) => d.number), ["INV-0912260169", "CLKINV1012260001", "CN-00001"], "void, removed and other months left out");
  const t = totalsOf(shown);
  assert.deepEqual([t.taxable, t.cgst, t.sgst, t.gst, t.total, t.balance], [758000, 18950, 18950, 37900, 795901, 1050]);
  assert.deepEqual(monthSummary(docsIn(docs, { from: "2026-11-01", to: "2026-12-31" }), "2026-11-01", "2026-12-31").map((m) => [m.month, m.invoices, m.creditNotes, m.total]),
    [["2026-11", 1, 0, 1050], ["2026-12", 2, 1, 795901]]);
  const parties = partySummary(shown);
  assert.equal(parties[0]!.name, "ALL DAY SUPER MARKET");
  assert.equal(parties[1]!.total, 525, "1050 sold − 525 returned");
  assert.equal(paymentStatus(shown[1]!, "2026-12-14"), "Overdue");
  assert.equal(paymentStatus(shown[0]!, "2026-12-14"), "Paid");
  const hsn = hsnSummary(shown);
  assert.deepEqual(hsn.map((h) => [h.supply, h.hsn, h.uqc, h.qty, h.taxable]), [["B2B", "17011490", "QTL", 150, 757500], ["B2C", "10063020", "BAG", 1, 500]]);
  assert.deepEqual(gstr3b(shown), { taxable: 758000, igst: 0, cgst: 18950, sgst: 18950, cess: 0, nilExempt: 0 });
  assert.deepEqual(documentsIssued(docs, "2026-12-01", "2026-12-31").map((s) => [s.nature, s.series, s.from, s.to, s.total, s.cancelled]),
    [["Credit Note", "CN-", "CN-00001", "CN-00001", 1, 0], ["Invoices for outward supply", "CLKINV", "CLKINV1012260001", "CLKINV1012260002", 2, 1], ["Invoices for outward supply", "INV-", "INV-0912260169", "INV-0912260169", 1, 0]]);
  assert.equal(seriesOf("SB2026-27-7918"), "SB2026-27-");
  assert.equal(isB2CL(make({ id: "x", number: "X", date: "2026-12-01", taxSpecification: "inter", igst: 6000, total: 126000 })), true);
});

test("checks before filing", () => {
  const good = docFromZoho(zohoInvoice, "invoice") as GstDoc;
  assert.deepEqual(gstChecks([{ ...good, goneAt: "" }], { from: "2026-12-01", to: "2026-12-31" }), []);
  const bad = [
    { ...good, id: "1", number: "B1", gstin: "29ALGPA6891E2ZX", goneAt: "" },
    { ...good, id: "2", number: "B2", igst: 100, goneAt: "" },
    make({ id: "3", number: "B3", date: "2026-12-05", hasDetail: false }),
    make({ id: "4", number: "B4", date: "2026-12-05", total: 2000 }),
  ];
  const texts = gstChecks(bad, { from: "2026-12-01", to: "2026-12-31" }).map((c) => `${c.level}:${c.docs.join(",")}:${c.text}`);
  assert.ok(texts.some((t) => /^error:B3:1 document is not read/.test(t)));
  assert.ok(texts.some((t) => /^error:B1:GSTIN looks wrong/.test(t)));
  assert.ok(texts.some((t) => /^error:B2:Same-state sale charged IGST/.test(t)));
  assert.ok(texts.some((t) => /^error:.*B4.*:Taxable value \+ GST/.test(t)));
});

test("website ↔ Zoho, both ways", () => {
  const docs = [
    make({ id: "i1", number: "CLKINV1", date: "2026-12-02", salesOrder: "CLK-SO-1", total: 27300 }),
    make({ id: "i2", number: "CLKINV2", date: "2026-12-03", salesOrder: "CLK-SO-2", total: 5000 }),
    make({ id: "i3", number: "CLKINV3", date: "2026-12-03", salesOrder: "CLK-SO-3", total: 100, status: "void" }),
    make({ id: "i4", number: "CLKINV4", date: "2026-12-04", salesOrder: "CLK-SO-4", total: 900 }),
    make({ id: "h1", number: "INV-77", date: "2026-12-04", salesOrder: "SO-77", total: 99999 }),
  ];
  const orders = [
    { orderNo: "O1", status: "Delivered", total: 27300.4, createdAt: "2026-12-02T00:00:00", salesOrderNumber: "CLK-SO-1", invoiceId: "i1", invoiceNumber: "CLKINV1" },
    { orderNo: "O2", status: "Delivered", total: 5406, createdAt: "2026-12-03T00:00:00", salesOrderNumber: "CLK-SO-2", invoiceId: "", invoiceNumber: "" },
    { orderNo: "O3", status: "Delivered", total: 100, createdAt: "2026-12-03T00:00:00", salesOrderNumber: "", invoiceId: "i3", invoiceNumber: "CLKINV3" },
    { orderNo: "O5", status: "Dispatched", total: 500, createdAt: "2026-12-04T00:00:00", salesOrderNumber: "CLK-SO-5", invoiceId: "", invoiceNumber: "" },
    { orderNo: "O6", status: "Awaiting Payment", total: 500, createdAt: "2026-12-04T00:00:00", salesOrderNumber: "", invoiceId: "", invoiceNumber: "" },
    { orderNo: "O4", status: "Accepted", total: 900, createdAt: "2026-12-04T00:00:00", salesOrderNumber: "CLK-SO-4x", invoiceId: "", invoiceNumber: "" },
  ];
  const rows = reconcile(orders, docs, "2026-12-01", "2026-12-31").map((r) => [r.kind, r.orderNo, r.invoice]);
  assert.deepEqual(rows, [
    ["amount", "O2", "CLKINV2"],
    ["void_open", "O3", "CLKINV3"],
    ["no_invoice", "O5", ""],
  ], "₹0.40 rounding is fine; awaiting-payment and accepted orders need no invoice yet; Head Office invoices are not problems");
  const twice = [...docs, make({ id: "i1b", number: "CLKINV1B", date: "2026-12-05", salesOrder: "CLK-SO-1", total: 27300 })];
  assert.deepEqual(reconcile(orders.slice(0, 1), twice, "2026-12-01", "2026-12-31").map((r) => [r.kind, r.invoice]), [["unlinked", "CLKINV1B"]], "a second invoice for one website order");
});

test("the CA's workbook: Sales, Sum, Povt and the GSTR-1 tabs", () => {
  const docs = [{ ...(docFromZoho(zohoInvoice, "invoice") as GstDoc), goneAt: "" }, make({ id: "a", number: "CLKINV1012260001", date: "2026-12-10", phone: "9876543210" })];
  const sales = salesSheet(docs, "2026-12-14", "Sales");
  assert.deepEqual(sales.rows[1]!.slice(0, 19), ["Month", "Date", "Party Name", "Phone No.", "Party's GSTIN No.", "Order No.", "Invoice No.", "Transaction Type", "Due Date",
    "Payment Status", "Total Amount", "Received Amount", "Balance Amount", "Description", "Vehicle Number", "Location", "Gross", "GST", "State code"]);
  assert.deepEqual(sales.rows[2]!.slice(0, 19), [12, { date: "2026-12-09" }, "ALL DAY SUPER MARKET", "+91-9008129326", "29ALGPA6891E2ZY", "SO-09122600169", "INV-0912260169",
    "Sale", { date: "2026-12-14" }, "Paid", 795376, 795376, 0, "Sugar", "KA40B2602", "Belgaum Eranna", 757500, 37875, "29-Karnataka"]);
  assert.equal(sales.rows[4]![0], "Total December 2026");
  assert.equal(sales.rows[5]![0], "Grand total");
  assert.equal(sales.rows[5]![10], 796426);
  const sum = sumSheet(docs, "2026-12-01", "2026-12-31");
  assert.deepEqual(sum.rows[0], ["GST 1"]);
  assert.deepEqual(sum.rows[2]!.slice(0, 6), [12, 758500, 0, 18962.5, 18962.5, 796426]);
  const povt = povtSheet(docs);
  assert.deepEqual(povt.rows[1], ["Month", "Date", "Party Name", "Party's GSTIN No.", "Invoice No.", "State code", "Sum of Total Amount", "Sum of Gross"]);
  assert.deepEqual(povt.rows[2], [12, "09/12/2026", "ALL DAY SUPER MARKET", "29ALGPA6891E2ZY", "INV-0912260169", "29-Karnataka", 795376, 757500]);
  assert.deepEqual(povt.rows.at(-1), ["Grand Total", "", "", "", "", "", 796426, 758500]);
  const book = gstWorkbook(docs, { from: "2026-12-01", to: "2026-12-31" }, "Shami Business Ventures Private Limited", "December 2026", "2026-12-14");
  assert.deepEqual(book.map((s) => s.name), ["Summary", "Sales", "Sum", "Povt", "B2B", "B2C", "Credit notes", "HSN", "Documents", "State code"]);
  const b2b = book[4]!.rows;
  assert.deepEqual(b2b[1]!.slice(0, 7), ["29ALGPA6891E2ZY", "ALL DAY SUPER MARKET", "INV-0912260169", { date: "2026-12-09" }, 795376, "29-Karnataka", "N"]);
  assert.deepEqual(b2b[1]!.slice(10), [5, 757500, 0, 18937.5, 18937.5, 0]);
  assert.ok(book[9]!.rows.some((r) => r[0] === "29-Karnataka"));
  assert.equal(vehicleOf("", "KA 06 AB 2510"), "KA06AB2510");
});

test("Zoho webhooks for credit notes and customer payments mark the GST copy", async () => {
  const { webhookRecordFrom } = await import("../src/lib/zoho-webhook-inbox.ts");
  assert.deepEqual(webhookRecordFrom(JSON.stringify({ creditnote: { creditnote_id: "355", creditnote_number: "CN-00001" } })), { kind: "creditnote", id: "355" });
  assert.deepEqual(webhookRecordFrom(JSON.stringify({ payment: { payment_id: 77, invoices: [{ invoice_id: "3579709000004348014" }, { invoice_id: "9" }] } })),
    { kind: "payment", id: "77", invoiceIds: ["3579709000004348014", "9"] });
  assert.equal(webhookRecordFrom(JSON.stringify({ invoice: { invoice_id: "1", salesorder_id: "2", reference_number: "" } }))?.kind, "invoice", "invoices as before");
});
