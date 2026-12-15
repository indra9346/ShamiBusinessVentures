import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  ALL_ROWS, activeFilterCount, buildExport, cellMatches, choiceColumns, columnKind, deleteTemplate, exportKind, filterRows, isPiiColumn,
  kindTitle, parseDay, parseNumber, presetRange, readTemplateStore, saveTemplate, templateFields, templateProblem, type ExportChoices,
} from "../src/lib/export-template.ts";
import { loadKannada, translateText } from "../src/lib/i18n-core.ts";

// Client, 14 Dec 2026, with Zoho Books' "Edit Export Template" open: "need like that filters in the admin UI's during
// exporting … so he can target customized way which data need to be".
await loadKannada();
const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");

const headers = ["Order", "Date", "Customer", "Phone", "Godown", "Status", "Amount", "GSTIN"];
const rows = [
  ["GB-1001", "2026-12-01", "Ravi Traders", "9845012345", "Challakere", "Delivered", "₹18,53,302.00", "29ABCDE1234F1Z5"],
  ["GB-1002", "05/12/2026", "Vrishabh Traders", "9845000001", "Belgaum", "Placed", "21,720", ""],
  ["GB-1003", "12 Dec 2026", "Jagannath Guptha", "9845000002", "Challakere", "Delivered", "5518", ""],
  ["GB-1004", "2026-11-28T20:30:00Z", "Ravi Traders", "9845012345", "Head Office", "Cancelled", "2724", "29ABCDE1234F1Z5"],
];
const choices = (over: Partial<ExportChoices>): ExportChoices => ({ ...ALL_ROWS, ...over });

test("dates and amounts read the way the tables write them", () => {
  assert.equal(parseDay("2026-12-01"), "2026-12-01");
  assert.equal(parseDay("05/12/2026"), "2026-12-05", "day first, as in India");
  assert.equal(parseDay("12 Dec 2026"), "2026-12-12");
  assert.equal(parseDay("Dec 12, 2026"), "2026-12-12");
  assert.equal(parseDay("14-Dec-2026"), "2026-12-14");
  assert.equal(parseDay("2026-11-28T20:30:00Z"), "2026-11-29", "a UTC time is the next day in India");
  assert.equal(parseDay("31/02/2026"), null);
  assert.equal(parseDay("GB-1001"), null);
  assert.equal(parseNumber("₹18,53,302.00"), 1853302);
  assert.equal(parseNumber("18%"), 18);
  assert.equal(parseNumber("12 bags"), null);
  assert.equal(columnKind(rows, 1, "Date"), "date");
  assert.equal(columnKind(rows, 6, "Amount"), "number");
  assert.equal(columnKind(rows, 3, "Phone"), "text", "phone numbers are not amounts");
});

test("Filter by offers the short columns, never personal ones or names", () => {
  const offered = choiceColumns(headers, rows);
  assert.deepEqual(offered.map((c) => c.column), ["Customer", "Godown", "Status"], "three customers in four rows: tick boxes help");
  const many = Array.from({ length: 40 }, (_, i) => [`GB-${i}`, `Customer ${i % 20}`, i % 2 ? "Paid" : "Pending"]);
  assert.deepEqual(choiceColumns(["Order", "Customer", "Payment"], many).map((c) => c.column), ["Payment"], "twenty names: a condition, not tick boxes");
  assert.deepEqual(offered.find((c) => c.column === "Status")!.values, [{ value: "Delivered", count: 2 }, { value: "Cancelled", count: 1 }, { value: "Placed", count: 1 }]);
  for (const h of ["Phone", "Customer phone", "Email", "GSTIN", "Shipping address", "UTR", "UPI ID", "Bank account no"]) assert.ok(isPiiColumn(h), h);
  for (const h of ["Order", "Status", "Amount", "Godown"]) assert.ok(!isPiiColumn(h), h);
});

