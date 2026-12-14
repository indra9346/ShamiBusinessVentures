import { test } from "node:test";
import assert from "node:assert/strict";
import {
  TDS_SECTIONS, challanDetail, challansToPay, dayText, deducteeCodeFromPan, deductionProblem, depositDue, form26QChecks, form26QSheets, fyStartOf,
  lateDepositInterest, monthsOrPart, panFromGstin, panProblem, quarterOf, quarterRange, returnDue, suggestedRate, tdsOf, tdsReport, tdsReportSheets,
  type Challan, type Deductee, type Deduction, type Deductor,
} from "../src/lib/tds.ts";
import { excelSerial } from "../src/lib/xlsx.ts";

// Client, 14 Dec 2026, with the CA's Form 26Q "TDS-challans" sheet (xx26Qsheet062.xls). The numbers below are the
// CA's own example: two challans (900 and 1578) paying three deductions.
const deductor: Deductor = { name: "Shami Business Ventures Private Limited", tan: "BLRS12345A", pan: "ABCCS1234F", address: "", responsible: "", phone: "", email: "" };
const person = (id: string, name: string, pan: string, code: string): Deductee => ({ id, name, pan, deducteeCode: code, address1: "", address2: "", stateCode: "15", pin: "",
  email: "", phone: "", defaultSection: "", certificateNo: "", certificateRate: null, source: "manual", sourceId: "", archivedAt: null });
const deductees = [person("p1", "Paysquare Consultancy", "AACCP2486Q", "13"), person("p2", "IndiaStartup(TrueMinds Consultants)", "ATQPP8605D", "01")];
const ded = (id: string, who: string, amount: number, rate: number, tds: number, paid: string, challanId: string | null, extra: Partial<Deduction> = {}): Deduction => ({
  id, deducteeId: who, sectionCode: "393(1)-6(iii).D(a)", amountPaid: amount, paidOn: paid, deductedOn: paid, rate, tds, surcharge: 0, educationCess: 0, higherCess: 0,
  reason: "", certificateNo: "", referenceNo: "", note: "", source: "manual", sourceId: "", challanId, createdByName: "Admin", createdAt: `${paid}T10:00:00Z`,
  removedAt: null, removeReason: "", ...extra });
const challan = (id: string, tds: number, date: string, serial: string): Challan => ({ id, sectionCode: "393(1)-6(iii).D(a)", tds, surcharge: 0, educationCess: 0,
  higherCess: 0, interest: 0, other: 0, fee: 0, chequeNo: "", bsrCode: "6360014", depositedOn: date, challanSerial: serial, bookEntry: false, minorHead: "200",
  cin: "", note: "", createdByName: "Admin", createdAt: date, removedAt: null, removeReason: "" });
const deductions = [
  ded("d1", "p1", 9000, 10, 900, "2026-07-12", "c1"),
  ded("d2", "p1", 18000, 2.1, 378, "2026-09-10", "c2", { reason: "A", certificateNo: "4AD0526ABD" }),
  ded("d3", "p2", 12000, 10, 1200, "2026-09-10", "c2"),
  ded("d4", "p2", 5000, 10, 500, "2026-05-02", null, { removedAt: "2026-05-03", removeReason: "twice" }),
];
const challans = [challan("c1", 900, "2026-08-07", "35734"), challan("c2", 1578, "2026-10-06", "01333")];
const input = { deductor, fyStart: 2026, quarter: 2 as const, challans, deductions, deductees };

test("codes and checks match the CA's sheet", () => {
  assert.equal(TDS_SECTIONS.length, new Set(TDS_SECTIONS.map((s) => s.code)).size, "no section twice");
  for (const code of ["393(1)-1(ii)", "393(1)-2(ii).D(b)", "393(1)-6(i).D(a)", "393(1)-6(iii).D(a)", "393(1)-6(iii).D(b)", "393(1)-8(ii)", "393(3)-7"]) {
    assert.ok(TDS_SECTIONS.some((s) => s.code === code), code);
  }
  assert.equal(deducteeCodeFromPan("AACCP2486Q"), "13", "company: 13, as the CA's sheet");
  assert.equal(deducteeCodeFromPan("ATQPP8605D"), "01", "individual");
  assert.equal(deducteeCodeFromPan("AABFR1234C"), "05", "firm");
  assert.equal(panFromGstin("29AAHCF1058P1Z3"), "AAHCF1058P");
  assert.equal(panFromGstin("29AAHCF1058"), null);
  assert.equal(panProblem("ABCDE1234F"), null);
  assert.equal(panProblem("PANNOTAVBL"), null);
  assert.match(panProblem("ABCD1234F") ?? "", /10 letters/);
  assert.match(panProblem("1BCDE1234F") ?? "", /looks wrong/);
});

