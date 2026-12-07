// Real-Postgres check of 20261207190000_daily_limit_shop_items_and_edit.sql (7 Dec 2026): no limit on Zoho's copy of an
// item, and Edit changes a limit in place. PGlite with every migration in the repo; touches nothing live. Run:
//
//   PGLITE_PATH=<folder with @electric-sql/pglite> node tests/db/daily-limit-edit.db-test.mjs
//
// It must end with "daily limit edit OK".
import { readFileSync, readdirSync } from "node:fs";
import { pathToFileURL, fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import assert from "node:assert/strict";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const pgliteHome = process.env.PGLITE_PATH;
if (!pgliteHome) throw new Error("Set PGLITE_PATH to a node_modules folder holding @electric-sql/pglite");
const { PGlite } = await import(pathToFileURL(join(pgliteHome, "@electric-sql/pglite/dist/index.js")).href);
const MIGRATION = "20261207190000_daily_limit_shop_items_and_edit.sql";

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
const ADMIN = uid("a1"), CUST = uid("c1");
await q(`INSERT INTO auth.users (id, email) VALUES ('${ADMIN}','a@test.local'),('${CUST}','c@test.local') ON CONFLICT DO NOTHING`);
await q(`DELETE FROM public.user_roles WHERE user_id IN ('${ADMIN}','${CUST}')`);
await q(`INSERT INTO public.user_roles (user_id, role) VALUES ('${ADMIN}','admin'),('${CUST}','customer')`);
await q("ALTER TABLE public.catalog_products DISABLE TRIGGER USER");
// The shop's Sugar S1 and Zoho's hidden copy of it, as in the live catalogue.
await q("INSERT INTO public.catalog_products (id, vendor_id, category, status, active, payload) VALUES ('ZI-S1','VENDOR-001','Sugar','approved',true,$1),('zoho-S1','zoho:60066526172','Sugar','approved',true,$1)",
  [JSON.stringify({ name: "Sugar S1", stock: 100 })]);
await q("ALTER TABLE public.catalog_products ENABLE TRIGGER USER");

async function as(user, fn) {
  await db.query("UPDATE auth.cur SET uid = $1", [user]);
  await db.exec("SET ROLE authenticated");
  try { return await fn(); } finally { await db.exec("RESET ROLE"); await db.query("UPDATE auth.cur SET uid = NULL"); }
}
const refuses = async (fn, pattern, label) => {
  let message = "";
  try { await fn(); } catch (error) { message = error.message; }
  assert.match(message, pattern, `${label}: expected a refusal, got "${message}"`);
};
const setLimit = (product, orders, qty, people = null) => as(ADMIN, async () => (await q("SELECT public.admin_set_daily_limit($1,$2,$3,$4,'') AS id", [product, orders, qty, people]))[0].id);
const update = (user, id, orders, qty, note = "") => as(user, async () => (await q("SELECT public.admin_update_daily_limit($1,$2,$3,$4) AS id", [id, orders, qty, note]))[0].id);
const row = async (id) => (await q("SELECT max_orders, max_qty::text AS max_qty, note FROM public.daily_order_limits WHERE id = $1", [id]))[0];

// A limit on Zoho's copy is refused (it would do nothing); on the shop item it is saved.
await refuses(() => setLimit("zoho-S1", 3, 60), /Zoho's copy of the item/, "a limit on Zoho's copy");
const id = await setLimit("ZI-S1", 3, 60);
assert.deepEqual(await row(id), { max_orders: 3, max_qty: "60.00", note: "" });

// Edit in place: the same limit (same id), new numbers and note; the log says Changed.
assert.equal(Number(await update(ADMIN, id, 2, 40, "short supply")), Number(id));
assert.deepEqual(await row(id), { max_orders: 2, max_qty: "40.00", note: "short supply" });
assert.equal((await q("SELECT count(*)::int AS n FROM public.daily_order_limits")).at(0).n, 1, "still one limit");
assert.equal((await q("SELECT reason FROM public.order_control_log WHERE action = 'daily_limit' ORDER BY id DESC LIMIT 1"))[0].reason, "Changed: 2 orders and 40 units a day for Sugar S1, all customers");
// Only orders a day, or only units a day, is fine; neither is not.
await update(ADMIN, id, null, 25);
assert.deepEqual(await row(id), { max_orders: null, max_qty: "25.00", note: "" });
await refuses(() => update(ADMIN, id, null, null), /orders a day, the units a day, or both/, "no limit left");
await refuses(() => update(ADMIN, id, 0, null), /Orders a day: 1 to 100/, "zero orders");
// All items: orders a day only.
const allItems = await setLimit(null, 2, null);
await refuses(() => update(ADMIN, allItems, 2, 5), /units-a-day limit is for one item/, "units for all items");
// Only admins; an unknown limit says so.
await refuses(() => update(CUST, id, 9, null), /Only administrators/, "a customer edits a limit");
await refuses(() => update(ADMIN, 999999, 1, null), /Limit not found/, "unknown limit");

console.log("daily limit edit OK");
