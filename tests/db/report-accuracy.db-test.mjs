// Real-Postgres check of 20261202120000_report_accuracy.sql (2 Dec 2026), on PGlite with every migration in the repo
// and small stand-ins for what Supabase provides. Touches nothing live. Run:
//
//   PGLITE_PATH=<folder with @electric-sql/pglite> node tests/db/report-accuracy.db-test.mjs
//
// It must end with "report accuracy migration OK".
import { readFileSync, readdirSync } from "node:fs";
import { pathToFileURL, fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import assert from "node:assert/strict";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const pgliteHome = process.env.PGLITE_PATH;
if (!pgliteHome) throw new Error("Set PGLITE_PATH to a node_modules folder holding @electric-sql/pglite");
const { PGlite } = await import(pathToFileURL(join(pgliteHome, "@electric-sql/pglite/dist/index.js")).href);
const MIGRATION = "20261202120000_report_accuracy.sql";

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
// Safe to apply again.
await db.exec(readFileSync(join(dir, MIGRATION), "utf8"));

const q = async (text, params) => (await db.query(text, params)).rows;
const uid = (s) => `00000000-0000-4000-8000-${s.padStart(12, "0")}`;
const ADMIN = uid("a1"), CUSTOMER = uid("c1"), C_USER = uid("b1");
await q(`INSERT INTO auth.users (id, email) VALUES ('${ADMIN}','a@test.local'),('${CUSTOMER}','c@test.local'),('${C_USER}','pc@test.local') ON CONFLICT DO NOTHING`);
await q(`DELETE FROM public.user_roles WHERE user_id IN ('${ADMIN}','${CUSTOMER}')`);
await q(`INSERT INTO public.user_roles (user_id, role) VALUES ('${ADMIN}','admin'),('${CUSTOMER}','customer')`);
await q("INSERT INTO public.branches (id, code, name, active) VALUES ('BR-CLK','CLK','Challakere Godown',true) ON CONFLICT (id) DO UPDATE SET active = true");
await q("INSERT INTO public.channel_partners (user_id, branch_id, name, email, phone, created_at) VALUES ($1,'BR-CLK','Partner C','pc@test.local','9000000001','2026-08-01T10:00:00+05:30')", [C_USER]);

async function as(user, fn) {
  await db.query("UPDATE auth.cur SET uid = $1", [user]);
  await db.exec("SET ROLE " + (user ? "authenticated" : "anon"));
  try { return await fn(); } finally { await db.exec("RESET ROLE"); await db.query("UPDATE auth.cur SET uid = NULL"); }
}

// Today's month (the scheme cannot be back-dated): Challakere pays its partner a monthly profit share.
const now = new Date(Date.now() + 330 * 60_000);
const MONTH = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}-01`;
await as(ADMIN, () => q("SELECT public.admin_set_godown_commission_scheme('BR-CLK',$1,'net_profit',20,10)", [MONTH]));

// Sugar S1: the Zoho purchase rate today is 2,491.23, but the bags sold came from a bill batch that cost 2,527.50
// before GST (2,653.88 with GST, stored with GST).
await q("ALTER TABLE public.catalog_products DISABLE TRIGGER USER");
await q("INSERT INTO public.catalog_products (id, vendor_id, category, status, active, payload) VALUES ('S1','V1','Sugar','approved',true,$1)",
  [JSON.stringify({ id: "S1", name: "TEST Sugar S1", stock: 500, sold: 0, purchasePrice: 2491.23 })]);
await q("INSERT INTO public.catalog_products (id, vendor_id, category, status, active, payload) VALUES ('NB','V1','Oil','approved',true,$1)",
  [JSON.stringify({ id: "NB", name: "TEST No batch", stock: 5, sold: 0, purchasePrice: 100 })]);
await q("ALTER TABLE public.catalog_products ENABLE TRIGGER USER");
await q("ALTER TABLE public.batches DISABLE TRIGGER USER");
const BATCH = (await q(`INSERT INTO public.batches (batch_code, product_id, product_name, quantity, remaining_quantity, unit_cost, unit_cost_ex_gst, unit_cost_inc_gst, cost_basis, warehouse, branch_id, purchase_date, status)
  VALUES ('CLK-TEST-01','S1','TEST Sugar S1',100,98,2653.88,2527.50,2653.88,'inc_gst','Challakere Godown','BR-CLK',CURRENT_DATE,'Active') RETURNING id`))[0].id;
await q("ALTER TABLE public.batches ENABLE TRIGGER USER");

await q("ALTER TABLE public.orders DISABLE TRIGGER USER");
await q("ALTER TABLE public.orders ENABLE TRIGGER orders_partner_commission_status");
await q("ALTER TABLE public.order_items DISABLE TRIGGER USER");
await q("ALTER TABLE public.order_items ENABLE TRIGGER order_items_partner_commission");
await q("ALTER TABLE public.order_items ENABLE TRIGGER order_items_partner_commission_update");
async function order(no, status, lines) {
  const subtotal = lines.reduce((sum, line) => sum + line[2], 0);
  const id = (await q(`INSERT INTO public.orders (order_no, user_id, customer_name, customer_email, customer_phone, total, subtotal, gst_amount, shipping, paid_amount,
      payment_status, payment_method, order_status, branch_id, created_at, shipping_address, shipping_method, prices_include_gst, vendor_ids)
    VALUES ($1,$2,'TEST Customer','c@test.local','9000000009',$3,$4,0,0,0,'Pending','UPI',$5,'BR-CLK',now(),$6,'Pickup',true,ARRAY['V1']) RETURNING id`,
    [no, CUSTOMER, subtotal, subtotal, status, JSON.stringify({ line: "TEST", city: "TEST", state: "Karnataka", pin: "577522" })]))[0].id;
  const items = [];
  for (const [product, qty, lineTotal] of lines)
    items.push((await q(`INSERT INTO public.order_items (order_id, product_id, product_name, qty, unit_price, line_total, gst_rate, coupon_share, vendor_id, vendor)
      VALUES ($1,$2,$3,$4,$5,$6,5,0,'V1','House') RETURNING id`, [id, product, `Name of ${product}`, qty, (lineTotal * 1.05) / qty, lineTotal]))[0].id);
  return { id, items };
}
const sold = await order("TEST-CLK-1", "Payment Confirmed", [["S1", 2, 5040], ["NB", 1, 120]]);
await q("INSERT INTO public.order_item_batch_allocations (order_item_id, batch_id, reserved_quantity, released_quantity, unit_cost) VALUES ($1,$2,2,0,2653.88)", [sold.items[0], BATCH]);
await q("UPDATE public.orders SET order_status = 'Delivered', payment_status = 'Paid', paid_amount = total WHERE id = $1", [sold.id]);
await q("UPDATE public.partner_commissions SET earned_at = now() WHERE order_id = $1", [sold.id]);

// 1. The month's cost is the batch's cost before GST; the product with no batch keeps its purchase rate.
const rows = await q("SELECT * FROM private.net_month_rows('BR-CLK', $1::date) ORDER BY product_name", [MONTH]);
const s1 = rows.find((r) => r.product_name === "Name of S1");
const nb = rows.find((r) => r.product_name === "Name of NB");
assert.ok(s1 && nb, `both lines counted: ${JSON.stringify(rows)}`);
assert.equal(Number(s1.cost), 5055, "2 bags x 2,527.50 (batch, before GST), not 2 x 2,491.23");
assert.equal(Number(s1.sales), 5040);
assert.equal(s1.cost_known, true);
assert.equal(Number(nb.cost), 100, "no batch: the product's purchase rate");
const totals = (await q("SELECT * FROM private.net_month_totals('BR-CLK', $1::date, 10, 20)", [MONTH]))[0];
assert.equal(Number(totals.income), 5, "income = sales 5,160 - cost 5,155");

// 2. Checkouts never paid are not on the commissions list.
await order("TEST-CLK-2", "Payment Expired", [["S1", 1, 2520]]);
await order("TEST-CLK-3", "Awaiting Payment", [["S1", 1, 2520]]);
const listed = await as(ADMIN, () => q("SELECT order_no FROM public.partner_commission_lines($1::date)", [MONTH]));
const numbers = listed.map((r) => r.order_no);
assert.ok(numbers.includes("TEST-CLK-1"), `the paid order is listed: ${numbers}`);
assert.ok(!numbers.includes("TEST-CLK-2") && !numbers.includes("TEST-CLK-3"), `unpaid checkouts are not listed: ${numbers}`);
const mine = await as(C_USER, () => q("SELECT order_no FROM public.partner_commission_lines($1::date)", [MONTH]));
assert.deepEqual([...new Set(mine.map((r) => r.order_no))], ["TEST-CLK-1"], "the partner sees the same");

console.log("report accuracy migration OK");
