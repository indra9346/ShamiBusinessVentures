import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { zohoNumberParts, zohoNumbersByOrder } from "../src/lib/zoho-numbers.ts";

// Client, 17 Nov 2026: show Zoho's Sales Order Number and Invoice Number, not Zoho's internal id or only the Reference#.
test("an order's Zoho numbers: sales order, then invoice; a voided invoice says so", () => {
  const map = zohoNumbersByOrder(
    [{ order_no: "CLK-577522-171126-110251", salesorder_number: "CLK-SO-1711260458" }, { order_no: "CLK-2", salesorder_number: "" }],
    [{ order_no: "CLK-577522-171126-110251", invoice_number: "CLKINV1711260376", status: "paid" }, { order_no: "CLK-3", invoice_number: "CLKINV9", status: "void" }],
  );
  assert.deepEqual(zohoNumberParts(map.get("CLK-577522-171126-110251")), ["SO CLK-SO-1711260458", "Invoice CLKINV1711260376"]);
  assert.deepEqual(zohoNumberParts(map.get("CLK-3")), ["Invoice CLKINV9 (voided)"], "invoice only, voided");
  assert.equal(map.has("CLK-2"), false, "an empty number is not a number");
  assert.deepEqual(zohoNumberParts(undefined), []);
  assert.deepEqual(zohoNumberParts({ salesOrder: " CLK-SO-1 ", invoice: "", invoiceStatus: "" }), ["SO CLK-SO-1"]);
  assert.deepEqual(zohoNumberParts({ salesOrder: "", invoice: "INV-1", invoiceStatus: "deleted" }), ["Invoice INV-1 (deleted)"]);
});

test("the lists show the numbers, Zoho's internal id only in the tooltip", () => {
  const orders = readFileSync(new URL("../src/routes/admin.orders.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(orders, /Zoho: \{o\.zohoSalesOrderId\}/, "the orders list no longer shows the internal id");
  assert.match(orders, /zohoNumberParts\(zohoNumbers\.get\(o\.id\)\)/);
  const page = readFileSync(new URL("../src/routes/admin.orders.$id.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(page, /Zoho: \{zohoSalesOrderId\}|Synced: \{zohoSalesOrderId\}/, "the order page neither");
  assert.match(page, /title=\{`Zoho sales order id \$\{zohoSalesOrderId\}`\}/, "the id stays for troubleshooting");
  const payments = readFileSync(new URL("../src/routes/admin.upi-payments.tsx", import.meta.url), "utf8");
  assert.equal(payments.match(/<ZohoNumbersLine parts=/g)?.length, 2, "both payment lists");
  const batches = readFileSync(new URL("../src/routes/admin.batches.tsx", import.meta.url), "utf8");
  assert.match(batches, /saleNumbers\.get\(s\.orderNo\)/, "the orders of a batch");
  // The server keeps the number wherever it reads the sales order.
  const zoho = readFileSync(new URL("../src/lib/zoho-commerce.functions.ts", import.meta.url), "utf8");
  assert.equal(zoho.match(/await rememberSalesOrderNumber\(db, order, /g)?.length, 4, "create, link/sync, webhook, poll");
});

test("a stat card's long amount stays inside the card", () => {
  const widgets = readFileSync(new URL("../src/components/panel/widgets.tsx", import.meta.url), "utf8");
  assert.match(widgets, /min-w-0 overflow-hidden rounded-lg border/);
  assert.match(widgets, /\[overflow-wrap:anywhere\]/);
});
