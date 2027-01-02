// Real-Postgres check of 20270102120000_stock_correction_same_lot.sql, on PGlite with every migration in the repo. Touches nothing live:
//
//   PGLITE_PATH=<folder with @electric-sql/pglite> node tests/db/stock-correction-same-lot.db-test.mjs
//
// It must end with "stock correction same lot OK".
import { readFileSync, readdirSync } from "node:fs";
import { pathToFileURL, fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import assert from "node:assert/strict";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const pgliteHome = process.env.PGLITE_PATH;
if (!pgliteHome) throw new Error("Set PGLITE_PATH to a node_modules folder holding @electric-sql/pglite");
const { PGlite } = await import(pathToFileURL(join(pgliteHome, "@electric-sql/pglite/dist/index.js")).href);
const MIGRATION = "20270102120000_stock_correction_same_lot.sql";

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
const ADMIN = "00000000-0000-4000-8000-0000000000a1";
for (const file of files.filter((file) => file < MIGRATION)) await db.exec(readFileSync(join(dir, file), "utf8"));
await db.exec(readFileSync(join(dir, MIGRATION), "utf8"));
await q(`INSERT INTO auth.users (id, email) VALUES ('${ADMIN}', 'a@test.local')`);
await q(`INSERT INTO public.profiles (id, full_name, email) VALUES ('${ADMIN}', 'Admin', 'a@test.local') ON CONFLICT (id) DO NOTHING`);
await q(`DELETE FROM public.user_roles WHERE user_id = '${ADMIN}'`);
await q(`INSERT INTO public.user_roles (user_id, role) VALUES ('${ADMIN}', 'admin')`);
await q(`UPDATE auth.cur SET uid = '${ADMIN}'`);
const BRANCH = (await q(`SELECT id FROM public.branches ORDER BY is_default DESC LIMIT 1`))[0].id;
await db.exec(`SET session_replication_role = replica;
  INSERT INTO public.catalog_products (id, vendor_id, category, active, status, payload) VALUES ('S1', 'VENDOR-001', 'sugar', true, 'approved', '{"name":"Sugar S1","stock":936}');
  INSERT INTO public.batches (batch_code, product_id, product_name, vendor, vendor_id, quantity, remaining_quantity, unit, purchase_date, status, warehouse, unit_cost, branch_id, source, stage)
  VALUES ('OLD','S1','Sugar S1','V','VENDOR-001',500,236,'pcs','2026-12-19','Active','G',2500,'${BRANCH}','website','received'),
         ('MID','S1','Sugar S1','V','VENDOR-001',200,200,'pcs','2026-12-20','Active','G',2500,'${BRANCH}','website','received'),
         ('NEW','S1','Sugar S1','V','VENDOR-001',500,500,'pcs','2026-12-21','Active','G',2500,'${BRANCH}','website','received');
  DELETE FROM public.branch_stock WHERE product_id = 'S1';
  INSERT INTO public.branch_stock (branch_id, product_id, stock, free_total) VALUES ('${BRANCH}', 'S1', 936, 936);
  SET session_replication_role = origin;`);
const lots = async () => Object.fromEntries((await q(`SELECT batch_code c, remaining_quantity r FROM public.batches WHERE product_id = 'S1'`)).map((b) => [b.c, Number(b.r)]));
const set = (n) => q(`SELECT public.admin_set_branch_stock('${BRANCH}', 'S1', ${n})`);

await set(972);
assert.deepEqual(await lots(), { OLD: 236, MID: 200, NEW: 536 }, "the case seen live");
await set(936);
assert.deepEqual(await lots(), { OLD: 236, MID: 200, NEW: 500 }, "typed back: the same lot, the older ones untouched");
await set(926);
assert.deepEqual(await lots(), { OLD: 226, MID: 200, NEW: 500 }, "a real loss still comes off the oldest lot");
await set(946);
await set(916);
assert.deepEqual(await lots(), { OLD: 216, MID: 200, NEW: 500 }, "only what typing added is undone; the rest comes off the oldest");
// Other losses (damage, a stock count) never undo a typed number.
await set(926);
await db.exec(`SELECT private.record_batch_stock_change('${BRANCH}', 'S1', -5, 'stock_count', 'Torn bags', NULL, 'Website')`);
assert.deepEqual(await lots(), { OLD: 211, MID: 200, NEW: 510 });
console.log("stock correction same lot OK");
