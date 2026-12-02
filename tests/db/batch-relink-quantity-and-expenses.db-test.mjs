// Real-Postgres check of 20261117140000_batch_relink_quantity_and_expenses.sql, on PGlite with every migration in the repo
// (each from the batch expenses on run twice) and small stand-ins for what Supabase provides. All data is made up; nothing
// live is touched. Not part of test:zoho, because PGlite is not a dependency of this project:
//
//   PGLITE_PATH=<folder with @electric-sql/pglite> node tests/db/batch-relink-quantity-and-expenses.db-test.mjs
//
// 1. Client, 17 Nov 2026: batch CLK-131126-02 (360) lost its bill in Zoho; the purchase came back as a bill of 340. Linking
//    with another quantity: the batch takes it, units left move by the difference, sales stay; never below what left.
// 2. Expenses typed in (transport, hamali, driver / partner commission, other): saved, edited, shared, deleted; a type.
// It must end with "batch relink quantity and expenses OK".
import assert from "node:assert/strict";
import { makeWorld, sqlOf, ADMIN, C1, C2, SUGAR, OIL, istDay } from "./preorder-world.mjs";

const w = await makeWorld();
const { q, one, as, server, serverOne, refuses, n, batch, order } = w;

const priv = async (role, fn) => (await one(`SELECT has_function_privilege('${role}', '${fn}', 'EXECUTE') AS p`)).p;
for (const fn of ["public.relink_batch_bill(uuid,jsonb,jsonb,uuid,text,boolean)", "public.save_manual_batch_expense(bigint,jsonb,jsonb,uuid,text)",
  "public.delete_manual_batch_expense(bigint,uuid,text)", "public.set_cost_document_category(bigint,text,uuid,text)"]) {
  assert.deepEqual([await priv("anon", fn), await priv("authenticated", fn), await priv("service_role", fn)], [false, false, true], fn);
}
assert.equal((await q("SELECT 1 FROM pg_proc WHERE proname = 'relink_batch_bill'")).length, 1, "one relink_batch_bill (the old one is replaced)");

/* ================================================================ 1. relink with another quantity */
const S = await batch("CLK-011126-01");                         // Sugar S1, 50 bought from bill B-OLD
// Sell 12 from it: 8 to one customer, 4 to another (real orders, FIFO from this batch).
const o1 = await order(C1, [[SUGAR, 8]]);
const o2 = await order(C2, [[SUGAR, 4]]);
assert.ok(o1 && o2);
const salesOf = async (id) => (await q("SELECT order_item_id, reserved_quantity, released_quantity, unit_cost FROM public.order_item_batch_allocations WHERE batch_id = $1 ORDER BY order_item_id", [id]))
  .map((r) => [r.order_item_id, n(r.reserved_quantity), n(r.released_quantity), n(r.unit_cost)]);
const before = await batch("CLK-011126-01");
assert.deepEqual([n(before.quantity), n(before.remaining_quantity)], [50, 38], "12 left the batch");
const salesBefore = await salesOf(S.id);
assert.equal(salesBefore.length, 2);
// Its bill was deleted in Zoho (the hourly bill check flags it).
await q("UPDATE public.batches SET bill_flag = 'Bill deleted in Zoho', bill_flag_at = now() WHERE id = $1", [S.id]);

const bill = { bill_id: "B-NEW", bill_number: "142615757840", vendor_name: "VRISHABH ENTERPRISES", modified: "2026-11-16T12:00:00+0530", total: 125000 };
const lineOf = (qty, cost = 2400) => ({ line_id: "L-NEW", product_id: SUGAR, zoho_item_id: "I-SUGAR", qty, unit_ex_gst: cost, unit_inc_gst: Math.round(cost * 105) / 100 });
const relink = (qty, accept, cost) => serverOne("SELECT public.relink_batch_bill($1, $2::jsonb, $3::jsonb, $4, 'TEST Admin'" + (accept === undefined ? "" : ", $5") + ") AS r",
  accept === undefined ? [S.id, JSON.stringify(bill), JSON.stringify(lineOf(qty, cost)), ADMIN] : [S.id, JSON.stringify(bill), JSON.stringify(lineOf(qty, cost)), ADMIN, accept]).then((x) => x.r);

