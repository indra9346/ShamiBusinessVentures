// Real-Postgres check of 20261214130000_tds_challans.sql (client, 14 Dec 2026, with the CA's "TDS-challans" Form 26Q
// sheet): deductions, challans that pay them, and the rules that keep the Challan and Annexure sheets in agreement.
// PGlite with every migration of the repo, the new one applied twice; nothing live is touched. Run:
//
//   PGLITE_PATH=<folder with @electric-sql/pglite> node tests/db/tds-challans.db-test.mjs
//
// It must end with "tds challans OK".
import assert from "node:assert/strict";
import { makeWorld, ADMIN, C1, PARTNER_USER } from "./preorder-world.mjs";

const w = await makeWorld({ migrate: true });
const { q, one, as, admin, adminOne, refuses } = w;
const num = (v) => Number(v);
const PROF = "393(1)-6(iii).D(b)", COMM = "393(1)-1(ii)";

// The CA's own example: Paysquare Consultancy (company) and TrueMinds (individual).
const paysquare = await adminOne(`INSERT INTO public.tds_deductees (name, pan, deductee_code, state_code, pin) VALUES ('Paysquare Consultancy', 'AACCP2486Q', '13', '15', '560001') RETURNING id`);
const trueminds = await adminOne(`INSERT INTO public.tds_deductees (name, pan, deductee_code) VALUES ('IndiaStartup (TrueMinds Consultants)', 'ATQPP8605D', '01') RETURNING id`);
const ded = (deductee, amount, rate, tds, paid, section = PROF, extra = "") => adminOne(
  `INSERT INTO public.tds_deductions (deductee_id, section_code, amount_paid, paid_on, deducted_on, rate, tds${extra ? ", reason, certificate_no" : ""})
   VALUES ($1, $2, $3, $4, $4, $5, $6${extra ? ", 'A', $7" : ""}) RETURNING id`,
  extra ? [deductee.id, section, amount, paid, rate, tds, extra] : [deductee.id, section, amount, paid, rate, tds]);

const d1 = await ded(paysquare, 9000, 10, 900, "2026-07-12");
const d2 = await ded(paysquare, 18000, 2.1, 378, "2026-09-10", PROF, "4AD0526ABD");
const d3 = await ded(trueminds, 12000, 10, 1200, "2026-09-10");
const d4 = await ded(trueminds, 25000, 2, 500, "2026-09-12", COMM);

// 1. Wrong formats are refused by the table itself.
await refuses(() => admin(`INSERT INTO public.tds_deductees (name, pan) VALUES ('X', 'ABC123')`), /tds_deductees_pan_check/, "bad PAN");
await refuses(() => admin(`INSERT INTO public.tds_deductees (name, pin) VALUES ('X', '05600')`), /tds_deductees_pin_check/, "bad PIN");
await refuses(() => admin(`INSERT INTO public.tds_deductees (name, deductee_code) VALUES ('X', '02')`), /deductee_code_check/, "old 02 code");
await refuses(() => admin(`INSERT INTO public.tds_deductions (deductee_id, section_code, amount_paid, paid_on, deducted_on, rate, tds) VALUES ($1, $2, 0, '2026-09-01', '2026-09-01', 10, 0)`,
  [paysquare.id, PROF]), /amount_paid_check/, "zero amount");

// 2. Only head office: a customer or partner sees nothing and cannot write or record a challan.
for (const user of [C1, PARTNER_USER]) {
  assert.equal((await as(user, "authenticated", () => q("SELECT * FROM public.tds_deductions"))).length, 0);
  assert.equal((await as(user, "authenticated", () => q("SELECT * FROM public.tds_challans"))).length, 0);
  await refuses(() => as(user, "authenticated", () => q(`INSERT INTO public.tds_deductees (name) VALUES ('Me')`)), /row-level security/, "non-admin insert");
  await refuses(() => as(user, "authenticated", () => q(`SELECT public.tds_save_challan(NULL, '{}'::jsonb, ARRAY[$1]::uuid[])`, [d1.id])), /Only head office/, "non-admin challan");
}
await refuses(() => as(null, "anon", () => q("SELECT * FROM public.tds_deductees")), /permission denied/, "anon");
// Challans are written only by the function.
await refuses(() => admin(`INSERT INTO public.tds_challans (section_code, bsr_code, deposited_on, challan_serial) VALUES ($1, '6360014', '2026-08-07', '35734')`, [PROF]), /permission denied/, "direct challan insert");
// A deduction cannot be linked to a challan by a plain update.
const save = (id, challan, ids) => as(ADMIN, "authenticated", () => one(`SELECT public.tds_save_challan($1, $2::jsonb, $3::uuid[]) AS id`, [id, JSON.stringify(challan), ids]));

// 3. Challan 1 pays d1: TDS added up from the deduction (not typed).
const c1 = (await save(null, { section_code: PROF, bsr_code: "6360014", deposited_on: "2026-08-07", challan_serial: "35734", tds: 99999 }, [d1.id])).id;
let ch = await one("SELECT * FROM public.tds_challans WHERE id = $1", [c1]);
assert.deepEqual([num(ch.tds), ch.bsr_code, ch.challan_serial, ch.minor_head, ch.book_entry], [900, "6360014", "35734", "200", false]);
assert.equal((await one("SELECT challan_id FROM public.tds_deductions WHERE id = $1", [d1.id])).challan_id, c1);
await refuses(() => admin(`UPDATE public.tds_deductions SET challan_id = $1 WHERE id = $2`, [c1, d3.id]), /from the Challans tab/, "link by update");
await refuses(() => admin(`UPDATE public.tds_challans SET tds = 1 WHERE id = $1`, [c1]), /permission denied/, "direct challan edit");
await refuses(() => admin(`DELETE FROM public.tds_deductions WHERE id = $1`, [d4.id]), /permission denied/, "hard delete");

