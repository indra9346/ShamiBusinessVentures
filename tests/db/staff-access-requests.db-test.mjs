// Real-Postgres check of 20261202160000_staff_access_requests.sql (2 Dec 2026), on PGlite with every migration in the
// repo and small stand-ins for what Supabase provides. Touches nothing live. Run:
//
//   PGLITE_PATH=<folder with @electric-sql/pglite> node tests/db/staff-access-requests.db-test.mjs
//
// It must end with "staff access requests OK".
import { readFileSync, readdirSync } from "node:fs";
import { pathToFileURL, fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import assert from "node:assert/strict";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const pgliteHome = process.env.PGLITE_PATH;
if (!pgliteHome) throw new Error("Set PGLITE_PATH to a node_modules folder holding @electric-sql/pglite");
const { PGlite } = await import(pathToFileURL(join(pgliteHome, "@electric-sql/pglite/dist/index.js")).href);
const MIGRATION = "20261202160000_staff_access_requests.sql";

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
  CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT '{}'::jsonb $$;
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
const ADMIN = uid("a1"), CUSTOMER = uid("c1"), STAFF_USER = uid("d1");
await q(`INSERT INTO auth.users (id, email) VALUES ('${ADMIN}','a@test.local'),('${CUSTOMER}','c@test.local'),('${STAFF_USER}','9000000002@staff.test.local') ON CONFLICT DO NOTHING`);
await q(`DELETE FROM public.user_roles WHERE user_id IN ('${ADMIN}','${CUSTOMER}')`);
await q(`INSERT INTO public.user_roles (user_id, role) VALUES ('${ADMIN}','admin'),('${CUSTOMER}','customer')`);
await q("INSERT INTO public.branches (id, code, name, active) VALUES ('BR-CLK','CLK','Challakere Godown',true),('BR-OFF','OFF','Closed Godown',false) ON CONFLICT (id) DO UPDATE SET active = EXCLUDED.active");
await q("INSERT INTO public.staff_employees (user_id, branch_id, name, phone) VALUES ($1,'BR-CLK','Existing Staff','9000000002')", [STAFF_USER]);

async function as(user, fn) {
  await db.query("UPDATE auth.cur SET uid = $1", [user]);
  await db.exec("SET ROLE " + (user ? "authenticated" : "anon"));
  try { return await fn(); } finally { await db.exec("RESET ROLE"); await db.query("UPDATE auth.cur SET uid = NULL"); }
}
const ask = (args, user = null) => as(user, async () => (await q("SELECT public.request_staff_access($1,$2,$3,$4,$5) AS r", args))[0].r);
const refuses = async (fn, pattern, label) => {
  let message = "";
  try { await fn(); } catch (error) { message = error.message; }
  assert.match(message, pattern, `${label}: expected a refusal, got "${message}"`);
};

// A visitor (not signed in) asks; the mobile is cleaned (+91, spaces); admins are told.
assert.equal(await ask(["  Ravi   Kumar ", "+91 98765 43210", "BR-CLK", "Loader", "Joined today"]), "requested");
const [row] = await q("SELECT * FROM public.staff_access_requests");
assert.equal(row.name, "Ravi Kumar");
assert.equal(row.phone, "9876543210");
assert.equal(row.status, "pending");
assert.equal(row.designation, "Loader");
const notes = await q("SELECT recipient_id, recipient_role, title, message FROM public.notifications WHERE title = 'Staff access request'");
assert.equal(notes.length, 1, "every admin is told (one admin here)");
assert.equal(notes[0].recipient_id, ADMIN);
assert.match(notes[0].message, /Ravi Kumar \(mobile 9876543210\) asks for a staff login at (Grain Bazar )?Challakere Godown. Approve or reject it in Attendance > Staff./);

// Asking again while it is open: no second request. A mobile that already has a staff login: told to sign in.
assert.equal(await ask(["Ravi Kumar", "09876543210", "BR-CLK", "", ""]), "already_requested");
assert.equal(await ask(["Someone", "9000000002", "BR-CLK", "", ""]), "already_staff");
assert.equal((await q("SELECT count(*)::int AS n FROM public.staff_access_requests"))[0].n, 1);

// Bad input is refused with plain words.
await refuses(() => ask(["Ravi", "12345", "BR-CLK", "", ""]), /valid 10-digit mobile/, "short mobile");
await refuses(() => ask(["Ravi", "5876543210", "BR-CLK", "", ""]), /valid 10-digit mobile/, "not an Indian mobile");
await refuses(() => ask(["R", "9876500000", "BR-CLK", "", ""]), /full name/, "one-letter name");
await refuses(() => ask(["Ravi", "9876500000", "BR-OFF", "", ""]), /Choose your godown/, "closed godown");
await refuses(() => ask(["Ravi", "9876500000", "BR-NONE", "", ""]), /Choose your godown/, "unknown godown");

// Visitors and customers cannot read or write the requests table; admins can read it.
await refuses(() => as(null, () => q("SELECT * FROM public.staff_access_requests")), /permission denied/, "visitor read");
await refuses(() => as(null, () => q("INSERT INTO public.staff_access_requests (name, phone, branch_id) VALUES ('X Y','9876500001','BR-CLK')")), /permission denied/, "visitor insert");
assert.equal((await as(CUSTOMER, () => q("SELECT * FROM public.staff_access_requests"))).length, 0, "a customer sees nothing");
await refuses(() => as(CUSTOMER, () => q("UPDATE public.staff_access_requests SET status = 'approved'")), /permission denied/, "customer update");
assert.equal((await as(ADMIN, () => q("SELECT * FROM public.staff_access_requests"))).length, 1, "an admin reads them");
await refuses(() => as(ADMIN, () => q("UPDATE public.staff_access_requests SET status = 'approved'")), /permission denied/, "even an admin decides only through the website's server");

// The website's server (service role) records the decision; a decided mobile may ask again later.
await q("UPDATE public.staff_access_requests SET status = 'rejected', decision_note = 'Not our employee' WHERE phone = '9876543210'");
assert.equal(await ask(["Ravi Kumar", "9876543210", "BR-CLK", "", ""]), "requested", "a new request after a rejection");

// At most 30 requests a day across the site.
for (let i = 0; i < 28; i += 1) assert.equal(await ask([`Worker ${i}`, `98000000${String(i).padStart(2, "0")}`, "BR-CLK", "", ""]), "requested");
await refuses(() => ask(["One Too Many", "9811111111", "BR-CLK", "", ""]), /Too many requests today/, "daily limit");

console.log("staff access requests OK");