// Below what left the batch: refused, whatever is ticked.
await refuses(() => relink(11, true), /^The new bill has 11\.00, but 12\.00 already left batch CLK-011126-01 \(sold, held for orders, sent or lost\)/, "below sold");
// Another quantity without the tick (the old 5-argument call too): refused, naming both.
await refuses(() => relink(45), /^The new bill has 45\.00 of Sugar S1, the batch 50\.00\. Tick to make the batch 45\.00, then link again\.$/, "old call, no tick");
await refuses(() => relink(45, false), /Tick to make the batch 45\.00/, "not ticked");
await refuses(() => relink(0, true), /^The new bill line has no quantity$/, "zero");
assert.deepEqual([n((await batch("CLK-011126-01")).quantity), (await batch("CLK-011126-01")).zoho_bill_id], [50, "B-OLD"], "nothing changed");
// Ticked: the batch becomes 45, 33 left; sales exactly as they were.
const r = await relink(45, true);
assert.deepEqual([n(r.quantity_before), n(r.quantity_now), n(r.remaining_now), r.new_bill, n(r.cost_before), n(r.cost_now)], [50, 45, 33, "142615757840", 2400, 2400]);
const after = await batch("CLK-011126-01");
assert.deepEqual([n(after.quantity), n(after.remaining_quantity), after.zoho_bill_id, after.zoho_bill_line_id, after.zoho_bill_number, after.bill_flag, after.supplier, after.status],
  [45, 33, "B-NEW", "L-NEW", "142615757840", "", "VRISHABH ENTERPRISES", "Active"]);
assert.match(after.notes, /Bill OLD-1 deleted in Zoho; linked to bill 142615757840 by TEST Admin on .*; purchased 50 → 45 as on the new bill/);
assert.deepEqual(await salesOf(S.id), salesBefore, "sales, their units and their cost stay exactly as they were");
assert.equal((await q("SELECT 1 FROM public.batch_adjustments WHERE batch_id = $1", [S.id])).length, 0, "no stock lost or found recorded");
// Migration 20261117160000: the change is kept as its own record (not as stock lost).
const changesOf = async (id) => (await q("SELECT quantity_before, quantity_after, remaining_before, remaining_after, bill_number, by_name, reason FROM public.batch_quantity_changes WHERE batch_id = $1 ORDER BY id", [id]))
  .map((c) => [n(c.quantity_before), n(c.quantity_after), n(c.remaining_before), n(c.remaining_after), c.bill_number, c.by_name, c.reason]);
assert.deepEqual(await changesOf(S.id), [[50, 45, 38, 33, "142615757840", "TEST Admin", "Bill OLD-1 deleted in Zoho; the purchase entered again as bill 142615757840"]]);
// Linking again is refused (its bill is in Zoho again).
await refuses(() => relink(45, true), /still in Zoho/, "twice");

// Exactly what left is allowed (all sold), and more than the batch is too; a new cost re-costs its sales.
const T = (await q(`INSERT INTO public.batches (batch_code, product_id, product_name, quantity, remaining_quantity, unit, unit_cost, unit_cost_ex_gst, unit_cost_inc_gst, cost_basis,
    purchase_date, branch_id, warehouse, source, status, zoho_bill_id, zoho_bill_line_id, zoho_bill_number, bill_flag)
  VALUES ('CLK-TEST-09', $1, 'TEST Oil 850ml', 20, 5, 'pcs', 110, 110, 115.5, 'ex_gst', '2026-11-02', 'BR-CLK', 'Challakere Godown', 'website', 'Active', 'B-T', 'L-T', 'T-1', 'Bill voided in Zoho')
  RETURNING id`, [OIL]))[0].id;
const relinkT = (qty, cost) => serverOne("SELECT public.relink_batch_bill($1, $2::jsonb, $3::jsonb, $4, 'TEST Admin', true) AS r",
  [T, JSON.stringify({ ...bill, bill_id: "B-T2", bill_number: "T-2" }), JSON.stringify({ ...lineOf(qty, cost), line_id: "L-T2", product_id: OIL, zoho_item_id: "I-OIL" }), ADMIN]).then((x) => x.r);
