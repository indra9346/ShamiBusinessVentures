// Real-Postgres check of 20261217100000_admin_new_order.sql (client, 17 Dec 2026: a customer paid and asked head office to
// make the order; "option to create new order ... by selecting list of customers"). PGlite with every migration of the
// repo (the new one applied twice); nothing live is touched. Run:
//
//   PGLITE_PATH=<folder with @electric-sql/pglite> node tests/db/admin-new-order.db-test.mjs
//
// It must end with "admin new order OK".
import assert from "node:assert/strict";
import { makeWorld, ADMIN, C1, C2, C3, SUGAR, OIL, ADDR, istDay } from "./preorder-world.mjs";

const w = await makeWorld({ migrate: true });
const { q, one, as, refuses, pair, orderRow } = w;
const num = (v) => Number(v);

const place = (who, { customer = C1, address = { id: ADDR.C1 }, method = "Pickup", items = [{ product_id: SUGAR, qty: 2 }], payment = null, note = null } = {}) =>
  as(who, "authenticated", () => one(
    "SELECT public.admin_place_order($1, $2::jsonb, $3, $4::jsonb, $5::jsonb, $6) AS r",
    [customer, JSON.stringify(address), method, JSON.stringify(items), payment === null ? null : JSON.stringify(payment), note])).then((row) => row.r);
const counts = async () => ({
  orders: num((await one("SELECT count(*) AS n FROM public.orders")).n),
  addresses: num((await one("SELECT count(*) AS n FROM public.addresses")).n),
  payments: num((await one("SELECT count(*) AS n FROM public.payments")).n),
  entries: num((await one("SELECT count(*) AS n FROM public.admin_order_entries")).n),
  sugar: (await pair("BR-CLK")).ready,
});
const entryOf = (no) => one("SELECT *, paid_on::text AS paid_on FROM public.admin_order_entries WHERE order_no = $1", [no]);
const paymentsOf = (no) => q("SELECT p.* FROM public.payments p JOIN public.orders o ON o.id = p.order_id WHERE o.order_no = $1 ORDER BY p.created_at", [no]);

// Only an admin.
await refuses(() => place(C1), /Only administrators may enter an order/, "a customer");
await refuses(() => place(null), /Only administrators may enter an order/, "nobody signed in");

// 1. Saved address, not paid yet: an order like a checkout's, waiting for payment, marked as entered by head office.
const before = await counts();
const unpaid = await place(ADMIN, { note: "Phone order" });
let row = await orderRow(unpaid.order_no);
assert.match(unpaid.order_no, /^CLK-577522-/, "numbered by the godown serving the PIN");
assert.equal(row.user_id, C1);
assert.equal(row.order_status, "Placed");
assert.equal(row.payment_status, "Pending");
assert.equal(num(row.paid_amount), 0);
assert.equal(row.shipping_method, "Pickup");
assert.equal(num(row.total), 2 * 2741, "the godown's price, GST included");
assert.equal(unpaid.payment_status, "Pending");
let entry = await entryOf(unpaid.order_no);
assert.equal(entry.entered_by, ADMIN);
assert.equal(entry.entered_by_name, "TEST Admin");
assert.equal(entry.paid_on, null);
assert.equal(entry.note, "Phone order");
assert.deepEqual(await counts(), { ...before, orders: before.orders + 1, entries: before.entries + 1, sugar: before.sugar - 2 }, "two bags left the godown");

// 2. A new address typed by head office, paid in full by UPI: one step, order paid and confirmed.
const UTR = "512345678901";
const paid = await place(ADMIN, {
  customer: C2, method: "Standard",
  address: { line: "12 Market Road", city: "Challakere", pin: "577522", name: "Ramesh", phone: "9845012345" },
  items: [{ product_id: SUGAR, qty: 1 }, { product_id: OIL, qty: 3, stock: "ready" }],
  payment: { method: "UPI", reference: UTR, paid_on: istDay(-1) },
});
row = await orderRow(paid.order_no);
assert.equal(row.payment_status, "Paid");
assert.equal(row.order_status, "Payment Confirmed");
assert.equal(num(row.paid_amount), num(row.total));
assert.equal(num(row.balance_due), 0);
assert.equal(paid.payment_status, "Paid");
assert.equal(num(paid.paid_amount), num(paid.total));
const pays = await paymentsOf(paid.order_no);
assert.equal(pays.length, 1);
assert.equal(pays[0].txn_ref, UTR);
assert.equal(pays[0].method, "UPI");
assert.equal(pays[0].status, "Paid");
assert.equal(num(pays[0].amount), num(row.total));
const saved = await one("SELECT * FROM public.addresses WHERE id = $1", [paid.address_id]);
assert.equal(saved.user_id, C2, "the typed address is saved to the customer");
assert.deepEqual([saved.line, saved.city, saved.state, saved.pin, saved.name], ["12 Market Road", "Challakere", "Karnataka", "577522", "Ramesh"]);
assert.equal(row.shipping_address.id, paid.address_id);
entry = await entryOf(paid.order_no);
assert.equal(entry.paid_on, istDay(-1), "the day the customer paid");

// 3. The same UTR again: refused, and nothing at all is left behind (no order, no address, no stock taken).
const mid = await counts();
await refuses(() => place(ADMIN, {
  customer: C1, address: { line: "99 New Street", city: "Challakere", pin: "577522" },
  payment: { method: "UPI", reference: UTR },
}), new RegExp(`already been recorded on order ${paid.order_no}`), "UTR used twice");
assert.deepEqual(await counts(), mid, "a refused payment undoes the whole order");

