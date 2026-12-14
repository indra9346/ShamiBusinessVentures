// Real-Postgres check of 20261214170000_purchase_registers.sql (client, 14 Dec 2026: sales and purchase registers and
// the lorry ledger from the office's book): the copies of Zoho purchase orders, bills (payments made), payments
// received and contacts are read by head office only and written by the server only. PGlite with every migration of
// the repo, the new one applied twice; nothing live is touched. Run:
//
//   PGLITE_PATH=<folder with @electric-sql/pglite> node tests/db/report-registers.db-test.mjs
//
// It must end with "report registers OK".
import assert from "node:assert/strict";
import { makeWorld, ADMIN, C1, PARTNER_USER } from "./preorder-world.mjs";

const w = await makeWorld({ migrate: true });
const { q, one, as, server, refuses } = w;

// The server (service role) writes lorry 151 as Zoho has it.
await server(`INSERT INTO public.zoho_purchase_orders (zoho_id, number, doc_date, vendor_name, taxable, cgst, sgst, total, tds_amount, quantity, has_detail, zoho_created_at)
  VALUES ('po151', 'PO-1111260151', '2026-11-11', 'JAYESH TRADERS', 1848150, 46203.75, 46203.75, 1940558, 0, 370, true, '2026-11-11T21:40:10+05:30')`);
await server(`INSERT INTO public.zoho_bills_copy (zoho_id, number, doc_date, total, balance, purchaseorder_ids, payments, has_detail)
  VALUES ('bill151', 'JT/151', '2026-11-11', 1940558, 0, ARRAY['po151'], '[{"number":"PM-216","date":"2026-11-11","amount":1940558,"mode":"Cash"}]'::jsonb, true)`);
await server(`INSERT INTO public.zoho_customer_payments (zoho_id, number, doc_date, amount, tds_amount, reference_number, invoice_numbers, applied, has_detail, zoho_created_at)
  VALUES ('pr254', 'PR-254', '2026-11-16', 1938618, 1940, 'INDBR22026111600863753', ARRAY['INV-1111260151'],
    '[{"invoice":"INV-1111260151","amount":1938618,"tds":1940}]'::jsonb, true, '2026-11-16T16:50:58+05:30')`);
await server(`INSERT INTO public.zoho_contacts_copy (contact_id, name, mobile) VALUES ('v-jayesh', 'JAYESH TRADERS', '9000000002')`);
await server(`INSERT INTO public.zoho_purchase_sync_state (id, bills_cursor, payments_full_at) VALUES (true, now(), now())`);
// The GST copy gets the customer's TDS and the time the invoice was made.
await server(`INSERT INTO public.zoho_gst_documents (zoho_id, kind, number, doc_date, total, balance, last_payment_date, tds_withheld, zoho_created_at)
  VALUES ('i151', 'invoice', 'INV-1111260151', '2026-11-11', 1940558, 0, '2026-11-16', 1940, '2026-11-11T22:52:51+05:30')`);

// Head office reads every copy.
const TABLES = ["zoho_purchase_orders", "zoho_bills_copy", "zoho_customer_payments", "zoho_contacts_copy", "zoho_purchase_sync_state"];
for (const table of TABLES) assert.equal((await as(ADMIN, "authenticated", () => q(`SELECT * FROM public.${table}`))).length, 1, `admin reads ${table}`);
const pay = await as(ADMIN, "authenticated", () => one(`SELECT * FROM public.zoho_customer_payments WHERE 'INV-1111260151' = ANY (invoice_numbers)`));
assert.deepEqual([Number(pay.amount), Number(pay.tds_amount), pay.applied[0].invoice], [1938618, 1940, "INV-1111260151"]);
const inv = await as(ADMIN, "authenticated", () => one(`SELECT tds_withheld, zoho_created_at FROM public.zoho_gst_documents WHERE zoho_id = 'i151'`));
assert.equal(Number(inv.tds_withheld), 1940);
assert.ok(inv.zoho_created_at);

// A customer or channel partner sees none of it; nobody but the server writes; anon is refused.
for (const user of [C1, PARTNER_USER]) {
  for (const table of TABLES) assert.equal((await as(user, "authenticated", () => q(`SELECT * FROM public.${table}`))).length, 0, `${table} hidden`);
}
for (const table of TABLES) {
  await refuses(() => as(ADMIN, "authenticated", () => q(`DELETE FROM public.${table}`)), /permission denied/, `admin delete ${table}`);
  const column = table === "zoho_purchase_sync_state" ? "last_error = 'x'" : "synced_at = now()";
  await refuses(() => as(ADMIN, "authenticated", () => q(`UPDATE public.${table} SET ${column}`)), /permission denied/, `admin update ${table}`);
  await refuses(() => as(null, "anon", () => q(`SELECT * FROM public.${table}`)), /permission denied/, `anon ${table}`);
}
await refuses(() => as(ADMIN, "authenticated", () => q(`INSERT INTO public.zoho_customer_payments (zoho_id) VALUES ('x')`)), /permission denied/, "admin insert");
// The amounts can't go below zero.
await refuses(() => server(`INSERT INTO public.zoho_purchase_orders (zoho_id, tds_amount) VALUES ('bad', -1)`), /zoho_purchase_orders_amounts/, "negative TDS");

console.log("report registers OK");