const t = await relinkT(15, 112);
assert.deepEqual([n(t.quantity_now), n(t.remaining_now), n(t.cost_now)], [15, 0, 112], "exactly the 15 that left: none left");
assert.equal((await batch("CLK-TEST-09")).status, "Depleted");
// The same quantity still links without the tick (13 Nov behaviour).
const U = (await q(`INSERT INTO public.batches (batch_code, product_id, product_name, quantity, remaining_quantity, unit, unit_cost, unit_cost_ex_gst, unit_cost_inc_gst, cost_basis,
    purchase_date, branch_id, warehouse, source, status, zoho_bill_id, zoho_bill_line_id, zoho_bill_number, bill_flag)
  VALUES ('CLK-TEST-10', $1, 'TEST Oil 850ml', 10, 10, 'pcs', 110, 110, 115.5, 'ex_gst', '2026-11-02', 'BR-CLK', 'Challakere Godown', 'website', 'Active', 'B-U', 'L-U', 'U-1', 'Bill deleted in Zoho')
  RETURNING id`, [OIL]))[0].id;
const u = (await serverOne("SELECT public.relink_batch_bill($1, $2::jsonb, $3::jsonb, $4, 'TEST Admin') AS r",
  [U, JSON.stringify({ ...bill, bill_id: "B-U2", bill_number: "U-2" }), JSON.stringify({ ...lineOf(10, 110), line_id: "L-U2", product_id: OIL, zoho_item_id: "I-OIL" }), ADMIN])).r;
assert.deepEqual([n(u.quantity_now), n(u.remaining_now)], [10, 10]);
assert.doesNotMatch((await batch("CLK-TEST-10")).notes, /purchased/);
// More than the batch: the units left grow by the difference.
const V = (await q(`INSERT INTO public.batches (batch_code, product_id, product_name, quantity, remaining_quantity, unit, unit_cost, unit_cost_ex_gst, unit_cost_inc_gst, cost_basis,
    purchase_date, branch_id, warehouse, source, status, zoho_bill_id, zoho_bill_line_id, zoho_bill_number, bill_flag)
  VALUES ('CLK-TEST-11', $1, 'TEST Oil 850ml', 10, 0, 'pcs', 110, 110, 115.5, 'ex_gst', '2026-11-02', 'BR-CLK', 'Challakere Godown', 'website', 'Active', 'B-V', 'L-V', 'V-1', 'Bill deleted in Zoho')
  RETURNING id`, [OIL]))[0].id;
assert.equal((await batch("CLK-TEST-11")).status, "Depleted");
const v = (await serverOne("SELECT public.relink_batch_bill($1, $2::jsonb, $3::jsonb, $4, 'TEST Admin', true) AS r",
  [V, JSON.stringify({ ...bill, bill_id: "B-V2", bill_number: "V-2" }), JSON.stringify({ ...lineOf(12, 110), line_id: "L-V2", product_id: OIL, zoho_item_id: "I-OIL" }), ADMIN])).r;
assert.deepEqual([n(v.quantity_now), n(v.remaining_now), (await batch("CLK-TEST-11")).status], [12, 2, "Active"]);

/* ================================================================ 2. expenses typed in */
const save = (docId, doc, rows, by = ADMIN) => serverOne("SELECT public.save_manual_batch_expense($1, $2::jsonb, $3::jsonb, $4, 'TEST Admin') AS r",
  [docId, JSON.stringify(doc), JSON.stringify(rows), by]).then((x) => x.r);
const docRow = (id) => one("SELECT * FROM public.zoho_cost_documents WHERE id = $1", [id]);
const tagsOf = async (id) => (await q("SELECT b.batch_code, t.amount, t.method FROM public.batch_cost_tags t JOIN public.batches b ON b.id = t.batch_id WHERE t.document_id = $1 ORDER BY b.batch_code", [id]))
  .map((x) => [x.batch_code, n(x.amount), x.method]);