test("period, ticks, conditions and search narrow the rows together", () => {
  const order = (kept: unknown[][]) => kept.map((r) => r[0]);
  assert.deepEqual(order(filterRows(headers, rows, choices({ period: { column: "Date", from: "2026-12-01", to: "2026-12-10" } }))), ["GB-1001", "GB-1002"]);
  assert.deepEqual(order(filterRows(headers, rows, choices({ period: { column: "Date", from: "2026-11-29", to: "" } }))), ["GB-1001", "GB-1002", "GB-1003", "GB-1004"]);
  assert.deepEqual(order(filterRows(headers, rows, choices({ values: { Status: ["Delivered"] } }))), ["GB-1001", "GB-1003"]);
  assert.deepEqual(order(filterRows(headers, rows, choices({ conditions: [{ column: "Amount", op: "gt", value: "10000" }] }))), ["GB-1001", "GB-1002"]);
  assert.deepEqual(order(filterRows(headers, rows, choices({ conditions: [{ column: "Amount", op: "between", value: "2000", value2: "6000" }] }))), ["GB-1003", "GB-1004"]);
  assert.deepEqual(order(filterRows(headers, rows, choices({ conditions: [{ column: "GSTIN", op: "not_empty", value: "" }] }))), ["GB-1001", "GB-1004"]);
  assert.deepEqual(order(filterRows(headers, rows, choices({ search: "vrish" }))), ["GB-1002"]);
  assert.deepEqual(order(filterRows(headers, rows, choices({ values: { Godown: ["Challakere"] }, conditions: [{ column: "Customer", op: "contains", value: "ravi" }] }))), ["GB-1001"]);
  // A condition still being typed keeps every row.
  assert.equal(filterRows(headers, rows, choices({ conditions: [{ column: "Customer", op: "contains", value: "  " }] })).length, 4);
  assert.equal(cellMatches("12 Dec 2026", "date", { column: "Date", op: "before", value: "2026-12-13" }), true);
  assert.equal(activeFilterCount(choices({ values: { Status: [] }, search: "x", conditions: [{ column: "A", op: "contains", value: "" }] })), 2);
});

test("a template picks the fields, their order and their names; personal details only when ticked", () => {
  const gst = { id: "t1", name: "GST", fields: [{ source: "Date", label: "Invoice Date" }, { source: "Order", label: "Invoice Number" }, { source: "GSTIN", label: "GST Registration Number" }, { source: "Amount", label: "Total" }] };
  const out = buildExport(headers, rows, choices({ fields: templateFields(headers, gst), values: { Status: ["Delivered"] } }));
  assert.deepEqual(out.headers, ["Invoice Date", "Invoice Number", "GST Registration Number", "Total"]);
  assert.deepEqual(out.rows[0], ["2026-12-01", "GB-1001", "29ABCDE1234F1Z5", "₹18,53,302.00"]);
  const noPii = buildExport(headers, rows, choices({ fields: templateFields(headers, gst), includePii: false }));
  assert.deepEqual(noPii.headers, ["Invoice Date", "Invoice Number", "Total"]);
  assert.deepEqual(noPii.leftOut, ["GST Registration Number"]);
  // A column the table no longer has is skipped, not exported empty.
  assert.deepEqual(templateFields(headers, { ...gst, fields: [...gst.fields, { source: "Old column", label: "X" }] }).length, 4);
  assert.deepEqual(buildExport(headers, rows, ALL_ROWS).headers, headers, "no template: every column as before");
});

