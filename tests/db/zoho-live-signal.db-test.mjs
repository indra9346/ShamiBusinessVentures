// Real-Postgres check of 20261214190000_zoho_live_signal.sql (client, 14 Dec 2026: "best 2-way sync accurately in
// realtime"): a parked Zoho webhook and a real change to a Zoho copy each move the one live-signal row the open report
// pages listen to; a run that only touches "synced at" does not; only head office can read it, nobody can write it.
// PGlite with every migration of the repo, the new one applied twice; nothing live is touched. Run:
//
//   PGLITE_PATH=<folder with @electric-sql/pglite> node tests/db/zoho-live-signal.db-test.mjs
//
// It must end with "zoho live signal OK".
import assert from "node:assert/strict";
import { makeWorld, ADMIN, C1, PARTNER_USER } from "./preorder-world.mjs";

const w = await makeWorld({ migrate: true });
const { q, as, server, refuses } = w;
const read = async () => (await q(`SELECT inbox_at, copy_at, copy_table FROM public.zoho_live_signal`))[0];
const reset = () => server(`UPDATE public.zoho_live_signal SET inbox_at = NULL, copy_at = NULL, copy_table = NULL`);

assert.equal((await q(`SELECT count(*)::int AS n FROM public.zoho_live_signal`))[0].n, 1, "one row, even with the migration run twice");
assert.deepEqual(await read(), { inbox_at: null, copy_at: null, copy_table: null });

// A Zoho webhook is parked by the Edge Function (service role).
await server(`INSERT INTO public.zoho_webhook_inbox (body, signature) VALUES ('{"bill":{"bill_id":"bill151"}}', 'sig')`);
let s = await read();
assert.ok(s.inbox_at, "webhook moves inbox_at");
assert.equal(s.copy_at, null);

// A new copy row moves copy_at and names the copy.
await reset();
await server(`INSERT INTO public.zoho_purchase_orders (zoho_id, number, doc_date, total) VALUES ('po151', 'PO-1111260151', '2026-11-11', 1940558)`);
s = await read();
assert.ok(s.copy_at, "insert moves copy_at");
assert.equal(s.copy_table, "zoho_purchase_orders");

// Only "synced at" changed: no signal (every run does this).
await reset();
await server(`UPDATE public.zoho_purchase_orders SET synced_at = now() + interval '1 minute' WHERE zoho_id = 'po151'`);
assert.equal((await read()).copy_at, null, "synced_at alone is not a change");
// An update that matches nothing: no signal.
await server(`UPDATE public.zoho_purchase_orders SET total = 1 WHERE zoho_id = 'nobody'`);
assert.equal((await read()).copy_at, null, "no rows, no signal");
// A real change (TDS added in Zoho) moves it.
await server(`UPDATE public.zoho_purchase_orders SET tds_amount = 1940, synced_at = now() + interval '2 minutes' WHERE zoho_id = 'po151'`);
assert.equal((await read()).copy_table, "zoho_purchase_orders", "a value change is a change");

// Contacts (keyed by contact_id), payments received, bills, the sales (GST) copy, and a delete.
for (const [sql, table] of [
  [`INSERT INTO public.zoho_contacts_copy (contact_id, name) VALUES ('v-jayesh', 'JAYESH TRADERS')`, "zoho_contacts_copy"],
  [`UPDATE public.zoho_contacts_copy SET mobile = '9000000002' WHERE contact_id = 'v-jayesh'`, "zoho_contacts_copy"],
  [`INSERT INTO public.zoho_customer_payments (zoho_id, number, doc_date, amount) VALUES ('pr254', 'PR-254', '2026-11-16', 1938618)`, "zoho_customer_payments"],
  [`INSERT INTO public.zoho_bills_copy (zoho_id, number, doc_date, total) VALUES ('bill151', 'JT/151', '2026-11-11', 1940558)`, "zoho_bills_copy"],
  [`INSERT INTO public.zoho_gst_documents (zoho_id, kind, number, doc_date, total) VALUES ('i151', 'invoice', 'INV-1111260151', '2026-11-11', 1940558)`, "zoho_gst_documents"],
  [`DELETE FROM public.zoho_bills_copy WHERE zoho_id = 'bill151'`, "zoho_bills_copy"],
]) {
  await reset();
  await server(sql);
  assert.equal((await read()).copy_table, table, sql);
}
await reset();
await server(`UPDATE public.zoho_contacts_copy SET synced_at = now() + interval '5 minutes'`);
assert.equal((await read()).copy_at, null, "contacts: synced_at alone is not a change");

// Head office reads it; a customer or partner sees nothing; nobody but the triggers writes it; anon is refused.
await server(`INSERT INTO public.zoho_webhook_inbox (body, signature) VALUES ('{}', 'sig')`);
const mine = await as(ADMIN, "authenticated", () => q(`SELECT inbox_at FROM public.zoho_live_signal`));
assert.equal(mine.length, 1);
assert.ok(mine[0].inbox_at);
for (const user of [C1, PARTNER_USER]) assert.equal((await as(user, "authenticated", () => q(`SELECT * FROM public.zoho_live_signal`))).length, 0);
await refuses(() => as(ADMIN, "authenticated", () => q(`UPDATE public.zoho_live_signal SET inbox_at = now()`)), /permission denied/, "admin update");
await refuses(() => as(ADMIN, "authenticated", () => q(`INSERT INTO public.zoho_live_signal (id) VALUES (true)`)), /permission denied/, "admin insert");
await refuses(() => as(ADMIN, "authenticated", () => q(`DELETE FROM public.zoho_live_signal`)), /permission denied/, "admin delete");
await refuses(() => as(null, "anon", () => q(`SELECT * FROM public.zoho_live_signal`)), /permission denied/, "anon");
// A customer can't move it through the inbox either (the inbox is server only).
await refuses(() => as(C1, "authenticated", () => q(`INSERT INTO public.zoho_webhook_inbox (body, signature) VALUES ('{}', 'sig')`)), /permission denied/, "customer inbox insert");

console.log("zoho live signal OK");
