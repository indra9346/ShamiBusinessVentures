// Real-Postgres check of 20261203200000_stock_alert_requests.sql (3 Dec 2026, "Notify me when available"), on PGlite with every migration in the
// repo and small stand-ins for what Supabase provides. Touches nothing live. Run:
//
//   PGLITE_PATH=<folder with @electric-sql/pglite> node tests/db/stock-alert-requests.db-test.mjs
//
// It must end with "stock alert requests OK".
import { readFileSync, readdirSync } from "node:fs";
import { pathToFileURL, fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import assert from "node:assert/strict";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const pgliteHome = process.env.PGLITE_PATH;
if (!pgliteHome) throw new Error("Set PGLITE_PATH to a node_modules folder holding @electric-sql/pglite");
const { PGlite } = await import(pathToFileURL(join(pgliteHome, "@electric-sql/pglite/dist/index.js")).href);
const MIGRATION = "20261203200000_stock_alert_requests.sql";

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
const ADMIN = uid("a1"), ADMIN2 = uid("a2"), CUSTOMER = uid("c1");
await q(`INSERT INTO auth.users (id, email) VALUES ('${ADMIN}','a@test.local'),('${ADMIN2}','a2@test.local'),('${CUSTOMER}','c@test.local') ON CONFLICT DO NOTHING`);
await q(`DELETE FROM public.user_roles WHERE user_id IN ('${ADMIN}','${ADMIN2}','${CUSTOMER}')`);
await q(`INSERT INTO public.user_roles (user_id, role) VALUES ('${ADMIN}','admin'),('${ADMIN2}','admin'),('${CUSTOMER}','customer')`);
await q("INSERT INTO public.branches (id, code, name, active) VALUES ('BR-CLK','CLK','Challakere Godown',true),('BR-OFF','OFF','Closed Godown',false) ON CONFLICT (id) DO UPDATE SET active = EXCLUDED.active");
await q(`INSERT INTO public.catalog_products (id, vendor_id, category, status, active, payload) VALUES
  ('P-SAMBAR','house','Spices & Masalas','approved',true,'{"name":"M Sambar 17GM"}'),
  ('P-HIDDEN','house','Rice','pending',true,'{"name":"Not approved rice"}'),
  ('P-OFF','house','Rice','approved',false,'{"name":"Switched off rice"}')
  ON CONFLICT (id) DO NOTHING`);
await q(`INSERT INTO public.store_categories (id, name, enabled, payload) VALUES ('cat-rice','Rice',true,'{"name":"Rice"}') ON CONFLICT DO NOTHING`);

async function as(user, fn) {
  await db.query("UPDATE auth.cur SET uid = $1", [user]);
  await db.exec("SET ROLE " + (user ? "authenticated" : "anon"));
  try { return await fn(); } finally { await db.exec("RESET ROLE"); await db.query("UPDATE auth.cur SET uid = NULL"); }
}
const ask = (args, user = null) => as(user, async () => (await q("SELECT public.request_stock_alert($1,$2,$3,$4,$5,$6) AS r", args))[0].r);
const refuses = async (fn, pattern, label) => {
  let message = "";
  try { await fn(); } catch (error) { message = error.message; }
  assert.match(message, pattern, `${label}: expected a refusal, got "${message}"`);
};

// A visitor (not signed in) asks about an out-of-stock product: saved with the product's own name and category,
// the godown, the cleaned mobile and the consent time; every admin gets one notification.
assert.equal(await ask(["P-SAMBAR", "", "  Naresh   Babu ", "+91 98765-43210", "BR-CLK", true]), "requested");
const [row] = await q("SELECT * FROM public.stock_alert_requests");
assert.equal(row.product_id, "P-SAMBAR");
assert.equal(row.product_name, "M Sambar 17GM");
assert.equal(row.category, "Spices & Masalas");
assert.equal(row.branch_id, "BR-CLK");
assert.equal(row.name, "Naresh Babu");
assert.equal(row.phone, "9876543210");
assert.equal(row.consent, true);
assert.ok(row.consent_at, "consent time kept");
assert.equal(row.status, "open");
assert.equal(row.user_id, null, "a visitor has no account");
const notes = await q("SELECT recipient_id, recipient_role, title, message FROM public.notifications WHERE title = 'Notify-me request' ORDER BY recipient_id");
assert.equal(notes.length, 2, "every admin is told");
assert.deepEqual(notes.map((n) => n.recipient_id), [ADMIN, ADMIN2]);
assert.equal(notes[0].recipient_role, "admin");
assert.match(notes[0].message, /^Naresh Babu \(mobile 9876543210\) wants to be told when M Sambar 17GM is back at (Grain Bazar )?Challakere Godown\. See Notify-me Requests\.$/);

// The same mobile and product again while open: no second row, no second notification.
assert.equal(await ask(["P-SAMBAR", "", "Naresh Babu", "09876543210", "BR-CLK", true]), "already_requested");
assert.equal((await q("SELECT count(*)::int AS n FROM public.stock_alert_requests"))[0].n, 1);
assert.equal((await q("SELECT count(*)::int AS n FROM public.notifications WHERE title = 'Notify-me request'"))[0].n, 2);

// A signed-in customer asks about a whole category (nothing on sale in Rice): the account is linked; an unknown or
// closed godown is simply left out.
assert.equal(await ask([null, "rice", "Asha", "9123456780", "BR-OFF", true], CUSTOMER), "requested");
const [cat] = await q("SELECT * FROM public.stock_alert_requests WHERE phone = '9123456780'");
assert.equal(cat.product_id, null);
assert.equal(cat.category, "Rice", "the category's own spelling");
assert.equal(cat.branch_id, null);
assert.equal(cat.user_id, CUSTOMER);
assert.match((await q("SELECT message FROM public.notifications WHERE message LIKE 'Asha%' LIMIT 1"))[0].message, /wants to be told when anything in Rice is back\. See/);

// Bad input is refused with plain words.
await refuses(() => ask(["P-SAMBAR", "", "Ravi", "12345", "BR-CLK", true]), /valid 10-digit mobile/, "short mobile");
await refuses(() => ask(["P-SAMBAR", "", "Ravi", "5876543210", "BR-CLK", true]), /valid 10-digit mobile/, "not an Indian mobile");
await refuses(() => ask(["P-SAMBAR", "", "R", "9876500000", "BR-CLK", true]), /Enter your name/, "one-letter name");
await refuses(() => ask(["P-SAMBAR", "", "Ravi", "9876500000", "BR-CLK", false]), /Tick the box/, "no consent");
await refuses(() => ask(["P-HIDDEN", "", "Ravi", "9876500000", "BR-CLK", true]), /not on sale/, "unapproved product");
await refuses(() => ask(["P-OFF", "", "Ravi", "9876500000", "BR-CLK", true]), /not on sale/, "switched-off product");
await refuses(() => ask(["P-NONE", "", "Ravi", "9876500000", "BR-CLK", true]), /not on sale/, "unknown product");
await refuses(() => ask(["", "Gold", "Ravi", "9876500000", "BR-CLK", true]), /Choose a product or a category/, "unknown category");

// Visitors and customers cannot read or write the table; admins read, mark and delete.
await refuses(() => as(null, () => q("SELECT * FROM public.stock_alert_requests")), /permission denied/, "visitor read");
await refuses(() => as(null, () => q("INSERT INTO public.stock_alert_requests (category, name, phone) VALUES ('Rice','X Y','9876500001')")), /permission denied/, "visitor insert");
await refuses(() => as(CUSTOMER, () => q("INSERT INTO public.stock_alert_requests (category, name, phone) VALUES ('Rice','X Y','9876500001')")), /permission denied/, "customer insert");
assert.equal((await as(CUSTOMER, () => q("SELECT * FROM public.stock_alert_requests"))).length, 0, "a customer sees nothing, not even their own number");
assert.equal((await as(CUSTOMER, () => q("UPDATE public.stock_alert_requests SET status = 'closed' RETURNING id"))).length, 0, "a customer changes nothing");
assert.equal((await as(ADMIN, () => q("SELECT * FROM public.stock_alert_requests"))).length, 2, "an admin reads them");
assert.equal((await as(ADMIN, () => q("UPDATE public.stock_alert_requests SET status = 'notified', handled_by_name = 'Admin', handled_at = now() WHERE phone = '9876543210' RETURNING id"))).length, 1);
// Once told, the same mobile can ask again the next time it runs out.
assert.equal(await ask(["P-SAMBAR", "", "Naresh Babu", "9876543210", "BR-CLK", true]), "requested", "a new request after the last was handled");
assert.equal((await as(ADMIN, () => q("DELETE FROM public.stock_alert_requests WHERE phone = '9123456780' RETURNING id"))).length, 1, "an admin deletes");

// At most 10 a day per mobile, 300 a day across the site.
await q("INSERT INTO public.store_categories (id, name, enabled, payload) VALUES ('cat-x','X',true,'{}') ON CONFLICT DO NOTHING");
for (let i = 0; i < 8; i += 1) {
  await q(`INSERT INTO public.catalog_products (id, vendor_id, category, status, active, payload) VALUES ('P-${i}','house','X','approved',true,'{"name":"Item ${i}"}') ON CONFLICT DO NOTHING`);
  assert.equal(await ask([`P-${i}`, "", "Busy Buyer", "9000000001", "BR-CLK", true]), "requested");
}
await q("INSERT INTO public.catalog_products (id, vendor_id, category, status, active, payload) VALUES ('P-9','house','X','approved',true,'{\"name\":\"Item 9\"}'),('P-10','house','X','approved',true,'{\"name\":\"Item 10\"}') ON CONFLICT DO NOTHING");
assert.equal(await ask(["P-9", "", "Busy Buyer", "9000000001", "BR-CLK", true]), "requested");
assert.equal(await ask(["", "X", "Busy Buyer", "9000000001", "BR-CLK", true]), "requested");
await refuses(() => ask(["P-10", "", "Busy Buyer", "9000000001", "BR-CLK", true]), /many requests today/, "per-mobile daily limit");
await q(`INSERT INTO public.stock_alert_requests (category, name, phone, consent) SELECT 'X', 'Filler', '9' || lpad(g::text, 9, '0'), true FROM generate_series(100000000, 100000300) g`);
await refuses(() => ask(["P-10", "", "New Buyer", "9888888888", "BR-CLK", true]), /Too many requests today/, "site daily limit");

console.log("stock alert requests OK");
