// Real-Postgres check of 20261207180000_zoho_invoice_gst_to_order.sql (7 Dec 2026, the GST bill follows the Zoho invoice), on
// PGlite with every migration in the repo and small stand-ins for what Supabase provides. Touches nothing live. Run:
//
//   PGLITE_PATH=<folder with @electric-sql/pglite> node tests/db/zoho-invoice-gst.db-test.mjs
//
// It must end with "zoho invoice gst OK".
import { readFileSync, readdirSync } from "node:fs";
import { pathToFileURL, fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import assert from "node:assert/strict";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const pgliteHome = process.env.PGLITE_PATH;
if (!pgliteHome) throw new Error("Set PGLITE_PATH to a node_modules folder holding @electric-sql/pglite");
const { PGlite } = await import(pathToFileURL(join(pgliteHome, "@electric-sql/pglite/dist/index.js")).href);
const MIGRATION = "20261207180000_zoho_invoice_gst_to_order.sql";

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
const CUSTOMER = uid("c1");
const refuses = async (fn, pattern, label) => {
  let message = "";
  try { await fn(); } catch (error) { message = error.message; }
  assert.match(message, pattern, `${label}: expected a refusal, got "${message}"`);
};
await q("INSERT INTO auth.users (id, email) VALUES ($1, 'c@test.local')", [CUSTOMER]);
await q("INSERT INTO public.branches (id, code, name, active) VALUES ('BR-CLK','CLK','Challakere Godown',true) ON CONFLICT (id) DO NOTHING");
// A paid B2C order, as the server saves it (no signed-in user).
const [{ id: ORDER }] = await q("INSERT INTO public.orders (order_no, user_id, order_status, branch_id, is_b2b) VALUES ('CLK-577522-071226-095245',$1,'Accepted','BR-CLK',false) RETURNING id", [CUSTOMER]);
const asRole = async (role, fn) => { await db.exec("SET ROLE " + role); try { return await fn(); } finally { await db.exec("RESET ROLE"); } };
const apply = (b2b, gstin, role = "service_role") => asRole(role, async () => (await q("SELECT public.zoho_apply_invoice_gst($1,$2,$3) AS r", [ORDER, b2b, gstin]))[0].r);
const order = async () => (await q("SELECT is_b2b, customer_gstin FROM public.orders WHERE id = $1", [ORDER]))[0];

// The office made the Zoho invoice a registered business: the order follows (through the order guard).
assert.equal(await apply(true, "29btypv2058r1z5"), true);
assert.deepEqual(await order(), { is_b2b: true, customer_gstin: "29BTYPV2058R1Z5" });
// Read again, nothing changed: nothing written.
assert.equal(await apply(true, "29BTYPV2058R1Z5"), false);
// A broken GSTIN from Zoho is refused, and the order is kept as it was.
await refuses(() => apply(true, "29BTYPV2058"), /not valid/, "a broken GSTIN");
assert.deepEqual(await order(), { is_b2b: true, customer_gstin: "29BTYPV2058R1Z5" });
// Made a consumer again in Zoho: no GST bill here either.
assert.equal(await apply(false, ""), true);
assert.deepEqual(await order(), { is_b2b: false, customer_gstin: null });
// Only the server may call it: not customers, not visitors.
await refuses(() => apply(true, "29BTYPV2058R1Z5", "authenticated"), /permission denied/, "a signed-in user");
await refuses(() => apply(true, "29BTYPV2058R1Z5", "anon"), /permission denied/, "a visitor");
assert.deepEqual(await order(), { is_b2b: false, customer_gstin: null });

console.log("zoho invoice gst OK");
