import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { orderGstBillDiffers, zohoInvoiceGstBill } from "../src/lib/zoho-sync-core.ts";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("the GST bill a Zoho invoice carries (the fields of CLKINV0712260432 after the office changed it)", () => {
  // The real invoice's GST fields on 7 Dec 2026 (the rest of the record left out).
  const changed = { gst_no: "29BTYPV2058R1Z5", gst_treatment: "business_gst", tax_treatment: "business_gst", customer_name: "vamshi Krishna nj" };
  assert.deepEqual(zohoInvoiceGstBill(changed), { b2b: true, gstin: "29BTYPV2058R1Z5" });
  assert.deepEqual(zohoInvoiceGstBill({ gst_no: " 29btypv2058r1z5 ", gst_treatment: "business_registered_composition" }), { b2b: true, gstin: "29BTYPV2058R1Z5" });
  assert.deepEqual(zohoInvoiceGstBill({ gst_no: "", gst_treatment: "business_none" }), { b2b: true, gstin: null }, "an unregistered business");
  assert.deepEqual(zohoInvoiceGstBill({ gst_no: "", gst_treatment: "consumer" }), { b2b: false, gstin: null });
  assert.deepEqual(zohoInvoiceGstBill({ gst_no: "NOT-A-GSTIN", gst_treatment: "business_gst" }), { b2b: true, gstin: null }, "a broken GSTIN is not copied");
  assert.equal(zohoInvoiceGstBill({}), null, "nothing known: nothing copied");
});

test("only a real difference changes the order", () => {
  const bill = { b2b: true, gstin: "29BTYPV2058R1Z5" };
  assert.equal(orderGstBillDiffers({ is_b2b: false, customer_gstin: null }, bill), true, "B2C order, B2B invoice");
  assert.equal(orderGstBillDiffers({ is_b2b: true, customer_gstin: "29btypv2058r1z5" }, bill), false, "same GSTIN, any case");
  assert.equal(orderGstBillDiffers({ is_b2b: true, customer_gstin: "29BTYPV2058R1Z5" }, { b2b: false, gstin: null }), true, "made consumer again in Zoho");
  assert.equal(orderGstBillDiffers({ is_b2b: null, customer_gstin: null }, { b2b: false, gstin: null }), false);
});

test("opening the order, the delivery note check and the sync copy the invoice's GST bill (source checks)", () => {
  const server = read("src/lib/zoho-commerce.functions.ts");
  assert.match(server, /async function copyZohoInvoiceGst\(/);
  assert.match(server, /db\.rpc\("zoho_apply_invoice_gst", \{ _order_id: order\.id, _b2b: bill\.b2b, _gstin: bill\.gstin \?\? "" \}\)/);
  assert.match(server, /gstChanged = await copyZohoInvoiceGst\(db, order, books\.invoice\);/, "opening the order");
  assert.match(server, /await copyZohoInvoiceGst\(db, order, books\.invoice\);\n\s+return zohoInvoiceFacts/, "the delivery note check");
  assert.match(server, /await copyZohoInvoiceGst\(db, order, invoice as Record<string, unknown>\);/, "the sync");
  assert.match(server, /\.select\("id,order_no,order_status,user_id,vendor_ids,zoho_salesorder_id,zoho_last_polled_at,is_b2b,customer_gstin"\)/);
  assert.match(read("src/components/panel/ZohoInvoiceStatus.tsx"), /GST bill updated from Zoho Books/);
  const sql = read("supabase/migrations/20261207180000_zoho_invoice_gst_to_order.sql");
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.zoho_apply_invoice_gst\(uuid, boolean, text\) TO service_role;/);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.zoho_apply_invoice_gst\(uuid, boolean, text\) FROM PUBLIC, anon, authenticated;/);
});