// 4. Challan 2 pays d2 + d3 = 1578 with interest typed in; the same challan cannot be entered twice.
const c2 = (await save(null, { section_code: PROF, bsr_code: "6360014", deposited_on: "2026-10-06", challan_serial: "01333", interest: 15 }, [d2.id, d3.id])).id;
ch = await one("SELECT * FROM public.tds_challans WHERE id = $1", [c2]);
assert.deepEqual([num(ch.tds), num(ch.interest), ch.challan_serial], [1578, 15, "01333"], "leading zero kept");
await refuses(() => save(null, { section_code: COMM, bsr_code: "6360014", deposited_on: "2026-10-06", challan_serial: "01333" }, [d4.id]), /tds_challans_cin_uidx/, "same challan twice");

// 5. Wrong section, already paid, or bad BSR/serial: refused, nothing changes.
await refuses(() => save(null, { section_code: COMM, bsr_code: "6360014", deposited_on: "2026-10-07", challan_serial: "01334" }, [d3.id]), /another section, removed, or already paid/, "paid elsewhere");
await refuses(() => save(null, { section_code: PROF, bsr_code: "6360014", deposited_on: "2026-10-07", challan_serial: "01334" }, [d4.id]), /another section/, "wrong section");
await refuses(() => save(null, { section_code: COMM, bsr_code: "63600", deposited_on: "2026-10-07", challan_serial: "01334" }, [d4.id]), /bsr_code_check/, "short BSR");
await refuses(() => save(null, { section_code: COMM, bsr_code: "6360014", deposited_on: "2026-10-07", challan_serial: "1334" }, [d4.id]), /challan_serial_check/, "short serial");
await refuses(() => save(null, { section_code: COMM, bsr_code: "6360014", deposited_on: "2026-10-07", challan_serial: "01334" }, []), /Tick the deductions/, "no deductions");

// 6. A paid deduction keeps its amounts and cannot be removed; notes can still change.
await refuses(() => admin(`UPDATE public.tds_deductions SET tds = 1 WHERE id = $1`, [d3.id]), /paid by a challan/, "edit paid amount");
await refuses(() => admin(`UPDATE public.tds_deductions SET removed_at = now(), remove_reason = 'x' WHERE id = $1`, [d3.id]), /paid by a challan/, "remove paid");
await admin(`UPDATE public.tds_deductions SET note = 'Invoice 44' WHERE id = $1`, [d3.id]);

// 7. Editing challan 2 to pay only d3: d2 is freed and the total follows.
await save(c2, { section_code: PROF, bsr_code: "6360014", deposited_on: "2026-10-06", challan_serial: "01333", interest: 15 }, [d3.id]);
assert.equal(num((await one("SELECT tds FROM public.tds_challans WHERE id = $1", [c2])).tds), 1200);
assert.equal((await one("SELECT challan_id FROM public.tds_deductions WHERE id = $1", [d2.id])).challan_id, null);
// An unpaid deduction can change and be removed (kept, marked).
await admin(`UPDATE public.tds_deductions SET tds = 378 WHERE id = $1`, [d2.id]);
await admin(`UPDATE public.tds_deductions SET removed_at = now(), removed_by_name = 'Admin', remove_reason = 'Entered twice' WHERE id = $1`, [d2.id]);
await refuses(() => admin(`UPDATE public.tds_deductions SET removed_at = NULL WHERE id = $1`, [d2.id]), /cannot be brought back/, "unremove");
await refuses(() => save(c2, { section_code: PROF, bsr_code: "6360014", deposited_on: "2026-10-06", challan_serial: "01333" }, [d3.id, d2.id]), /removed/, "removed in challan");

// 8. Removing a challan needs a reason, keeps the row and frees its deductions.
await refuses(() => as(ADMIN, "authenticated", () => q(`SELECT public.tds_remove_challan($1, '')`, [c1])), /Write why/, "no reason");
assert.equal((await as(ADMIN, "authenticated", () => one(`SELECT public.tds_remove_challan($1, 'Wrong serial') AS ok`, [c1]))).ok, true);
ch = await one("SELECT * FROM public.tds_challans WHERE id = $1", [c1]);
assert.ok(ch.removed_at);
assert.equal(ch.remove_reason, "Wrong serial");
assert.equal((await one("SELECT challan_id FROM public.tds_deductions WHERE id = $1", [d1.id])).challan_id, null);
// Its BSR + date + serial can be entered again correctly once removed.
await save(null, { section_code: PROF, bsr_code: "6360014", deposited_on: "2026-08-07", challan_serial: "35734" }, [d1.id]);
assert.equal((await as(ADMIN, "authenticated", () => one(`SELECT public.tds_remove_challan($1, 'again') AS ok`, [c1]))).ok, false, "already removed");

// 9. One deduction per partner payout.
await admin(`INSERT INTO public.tds_deductions (deductee_id, section_code, amount_paid, paid_on, deducted_on, rate, tds, source, source_id) VALUES ($1, $2, 30000, '2026-11-01', '2026-11-01', 2, 600, 'partner_payout', 'PO-1')`, [trueminds.id, COMM]);
await refuses(() => admin(`INSERT INTO public.tds_deductions (deductee_id, section_code, amount_paid, paid_on, deducted_on, rate, tds, source, source_id) VALUES ($1, $2, 30000, '2026-11-01', '2026-11-01', 2, 600, 'partner_payout', 'PO-1')`, [trueminds.id, COMM]), /tds_deductions_source_uidx/, "payout twice");

console.log("tds challans OK");