// 4. More money than the order's total: refused, nothing saved.
await refuses(() => place(ADMIN, { payment: { method: "NEFT", reference: "IDFBN12345678", amount: "99999" } }),
  /more than this order's total/, "too much");
assert.deepEqual(await counts(), mid);

// 5. Part of the money: the order is part paid and shows what is left.
const part = await place(ADMIN, { payment: { method: "Cash", reference: "RCPT-0001", amount: "1000" } });
row = await orderRow(part.order_no);
assert.equal(row.payment_status, "Partially Paid");
assert.equal(row.order_status, "Payment Confirmed");
assert.equal(num(row.paid_amount), 1000);
assert.equal(num(row.balance_due), 2 * 2741 - 1000);
assert.equal((await entryOf(part.order_no)).paid_on, istDay(0), "today when no date is given");

// 6. Everything else head office can get wrong is said in words, before anything is saved.
const later = await counts();
await refuses(() => place(ADMIN, { address: { id: ADDR.C3 } }), /saved address belonging to this customer/, "another customer's address");
await refuses(() => place(ADMIN, { address: { line: "1 Road", city: "Town", pin: "12345" } }), /6-digit PIN/, "short PIN");
await refuses(() => place(ADMIN, { address: { line: "", city: "Town", pin: "577522" } }), /Type the address/, "no address line");
await refuses(() => place(ADMIN, { address: null }), /address/, "no address");
await refuses(() => place(ADMIN, { method: "Express" }), /pickup at the godown or delivery/, "unknown shipping");
await refuses(() => place(ADMIN, { payment: { method: "Card", reference: "123456" } }), /how the customer paid/, "unknown method");
await refuses(() => place(ADMIN, { payment: { method: "UPI", reference: "12" } }), /UTR \/ transfer reference/, "short reference");
await refuses(() => place(ADMIN, { payment: { method: "UPI", reference: "512345678999", amount: "abc" } }), /amount received/, "bad amount");
await refuses(() => place(ADMIN, { payment: { method: "UPI", reference: "512345678999", paid_on: istDay(1) } }), /cannot be after today/, "future date");
await refuses(() => place(ADMIN, { payment: { method: "UPI", reference: "512345678999", paid_on: istDay(-120) } }), /more than 90 days/, "old date");
await refuses(() => place(ADMIN, { customer: ADMIN }), /Choose the customer from the list/, "not a customer");
await refuses(() => place(ADMIN, { items: [] }), /at least one product/, "no products");
await refuses(() => place(ADMIN, { items: [{ product_id: SUGAR, qty: 9999 }] }), /.+/, "more than the stock");
await q(`UPDATE public.profiles SET status = 'blocked' WHERE id = '${C3}'`);
await refuses(() => place(ADMIN, { customer: C3, address: { id: ADDR.C3 } }), /blocked/, "blocked customer");
await q(`UPDATE public.profiles SET status = 'active' WHERE id = '${C3}'`);
assert.deepEqual(await counts(), later, "nothing saved by any refusal");

// 7. Finding customers by mobile, however the number was written; guests last and marked.
await q(`UPDATE public.profiles SET phone = '+91-98450 12345' WHERE id = '${C1}'`);
await q(`UPDATE auth.users SET phone = '919845012345' WHERE id = '${C3}'`);
const GUEST = "00000000-0000-4000-8000-0000000000c9";
await q(`INSERT INTO auth.users (id, is_anonymous, raw_user_meta_data) VALUES ('${GUEST}', true, '{"full_name":"Guest Ramesh","phone":"9845012345"}')`);
await q(`INSERT INTO public.user_roles (user_id, role) VALUES ('${GUEST}','customer') ON CONFLICT DO NOTHING`);
const found = await as(ADMIN, "authenticated", () => q("SELECT * FROM public.admin_customers_with_mobile($1)", ["098450 12345"]));
assert.deepEqual(found.map((r) => [r.id, r.guest]).sort(), [[C1, false], [C3, false], [GUEST, true]].sort());
assert.equal(found.at(-1).id, GUEST, "guests come last");
assert.equal((await as(ADMIN, "authenticated", () => q("SELECT * FROM public.admin_customers_with_mobile('12345')"))).length, 0, "not a mobile number");
await refuses(() => as(C1, "authenticated", () => q("SELECT * FROM public.admin_customers_with_mobile('9845012345')")), /Only administrators/, "customer lookup");

// 8. Who may see and call what.
const sigs = await q(`SELECT p.proname, has_function_privilege('anon', p.oid, 'EXECUTE') AS anon, has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname IN ('admin_place_order','admin_customers_with_mobile') ORDER BY 1`);
assert.deepEqual(sigs, [{ proname: "admin_customers_with_mobile", anon: false, auth: true }, { proname: "admin_place_order", anon: false, auth: true }]);
assert.equal((await as(C1, "authenticated", () => q("SELECT * FROM public.admin_order_entries"))).length, 0, "customers do not see head office's entries");
assert.equal((await as(ADMIN, "authenticated", () => q("SELECT * FROM public.admin_order_entries"))).length, 3, "admins do");
await refuses(() => as(ADMIN, "authenticated", () => q("INSERT INTO public.admin_order_entries (order_id, order_no) SELECT id, order_no FROM public.orders LIMIT 1")),
  /permission denied/, "entries are written only by admin_place_order");

console.log("admin new order OK");
