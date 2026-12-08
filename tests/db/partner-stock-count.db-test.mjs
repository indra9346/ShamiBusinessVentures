// Real-Postgres check of the channel partner's daily stock count (7 Dec 2026, owner: "Channel partner need option to update
// physical stock every day"): a partner's count saves with no employee id, and each partner reads only their own godown's
// counts. PGlite with every migration in the repo; touches nothing live. Run:
//
//   PGLITE_PATH=<folder with @electric-sql/pglite> node tests/db/partner-stock-count.db-test.mjs
//
// It must end with "partner stock count OK".
import { readFileSync, readdirSync } from "node:fs";
import { pathToFileURL, fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import assert from "node:assert/strict";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const pgliteHome = process.env.PGLITE_PATH;
if (!pgliteHome) throw new Error("Set PGLITE_PATH to a node_modules folder holding @electric-sql/pglite");
const { PGlite } = await import(pathToFileURL(join(pgliteHome, "@electric-sql/pglite/dist/index.js")).href);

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
for (const file of files) await db.exec(readFileSync(join(dir, file), "utf8"));

const q = async (text, params) => (await db.query(text, params)).rows;
const uid = (s) => `00000000-0000-4000-8000-${s.padStart(12, "0")}`;
const P_CLK = uid("b1"), P_HBL = uid("b2"), CUST = uid("c1");
await q(`INSERT INTO auth.users (id, email) VALUES ('${P_CLK}','p1@test.local'),('${P_HBL}','p2@test.local'),('${CUST}','c@test.local') ON CONFLICT DO NOTHING`);
await q("INSERT INTO public.branches (id, code, name, active) VALUES ('BR-CLK','CLK','Challakere Godown',true),('BR-HBL','HBL','Hubli Godown',true) ON CONFLICT (id) DO UPDATE SET active = true");
await q(`INSERT INTO public.channel_partners (user_id, branch_id, name, email, status) VALUES ('${P_CLK}','BR-CLK','Ramesh','p1@test.local','active'),('${P_HBL}','BR-HBL','Suresh','p2@test.local','active')`);
await q("ALTER TABLE public.catalog_products DISABLE TRIGGER USER");
await q("INSERT INTO public.catalog_products (id, vendor_id, category, status, active, payload) VALUES ('ZI-rice','VENDOR-001','Rice','approved',true,$1)",
  [JSON.stringify({ name: "Sona Masoori Rice", stock: 0 })]);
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
// What the server function sends for a channel partner: no employee id, the partner's name marked, their own godown.
const record = (branch, by, name, counted, zohoBefore) => q(
  "SELECT public.record_stock_count($1,'ZI-rice',$2,$3,$4,$2,'daily_count','',false,'',$5,$6,NULL) AS id",
  [branch, counted, zohoBefore, counted - zohoBefore, by, name],
);

const [{ id }] = await record("BR-CLK", P_CLK, "Ramesh (channel partner)", 38, 40);
assert.ok(id, "the partner's count is saved");
const saved = (await q("SELECT branch_id, counted::int, site_after::int, counted_by::text, counted_by_name, employee_id FROM public.stock_counts WHERE id = $1", [id]))[0];
assert.deepEqual(saved, { branch_id: "BR-CLK", counted: 38, site_after: 38, counted_by: P_CLK, counted_by_name: "Ramesh (channel partner)", employee_id: null });
assert.equal(Number((await q("SELECT stock FROM public.branch_stock WHERE branch_id = 'BR-CLK' AND product_id = 'ZI-rice'"))[0].stock), 38, "the godown's website stock is the count");
await record("BR-HBL", P_HBL, "Suresh (channel partner)", 15, 15);
assert.equal(Number((await q("SELECT payload->>'stock' AS s FROM public.catalog_products WHERE id = 'ZI-rice'"))[0].s), 53, "the shop total is both godowns");

// A count from yesterday: on the list of recent updates, but not in today's count.
const [{ id: old }] = await record("BR-CLK", P_CLK, "Ramesh (channel partner)", 40, 38);
await q("UPDATE public.stock_counts SET created_at = $1 WHERE id = $2", [new Date(Date.now() - 36 * 3600_000).toISOString(), old]);
const ist = new Date(Date.now() + 330 * 60_000);
const midnight = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()) - 330 * 60_000).toISOString();
const todays = (user) => as(user, () => q("SELECT branch_id, counted::int FROM public.stock_counts WHERE created_at >= $1 ORDER BY created_at", [midnight]));

// Each partner reads their own godown's counts only; a customer none.
assert.deepEqual(await todays(P_CLK), [{ branch_id: "BR-CLK", counted: 38 }]);
assert.deepEqual(await todays(P_HBL), [{ branch_id: "BR-HBL", counted: 15 }]);
assert.deepEqual(await todays(CUST), []);
assert.equal((await as(P_CLK, () => q("SELECT count(*)::int AS n FROM public.stock_counts")))[0].n, 2, "recent list: today's and yesterday's at CLK");
// Nobody signed in can write a count directly: only the server (after Zoho) does.
await refuses(() => as(P_CLK, () => record("BR-CLK", P_CLK, "Ramesh (channel partner)", 1, 38)), /permission denied/, "a partner calls record_stock_count");
await refuses(() => as(P_CLK, () => q("INSERT INTO public.stock_counts (branch_id, product_id, product_name, counted) VALUES ('BR-CLK','ZI-rice','x',1)")), /permission denied/, "a partner writes a count");
// A suspended partner reads nothing.
await q(`UPDATE public.channel_partners SET status = 'suspended' WHERE user_id = '${P_HBL}'`);
assert.deepEqual(await todays(P_HBL), []);

// 8 Dec 2026 (Challakere Sugar S1): what the counter answered about sold bags waiting for pickup. A count saved by
// record_stock_count starts with none; the server (service role) then writes the answers; nobody else can.
const fresh = (await q("SELECT sold_waiting::int AS w, sold_not_counted::int AS n, sold_orders FROM public.stock_counts WHERE id = $1", [id]))[0];
assert.deepEqual(fresh, { w: 0, n: 0, sold_orders: [] });
await q("UPDATE public.stock_counts SET sold_waiting = 59, sold_not_counted = 59, sold_orders = $2 WHERE id = $1",
  [id, JSON.stringify([{ order_no: "CLK-577522-071226-095331", bags: 18, counted: false }])]);
const answered = (await as(P_CLK, () => q("SELECT sold_waiting::int AS w, sold_not_counted::int AS n, sold_orders->0->>'order_no' AS o FROM public.stock_counts WHERE id = $1", [id])))[0];
assert.deepEqual(answered, { w: 59, n: 59, o: "CLK-577522-071226-095331" }, "the partner sees the answers on their godown's list");
await refuses(() => q("UPDATE public.stock_counts SET sold_not_counted = -1 WHERE id = $1", [id]), /check constraint/, "a negative sold count");
await refuses(() => q("UPDATE public.stock_counts SET sold_orders = '{}'::jsonb WHERE id = $1", [id]), /check constraint/, "answers that are not a list");
await refuses(() => as(P_CLK, () => q("UPDATE public.stock_counts SET sold_not_counted = 0 WHERE id = $1", [id])), /permission denied/, "a partner edits the answers");

console.log("partner stock count OK");
