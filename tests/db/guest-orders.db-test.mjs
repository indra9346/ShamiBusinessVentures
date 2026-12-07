// Real-Postgres check of 20261203120000_guest_orders_no_gst_bill.sql (3 Dec 2026, order without login), on PGlite with
// every migration in the repo and small stand-ins for what Supabase provides. Touches nothing live. Run:
//
//   PGLITE_PATH=<folder with @electric-sql/pglite> node tests/db/guest-orders.db-test.mjs
//
// It must end with "guest orders OK".
import { readFileSync, readdirSync } from "node:fs";
import { pathToFileURL, fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import assert from "node:assert/strict";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const pgliteHome = process.env.PGLITE_PATH;
if (!pgliteHome) throw new Error("Set PGLITE_PATH to a node_modules folder holding @electric-sql/pglite");
const { PGlite } = await import(pathToFileURL(join(pgliteHome, "@electric-sql/pglite/dist/index.js")).href);
const MIGRATION = "20261203120000_guest_orders_no_gst_bill.sql";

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
  CREATE TABLE auth.cur (uid uuid, jwt jsonb); INSERT INTO auth.cur VALUES (NULL, NULL);
  GRANT SELECT, UPDATE ON auth.cur TO anon, authenticated, service_role;
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT uid FROM auth.cur $$;
  CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT CASE WHEN (SELECT uid FROM auth.cur) IS NULL THEN 'anon' ELSE 'authenticated' END $$;
  CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT COALESCE(jwt, '{}'::jsonb) FROM auth.cur $$;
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
const GUEST = uid("e1"), CUSTOMER = uid("c1");
const refuses = async (fn, pattern, label) => {
  let message = "";
  try { await fn(); } catch (error) { message = error.message; }
  assert.match(message, pattern, `${label}: expected a refusal, got "${message}"`);
};

// A guest's session (anonymous sign-in with the name and mobile typed at checkout) gets a profile and the customer role.
await q(`INSERT INTO auth.users (id, email, is_anonymous, raw_user_meta_data) VALUES ($1, NULL, true, '{"full_name":"Ravi Guest","phone":"+919876543210"}'::jsonb)`, [GUEST]);
await q(`INSERT INTO auth.users (id, email) VALUES ($1, 'c@test.local')`, [CUSTOMER]);
const [profile] = await q("SELECT full_name, phone, email FROM public.profiles WHERE id = $1", [GUEST]);
assert.deepEqual(profile, { full_name: "Ravi Guest", phone: "+919876543210", email: "" });
assert.deepEqual((await q("SELECT role::text AS role FROM public.user_roles WHERE user_id = $1", [GUEST])).map((r) => r.role), ["customer"]);
await q("INSERT INTO public.branches (id, code, name, active) VALUES ('BR-CLK','CLK','Challakere Godown',true) ON CONFLICT (id) DO NOTHING");

const asToken = async (user, jwt, fn) => {
  await db.query("UPDATE auth.cur SET uid = $1, jwt = $2", [user, jwt]);
  await db.exec("SELECT set_config('app.pay_first', 'on', false)"); // as start_paid_checkout does
  try { return await fn(); } finally { await db.query("UPDATE auth.cur SET uid = NULL, jwt = NULL"); }
};
const order = (no, user, b2b, gstin = null) =>
  q("INSERT INTO public.orders (order_no, user_id, order_status, branch_id, is_b2b, customer_gstin) VALUES ($1,$2,'Awaiting Payment','BR-CLK',$3,$4) RETURNING id", [no, user, b2b, gstin]);

// A guest's order without a GST bill goes in.
const [{ id: guestOrder }] = await asToken(GUEST, { sub: GUEST, is_anonymous: true }, () => order("GUEST-1", GUEST, false));
assert.ok(guestOrder);
// A guest cannot ask for a GST bill: not on a new order, not by a GSTIN alone, not by changing an order later.
await refuses(() => asToken(GUEST, { sub: GUEST, is_anonymous: true }, () => order("GUEST-2", GUEST, true, "29ABCDE1234F1Z5")), /GST bill needs a login/, "guest GST bill");
await refuses(() => asToken(GUEST, { sub: GUEST, is_anonymous: true }, () => order("GUEST-3", GUEST, false, "29ABCDE1234F1Z5")), /GST bill needs a login/, "guest GSTIN alone");
await refuses(() => asToken(GUEST, { sub: GUEST, is_anonymous: true }, () => q("UPDATE public.orders SET is_b2b = true WHERE id = $1", [guestOrder])), /GST bill needs a login|cannot edit order/, "guest turns a GST bill on later");
// A customer with an account still gets one; so does the server (no customer token), e.g. Zoho sync.
await asToken(CUSTOMER, { sub: CUSTOMER, is_anonymous: false }, () => order("CUST-1", CUSTOMER, true, "29ABCDE1234F1Z5"));
await asToken(null, null, () => order("SERVER-1", CUSTOMER, true, "29ABCDE1234F1Z5"));
assert.equal((await q("SELECT count(*)::int AS n FROM public.orders WHERE is_b2b")).at(0).n, 2);
// The trigger's function is not callable by customers.
assert.equal((await q("SELECT has_function_privilege('authenticated', 'private.refuse_guest_gst_bill()', 'EXECUTE') AS ok"))[0].ok, false);

console.log("guest orders OK");