test("templates are checked like Zoho and kept per kind of export", () => {
  assert.equal(templateProblem("", [{ source: "Order", label: "Order" }]), "Enter a template name");
  assert.equal(templateProblem("GST", [{ source: "", label: "" }]), "Add at least one field");
  assert.equal(templateProblem("GST", [{ source: "Order", label: "" }]), "Enter the column name for Order");
  assert.equal(templateProblem("GST", [{ source: "Order", label: "A" }, { source: "Date", label: "a" }]), "Two columns are named a");
  assert.equal(templateProblem("GST", [{ source: "Order", label: "A" }, { source: "Order", label: "B" }]), "Order is added twice");
  assert.equal(templateProblem("GST", [{ source: "Order", label: "Invoice Number" }]), null);
  assert.equal(exportKind("orders-2026-12-14.csv"), "orders");
  assert.equal(exportKind("godown-report-sales-2026-12-01-to-2026-12-14.csv"), "godown-report-sales");
  assert.equal(exportKind("Orders_Export"), "orders");
  assert.equal(exportKind("attendance-summary-2026-12-01-to-2026-12-14.csv"), "attendance-summary");
  assert.equal(kindTitle("orders"), "Orders");
  let store = saveTemplate({}, "orders", { id: "b", name: "Daily", fields: [{ source: "Order", label: "Order" }] });
  store = saveTemplate(store, "orders", { id: "a", name: "GST", fields: [{ source: "Date", label: "Date" }] });
  store = saveTemplate(store, "orders", { id: "b", name: "Daily sales", fields: [{ source: "Order", label: "No" }] });
  assert.deepEqual(store["orders"]!.map((t) => t.name), ["Daily sales", "GST"]);
  assert.deepEqual(readTemplateStore(JSON.parse(JSON.stringify(store))), store);
  assert.deepEqual(readTemplateStore({ orders: [{ id: 1 }, "x", { id: "c", name: "N", fields: [] }] }), {}, "broken entries dropped");
  assert.deepEqual(deleteTemplate(deleteTemplate(store, "orders", "a"), "orders", "b"), {});
});

test("presets count India's days; the financial year starts on 1 April", () => {
  assert.deepEqual(presetRange("today", "2026-12-14"), { from: "2026-12-14", to: "2026-12-14" });
  assert.deepEqual(presetRange("this_week", "2026-12-14"), { from: "2026-12-14", to: "2026-12-14" }, "14 Dec 2026 is a Monday");
  assert.deepEqual(presetRange("this_month", "2026-12-14"), { from: "2026-12-01", to: "2026-12-14" });
  assert.deepEqual(presetRange("last_month", "2026-01-10"), { from: "2025-12-01", to: "2025-12-31" });
  assert.deepEqual(presetRange("this_quarter", "2026-12-14"), { from: "2026-10-01", to: "2026-12-14" });
  assert.deepEqual(presetRange("this_fy", "2026-12-14"), { from: "2026-04-01", to: "2026-12-14" });
  assert.deepEqual(presetRange("this_fy", "2027-02-01"), { from: "2026-04-01", to: "2027-02-01" });
  assert.deepEqual(presetRange("last_fy", "2026-12-14"), { from: "2025-04-01", to: "2026-03-31" });
});

test("admin downloads go through the dialog; others save at once", () => {
  const utils = read("src/lib/export-utils.ts");
  assert.match(utils, /if \(sendToExportHost\(\{ filename, headers, rows, note \}\)\) return;\n\s+saveCSV\(filename, headers, rows\);/);
  assert.match(read("src/components/panel/PanelLayout.tsx"), /\{tone === "admin" && <ExportDialogHost \/>\}/);
  // 15 Dec 2026: the tick boxes and conditions moved to RecordFilters.tsx, shared with the lists' advanced filters.
  const dialog = read("src/components/panel/ExportDialog.tsx") + read("src/components/panel/RecordFilters.tsx");
  for (const text of ["Data from", "Specific period", "Filter by", "Add a condition", "Export template", "New Template", "Export file format",
    "CSV (Comma Separated Value)", "XLSX (Microsoft Excel)", "Include sensitive personal information while exporting",
    "Template Name*", "Field name in Grain Bazar", "Field name in export file", "Add a New Field", "Save and Select"]) {
    assert.ok(dialog.includes(text), text);
  }
  assert.match(dialog, /const SETTING_KEY = "export_templates";/, "templates shared by all admins");
  assert.match(dialog, /is_public: false/);
});

test("the dialog reads in Kannada", () => {
  for (const text of ["Data from", "Specific period", "Filter by", "Export template", "New Template", "Export file format", "Save and Select",
    "Add a New Field", "Field name in export file", "Include sensitive personal information while exporting", "Export 312 rows",
    "312 of 1,240 rows · 9 columns", "All 1,240 rows", "This financial year", "Only rows containing…", "Edit Export Template"]) {
    assert.notEqual(translateText(text, "kn"), text, text);
  }
});