test("rates, rounding, dates and interest", () => {
  assert.equal(suggestedRate("393(1)-6(iii).D(b)", "13", "AACCP2486Q"), 10);
  assert.equal(suggestedRate("393(1)-1(ii)", "01", "ATQPP8605D"), 2);
  assert.equal(suggestedRate("393(1)-6(i).D(a)", "01", "ATQPP8605D"), 1);
  assert.equal(suggestedRate("393(1)-1(ii)", "01", "PANNOTAVBL"), 20, "no PAN: 20%");
  assert.equal(suggestedRate("393(1)-8(ii)", "13", ""), 5, "goods without PAN: 5%");
  assert.equal(suggestedRate("393(1)-1(ii)", "01", "ATQPP8605D", 0.5), 0.5, "lower deduction certificate");
  assert.equal(tdsOf(18_000, 2.1), 378);
  assert.equal(tdsOf(12_345, 10), 1235, "rounded to the rupee");
  assert.equal(fyStartOf("2027-02-01"), 2026);
  assert.equal(quarterOf("2026-09-30"), 2);
  assert.deepEqual(quarterRange(2026, 4), { from: "2027-01-01", to: "2027-03-31" });
  assert.equal(depositDue("2026-09-10"), "2026-10-07");
  assert.equal(depositDue("2026-12-31"), "2027-01-07");
  assert.equal(depositDue("2027-03-15"), "2027-04-30", "March: 30 April");
  assert.equal(returnDue(2026, 2), "2026-10-31");
  assert.equal(returnDue(2026, 4), "2027-05-31");
  assert.equal(monthsOrPart("2026-07-12", "2026-08-07"), 2, "July and August");
  assert.equal(lateDepositInterest(1000, "2026-07-12", "2026-08-07"), 0, "on time");
  assert.equal(lateDepositInterest(1000, "2026-07-12", "2026-08-08"), 30, "a day late: 2 months x 1.5%");
  assert.equal(dayText("2026-08-07"), "07-Aug-2026");
  assert.equal(challanDetail(1, challans[0]!), "1  (6360014, 07-Aug-2026, 35734)", "two spaces, as in the CA's sheet");
  assert.match(deductionProblem({ ...deductions[1]!, certificateNo: "" }) ?? "", /certificate number/);
  assert.match(deductionProblem({ ...deductions[0]!, tds: 0 }) ?? "", /choose the reason/);
  assert.equal(deductionProblem(deductions[0]!), null);
});

