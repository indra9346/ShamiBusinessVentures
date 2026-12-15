// Real-Postgres check of 20261215200000_admin_device_limit.sql (client, 15 Dec 2026: "in how many devices this admin
// portal can be accessible also need to be set accurately by admin"): devices check in with a key, the limit lets in
// the first N, another device is refused and its sign-in ended, has_role() refuses it, removal ends a device's sign-ins,
// an email-code sign-in swaps a device out, and the limit cannot be set below the devices in use. PGlite with every
// migration in the repo; touches nothing live. Run:
//
//   PGLITE_PATH=<folder with @electric-sql/pglite> node tests/db/admin-device-limit.db-test.mjs
//
// It must end with "admin device limit OK".
import { readFileSync, readdirSync } from "node:fs";
import { pathToFileURL, fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import assert from "node:assert/strict";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const pgliteHome = process.env.PGLITE_PATH;
if (!pgliteHome) throw new Error("Set PGLITE_PATH to a node_modules folder holding @electric-sql/pglite");
const { PGlite } = await import(pathToFileURL(join(pgliteHome, "@electric-sql/pglite/dist/index.js")).href);
const MIGRATION = "20261215200000_admin_device_limit.sql";
const PLACES = "20261215210000_admin_device_places.sql";

const db = new PGlite();
await db.exec(`
  CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE ROLE supabase_auth_admin; CREATE ROLE postgres_stub;
  CREATE SCHEMA auth; CREATE SCHEMA storage; CREATE SCHEMA extensions;
  GRANT USAGE ON SCHEMA public, auth, storage TO anon, authenticated, service_role;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated, service_role;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon, authenticated, service_role;
  CREATE TABLE auth.users (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(), email text, phone text, aud text, role text, encrypted_password text,
    email_confirmed_at timestamptz, phone_confirmed_at timestamptz, last_sign_in_at timestamptz,
    raw_user_meta_data jsonb DEFAULT '{}'::jsonb, raw_app_meta_data jsonb DEFAULT '{}'::jsonb,
    created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now(), banned_until timestamptz, deleted_at timestamptz, is_sso_user boolean DEFAULT false, is_anonymous boolean DEFAULT false
  );
  CREATE TABLE auth.identities (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid, provider text, provider_id text, identity_data jsonb);
  CREATE TABLE auth.sessions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid);
  CREATE TABLE auth.cur (uid uuid); INSERT INTO auth.cur VALUES (NULL);
  GRANT SELECT, UPDATE ON auth.cur TO anon, authenticated, service_role;
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT uid FROM auth.cur $$;
  CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT CASE WHEN (SELECT uid FROM auth.cur) IS NULL THEN 'anon' ELSE 'authenticated' END $$;
  CREATE TABLE auth.cur_jwt (claims jsonb); INSERT INTO auth.cur_jwt VALUES ('{}');
  GRANT SELECT, UPDATE ON auth.cur_jwt TO anon, authenticated, service_role;
  CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT claims FROM auth.cur_jwt $$;
  CREATE TABLE storage.buckets (id text PRIMARY KEY, name text, public boolean DEFAULT false, file_size_limit bigint, allowed_mime_types text[], created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now(), owner uuid);
  CREATE TABLE storage.objects (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), bucket_id text, name text, owner uuid, metadata jsonb, created_at timestamptz DEFAULT now());
  ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
  GRANT SELECT, INSERT, UPDATE, DELETE ON storage.objects TO authenticated;
  CREATE FUNCTION storage.foldername(name text) RETURNS text[] LANGUAGE sql IMMUTABLE AS $$ SELECT string_to_array(name, '/') $$;
  CREATE FUNCTION storage.filename(name text) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT split_part(name, '/', -1) $$;
  CREATE PUBLICATION supabase_realtime;
`);

const dir = join(root, "supabase", "migrations");
const files = readdirSync(dir).filter((file) => file.endsWith(".sql")).sort();
assert.ok(files.includes(MIGRATION));
assert.ok(files.includes(PLACES));
for (const file of files) await db.exec(readFileSync(join(dir, file), "utf8"));
await db.exec(readFileSync(join(dir, MIGRATION), "utf8")); // safe to apply again
await db.exec(readFileSync(join(dir, PLACES), "utf8")); // the same

const q = async (text, params) => (await db.query(text, params)).rows;
const uid = (s) => `00000000-0000-4000-8000-${s.padStart(12, "0")}`;
const ADMIN = uid("a1"), CUST = uid("c1");
await q(`INSERT INTO auth.users (id, email) VALUES ('${ADMIN}','owner@test.local'),('${CUST}','c@test.local') ON CONFLICT DO NOTHING`);
await q(`DELETE FROM public.user_roles WHERE user_id IN ('${ADMIN}','${CUST}')`);
await q(`INSERT INTO public.user_roles (user_id, role) VALUES ('${ADMIN}','admin'),('${CUST}','customer')`);
await q("INSERT INTO public.profiles (id, full_name, email) VALUES ($1,'Office Admin','owner@test.local') ON CONFLICT (id) DO UPDATE SET full_name = 'Office Admin'", [ADMIN]);

const now = () => Math.floor(Date.now() / 1000);
let n = 0;
/** A new sign-in (Supabase session) of the login; `method` and `ago` (seconds) make the token's sign-in record. */
async function signIn(user, method = "password", ago = 0) {
  n += 1;
  const sid = `11111111-1111-4111-8111-${String(n).padStart(12, "0")}`;
  await q("INSERT INTO auth.sessions (id, user_id) VALUES ($1,$2)", [sid, user]);
  return { user, sid, amr: [{ method, timestamp: now() - ago }] };
}
async function as(session, fn) {
  await db.query("UPDATE auth.cur SET uid = $1", [session?.user ?? null]);
  await db.query("UPDATE auth.cur_jwt SET claims = $1", [JSON.stringify(session ? { session_id: session.sid, amr: session.amr } : {})]);
  await db.exec("SET ROLE authenticated");
  try { return await fn(); } finally {
    await db.exec("RESET ROLE");
    await db.query("UPDATE auth.cur SET uid = NULL");
    await db.query("UPDATE auth.cur_jwt SET claims = '{}'");
  }
}
const refuses = async (fn, pattern, label) => {
  let message = "";
  try { await fn(); } catch (error) { message = error.message; }
  assert.match(message, pattern, `${label}: expected a refusal, got "${message}"`);
};
const KEY = (c) => c.repeat(40);
const checkin = (s, key, device = "Chrome on Windows", swap = null) =>
  as(s, async () => (await q("SELECT public.admin_device_checkin($1,$2,$3) AS r", [key, device, swap]))[0].r);
const list = (s) => as(s, async () => (await q("SELECT public.admin_devices_list() AS r"))[0].r);
const manage = (s, action, id, name = "") => as(s, async () => (await q("SELECT public.admin_device_manage($1,$2,$3) AS r", [action, id, name]))[0].r);
const setLimit = (s, limit) => as(s, async () => (await q("SELECT public.admin_device_set_limit($1) AS r", [limit]))[0].r);
const isAdmin = (s) => as(s, async () => (await q("SELECT public.has_role($1,'admin') AS r", [s.user]))[0].r);
const alive = async (s) => (await q("SELECT count(*)::int AS n FROM auth.sessions WHERE id = $1", [s.sid]))[0].n === 1;
const row = async (id) => (await q("SELECT * FROM public.admin_devices WHERE id = $1", [id]))[0];

// Nobody else may check in; a browser without a proper key is refused.
const cust = await signIn(CUST);
await refuses(() => checkin(cust, KEY("c")), /Admins only/, "customer");
const a1 = await signIn(ADMIN);
await refuses(() => checkin(a1, "short"), /no device key/, "bad key");

// No limit yet: every device comes in and is listed (the address is the first in x-forwarded-for).
await db.exec(`SET request.headers = '{"x-forwarded-for":"49.37.1.2, 10.0.0.1"}'`);
const A = await checkin(a1, KEY("a"), "Chrome on Windows");
await db.exec(`RESET request.headers`);
assert.equal(A.ok, true); assert.equal(A.limit, 0); assert.equal(A.fresh, true, "tied to the device just now");
assert.equal((await checkin(a1, KEY("a"), "Chrome on Windows")).fresh, false, "the next check-in of the same sign-in");
const b1 = await signIn(ADMIN);
const B = await checkin(b1, KEY("b"), "Chrome on Android phone");
assert.equal(B.ok, true);
assert.notEqual(A.device_id, B.device_id);
// The same device signing in again is the same entry, with both sign-ins.
const a2 = await signIn(ADMIN);
const A2 = await checkin(a2, KEY("a"));
assert.equal(A2.device_id, A.device_id); assert.equal(A2.fresh, true, "a new sign-in of a known device is tied just now");
assert.deepEqual((await row(A.device_id)).session_ids.sort(), [a1.sid, a2.sid].sort());
assert.equal((await row(A.device_id)).last_ip, "49.37.1.2");
assert.match((await row(A.device_id)).key_hash, /^[0-9a-f]{64}$/, "only the key's hash is kept");
assert.notEqual((await row(A.device_id)).key_hash, KEY("a"));
assert.equal(await isAdmin(a1), true);
assert.equal(await isAdmin(b1), true);

// The list: this device marked, sign-ins alive, no keys handed out; nobody reads the table directly.
await manage(a1, "rename", A.device_id, "  Office   laptop ");
const listed = await list(a1);
assert.equal(listed.limit, 0);
assert.deepEqual(listed.devices.map((d) => [d.name, d.device, d.this_device, d.signed_in, d.email]),
  [["Office laptop", "Chrome on Windows", true, true, "owner@test.local"], ["", "Chrome on Android phone", false, true, "owner@test.local"]]);
assert.ok(!JSON.stringify(listed).includes("key_hash"));
await refuses(() => as(a1, () => q("SELECT * FROM public.admin_devices")), /permission denied/, "direct read");
await refuses(() => as(a1, () => q("SELECT * FROM public.admin_device_refusals")), /permission denied/, "direct read refusals");
await refuses(() => list(cust), /Admins only/, "customer list");

// A limit below the devices in use is refused, with what to do.
await refuses(() => setLimit(a1, 1), /owner@test.local is used on 2 devices: remove 1 of them first, or set the limit to at least 2/, "limit too low");
await refuses(() => setLimit(a1, -1), /whole number/, "negative");
// Setting the limit ends every admin sign-in that is on no allowed device (here one made before devices checked in).
const stray = await signIn(ADMIN);
const set = await setLimit(a1, 2);
assert.deepEqual(set, { ok: true, limit: 2, signed_out: 1 });
assert.equal(await alive(stray), false);
assert.equal(await alive(a1), true); assert.equal(await alive(a2), true); assert.equal(await alive(b1), true);
assert.equal(await alive(cust), true, "customers are never touched");
assert.deepEqual((await q("SELECT value FROM public.settings WHERE key = 'admin_devices'"))[0].value, { max_devices: 2 });

// A third device, right password: refused, its sign-in ended, no admin rights, the allowed devices shown (no keys).
const c1 = await signIn(ADMIN);
assert.equal(await isAdmin(c1), false, "no admin rights before checking in from an allowed device, not even for a moment");
const refused = await checkin(c1, KEY("c"), "Safari on iPhone");
assert.equal(refused.ok, false); assert.equal(refused.reason, "limit"); assert.equal(refused.limit, 2);
assert.deepEqual(refused.devices.map((d) => d.name || d.device).sort(), ["Chrome on Android phone", "Office laptop"]);
assert.ok(!JSON.stringify(refused).includes("key_hash"));
assert.equal(await alive(c1), false);
assert.equal(await isAdmin(c1), false, "a refused sign-in has no admin rights even with its token");
assert.equal((await q("SELECT count(*)::int AS n FROM public.admin_devices"))[0].n, 2);
// A sign-in that never checks in has no admin rights, fresh or old: the password alone is never enough.
assert.equal(await isAdmin(await signIn(ADMIN, "password", 0)), false);
assert.equal(await isAdmin(await signIn(ADMIN, "password", 600)), false);
// An allowed device's new sign-in (My profile signs in again to check the current password) gets its rights as soon
// as it checks in; the answer says it was tied just now, so the page knows to load again.
const a3 = await signIn(ADMIN);
assert.equal(await isAdmin(a3), false);
const A3 = await checkin(a3, KEY("a"));
assert.equal(A3.ok, true); assert.equal(A3.fresh, true); assert.equal(A3.limit, 2);
assert.equal(await isAdmin(a3), true);
assert.equal((await checkin(a3, KEY("a"))).fresh, false);
// Customers' own rights do not change.
assert.equal(await as(cust, async () => (await q("SELECT public.has_role($1,'customer') AS r", [CUST]))[0].r), true);
assert.equal(await as(cust, async () => (await q("SELECT public.has_role($1,'admin') AS r", [CUST]))[0].r), false);

// Removing a device ends its sign-ins at once; its old token has no admin rights; it is refused when it comes back.
await refuses(() => manage(a1, "remove", A.device_id), /device you are using/, "remove self");
await manage(a1, "remove", B.device_id);
assert.equal(await alive(b1), false);
assert.equal(await isAdmin(b1), false);
assert.equal((await row(B.device_id)).removed_by, "Removed by Office Admin");
await refuses(() => manage(a1, "remove", B.device_id), /already removed/, "remove twice");
const b2 = await signIn(ADMIN);
const back = await checkin(b2, KEY("b"), "Chrome on Android phone");
assert.equal(back.ok, false); assert.equal(back.reason, "removed"); assert.equal(back.removed_by, "Removed by Office Admin");
assert.equal(await alive(b2), false);

// Allowed again (a place is free): it signs in again and comes in.
await manage(a1, "allow", B.device_id);
const b3 = await signIn(ADMIN);
assert.equal((await checkin(b3, KEY("b"), "Chrome on Android phone")).ok, true);
assert.equal(await isAdmin(b3), true);

// The refused iPhone proves the login email with a code and takes the Android phone's place.
const c2 = await signIn(ADMIN);
await refuses(() => checkin(c2, KEY("c"), "Safari on iPhone", B.device_id), /code sent to the login email first/, "swap without a code");
const c3 = await signIn(ADMIN, "otp");
await refuses(() => checkin(c3, KEY("c"), "Safari on iPhone", uid("ffff")), /no longer on the list/, "swap an unknown device");
const swapped = await checkin(c3, KEY("c"), "Safari on iPhone", B.device_id);
assert.equal(swapped.ok, true); assert.equal(swapped.swapped, "Chrome on Android phone");
assert.equal(await alive(b3), false);
assert.equal(await isAdmin(b3), false);
assert.equal(await isAdmin(c3), true);
assert.equal((await row(B.device_id)).removed_by, "Swapped for Safari on iPhone with a code sent to the login email");
// An old email code (over 15 minutes) does not swap.
const d1 = await signIn(ADMIN, "otp", 1200);
await refuses(() => checkin(d1, KEY("d"), "Firefox on Mac", A.device_id), /code sent to the login email first/, "old code");

// Both places taken: the removed phone cannot be allowed back; a removed device can be forgotten, an allowed one not.
await refuses(() => manage(a1, "allow", B.device_id), /All 2 places are taken/, "allow when full");
await refuses(() => manage(a1, "forget", A.device_id), /Remove the device first/, "forget allowed");
await manage(a1, "forget", B.device_id);
assert.equal(await row(B.device_id), undefined);
await refuses(() => manage(a1, "frobnicate", A.device_id), /Unknown action/, "unknown action");

// Back to no limit: a new device comes in again.
assert.deepEqual(await setLimit(a1, 0), { ok: true, limit: 0, signed_out: 0 });
const e1 = await signIn(ADMIN);
assert.equal((await checkin(e1, KEY("e"), "Edge on Windows")).ok, true);
assert.equal(await isAdmin(e1), true);
// ...and the limit cannot be set from a device that is not on the list (a sign-in that has not checked in).
const f1 = await signIn(ADMIN);
await refuses(() => setLimit(f1, 5), /not on the list yet/, "limit from an unlisted device");

// Where the admin portal is used: every admin login and device with its place, and the history (newest first).
const activity = (s) => as(s, async () => (await q("SELECT public.admin_device_activity() AS r"))[0].r);
const todo = (s) => as(s, async () => (await q("SELECT public.admin_ip_places_todo() AS r"))[0].r);
const save = (s, rows) => as(s, async () => (await q("SELECT public.admin_ip_places_save($1) AS r", [JSON.stringify(rows)]))[0].r);
const locate = (s, lat, lng, acc, label) => as(s, async () => (await q("SELECT public.admin_device_locate($1,$2,$3,$4) AS r", [lat, lng, acc, label]))[0].r);
await refuses(() => activity(cust), /Admins only/, "customer activity");
await refuses(() => todo(cust), /Admins only/, "customer todo");
await refuses(() => save(cust, []), /Admins only/, "customer save");
await refuses(() => locate(cust, 14.3, 76.6, 10, ""), /Admins only/, "customer locate");
await refuses(() => as(a1, () => q("SELECT * FROM public.admin_device_events")), /permission denied/, "direct read history");
await refuses(() => as(a1, () => q("SELECT * FROM public.ip_places")), /permission denied/, "direct read places");
let act = await activity(a1);
assert.equal(act.limit, 0);
assert.deepEqual(act.logins.map((l) => [l.email, l.name, l.me, l.in_use]), [["owner@test.local", "Office Admin", true, 3]]);
const kinds = new Set(act.events.map((e) => e.kind));
for (const k of ["signin", "refused-limit", "removed", "refused-removed", "allowed", "swap"]) assert.ok(kinds.has(k), `history has ${k}`);
const full = act.events.find((e) => e.kind === "refused-limit");
assert.deepEqual([full.device, full.detail, full.email, full.device_id], ["Safari on iPhone", "All 2 places were taken", "owner@test.local", null]);
assert.equal(act.events.find((e) => e.kind === "swap").detail, "Took the place of Chrome on Android phone");
assert.equal(act.events.find((e) => e.kind === "removed").detail, "Removed by Office Admin");
assert.equal(act.events.find((e) => e.kind === "refused-removed").detail, "Removed by Office Admin");
assert.equal(act.events.find((e) => e.kind === "signin" && e.detail === "New device" && e.ip === "49.37.1.2").device, "Office laptop", "the admin's own name");
assert.ok(act.events.every((e, i, all) => i === 0 || all[i - 1].at >= e.at), "newest first");
assert.ok(!JSON.stringify(act).includes("key_hash") && !JSON.stringify(act).includes("session_ids"));

// The same sign-in from a new internet address is noted once ("moved"); the same address again is not.
await db.exec(`SET request.headers = '{"x-forwarded-for":"157.45.9.9"}'`);
await checkin(a1, KEY("a"));
await checkin(a1, KEY("a"));
await db.exec(`RESET request.headers`);
act = await activity(a1);
let moved = act.events.filter((e) => e.kind === "moved");
assert.equal(moved.length, 1);
assert.deepEqual([moved[0].ip, moved[0].detail, moved[0].device], ["157.45.9.9", "Before: 49.37.1.2", "Office laptop"]);
// Back and forth between Wi-Fi and mobile data: an address this device used in the last 12 hours is not noted again
// (49.37.1.2 is on its sign-in line); a new one is, taken from the start of x-forwarded-for.
for (const addr of ["49.37.1.2", "157.45.9.9", "49.37.1.2", "106.51.2.3", "49.37.1.2"]) {
  await db.exec(`SET request.headers = '{"x-forwarded-for":"${addr}, 10.0.0.1"}'`);
  await checkin(a1, KEY("a"));
}
await db.exec(`RESET request.headers`);
act = await activity(a1);
moved = act.events.filter((e) => e.kind === "moved");
assert.deepEqual(moved.map((e) => [e.ip, e.detail]), [["106.51.2.3", "Before: 49.37.1.2"], ["157.45.9.9", "Before: 49.37.1.2"]]);
assert.equal(act.devices.find((d) => d.name === "Office laptop").last_ip, "49.37.1.2", "the device keeps its latest address");

// The website's server looks up the town of each address seen on an admin device, once.
assert.deepEqual(await todo(a1), ["106.51.2.3", "157.45.9.9", "49.37.1.2"]);
assert.equal(act.places_missing, 3);
assert.equal(await save(a1, [
  { ip: "49.37.1.2", city: "Challakere", region: "Karnataka", country: "India", lat: "14.31", lng: 76.65, network: "Reliance Jio", source: "ipapi.co" },
  { ip: "157.45.9.9", city: "Bengaluru", region: "Karnataka", country: "India", lat: 999, lng: "x" },
  { ip: "106.51.2.3", city: "", country: "", network: "Private network", source: "private" },
  { ip: "8.8.8.8", city: "Nowhere" },
  "junk",
]), 3, "only addresses seen on admin devices");
await refuses(() => save(a1, { ip: "1.1.1.1" }), /list of places/, "not a list");
assert.deepEqual(await todo(a1), []);
assert.equal(await save(a1, [{ ip: "49.37.1.2", city: "Changed" }]), 0, "looked up once, then kept");
assert.equal((await q("SELECT count(*)::int AS n FROM public.ip_places WHERE ip = '8.8.8.8'"))[0].n, 0);
act = await activity(a1);
assert.equal(act.places_missing, 0);
const laptop = act.devices.find((d) => d.name === "Office laptop");
assert.deepEqual(laptop.place, { city: "Challakere", region: "Karnataka", country: "India", lat: 14.31, lng: 76.65, network: "Reliance Jio" });
assert.equal(laptop.this_device, true); assert.equal(laptop.geo, null);
assert.deepEqual(act.events.find((e) => e.ip === "157.45.9.9").place,
  { city: "Bengaluru", region: "Karnataka", country: "India", lat: null, lng: null, network: "" }, "bad map numbers dropped");
assert.deepEqual(act.events.find((e) => e.ip === "106.51.2.3").place,
  { city: "", region: "", country: "", lat: null, lng: null, network: "Private network" });

// A device shares its exact place: kept on its row, noted once, again only when it moves about a kilometre.
await refuses(() => locate(a1, 95, 10, 5, ""), /not a place on the map/, "bad latitude");
await refuses(() => locate(f1, 14.3, 76.6, 20, ""), /not on the list yet/, "a sign-in not on the list");
await locate(a1, 14.312345678, 76.654321, 25, "  Challakere,   Karnataka ");
await locate(a1, 14.3124, 76.6544, 30, "Challakere, Karnataka");
act = await activity(a1);
const geo = act.devices.find((d) => d.name === "Office laptop").geo;
assert.deepEqual([geo.lat, geo.lng, geo.accuracy_m, geo.label], [14.3124, 76.6544, 30, "Challakere, Karnataka"]);
assert.equal(act.events.filter((e) => e.kind === "located").length, 1);
assert.equal(act.events.find((e) => e.kind === "located").detail, "Challakere, Karnataka");
await locate(a1, 13.0, 77.6, 50, "");
act = await activity(a1);
assert.equal(act.events.filter((e) => e.kind === "located").length, 2);
assert.equal(act.events.find((e) => e.kind === "located").detail, "13.0000, 77.6000");

console.log("admin device limit OK");
