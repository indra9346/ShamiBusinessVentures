// Real-Postgres check of 20261214100000_upcoming_stock_separate.sql (client, 14 Dec 2026: "Do separately upcoming
// stock"): a cart line says whether it is ready stock (collect now) or upcoming stock (pre-order), and the order takes
// only that stock. Lines from older app versions (no choice) still take ready first, then arriving. PGlite with every
// migration of the repo, the new one applied twice; nothing live is touched. Run:
//
//   PGLITE_PATH=<folder with @electric-sql/pglite> node tests/db/upcoming-stock-separate.db-test.mjs
//
// It must end with "upcoming stock separate OK".
import assert from "node:assert/strict";
import { makeWorld, ADMIN, C1, C2, SUGAR, OIL, ADDR } from "./preorder-world.mjs";

const w = await makeWorld({ migrate: true });
const { q, one, as, refuses, pair, createLot, itemsOf, orderRow } = w;
await q(`UPDATE public.settings SET value = value || '{"enabled": true, "requireAck": true}'::jsonb WHERE key = 'preorder'`);

// Challakere: 50 ready; a pre-order batch of 360 arriving.
await createLot({ qty: 360 });
assert.deepEqual([(await pair("BR-CLK")).ready, (await pair("BR-CLK")).arriving], [50, 360]);

/** An order entered for a customer with per-line choices: [[product, qty, { stock, accept }]]. */
async function order(customer, lines) {
  const address = customer === C2 ? ADDR.C2 : ADDR.C1;
  const items = lines.map(([product_id, qty, opts = {}]) => ({ product_id, qty, ...(opts.stock === undefined ? {} : { stock: opts.stock }),
    ...(opts.accept === undefined ? {} : { accept_preorder: opts.accept }) }));
  const r = await as(ADMIN, "authenticated", () => one(
    "SELECT public.place_marketplace_order('X', $1, '', '', '', NULL, $2::jsonb, 'Pickup', 'NEFT', $3::jsonb) AS r",
    [customer, JSON.stringify({ id: address, pin: "577522" }), JSON.stringify(items)]));
  return r.r;
}
const lineOf = async (no) => (await itemsOf(no))[0];
const num = (v) => Number(v);

// 1. Ready stock: takes ready units only.
const ready = await order(C1, [[SUGAR, 10, { stock: "ready" }]]);
assert.equal(num(ready.items[0].ready_qty), 10);
assert.equal(num(ready.items[0].preorder_qty), 0);
assert.equal(ready.items[0].stock, "ready");
assert.equal(num((await lineOf(ready.order_no)).preorder_qty ?? 0), 0);
assert.equal((await orderRow(ready.order_no)).preorder_ack_at, null, "no pre-order consent stamped for a ready-stock order");
assert.deepEqual([(await pair("BR-CLK")).ready, (await pair("BR-CLK")).arriving], [40, 360]);

// 2. More ready stock than there is: refused with a clear message, nothing taken; even with the pre-order tick.
await refuses(() => order(C1, [[SUGAR, 60, { stock: "ready", accept: true }]]), /Only 40 of Sugar S1 ready now\. Order the rest as upcoming stock\./, "ready over");
assert.deepEqual([(await pair("BR-CLK")).ready, (await pair("BR-CLK")).arriving], [40, 360]);

// 3. Upcoming stock: arriving units only, the ready stock stays for others; consent stamped; the line waits for goods.
const upcoming = await order(C2, [[SUGAR, 20, { stock: "upcoming", accept: true }]]);
assert.equal(num(upcoming.items[0].ready_qty), 0);
assert.equal(num(upcoming.items[0].preorder_qty), 20);
assert.equal(upcoming.items[0].stock, "upcoming");
const upcomingLine = await lineOf(upcoming.order_no);
assert.equal(num(upcomingLine.preorder_qty), 20);
assert.ok(upcomingLine.preorder_by, "the line knows when the goods arrive");
assert.ok((await orderRow(upcoming.order_no)).preorder_ack_at, "pre-order consent stamped");
assert.deepEqual([(await pair("BR-CLK")).ready, (await pair("BR-CLK")).arriving], [40, 340], "ready untouched, arriving down by 20");

// 4. Upcoming without the tick (the tick is required): refused, nothing taken.
await refuses(() => order(C2, [[SUGAR, 5, { stock: "upcoming" }]]), /Tick the pre-order box/, "upcoming without tick");
// 5. More upcoming than is coming: refused.
await refuses(() => order(C2, [[SUGAR, 341, { stock: "upcoming", accept: true }]]), /Only 340 of Sugar S1 is coming/, "upcoming over");
// 6. Upcoming of a product with nothing coming: refused.
await refuses(() => order(C2, [[OIL, 1, { stock: "upcoming", accept: true }]]), /Only 0 of TEST Oil 850ml is coming/, "no lot");
// 7. A made-up choice: refused.
await refuses(() => order(C2, [[SUGAR, 1, { stock: "later" }]]), /Invalid stock choice/, "bad choice");
assert.deepEqual([(await pair("BR-CLK")).ready, (await pair("BR-CLK")).arriving], [40, 340], "nothing taken by refused orders");

// 8. Older app versions (no choice): ready first, then arriving, as before.
const legacy = await order(C1, [[SUGAR, 45, { accept: true }]]);
assert.deepEqual([num(legacy.items[0].ready_qty), num(legacy.items[0].preorder_qty)], [40, 5]);
assert.equal(legacy.items[0].stock, "");
assert.deepEqual([(await pair("BR-CLK")).ready, (await pair("BR-CLK")).arriving], [0, 335]);

// 9. Ready and upcoming of different products in one order.
await q("UPDATE public.branch_stock SET stock = stock + 10, free_total = free_total + 10 WHERE branch_id = 'BR-CLK' AND product_id = $1", [SUGAR]);
const mixed = await order(C1, [[OIL, 2, { stock: "ready" }], [SUGAR, 3, { stock: "upcoming", accept: true }]]);
const byProduct = Object.fromEntries(mixed.items.map((item) => [item.product_id, [num(item.ready_qty), num(item.preorder_qty)]]));
assert.deepEqual(byProduct, { [OIL]: [2, 0], [SUGAR]: [0, 3] }, "upcoming Sugar left its 10 ready bags alone");

// 10. The function: one signature (the old 7-argument one is gone), run only by its owner, like before.
const sigs = (await q(`SELECT p.oid::regprocedure::text AS sig, has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth,
  has_function_privilege('anon', p.oid, 'EXECUTE') AS anon FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'private' AND p.proname = 'take_order_line'`));
assert.deepEqual(sigs, [{ sig: "private.take_order_line(uuid,text,text,numeric,boolean,numeric,text,boolean)", auth: false, anon: false }]);

// 11. The other callers still work with the default: an admin raising a ready line (admin_update_order_item).
const edited = await order(C1, [[OIL, 1, { stock: "ready" }]]);
const editLine = await lineOf(edited.order_no);
await as(ADMIN, "authenticated", () => one("SELECT public.admin_update_order_item($1, $2, 3, $3, $4) AS r", [edited.order_no, editLine.id, editLine.capacity || "850 ml", editLine.unit_price]));
assert.equal((await lineOf(edited.order_no)).qty, 3);

console.log("upcoming stock separate OK");
