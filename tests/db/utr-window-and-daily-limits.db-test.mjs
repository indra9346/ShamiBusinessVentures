// Real-Postgres check of 20261207120000_utr_one_hour_and_daily_limits.sql (7 Dec 2026), on PGlite with every migration in
// the repo and small stand-ins for what Supabase provides. Touches nothing live. Run:
//
//   PGLITE_PATH=<folder with @electric-sql/pglite> node tests/db/utr-window-and-daily-limits.db-test.mjs
//
// It must end with "utr window and daily limits OK".
import { readFileSync, readdirSync } from "node:fs";
import { pathToFileURL, fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import assert from "node:assert/strict";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const pgliteHome = process.env.PGLITE_PATH;
if (!pgliteHome) throw new Error("Set PGLITE_PATH to a node_modules folder holding @electric-sql/pglite");
const { PGlite } = await import(pathToFileURL(join(pgliteHome, "@electric-sql/pglite/dist/index.js")).href);
const MIGRATION = "20261207120000_utr_one_hour_and_daily_limits.sql";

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
const ADMIN = uid("a1"), CUST = uid("c1"), CUST_B = uid("c2"), CUST_C = uid("c3"), P_CLK = uid("b1");
await q(`INSERT INTO auth.users (id, email) VALUES ('${ADMIN}','a@test.local'),('${CUST}','c@test.local'),('${CUST_B}','b@test.local'),('${CUST_C}','cc@test.local'),('${P_CLK}','p1@test.local') ON CONFLICT DO NOTHING`);
await q(`DELETE FROM public.user_roles WHERE user_id IN ('${ADMIN}','${CUST}','${CUST_B}','${CUST_C}')`);
await q(`INSERT INTO public.user_roles (user_id, role) VALUES ('${ADMIN}','admin'),('${CUST}','customer'),('${CUST_B}','customer'),('${CUST_C}','customer')`);
await q("INSERT INTO public.branches (id, code, name, active) VALUES ('BR-CLK','CLK','Challakere Godown',true) ON CONFLICT (id) DO UPDATE SET active = true");
await q(`INSERT INTO public.channel_partners (user_id, branch_id, name, email, phone) VALUES ('${P_CLK}','BR-CLK','Partner CLK','p1@test.local','9000000031')`);
await q("ALTER TABLE public.catalog_products DISABLE TRIGGER USER");
for (const [id, name] of [["P1", "TEST Sambar"], ["P2", "TEST Sugar"]]) {
  await q("INSERT INTO public.catalog_products (id, vendor_id, category, status, active, payload) VALUES ($1,'V1','Spices','approved',true,$2)", [id, JSON.stringify({ id, name, stock: 500 })]);
}
await q("ALTER TABLE public.catalog_products ENABLE TRIGGER USER");
// The quick-repeat cap (5 Dec) off, so only the new limits are seen here.
await q(`UPDATE public.settings SET value = '{"orders": 0, "minutes": 10}'::jsonb WHERE key = 'order_burst_limit'`);

const setUser = (user) => db.query("UPDATE auth.cur SET uid = $1", [user]);
async function as(user, role, fn) {
  await setUser(user);
  if (role) await db.exec("SET ROLE " + role);
  try { return await fn(); } finally { if (role) await db.exec("RESET ROLE"); await setUser(null); }
}
const refuses = async (fn, pattern, label) => {
  let message = "";
  try { await fn(); } catch (error) { message = error.message; }
  assert.match(message, pattern, `${label}: expected a refusal, got "${message}"`);
};
const ago = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();

// ------------------------------------------------------------------ 1. UTR: 1 hour after the order, customers and partners stop
await q("ALTER TABLE public.orders DISABLE TRIGGER USER");
await q("ALTER TABLE public.order_items DISABLE TRIGGER USER");
async function checkout(no, minutesAgo, extra = {}) {
  const row = { order_no: no, user_id: CUST, customer_name: "TEST Customer", total: 100, subtotal: 100, paid_amount: 0, payment_status: "Pending",
    payment_method: "UPI", order_status: "Payment Expired", payment_hold_outcome: "expired", branch_id: "BR-CLK", vendor_ids: ["V1"], created_at: ago(minutesAgo), updated_at: ago(minutesAgo - 10), ...extra };
  const cols = Object.keys(row);
  const id = (await q(`INSERT INTO public.orders (${cols.join(",")}) VALUES (${cols.map((_, i) => "$" + (i + 1)).join(",")}) RETURNING id`, Object.values(row)))[0].id;
  await q("INSERT INTO public.order_items (order_id, product_id, product_name, qty, unit_price, line_total, vendor_id) VALUES ($1,'P2','TEST Sugar',2,50,100,'V1')", [id]);
  return { id, no };
}
const RECENT = await checkout("TEST-RECENT", 30);
const OLD = await checkout("TEST-OLD", 120);
const OLD_PARTNER = await checkout("TEST-OLD-P", 90);
const OLD_ADMIN = await checkout("TEST-OLD-A", 180);
const OLD_NEFT = await checkout("TEST-OLD-NEFT", 75, { order_status: "Awaiting Payment", payment_hold_outcome: null, payment_method: "NEFT", payment_hold_until: new Date(Date.now() + 30 * 60_000).toISOString() });
await q("ALTER TABLE public.order_items ENABLE TRIGGER USER");
await q("ALTER TABLE public.orders ENABLE TRIGGER USER");
const send =(user, no, utr, method = null) => as(user, "authenticated", () => q("SELECT public.submit_utr_for_order($1,$2,$3) AS r", [no, utr, method]).then((rows) => rows[0].r));

// Within the hour: the late UTR is taken, as before.
assert.equal((await send(CUST, RECENT.no, "612345678901")).status, "submitted");
// After the hour: the customer and the channel partner are refused; our office (admin) can still add it.
await refuses(() => send(CUST, OLD.no, "612345678902"), /More than 1 hour has passed since TEST-OLD was placed, so it is cancelled/, "customer after 1 hour");
await refuses(() => send(P_CLK, OLD_PARTNER.no, "612345678903"), /More than 1 hour.*only our office can add the payment now/, "partner after 1 hour");
assert.equal((await send(ADMIN, OLD_ADMIN.no, "612345678904")).sent_by_role, "admin");
// A checkout whose payment time runs past the hour (NEFT given more time) is open until that time.
await as(CUST, null, () => q("INSERT INTO public.upi_payment_submissions (order_id, order_no, user_id, utr, amount, status, submitted_at) VALUES ($1,$2,$3,'NEFTUTR123456',100,'submitted',now())", [OLD_NEFT.id, OLD_NEFT.no, CUST]));
// A UTR sent in time can still be approved or rejected later (not a new UTR).
await q("UPDATE public.upi_payment_submissions SET submitted_at = $2 WHERE order_id = $1", [RECENT.id, ago(30)]);
await q("ALTER TABLE public.orders DISABLE TRIGGER USER");
await q("UPDATE public.orders SET created_at = $2 WHERE id = $1", [RECENT.id, ago(150)]);
await q("ALTER TABLE public.orders ENABLE TRIGGER USER");
await as(P_CLK, null, () => q("UPDATE public.upi_payment_submissions SET status = 'rejected', note = 'test' WHERE order_id = $1", [RECENT.id]));
// ... but sending it again after the hour is a new UTR: refused.
await refuses(() => as(CUST, null, () => q("UPDATE public.upi_payment_submissions SET status = 'submitted', utr = '612345678909' WHERE order_id = $1", [RECENT.id])), /More than 1 hour/, "resend after 1 hour");
// The server (no signed-in user) is not limited.
await q("UPDATE public.upi_payment_submissions SET status = 'submitted', utr = '612345678910' WHERE order_id = $1", [RECENT.id]);

// ------------------------------------------------------------------ 2. Daily limits
const setLimit = (user, product, maxOrders, maxQty, people = null, note = "") =>
  as(user, "authenticated", () => q("SELECT public.admin_set_daily_limit($1,$2,$3,$4,$5) AS id", [product, maxOrders, maxQty, people, note]).then((rows) => rows[0].id));
await refuses(() => setLimit(CUST, "P1", 2, null), /Only administrators/, "a customer sets a limit");
await refuses(() => setLimit(ADMIN, "P1", null, null), /orders a day, the units a day, or both/, "no limit given");
await refuses(() => setLimit(ADMIN, null, null, 5), /units-a-day limit is for one item/, "units for all items");
await refuses(() => setLimit(ADMIN, "NOPE", 2, null), /Item not found/, "unknown item");
await refuses(() => setLimit(ADMIN, "P1", 0, null), /Orders a day: 1 to 100/, "zero orders");

// Everybody: M Sambar at most 2 orders and 5 units a day. Set twice: the second replaces the first.
const everyone = await setLimit(ADMIN, "P1", 3, 9);
assert.equal(await setLimit(ADMIN, "P1", 2, 5), everyone, "one limit for everybody per item");
assert.equal((await q("SELECT count(*)::int AS n FROM public.daily_order_limits")).at(0).n, 1);
assert.equal((await q("SELECT product_name FROM public.daily_order_limits WHERE id = $1", [everyone]))[0].product_name, "TEST Sambar");

// Only the two new triggers on orders and lines: the rest of a checkout (totals, guard, stock) is tested elsewhere.
const isolate = async () => {
  await q('ALTER TABLE public.orders DISABLE TRIGGER USER'); await q('ALTER TABLE public.orders ENABLE TRIGGER orders_daily_limit');
  await q('ALTER TABLE public.order_items DISABLE TRIGGER USER'); await q('ALTER TABLE public.order_items ENABLE TRIGGER order_items_daily_limit');
};
await isolate();
// A checkout as the database makes one: the order row, then its lines (with the pay-first switch on).
let n = 0;
async function buy(user, lines, { status = "Awaiting Payment" } = {}) {
  n += 1;
  await db.exec("BEGIN");
  try {
    await setUser(user);
    await db.exec("SELECT set_config('app.pay_first', 'on', true)");
    const id = (await q("INSERT INTO public.orders (order_no, user_id, customer_name, total, subtotal, order_status, branch_id) VALUES ($1,$2,'TEST',100,100,$3,'BR-CLK') RETURNING id", [`TEST-D-${n}`, user, status]))[0].id;
    for (const [product, qty] of lines) {
      await q("INSERT INTO public.order_items (order_id, product_id, product_name, qty, unit_price, line_total, vendor_id) VALUES ($1,$2,$3,$4,50,50,'V1')", [id, product, product === "P1" ? "TEST Sambar" : "TEST Sugar", qty]);
    }
    await setUser(null);
    await db.exec("COMMIT");
    return id;
  } catch (error) {
    await db.exec("ROLLBACK");
    throw error;
  }
}
const first = await (buy(CUST, [["P1", 2]]));
await (buy(CUST, [["P1", 2], ["P2", 50]]));
await refuses(() => (buy(CUST, [["P1", 1]])), /You can order TEST Sambar at most twice a day, and you have ordered it twice today/, "third order of the day");
await refuses(() => (buy(CUST_B, [["P1", 6]])), /You can buy at most 5 of TEST Sambar a day\. You can add 5 more today/, "too many units at once");
await (buy(CUST_B, [["P1", 4]]));
await refuses(() => (buy(CUST_B, [["P1", 2]])), /You can add 1 more today/, "units left today");
// Two lines of the same item in one checkout are one order, and their units add up.
await refuses(() => (buy(CUST_C, [["P1", 3], ["P1", 3]])), /at most 5 of TEST Sambar/, "two lines of one item");
// A refused checkout leaves nothing behind.
assert.equal((await q("SELECT count(*)::int AS n FROM public.orders WHERE user_id = $1", [CUST_C])).at(0).n, 0);
// Sugar has no limit.
await (buy(CUST, [["P2", 500]]));
// A checkout not paid in time, or cancelled, does not count: the customer can order again.
await q("ALTER TABLE public.orders DISABLE TRIGGER USER");
await q("UPDATE public.orders SET order_status = 'Payment Expired' WHERE id = $1", [first]);
await isolate();
await (buy(CUST, [["P1", 1]]));
// Yesterday's orders do not count.
await q("ALTER TABLE public.orders DISABLE TRIGGER USER");
await q("UPDATE public.orders SET created_at = now() - interval '2 days' WHERE user_id = $1", [CUST_B]);
await isolate();
await (buy(CUST_B, [["P1", 5]]));

// Chosen customers: their own limit wins over the one for everybody (looser or stricter).
const vip = await setLimit(ADMIN, "P1", 10, 100, [CUST], "Bulk buyer");
await (buy(CUST, [["P1", 3]]));
await (buy(CUST, [["P1", 3]]));
// Moving a customer to a new own limit for the same item takes them off the old one; an empty old limit goes.
const strict = await setLimit(ADMIN, "P1", 1, null, [CUST]);
assert.equal((await q("SELECT count(*)::int AS n FROM public.daily_order_limits WHERE id = $1", [vip])).at(0).n, 0, "the emptied limit is gone");
await refuses(() => (buy(CUST, [["P1", 1]])), /at most once a day/, "the stricter own limit");

// All items: at most 1 order a day for customer C.
await setLimit(ADMIN, null, 1, null, [CUST_C]);
await (buy(CUST_C, [["P2", 1]]));
await refuses(() => (buy(CUST_C, [["P2", 1]])), /You can place 1 order a day, and you have placed 1 today/, "orders a day for all items");
// With partner points on, the next order of the same checkout (seconds apart) is let through.
await q(`UPDATE public.settings SET value = value || '{"marketplace_vendors": true}'::jsonb WHERE key = 'platform_features'`);
await (buy(CUST_C, [["P2", 1]]));
await q(`UPDATE public.settings SET value = value || '{"marketplace_vendors": false}'::jsonb WHERE key = 'platform_features'`);

// Admins placing an order and the server are never stopped.
await (buy(ADMIN, [["P1", 50]]));
await (buy(null, [["P1", 50]]));

// What the shopper sees.
const mine = await as(CUST, "authenticated", async () => (await q("SELECT public.my_daily_limits() AS r"))[0].r);
assert.deepEqual(mine.map((row) => [row.productId, row.maxOrders, row.maxQty === null ? null : Number(row.maxQty)]), [["P1", 1, null]], "their own limit, not everybody's");
assert.ok(mine[0].ordersToday >= 3);
const anyone = await as(null, "anon", async () => (await q("SELECT public.my_daily_limits() AS r"))[0].r);
assert.deepEqual(anyone.map((row) => [row.productId, row.maxOrders, Number(row.maxQty), row.ordersToday]), [["P1", 2, 5, 0]], "signed out: the limits for everybody");
// Customers cannot read the limits or who has one.
await refuses(() => as(CUST, "authenticated", () => q("SELECT count(*) FROM public.daily_order_limit_customers").then((rows) => { if (Number(rows[0].count) > 0) throw new Error("read"); throw new Error("permission denied (no rows)"); })), /permission denied|no rows/, "customers read the list");
assert.equal((await as(CUST, "authenticated", () => q("SELECT * FROM public.daily_order_limits"))).length, 0, "RLS hides the limits");

// Removing: some chosen customers, then the limit; a log line each time.
await as(ADMIN, "authenticated", () => q("SELECT public.admin_remove_daily_limit($1, $2)", [strict, [CUST]]));
assert.equal((await q("SELECT count(*)::int AS n FROM public.daily_order_limits WHERE id = $1", [strict])).at(0).n, 0);
await as(ADMIN, "authenticated", () => q("SELECT public.admin_remove_daily_limit($1)", [everyone]));
await (buy(CUST, [["P1", 20]]));
const log = await q("SELECT reason FROM public.order_control_log WHERE action = 'daily_limit' ORDER BY id");
assert.ok(log.some((row) => /^Set: 2 orders and 5 units a day for TEST Sambar, all customers$/.test(row.reason)), JSON.stringify(log));
assert.ok(log.some((row) => /^Removed: TEST Sambar, all customers$/.test(row.reason)));
await refuses(() => as(CUST, "authenticated", () => q("SELECT public.admin_remove_daily_limit(1)")), /Only administrators/, "a customer removes a limit");

console.log("utr window and daily limits OK");