const lorry = { category: "transport", doc_date: istDay(0), amount_before_gst: 9000, gst_amount: 0, gst_claimable: true, paid_to: "Sample Lorry", reference: "LR-17", note: "Davangere to Challakere" };

// Refusals: not an admin, no type, no date, no amount, shares that don't add up, a cancelled batch, twice the same batch.
await refuses(() => save(null, lorry, [{ batch_id: S.id, amount: 9000 }], C1), /^Only administrators can add batch expenses$/, "customer");
await refuses(() => save(null, { ...lorry, category: "freight" }, [{ batch_id: S.id, amount: 9000 }]), /^Choose what the expense is for$/, "type");
await refuses(() => save(null, { ...lorry, doc_date: "" }, [{ batch_id: S.id, amount: 9000 }]), /^Enter the expense date$/, "date");
await refuses(() => save(null, { ...lorry, doc_date: istDay(5) }, [{ batch_id: S.id, amount: 9000 }]), /^The expense date is in the future$/, "future");
await refuses(() => save(null, { ...lorry, amount_before_gst: 0 }, [{ batch_id: S.id, amount: 1 }]), /^Enter the amount before GST$/, "amount");
await refuses(() => save(null, { ...lorry, gst_amount: 9001 }, [{ batch_id: S.id, amount: 9000 }]), /^Enter a valid GST amount$/, "gst");
await refuses(() => save(null, lorry, []), /^Choose the batch$/, "no batch");
await refuses(() => save(null, lorry, [{ batch_id: S.id, amount: 8999.99 }]), /^The batches' shares add up to ₹8999\.99, the expense is ₹9000\.00$/, "short");
await refuses(() => save(null, lorry, [{ batch_id: S.id, amount: 4500 }, { batch_id: S.id, amount: 4500 }]), /^Batch CLK-011126-01 is listed twice$/, "twice");
await refuses(() => save(null, lorry, [{ batch_id: S.id, amount: 0 }, { batch_id: T, amount: 9000 }]), /^Each batch's share must be more than ₹0$/, "zero share");
assert.equal((await q("SELECT 1 FROM public.zoho_cost_documents WHERE source = 'manual'")).length, 0, "nothing saved by a refusal");

// Saved on one batch.
let x = await save(null, lorry, [{ batch_id: S.id, amount: 9000, method: "amount" }]);
const lorryId = n(x.document_id);
let d = await docRow(lorryId);
assert.deepEqual([d.source, d.category, d.account_name, n(d.cost_amount), n(d.accepted_cost_amount), d.vendor_name, d.doc_number, d.description, d.entered_by_name, d.zoho_line_id],
  ["manual", "transport", "Transport", 9000, 9000, "Sample Lorry", "LR-17", "Davangere to Challakere", "TEST Admin", ""]);
assert.match(d.zoho_id, /^manual-[0-9a-f-]{36}$/);
assert.deepEqual(await tagsOf(lorryId), [["CLK-011126-01", 9000, "amount"]]);
// Hamali with GST it can't claim back: the GST is a cost; shared by bags over two batches.
x = await save(null, { category: "hamali", doc_date: istDay(0), amount_before_gst: 1000, gst_amount: 180, gst_claimable: false }, [{ batch_id: S.id, amount: 787.5, method: "bags", weight: 45 }, { batch_id: T, amount: 392.5, method: "bags", weight: 15 }]);
const hamaliId = n(x.document_id);
assert.equal(n(x.cost_amount), 1180);
assert.deepEqual(await tagsOf(hamaliId), [["CLK-011126-01", 787.5, "bags"], ["CLK-TEST-09", 392.5, "bags"]]);
// Edit: the amount and the type change, the shares are replaced; the event log keeps before and after.
await save(lorryId, { ...lorry, category: "driver_commission", amount_before_gst: 1200, paid_to: "Driver Raju" }, [{ batch_id: S.id, amount: 1200 }]);
d = await docRow(lorryId);
assert.deepEqual([d.category, d.account_name, n(d.cost_amount), n(d.accepted_cost_amount), d.vendor_name], ["driver_commission", "Driver commission", 1200, 1200, "Driver Raju"]);
assert.deepEqual(await tagsOf(lorryId), [["CLK-011126-01", 1200, "amount"]]);
const ev = await q("SELECT action, before, after FROM public.batch_cost_tag_events WHERE document_id = $1 ORDER BY id", [lorryId]);
assert.deepEqual(ev.map((e) => e.action), ["manual_save", "manual_save"]);
assert.deepEqual([n(ev[1].before.cost), n(ev[1].after.cost), ev[1].before.category, ev[1].after.category], [9000, 1200, "transport", "driver_commission"]);
// A Zoho expense can't be edited here; a manual one can't take the Zoho tagging path's rules either way round.
const zoho = (await serverOne("SELECT public.save_cost_document($1::jsonb) AS id", [JSON.stringify({ source: "expense", zoho_id: "E-1", doc_date: istDay(0), account_name: "Freight Inward", amount_before_gst: 500 })])).id;
await refuses(() => save(zoho, lorry, [{ batch_id: S.id, amount: 9000 }]), /^This expense comes from Zoho: correct it in Zoho Books, or re-split it$/, "zoho edit");
await refuses(() => serverOne("SELECT public.delete_manual_batch_expense($1, $2, 'TEST Admin')", [zoho, ADMIN]), /^This expense comes from Zoho: untag it instead$/, "zoho delete");
// Types: on a Zoho expense (and back to the guess), never '' on a manual one, never unknown.
assert.equal((await serverOne("SELECT public.set_cost_document_category($1, 'transport', $2, 'TEST Admin') AS c", [zoho, ADMIN])).c, "transport");
assert.equal((await docRow(zoho)).account_name, "Freight Inward", "a Zoho expense keeps Zoho's account");
assert.equal((await serverOne("SELECT public.set_cost_document_category($1, '', $2, 'TEST Admin') AS c", [zoho, ADMIN])).c, "");
await refuses(() => serverOne("SELECT public.set_cost_document_category($1, '', $2, 'TEST Admin')", [hamaliId, ADMIN]), /^Choose what the expense is for$/, "manual blank");
await refuses(() => serverOne("SELECT public.set_cost_document_category($1, 'freight', $2, 'TEST Admin')", [hamaliId, ADMIN]), /^Unknown expense type$/, "unknown");
await serverOne("SELECT public.set_cost_document_category($1, 'other', $2, 'TEST Admin')", [hamaliId, ADMIN]);
assert.deepEqual([(await docRow(hamaliId)).category, (await docRow(hamaliId)).account_name], ["other", "Other expense"]);
await refuses(() => as(ADMIN, "authenticated", () => q("SELECT public.set_cost_document_category($1, 'other', $2, 'x')", [hamaliId, ADMIN])), /permission denied/, "browser can't call it");
// A batch with an expense typed in can't be deleted.
await refuses(() => as(ADMIN, "authenticated", () => q("SELECT public.admin_delete_batch($1)", [T])), /Expenses are tagged to batch CLK-TEST-09|sold|orders/, "batch with expenses");
// Delete: off its batches, the row stays as deleted, can't be edited, deleting again changes nothing.
assert.equal((await serverOne("SELECT public.delete_manual_batch_expense($1, $2, 'TEST Admin') AS c", [hamaliId, ADMIN])).c, 2);
assert.deepEqual(await tagsOf(hamaliId), []);
assert.ok((await docRow(hamaliId)).gone_at);
assert.equal((await serverOne("SELECT public.delete_manual_batch_expense($1, $2, 'TEST Admin') AS c", [hamaliId, ADMIN])).c, 0);
await refuses(() => save(hamaliId, { ...lorry }, [{ batch_id: S.id, amount: 9000 }]), /^This expense was deleted$/, "edit deleted");
assert.deepEqual((await q("SELECT action FROM public.batch_cost_tag_events WHERE document_id = $1 ORDER BY id", [hamaliId])).map((e) => e.action), ["manual_save", "category", "manual_delete"]);
// A partner's commission typed in.
x = await save(null, { category: "partner_commission", doc_date: istDay(0), amount_before_gst: 30, paid_to: "Partner One" }, [{ batch_id: S.id, amount: 30 }]);
assert.equal((await docRow(n(x.document_id))).account_name, "Channel partner commission");
// The backstop still holds for a manual expense written directly.
await refuses(async () => { await w.begin(); try { await q("INSERT INTO public.batch_cost_tags (document_id, batch_id, amount, method) VALUES ($1, $2, 1, 'amount')", [lorryId, T]); await w.db.exec("COMMIT"); } finally { await w.rollback().catch(() => {}); } },
  /would be tagged for ₹1201\.00 but it is ₹1200\.00/, "backstop");

/* ================================================================ 3. migration 20261117160000 */
assert.deepEqual(await changesOf(U), [], "the same quantity: no change recorded");
assert.deepEqual((await changesOf(T)).map((c) => c.slice(0, 4)), [[20, 15, 5, 0]]);
// The change already made live (CLK-131126-02) is recorded once, from its note, and only for that batch as it is.
const live = (await q(`INSERT INTO public.batches (batch_code, product_id, product_name, quantity, remaining_quantity, unit, unit_cost, unit_cost_ex_gst, unit_cost_inc_gst, cost_basis,
    purchase_date, branch_id, warehouse, source, status, zoho_bill_id, zoho_bill_line_id, zoho_bill_number, notes)
  VALUES ('CLK-131126-02', $1, 'Sugar S1', 340, 241, 'pcs', 2527.5, 2527.5, 2653.88, 'ex_gst', '2026-11-13', 'BR-CLK', 'Challakere Godown', 'website', 'Active', 'B-LIVE', 'L-LIVE', '142615757840',
    'SATISH SUGARS · Bill YET TO COME deleted in Zoho; linked to bill 142615757840 by Indra Kumar on 17 Nov 2026 13:41; purchased 360 → 340 as on the new bill')
  RETURNING id`, [SUGAR]))[0].id;
await w.db.exec(sqlOf("20261117160000_order_zoho_numbers_and_quantity_changes.sql"));
await w.db.exec(sqlOf("20261117160000_order_zoho_numbers_and_quantity_changes.sql"));
const backfilled = await q("SELECT quantity_before, quantity_after, remaining_before, bill_number, by_name, at FROM public.batch_quantity_changes WHERE batch_id = $1", [live]);
assert.equal(backfilled.length, 1, "once, however often the migration runs");
assert.deepEqual([n(backfilled[0].quantity_before), n(backfilled[0].quantity_after), backfilled[0].remaining_before, backfilled[0].bill_number, backfilled[0].by_name],
  [360, 340, null, "142615757840", "Indra Kumar"]);
assert.equal(new Date(backfilled[0].at).toISOString(), "2026-11-17T08:11:00.000Z", "13:41 IST");
assert.equal(n((await batch("CLK-131126-02")).remaining_quantity), 241, "the batch itself is not touched");
assert.equal((await q("SELECT 1 FROM public.batch_adjustments WHERE batch_id = $1", [live])).length, 0, "not stock lost");
// Sales order numbers: the server writes, administrators read, nobody else.
const oid = (await one("SELECT id, order_no FROM public.orders ORDER BY created_at LIMIT 1"));
await server("INSERT INTO public.order_zoho_numbers (order_id, order_no, salesorder_id, salesorder_number) VALUES ($1, $2, 'Z1', 'CLK-SO-1711260458')", [oid.id, oid.order_no]);
assert.equal((await as(ADMIN, "authenticated", () => q("SELECT salesorder_number FROM public.order_zoho_numbers WHERE order_id = $1", [oid.id])))[0]?.salesorder_number, "CLK-SO-1711260458");
assert.equal((await as(C1, "authenticated", () => q("SELECT 1 FROM public.order_zoho_numbers"))).length, 0, "a customer sees none");
assert.equal((await as(ADMIN, "authenticated", () => q("SELECT 1 FROM public.batch_quantity_changes"))).length > 0, true, "admins read the changes");
assert.equal((await as(C1, "authenticated", () => q("SELECT 1 FROM public.batch_quantity_changes"))).length, 0, "customers don't");
await refuses(() => as(ADMIN, "authenticated", () => q("INSERT INTO public.order_zoho_numbers (order_id, order_no) VALUES ($1, 'x')", [oid.id])), /permission denied/, "browser can't write");
await refuses(() => as(null, "anon", () => q("SELECT 1 FROM public.order_zoho_numbers")), /permission denied/, "anon");

/* ================================================================ 4. migration 20261117190000: lot numbers */
const setLot = (who, id, lot) => as(who, "authenticated", () => q("SELECT public.admin_set_batch_lot_no($1, $2) AS l", [id, lot])).then((r) => r[0].l);
assert.equal(await setLot(ADMIN, live, " ss/s1/340/003 "), "SS/S1/340/003", "trimmed and in capitals");
let lb = await batch("CLK-131126-02");
assert.deepEqual([lb.lot_no, lb.lot_no_set_by_name, Boolean(lb.lot_no_set_at)], ["SS/S1/340/003", "TEST Admin", true]);
await refuses(() => setLot(C1, live, "X/1"), /^Only administrators may set lot numbers$/, "customer");
await refuses(() => setLot(ADMIN, live, "SS#S1"), /^Use letters, digits and \/ \. - _ only in the lot number \(up to 60\)$/, "bad characters");
await refuses(() => setLot(ADMIN, live, "/SS"), /^Use letters/, "must start with a letter or digit");
await refuses(() => setLot(ADMIN, live, "A".repeat(61)), /^Use letters/, "too long");
const kid = (await q(`INSERT INTO public.batches (batch_code, product_id, product_name, quantity, remaining_quantity, unit, unit_cost, branch_id, source, status, parent_batch_id)
  VALUES ('HBL-TEST-01', $1, 'Sugar S1', 10, 10, 'pcs', 2527.5, 'BR-HBL', 'website', 'Active', $2) RETURNING id`, [SUGAR, live]))[0].id;
await refuses(() => setLot(ADMIN, kid, "SS/S1/10/003"), /^Batch HBL-TEST-01 came from batch CLK-131126-02: set the lot number there$/, "sent-on batch");
assert.equal(await setLot(ADMIN, live, ""), "", "cleared");
assert.equal((await batch("CLK-131126-02")).lot_no, "");
await refuses(() => q("UPDATE public.batches SET lot_no = 'bad#' WHERE id = $1", [live]), /batches_lot_no_check/, "the column check holds for direct writes");
await refuses(() => as(null, "anon", () => q("SELECT public.admin_set_batch_lot_no($1, 'X')", [live])), /permission denied/, "anon");
await w.db.exec(sqlOf("20261117190000_batch_lot_numbers.sql"));
assert.equal(n((await batch("CLK-131126-02")).remaining_quantity), 241, "running it again changes nothing");

/* ================================================================ 5. migration 20261118140000: cost of goods or operating */
const setKind = (id, kind, by = ADMIN) => serverOne("SELECT public.set_cost_document_kind($1, $2, $3, 'TEST Admin') AS k", [id, kind, by]).then((r) => r.k);
assert.equal((await docRow(lorryId)).cost_kind, "", "follows its type until set");
assert.equal(await setKind(lorryId, "cogs"), "cogs");
assert.equal((await docRow(lorryId)).cost_kind, "cogs");
assert.equal(await setKind(lorryId, ""), "", "back to its type");
await refuses(() => setKind(lorryId, "capital"), /^Choose cost of goods sold or operating expense$/, "unknown kind");
await refuses(() => setKind(lorryId, "cogs", C1), /^Only administrators can change batch expenses$/, "customer");
await refuses(() => as(ADMIN, "authenticated", () => q("SELECT public.set_cost_document_kind($1, 'cogs', $2, 'x')", [lorryId, ADMIN])), /permission denied/, "browser can't call it");
assert.ok((await q("SELECT 1 FROM public.batch_cost_tag_events WHERE document_id = $1 AND action = 'kind'", [lorryId])).length === 2);
assert.deepEqual(await tagsOf(lorryId), [["CLK-011126-01", 1200, "amount"]], "the amounts don't change");
await w.db.exec(sqlOf("20261118140000_expense_cost_kind.sql"));

console.log("batch relink quantity and expenses OK");
