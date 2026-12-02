// Real-Postgres check of 20261119200000_godown_order_alerts.sql (order alerts for channel partners and godown staff,
// owner 19 Nov 2026), on PGlite with every migration in the repo and small stand-ins for what Supabase provides.
// Touches nothing live. Not part of test:zoho, because PGlite is not a dependency of this project:
//
//   PGLITE_PATH=<folder with @electric-sql/pglite> node tests/db/godown-order-alerts.db-test.mjs
//
// It must end with "godown order alerts OK".
import { readFileSync, readdirSync } from "node:fs";
import { pathToFileURL, fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import assert from "node:assert/strict";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const pgliteHome = process.env.PGLITE_PATH;
if (!pgliteHome) throw new Error("Set PGLITE_PATH to a node_modules folder holding @electric-sql/pglite");
const { PGlite } = await import(pathToFileURL(join(pgliteHome, "@electric-sql/pglite/dist/index.js")).href);
const MIGRATION = "20261119200000_godown_order_alerts.sql";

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
  CREATE FUNCTION storage.foldername(name text) RETURNS text[] LANGUAGE sql IMMUTABLE AS $$ SELECT string_to_array(name, '/') $$;
  CREATE FUNCTION storage.filename(name text) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT split_part(name, '/', -1) $$;
  CREATE PUBLICATION supabase_realtime;
`);

const dir = join(root, "supabase", "migrations");
const files = readdirSync(dir).filter((file) => file.endsWith(".sql")).sort();
assert.ok(files.includes(MIGRATION));
for (const file of files) await db.exec(readFileSync(join(dir, file), "utf8"));

const q = async (text, params) => (await db.query(text, params)).rows;
const uid = (s) => `00000000-0000-4000-8000-${s.padStart(12, "0")}`;
const CUSTOMER = uid("c1"), P_CLK = uid("b1"), S_HBL = uid("e2"), S_OLD = uid("e3"), NOBODY = uid("d1");
const people = [CUSTOMER, P_CLK, S_HBL, S_OLD, NOBODY];
await q(`INSERT INTO auth.users (id, email) SELECT u, u::text || '@test.local' FROM unnest($1::uuid[]) u ON CONFLICT DO NOTHING`, [people]);
await q("INSERT INTO public.branches (id, code, name, active) VALUES ('BR-CLK','CLK','Challakere Godown',true),('BR-HBL','HBL','Hubli Godown',true) ON CONFLICT (id) DO UPDATE SET active = true, name = EXCLUDED.name");
await q(`INSERT INTO public.channel_partners (user_id, branch_id, name, email, phone) VALUES ('${P_CLK}','BR-CLK','Partner CLK','p1@test.local','9000000031')`);
await q(`INSERT INTO public.staff_employees (user_id, branch_id, name, phone) VALUES ('${S_HBL}','BR-HBL','Hanu HBL','9000000012'),('${S_OLD}','BR-CLK','Old CLK','9000000013')`);
await q(`UPDATE public.staff_employees SET status = 'inactive' WHERE user_id = '${S_OLD}'`).catch(async () => q(`DELETE FROM public.staff_employees WHERE user_id = '${S_OLD}'`));
await db.query(`INSERT INTO public.settings (key, value, is_public) VALUES ('order_voice_alerts', '{"language":"kn","repeat":2}', false) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`);

await q("ALTER TABLE public.orders DISABLE TRIGGER USER");
await q("ALTER TABLE public.order_items DISABLE TRIGGER USER");
async function order(no, branch, status, ageMinutes, qty = 2) {
  const id = (await q(`INSERT INTO public.orders (order_no, user_id, customer_name, total, subtotal, paid_amount, payment_status, payment_method, order_status, branch_id, vendor_ids, created_at, updated_at)
    VALUES ($1,$2,'TEST Customer',5496.5,5496.5,0,'Paid','UPI',$3,$4,ARRAY['V1'], now() - make_interval(mins => $5), now() - make_interval(mins => $5)) RETURNING id`,
  [no, CUSTOMER, status, branch, ageMinutes]))[0].id;
  await q("INSERT INTO public.order_items (order_id, product_id, product_name, qty, unit_price, line_total, vendor_id) VALUES ($1,'P1','TEST Sugar S1',$2,50,100,'V1')", [id, qty]);
  return id;
}
await order("CLK-NEW", "BR-CLK", "Placed", 2, 25);
await order("CLK-OLD", "BR-CLK", "Delivered", 60 * 24 * 3, 4);
await order("CLK-ROW", "BR-CLK", "Placed", 60 * 20, 6); // 20 hours ago: past the 12-hour window
await order("HBL-NEW", "BR-HBL", "Placed", 1);

async function as(user, since, withAverages = false) {
  await db.query("UPDATE auth.cur SET uid = $1", [user]);
  await db.exec("BEGIN; SET LOCAL ROLE authenticated");
  try {
    return (await db.query("SELECT public.my_godown_order_alerts($1, $2) AS r", [since, withAverages])).rows[0].r;
  } finally { await db.exec("ROLLBACK"); await db.query("UPDATE auth.cur SET uid = NULL"); }
}
const hourAgo = new Date(Date.now() - 3600_000).toISOString();

// The channel partner sees only Challakere's recent orders, with their lines and the office's wording.
const partner = await as(P_CLK, hourAgo, true);
assert.deepEqual(partner.godowns, ["BR-CLK"]);
assert.deepEqual(partner.orders.map((o) => o.order_no), ["CLK-NEW"]);
assert.equal(partner.orders[0].items[0].product_name, "TEST Sugar S1");
assert.equal(partner.orders[0].items[0].qty, 25);
assert.equal(Number(partner.orders[0].total), 5496.5);
assert.deepEqual(partner.voice, { language: "kn", repeat: 2 });
assert.deepEqual(partner.averages.map((a) => [a.product_id, Number(a.units)]), [["P1", 4 + 6 + 25]], "30 days of Challakere's real orders");
// A far-back "since" is held to 12 hours.
assert.deepEqual((await as(P_CLK, "2026-01-01T00:00:00Z")).orders.map((o) => o.order_no), ["CLK-NEW"]);
assert.deepEqual((await as(P_CLK, hourAgo)).averages, [], "averages only when asked");

// Staff see their own godown only; an inactive employee or someone else sees nothing.
assert.deepEqual((await as(S_HBL, hourAgo)).orders.map((o) => o.order_no), ["HBL-NEW"]);
assert.deepEqual((await as(S_OLD, hourAgo)).orders, []);
assert.deepEqual((await as(NOBODY, hourAgo)).orders, []);
assert.deepEqual((await as(CUSTOMER, hourAgo)).godowns, []);

// Not open to signed-out visitors.
await db.exec("BEGIN; SET LOCAL ROLE anon");
await assert.rejects(db.query("SELECT public.my_godown_order_alerts(now(), false)"), /permission denied/);
await db.exec("ROLLBACK");

console.log("godown order alerts OK");
