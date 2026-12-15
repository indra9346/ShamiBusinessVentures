// Sign out any admin device at once, and a login email change that cannot half-finish (client, 15 Dec 2026: "after
// changing ... only set new email ... saved then got updated popup ... new password and old email only getting access
// ... admin portal can have access to disconnect any device active account accurately"). PGlite with every migration;
// Supabase's own steps (sending the links, opening them, the server's key setting the email) are done here by hand.
//   PGLITE_PATH=<node_modules folder holding @electric-sql/pglite> node tests/db/admin-signout-email.db-test.mjs
import { readFileSync, readdirSync } from "node:fs";
import { pathToFileURL, fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import assert from "node:assert/strict";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const pgliteHome = process.env.PGLITE_PATH;
if (!pgliteHome) throw new Error("Set PGLITE_PATH to a node_modules folder holding @electric-sql/pglite");
const { PGlite } = await import(pathToFileURL(join(pgliteHome, "@electric-sql/pglite/dist/index.js")).href);
const MIGRATION = "20261215230000_admin_signout_email.sql";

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
  ALTER TABLE auth.users ADD COLUMN email_change text DEFAULT '', ADD COLUMN email_change_token_new text DEFAULT '',
    ADD COLUMN email_change_token_current text DEFAULT '', ADD COLUMN email_change_confirm_status smallint DEFAULT 0,
    ADD COLUMN email_change_sent_at timestamptz;
  CREATE TABLE auth.one_time_tokens (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid, token_type text, token_hash text);
  -- pgcrypto is not in PGlite: the same contract (crypt(password, hash) = hash when right) with md5.
  CREATE FUNCTION extensions.crypt(p text, s text) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT '$stub$' || md5(p) $$;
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
for (const file of files) await db.exec(readFileSync(join(dir, file), "utf8"));
await db.exec(readFileSync(join(dir, MIGRATION), "utf8")); // safe to apply again

const q = async (text, params) => (await db.query(text, params)).rows;
const uid = (s) => `00000000-0000-4000-8000-${s.padStart(12, "0")}`;
const ADMIN = uid("a1"), ADMIN2 = uid("a2"), CUST = uid("c1");
await q(`INSERT INTO auth.users (id, email, encrypted_password) VALUES ('${ADMIN}','owner@test.local','$stub$' || md5('Secret123')),
  ('${ADMIN2}','second@test.local','$stub$' || md5('Other456')),('${CUST}','c@test.local','') ON CONFLICT DO NOTHING`);
await q(`DELETE FROM public.user_roles WHERE user_id IN ('${ADMIN}','${ADMIN2}','${CUST}')`);
await q(`INSERT INTO public.user_roles (user_id, role) VALUES ('${ADMIN}','admin'),('${ADMIN2}','admin'),('${CUST}','customer')`);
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

const rpc = (s, name, args = {}) => as(s, async () => {
  const keys = Object.keys(args);
  const sql = `SELECT public.${name}(${keys.map((k, i) => `${k} => $${i + 1}`).join(", ")}) AS r`;
  return (await q(sql, keys.map((k) => args[k])))[0].r;
});
const sessionAlive = async (s) => (await q("SELECT count(*)::int AS n FROM auth.sessions WHERE id = $1", [s.sid]))[0].n === 1;
const deviceOf = async (user, key) => (await q("SELECT * FROM public.admin_devices WHERE user_id = $1 AND key_hash = encode(sha256(convert_to($2, 'UTF8')), 'hex')", [user, key]))[0];
const events = async (kind) => q("SELECT * FROM public.admin_device_events WHERE kind = $1 ORDER BY id", [kind]);

/* ---------- sign out any device, at once ---------- */
const cust = await signIn(CUST);
const a1 = await signIn(ADMIN), a2 = await signIn(ADMIN), b1 = await signIn(ADMIN2);
assert.equal((await checkin(a1, KEY("a"))).ok, true);
assert.equal((await checkin(a2, KEY("b"), "Chrome on Android phone")).ok, true);
assert.equal((await checkin(b1, KEY("c"), "Edge on Windows")).ok, true);
const phone = await deviceOf(ADMIN, KEY("b")), office = await deviceOf(ADMIN2, KEY("c")), mine = await deviceOf(ADMIN, KEY("a"));
for (const s of [a1, a2, b1]) assert.equal(await isAdmin(s), true);

for (const [name, args] of [["admin_device_sign_out", { _id: phone.id }], ["admin_sign_out_login", { _user_id: ADMIN }]]) {
  await refuses(() => rpc(cust, name, args), /Admins only/, `customer ${name}`);
}
await refuses(() => rpc(a1, "admin_device_sign_out", { _id: mine.id }), /device you are using: use Log out/, "own device");
await refuses(() => rpc(a1, "admin_sign_out_login", { _user_id: CUST }), /not an admin login/, "a customer login");

// Sign out now: the phone's sign-in ends, and its still-valid token has no admin rights from this moment.
assert.deepEqual(await rpc(a1, "admin_device_sign_out", { _id: phone.id }), { ok: true, signed_out: 1 });
assert.equal(await sessionAlive(a2), false);
assert.equal(await isAdmin(a2), false, "the old token gets no admin rights at once");
assert.equal(await isAdmin(a1), true, "the admin who signed it out is unaffected");
assert.equal(await isAdmin(b1), true, "another admin login is unaffected");
let dev = await deviceOf(ADMIN, KEY("b"));
assert.deepEqual([dev.removed_at, dev.session_ids, dev.signed_out_by], [null, [], "Office Admin"], "still allowed, no sign-ins");
assert.ok(dev.signed_out_at);
// Its minute check is told who signed it out; it is not tied to the device again.
const told = await checkin(a2, KEY("b"), "Chrome on Android phone");
assert.equal(told.ok, false); assert.equal(told.reason, "signed-out"); assert.equal(told.signed_out_by, "Office Admin");
assert.ok(told.signed_out_at);
assert.deepEqual((await deviceOf(ADMIN, KEY("b"))).session_ids, []);
assert.equal(await isAdmin(a2), false);
await refuses(() => rpc(a2, "admin_device_activity"), /Admins only/, "a signed-out token reads nothing");
await refuses(() => rpc(a2, "admin_device_sign_out", { _id: mine.id }), /Admins only/, "a signed-out token signs nobody out");
// It can sign in again with the password: same device, still allowed; the sign-out note is cleared.
const a3 = await signIn(ADMIN);
const back = await checkin(a3, KEY("b"), "Chrome on Android phone");
assert.equal(back.ok, true); assert.equal(back.device_id, phone.id);
dev = await deviceOf(ADMIN, KEY("b"));
assert.deepEqual([dev.signed_out_at, dev.signed_out_by], [null, ""]);
assert.equal(await isAdmin(a3), true);
// A user's own Log out (the session goes) is also "signed out", without a name.
await q("DELETE FROM auth.sessions WHERE id = $1", [a3.sid]);
assert.equal(await isAdmin(a3), false);
const own = await checkin(a3, KEY("b"));
assert.deepEqual([own.reason, own.signed_out_by, own.signed_out_at], ["signed-out", "", null]);
// The same with a device limit, and for a removed device the old answer stays "removed".
const a4 = await signIn(ADMIN);
assert.equal((await checkin(a4, KEY("b"))).ok, true);
assert.equal((await setLimit(a1, 2)).limit, 2);
assert.deepEqual(await rpc(a1, "admin_device_sign_out", { _id: phone.id }), { ok: true, signed_out: 1 });
assert.equal(await isAdmin(a4), false);
assert.equal((await checkin(a4, KEY("b"))).reason, "signed-out");
const a5 = await signIn(ADMIN);
assert.equal((await checkin(a5, KEY("b"))).ok, true, "signs in again on its own place");
await manage(a1, "remove", phone.id);
assert.equal((await checkin(a5, KEY("b"))).reason, "removed");
await refuses(() => rpc(a1, "admin_device_sign_out", { _id: phone.id }), /removed: it has no sign-ins/, "removed device");
assert.equal((await setLimit(a1, 0)).limit, 0);

// Sign out all devices of another admin login: every sign-in ends, on the list or not.
const b2 = await signIn(ADMIN2); // never checked in
assert.deepEqual(await rpc(a1, "admin_sign_out_login", { _user_id: ADMIN2 }), { ok: true, signed_out: 2 });
for (const s of [b1, b2]) { assert.equal(await sessionAlive(s), false); assert.equal(await isAdmin(s), false); }
assert.equal((await deviceOf(ADMIN2, KEY("c"))).signed_out_by, "Office Admin");
assert.equal(await isAdmin(a1), true);
// Sign out all other devices of your own login: this sign-in stays.
const a6 = await signIn(ADMIN), a7 = await signIn(ADMIN);
await manage(a1, "allow", phone.id);
assert.equal((await checkin(a6, KEY("b"))).ok, true);
assert.deepEqual(await rpc(a1, "admin_sign_out_login", { _user_id: ADMIN }), { ok: true, signed_out: 2 });
assert.equal(await sessionAlive(a1), true); assert.equal(await isAdmin(a1), true);
for (const s of [a6, a7]) assert.equal(await isAdmin(s), false);
// Each one is in the history with who did it; the panel shows live sign-ins per login and the last sign-out.
const out = await events("signed-out");
assert.deepEqual(out.map((e) => [e.user_id, e.detail]), [[ADMIN, "Signed out by Office Admin"], [ADMIN, "Signed out by Office Admin"],
  [ADMIN2, "Signed out by Office Admin"], [ADMIN, "Signed out by Office Admin"]]);
const act = await rpc(a1, "admin_device_activity");
assert.deepEqual(act.logins.map((l) => [l.email, l.sessions]), [["owner@test.local", 1], ["second@test.local", 0]]);
assert.equal(act.devices.find((d) => d.id === office.id).signed_out_by, "Office Admin");
assert.equal(act.devices.find((d) => d.id === office.id).signed_in, false);
assert.equal(act.events.filter((e) => e.kind === "signed-out").length, 4);
// Settings > Security lists the login, the town and the last sign-out too.
const listed = (await rpc(a1, "admin_devices_list")).devices.find((d) => d.id === office.id);
assert.deepEqual([listed.user_id, listed.signed_out_by, listed.signed_in], [ADMIN2, "Office Admin", false]);
assert.ok("place" in listed && listed.signed_out_at);

/* ---------- login email: one clear change that cannot half-finish ---------- */
const state = (s) => rpc(s, "admin_login_email_state");
const check = (s, password, email) => rpc(s, "admin_login_email_check", { _password: password, _new_email: email });
const ready = (s, password = null) => rpc(s, "admin_login_email_ready", { _password: password });
const done = (s) => rpc(s, "admin_login_email_done");
const cancel = (s) => rpc(s, "admin_login_email_cancel");
/** What Supabase does on updateUser({ email }) with "Secure email change": links to both addresses. */
const supabaseAsks = async (user, email) => {
  await q("UPDATE auth.users SET email_change = $2, email_change_token_new = 'hash-new', email_change_token_current = 'hash-old', email_change_confirm_status = 0, email_change_sent_at = now() WHERE id = $1", [user, email]);
  await q("INSERT INTO auth.one_time_tokens (user_id, token_type, token_hash) VALUES ($1,'email_change_token_new','hash-new'),($1,'email_change_token_current','hash-old'),($1,'recovery_token','r')", [user]);
};
/** Opening the link sent to the new address (Supabase clears that token and counts one of two). */
const newLinkOpened = (user) => q("UPDATE auth.users SET email_change_token_new = '', email_change_confirm_status = 1 WHERE id = $1", [user]);

for (const name of ["admin_login_email_state", "admin_login_email_done", "admin_login_email_cancel"]) {
  await refuses(() => rpc(cust, name), /Admins only/, `customer ${name}`);
}
await refuses(() => check(cust, "x", "a@b.co"), /Admins only/, "customer check");
await refuses(() => state(a6), /Admins only/, "a signed-out sign-in");
assert.deepEqual(await state(a1), { email: "owner@test.local", pending_email: null, pending_since: null, new_confirmed: false,
  old_confirmed: false, password_fresh: false, locked_until: null });
assert.deepEqual(await check(a1, "Secret123", "not-an-email"), { ok: false, problem: "Enter the new email address" });
assert.deepEqual(await check(a1, "Secret123", " OWNER@test.local "), { ok: false, problem: "That is already the login email" });
assert.deepEqual(await check(a1, "Secret123", "second@test.local"), { ok: false, problem: "That email is already used by another login" });
// Five wrong passwords lock it for 15 minutes; the right one is refused while locked.
for (const left of [4, 3, 2, 1]) {
  assert.deepEqual(await check(a1, "nope", "new@test.local"),
    { ok: false, problem: `The current password is not right (${left} ${left === 1 ? "try" : "tries"} left).` });
}
assert.match((await check(a1, "nope", "new@test.local")).problem, /5th wrong try: wait 15 minutes/);
assert.match((await check(a1, "Secret123", "new@test.local")).problem, /^Too many wrong passwords\. Try again after \d\d:\d\d [ap]m\.$/);
assert.ok((await state(a1)).locked_until);
await q("UPDATE public.admin_email_changes SET locked_until = now() - interval '1 second' WHERE user_id = $1", [ADMIN]);
assert.deepEqual(await check(a1, "Secret123", " New@Test.local "), { ok: true, email: "new@test.local" });
await refuses(() => as(a1, () => q("SELECT * FROM public.admin_email_changes")), /permission denied/, "no direct read");

// Supabase sends its links; until the new address's link is opened nothing can finish.
await supabaseAsks(ADMIN, "new@test.local");
let st = await state(a1);
assert.deepEqual([st.pending_email, st.new_confirmed, st.old_confirmed, st.password_fresh], ["new@test.local", false, false, true]);
assert.ok(st.pending_since);
assert.deepEqual(await ready(a1), { ok: false, problem: "Open the link sent to new@test.local first" });
await newLinkOpened(ADMIN);
assert.equal((await state(a1)).new_confirmed, true);
assert.deepEqual(await ready(a1), { ok: true, email: "new@test.local", old: "owner@test.local" });
// After 30 minutes the password is asked again (with the same tries rule).
await q("UPDATE public.admin_email_changes SET password_ok_at = now() - interval '31 minutes' WHERE user_id = $1", [ADMIN]);
assert.deepEqual(await ready(a1), { ok: false, problem: "Enter your current password to finish", needs_password: true });
assert.match((await ready(a1, "wrong")).problem, /not right \(4 tries left\)/);
assert.deepEqual(await ready(a1, "Secret123"), { ok: true, email: "new@test.local", old: "owner@test.local" });
// The server sets the email with its key, then the waiting change and both old links are cleared, and it is noted.
assert.deepEqual(await done(a1), { ok: false, problem: "The login email has not changed" });
await q("UPDATE auth.users SET email = 'new@test.local' WHERE id = $1", [ADMIN]);
assert.deepEqual(await done(a1), { ok: true, email: "new@test.local" });
const u = (await q("SELECT email, email_change, email_change_token_new, email_change_token_current, email_change_confirm_status, email_change_sent_at FROM auth.users WHERE id = $1", [ADMIN]))[0];
assert.deepEqual(u, { email: "new@test.local", email_change: "", email_change_token_new: "", email_change_token_current: "", email_change_confirm_status: 0, email_change_sent_at: null });
assert.deepEqual((await q("SELECT token_type FROM auth.one_time_tokens WHERE user_id = $1", [ADMIN])).map((r) => r.token_type), ["recovery_token"], "only the email-change links go");
assert.deepEqual((await events("email-changed")).map((e) => [e.detail, e.device_id]), [["Login email changed from owner@test.local to new@test.local", mine.id]]);
assert.equal((await q("SELECT count(*)::int AS n FROM public.admin_email_changes WHERE user_id = $1", [ADMIN]))[0].n, 0);
assert.deepEqual((await state(a1)).pending_email, null);

// A waiting change (like the one left by the old screen) can be cancelled: the email stays, both links stop working.
await supabaseAsks(ADMIN, "third@test.local");
await newLinkOpened(ADMIN);
st = await state(a1);
assert.deepEqual([st.pending_email, st.new_confirmed, st.password_fresh], ["third@test.local", true, false], "an old-style change: password needed");
assert.deepEqual(await ready(a1), { ok: false, problem: "Enter your current password to finish", needs_password: true });
assert.deepEqual(await cancel(a1), { ok: true, cancelled: true });
assert.deepEqual(await cancel(a1), { ok: true, cancelled: false });
assert.equal((await q("SELECT email_change FROM auth.users WHERE id = $1", [ADMIN]))[0].email_change, "");
assert.equal((await q("SELECT email FROM auth.users WHERE id = $1", [ADMIN]))[0].email, "new@test.local");
assert.deepEqual((await events("email-change-cancelled")).map((e) => e.detail), ["Change to third@test.local cancelled"]);
assert.deepEqual(await ready(a1), { ok: false, problem: "No login email change is waiting" });

console.log("admin sign-out and email change OK");
