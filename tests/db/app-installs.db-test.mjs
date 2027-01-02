// Real-Postgres check of 20261229120000_app_installs_and_my_price_alerts.sql: who has the app, and one number per account
// for WhatsApp price updates. PGlite with every migration of the repo (the new one applied twice); nothing live is touched.
//
//   PGLITE_PATH=<folder with @electric-sql/pglite> node tests/db/app-installs.db-test.mjs
//
// It must end with "app installs and price updates OK".
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { makeWorld, sqlOf, ADMIN, C1, C2 } from "./preorder-world.mjs";

const w = await makeWorld({ migrate: true });
const { q, one, as } = w;
const FILE = "20261229120000_app_installs_and_my_price_alerts.sql";
await w.db.exec(sqlOf(FILE));
await w.db.exec(sqlOf(FILE));
const refuses = async (fn, pattern) => { let m = ""; try { await fn(); } catch (e) { m = e.message; } assert.match(m, pattern); };
const record = (who, role, id, platform, event) => as(who, role, () => q("SELECT public.record_app_install($1, $2, $3)", [id, platform, event]));
const counts = async () => (await as(ADMIN, "authenticated", () => one("SELECT public.admin_app_installs() AS v"))).v;

// One device counts once: installed, then opened, then signed in.
const phone = randomUUID(), iphone = randomUUID(), office = randomUUID(), guestPhone = randomUUID();
await record(null, "anon", phone, "android", "installed");
await record(null, "anon", phone, "android", "opened");
assert.equal((await counts()).devices, 1);
assert.equal((await counts()).not_signed_in, 1);
await record(C1, "authenticated", phone, "android", "opened");
await record(null, "anon", phone, "android", "opened"); // signing out later does not lose whose it is
await record(C1, "authenticated", iphone, "iphone", "opened");
await record(ADMIN, "authenticated", office, "computer", "installed");
const guest = randomUUID();
await q("INSERT INTO auth.users (id, email, is_anonymous) VALUES ($1, NULL, true)", [guest]);
await record(guest, "authenticated", guestPhone, "android", "installed");
let v = await counts();
assert.deepEqual([v.devices, v.customers, v.not_signed_in, v.staff_devices, v.android, v.iphone, v.computer], [3, 1, 1, 1, 2, 1, 0]);
assert.equal(v.recent.length, 4);
// Nonsense is ignored; nobody but an admin reads it.
await record(null, "anon", "x", "android", "installed");
await record(null, "anon", randomUUID(), "android", "deleted");
assert.equal((await counts()).devices, 3);
await refuses(() => as(C1, "authenticated", () => q("SELECT public.admin_app_installs()")), /Only administrators/);
await refuses(() => as(null, "anon", () => q("SELECT public.admin_app_installs()")), /permission denied/);
await refuses(() => as(null, "anon", () => q("SELECT * FROM public.app_installs")), /permission denied/);
assert.equal((await as(C1, "authenticated", () => q("SELECT * FROM public.app_installs"))).length, 0);
await refuses(() => as(C1, "authenticated", () => q("INSERT INTO public.app_installs (device_id) VALUES ($1)", [randomUUID()])), /permission denied/);

// Price updates: one number per account, the name given is kept, the older three-argument call still works.
const set = (who, args, sql = "SELECT public.set_my_price_alerts(_on => $1, _phone => $2, _branch_id => $3, _name => $4) AS v") => as(who, "authenticated", () => one(sql, args));
const mine = async (who) => (await as(who, "authenticated", () => one("SELECT public.my_price_alerts() AS v"))).v;
assert.equal((await mine(C1)).name, "");
await set(C1, [true, "+91 98765 00011", null, "Asha  Stores"]);
assert.deepEqual([(await mine(C1)).subscribed, (await mine(C1)).phone, (await mine(C1)).name], [true, "9876500011", "Asha Stores"]);
await set(C1, [true, "9876500012", null, "Asha Stores"]);
const rows = await q("SELECT phone, active FROM public.price_alert_subscribers WHERE user_id = $1 ORDER BY phone", [C1]);
assert.deepEqual(rows, [{ phone: "9876500011", active: false }, { phone: "9876500012", active: true }]);
await set(C1, [true, "9876500012", null], "SELECT public.set_my_price_alerts(_on => $1, _phone => $2, _branch_id => $3) AS v");
assert.equal((await mine(C1)).name, "Asha Stores", "the older call keeps the name given");
await refuses(() => set(C2, [true, "9876500012", null, "Someone"]), /another account/);
await set(C1, [false, null, null, null]);
assert.equal((await mine(C1)).subscribed, false);
console.log("app installs and price updates OK");