test("Form 26Q workbook: the CA's two tabs, columns and values", () => {
  const [challanSheet, annexure] = form26QSheets(input);
  assert.equal(challanSheet!.name, "Challan");
  assert.equal(annexure!.name, "Annexure");
  const c = challanSheet!.rows;
  assert.deepEqual(c[0]!.slice(0, 7), ["Party Name :", "", "SHAMI BUSINESS VENTURES PRIVATE LIMITED", "", "", "TAN :", "BLRS12345A"]);
  assert.deepEqual(c[0]!.slice(34), [{ date: "2026-07-01" }, { date: "2026-09-30" }, "26Q"]);
  assert.equal(c[3]![0], "S. No.");
  assert.equal(c[3]![12], "Transfer Voucher/ Challan Serial No.");
  // Q2 has deductions d1 (July, challan 1) and d2+d3 (September, challan 2).
  assert.deepEqual(c[4]!.slice(0, 15), [1, "393(1)-6(iii).D(a)", 900, "", "", "", "", "", "", "", 6360014, { date: "2026-08-07" }, "35734", "No", 200]);
  assert.deepEqual(c[5]!.slice(0, 15), [2, "393(1)-6(iii).D(a)", 1578, "", "", "", "", "", "", "", 6360014, { date: "2026-10-06" }, "01333", "No", 200]);
  assert.equal(c[5]![18], "2  (6360014, 06-Oct-2026, 01333)");
  const a = annexure!.rows;
  assert.equal(a[3]![0], "Deductee code");
  assert.equal(a[3]![21], "Challan Detail\n\n[Sr No (BSR, Date, Challan No.)]");
  assert.equal(a.length, 4 + 3, "three deductions; the removed one is left out");
  assert.deepEqual(a[4]!.slice(0, 14), [13, "AACCP2486Q", "Paysquare Consultancy", "", "", "", "", "15 - Karnataka", 0, 9000, { date: "2026-07-12" }, "393(1)-6(iii).D(a)", 0.1, 900]);
  assert.equal(a[4]![21], "1  (6360014, 07-Aug-2026, 35734)");
  assert.deepEqual([a[5]![23], a[5]![25]], ["A", "4AD0526ABD"], "lower deduction: reason A and certificate");
  assert.equal(a[6]![0], 1, "individual: code 1");
  assert.equal(excelSerial("2026-08-07"), 46241, "the same day number as the CA's sheet");
  assert.deepEqual(form26QChecks(input), []);
});

test("checks before the return", () => {
  const unpaid = { ...input, deductions: [...deductions, ded("d5", "p2", 30000, 10, 3000, "2026-09-20", null)] };
  const checks = form26QChecks(unpaid);
  assert.ok(checks.some((c) => c.level === "error" && /1 deduction is not paid/.test(c.text)));
  assert.ok(form26QChecks({ ...input, deductor: { ...deductor, tan: "" } }).some((c) => /TAN/.test(c.text)));
  const late = { ...input, challans: [challans[0]!, { ...challans[1]!, depositedOn: "2026-10-09" }] };
  assert.ok(form26QChecks(late).some((c) => /after the due date 07-Oct-2026/.test(c.text)));
  assert.deepEqual(challansToPay(unpaid.deductions).map((g) => [g.sectionCode, g.tds, g.due]), [["393(1)-6(iii).D(a)", 3000, "2026-10-07"]]);
});

test("reports in the CA's format: deductee-wise, section-wise, challan-wise, month-wise", () => {
  const filter = { from: "2026-04-01", to: "2027-03-31" };
  const data = { deductions, deductees, challans };
  const byPerson = tdsReport("deductee", filter, data);
  assert.deepEqual(byPerson.map((g) => [g.title, g.count, g.amount, g.tds, g.paid, g.unpaid]),
    [["IndiaStartup(TrueMinds Consultants)", 1, 12000, 1200, 1200, 0], ["Paysquare Consultancy", 2, 27000, 1278, 1278, 0]]);
  assert.deepEqual(tdsReport("challan", filter, data).map((g) => [g.title, g.tds]), [["6360014 · 07-Aug-2026 · 35734", 900], ["6360014 · 06-Oct-2026 · 01333", 1578]]);
  assert.deepEqual(tdsReport("month", filter, data).map((g) => [g.title, g.tds]), [["July 2026", 900], ["September 2026", 1578]]);
  assert.deepEqual(tdsReport("deductee", { ...filter, deducteeId: "p2" }, data).map((g) => g.title), ["IndiaStartup(TrueMinds Consultants)"]);
  const [summary, annexure, challanTab] = tdsReportSheets("deductee", filter, { deductor, ...data }, "FY 2026-27");
  assert.deepEqual([summary!.name, annexure!.name, challanTab!.name], ["Summary", "Annexure", "Challan"]);
  assert.deepEqual(summary!.rows.at(-1), ["Total", "", 3, 39000, 2478, 2478, 0]);
  const texts = annexure!.rows.map((r) => r[0]);
  assert.ok(texts.includes("Total · Paysquare Consultancy"));
  assert.ok(texts.includes("Grand total"));
  assert.equal(annexure!.rows[3]![0], "Deductee code", "same header as the CA's Annexure");
  assert.equal(challanTab!.rows.length, 4 + 2);
});
