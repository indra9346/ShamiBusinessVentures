// Real-Postgres check of 20261231200000_shared_zoho_contacts.sql, on PGlite with every migration in the repo. Touches nothing live:
//
//   PGLITE_PATH=<folder with @electric-sql/pglite> node tests/db/shared-zoho-contacts.db-test.mjs
//
// It must end with "shared zoho contacts OK".
import { readFileSync, readdirSync } from "node:fs";
import { pathToFileURL, fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import assert from "node:assert/strict";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const pgliteHome = process.env.PGLITE_PATH;
if (!pgliteHome) throw new Error("Set PGLITE_PATH to a node_modules folder holding @electric-sql/pglite");
const { PGlite } = await import(pathToFileURL(join(pgliteHome, "@electric-sql/pglite/dist/index.js")).href);
const MIGRATION = "20261231200000_shared_zoho_contacts.sql";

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

const q = async (text, params) => (await db.query(text, params)).rows;
const uid = (s) => `00000000-0000-4000-8000-${s.padStart(12, "0")}`;
const ADMIN = uid("a1"), OWNER = uid("c1"), SHARER = uid("c2"), THIRD = uid("c3");
for (const file of files.filter((file) => file < MIGRATION)) await db.exec(readFileSync(join(dir, file), "utf8"));
for (const id of [ADMIN, OWNER, SHARER, THIRD]) {
  await q(`INSERT INTO auth.users (id, email) VALUES ('${id}', '${id}@test.local')`);
  await q(`INSERT INTO public.profiles (id, full_name, email) VALUES ('${id}', 'P ${id.slice(-2)}', '${id}@test.local') ON CONFLICT (id) DO NOTHING`);
}
await q(`DELETE FROM public.user_roles WHERE user_id = '${ADMIN}'`);
await q(`INSERT INTO public.user_roles (user_id, role) VALUES ('${ADMIN}', 'admin')`);
await q(`INSERT INTO public.zoho_contact_links (user_id, contact_type, zoho_contact_id) VALUES ('${OWNER}', 'customer', 'Z1')`);
const sql = readFileSync(join(dir, MIGRATION), "utf8");
await db.exec(sql);
await db.exec(sql); // safe to run twice

// One owner per contact, any number of accounts sharing it. The link made before keeps its contact.
assert.equal((await q(`SELECT shared FROM public.zoho_contact_links WHERE user_id = '${OWNER}'`))[0].shared, false);
await assert.rejects(q(`INSERT INTO public.zoho_contact_links (user_id, contact_type, zoho_contact_id) VALUES ('${SHARER}', 'customer', 'Z1')`), /zoho_contact_links_one_owner/);
for (const id of [SHARER, THIRD]) await q(`INSERT INTO public.zoho_contact_links (user_id, contact_type, zoho_contact_id, shared) VALUES ('${id}', 'customer', 'Z1', true)`);

// Orders of the owner and the sharer, and one in Zoho only, all on the shared contact.
await q(`INSERT INTO public.orders (order_no, user_id, customer_name, customer_email, zoho_salesorder_id) VALUES ('O-1', '${OWNER}', 'A', 'a@test.local', 'SO1'), ('O-2', '${SHARER}', 'B', 'b@test.local', 'SO2')`);
const fill = async () => {
  const cols = await q(`SELECT column_name, data_type FROM information_schema.columns WHERE table_schema='public' AND table_name='zoho_commerce_sync_data' AND is_nullable='NO' AND column_default IS NULL`);
  for (const so of ["SO1", "SO2", "SO3"]) {
    const value = (c) => ({ resource: "'sales_orders'", external_id: `'${so}'`, payload: `'{"salesorder_number":"${so}","customer_id":"Z1"}'::jsonb`, organization_id: "'org'" })[c.column_name]
      ?? (c.data_type === "uuid" ? "gen_random_uuid()" : c.data_type.startsWith("timestamp") ? "now()" : c.data_type === "integer" ? "0" : "'x'");
    await q(`INSERT INTO public.zoho_commerce_sync_data (${cols.map((c) => c.column_name).join(",")}) VALUES (${cols.map(value).join(",")}) ON CONFLICT DO NOTHING`);
  }
};
// Finished orders: a customer with an open one cannot be deleted.
await db.exec(`SET session_replication_role = replica; UPDATE public.orders SET order_status = 'Cancelled', payment_status = 'Pending'; SET session_replication_role = origin;`);
await fill();
await q(`UPDATE auth.cur SET uid = '${ADMIN}'`);
const exported = async (id) => (await q(`SELECT public.admin_export_customer_data('${id}') AS f`))[0].f.zoho_sales_orders.map((o) => o.salesorder_number);
assert.deepEqual(await exported(OWNER), ["SO1", "SO3"], "not the sharer's order");
assert.deepEqual(await exported(SHARER), ["SO2"], "only their own");
assert.deepEqual(await exported(THIRD), []);

const left = async () => (await q(`SELECT external_id FROM public.zoho_commerce_sync_data WHERE resource = 'sales_orders' ORDER BY 1`)).map((r) => r.external_id);
const remove = (id) => q(`SELECT public.admin_delete_customer_data('${id}', 'DELETE')`);
await remove(SHARER);
assert.deepEqual(await left(), ["SO1", "SO3"], "deleting the sharer keeps the owner's copies");
await fill();
await db.exec(`SET session_replication_role = replica; UPDATE public.orders SET user_id = '${THIRD}' WHERE order_no = 'O-2'; SET session_replication_role = origin;`);
await remove(OWNER);
assert.deepEqual(await left(), ["SO2"], "deleting the owner keeps the other account's order");
// The contact is free again: the account that shared it can own it.
await q(`UPDATE public.zoho_contact_links SET shared = false WHERE user_id = '${THIRD}'`);
console.log("shared zoho contacts OK");
