// Real-Postgres check of 20261205120000_price_alerts_and_order_controls.sql (5 Dec 2026), on PGlite with every
// migration in the repo and small stand-ins for what Supabase provides. Touches nothing live. Run:
//
//   PGLITE_PATH=<folder with @electric-sql/pglite> node tests/db/price-alerts-order-controls.db-test.mjs
//
// It must end with "price alerts and order controls OK".
import { readFileSync, readdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { pathToFileURL, fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import assert from "node:assert/strict";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const pgliteHome = process.env.PGLITE_PATH;
if (!pgliteHome) throw new Error("Set PGLITE_PATH to a node_modules folder holding @electric-sql/pglite");
const { PGlite } = await import(pathToFileURL(join(pgliteHome, "@electric-sql/pglite/dist/index.js")).href);
const MIGRATION = "20261205120000_price_alerts_and_order_controls.sql";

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
// Later migrations (7 Dec 2026: 20261207120000) build on this one; it must still be there and apply cleanly.
assert.ok(files.includes(MIGRATION), "the migration is in the repo");
for (const file of files) await db.exec(readFileSync(join(dir, file), "utf8"));
await db.exec(readFileSync(join(dir, MIGRATION), "utf8")); // safe to apply again
// 29 Dec 2026: the later file replaces set_my_price_alerts (a name may be given), so it follows whenever the older one is applied again.
await db.exec(readFileSync(join(dir, "20261229120000_app_installs_and_my_price_alerts.sql"), "utf8"));

const q = async (text, params) => (await db.query(text, params)).rows;
const one = async (text, params) => (await q(text, params))[0];
const setUser = (uid) => db.query("UPDATE auth.cur SET uid = $1", [uid]);
/** Runs fn as a signed-in user (authenticated role, RLS applies), or signed out (anon) for null. */
async function as(user, fn) {
  await setUser(user);
  await db.exec("SET ROLE " + (user ? "authenticated" : "anon"));
  try { return await fn(); } finally { await db.exec("RESET ROLE"); await setUser(null); }
}
const refuses = async (fn, pattern, label) => {
  let message = "";
  try { await fn(); } catch (error) { message = error.message; }
  assert.match(message, pattern, `${label}: expected a refusal, got "${message}"`);
};

const ADMIN = randomUUID();
await q("INSERT INTO auth.users (id, email) VALUES ($1, 'admin@test.in')", [ADMIN]);
await q("INSERT INTO public.user_roles (user_id, role) VALUES ($1, 'admin') ON CONFLICT DO NOTHING", [ADMIN]);
await q("INSERT INTO public.profiles (id, full_name, email) VALUES ($1, 'Head Office Admin', 'admin@test.in') ON CONFLICT (id) DO UPDATE SET full_name = EXCLUDED.full_name", [ADMIN]);
await db.exec(`UPDATE public.settings SET value = jsonb_set(COALESCE(value, '{}'::jsonb), '{branch_routing}', 'false') WHERE key = 'platform_features'`);
await q(`INSERT INTO public.settings (key, value, is_public) VALUES ('upi_direct', '{"enabled":true,"vpa":"shop@upi","payeeName":"Shop","payWindowMinutes":10}', true) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`);
await q(`INSERT INTO public.settings (key, value, is_public) VALUES ('company', '{"name":"Sample Co","phone":"9000000999"}', true) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`);
await db.exec(`ALTER ROLE service_role BYPASSRLS; GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;`);
await q("INSERT INTO public.branches (id, code, name, active, zoho_pricebook_id) VALUES ('BR-CLK','CLK','Challakere Godown',true,''),('BR-HBL','HBL','Hubli Godown',true,'PB-1') ON CONFLICT (id) DO UPDATE SET active = EXCLUDED.active, name = EXCLUDED.name, zoho_pricebook_id = EXCLUDED.zoho_pricebook_id");
const PRODUCT = (id, name, price) => ({ id, name, price, stock: 100000, sold: 0, active: true, status: "approved", gst: 0, sku: `SKU-${id}`, category: "Rice", vendor: "Shami", vendorId: "VENDOR-001", weight: "25 kg", maxPurchaseQuantity: 5000 });
await q(`INSERT INTO public.catalog_products (id, vendor_id, category, payload, status, active) VALUES ('PA', 'VENDOR-001', 'Rice', $1::jsonb, 'approved', true)`, [JSON.stringify(PRODUCT("PA", "Sample Rice 25 kg", 1450))]);
await q(`INSERT INTO public.catalog_products (id, vendor_id, category, payload, status, active) VALUES ('PH', 'VENDOR-001', 'Rice', $1::jsonb, 'pending', false)`, [JSON.stringify(PRODUCT("PH", "Hidden Rice", 900))]);

// ---------------------------------------------------------------- 1. price changes are written down by the database
/** A price saved with this user signed in (as the database owner, so table rights don't matter here). */
const setCatalogPrice = async (id, price, user = null) => {
  await setUser(user);
  try { await q("UPDATE public.catalog_products SET payload = jsonb_set(payload, '{price}', to_jsonb($2::numeric)) WHERE id = $1", [id, price]); } finally { await setUser(null); }
};
const changes = () => q("SELECT id, product_id, product_name, branch_id, old_price::float AS old, new_price::float AS new, source, changed_by_name, status FROM public.price_changes ORDER BY id");

// The Zoho sync (the server: nobody signed in) lowers a price.
await db.exec("SET ROLE service_role"); await q("UPDATE public.catalog_products SET payload = jsonb_set(payload, '{price}', '1400') WHERE id = 'PA'"); await db.exec("RESET ROLE");
let list = await changes();
assert.equal(list.length, 1);
assert.deepEqual({ ...list[0], id: 0 }, { id: 0, product_id: "PA", product_name: "Sample Rice 25 kg", branch_id: null, old: 1450, new: 1400, source: "zoho", changed_by_name: "Zoho sync", status: "new" });

// A typo fixed within 30 minutes is one change; set back to where it was, it is no change at all.
await setUser(ADMIN); await q("UPDATE public.catalog_products SET payload = jsonb_set(payload, '{price}', '1390') WHERE id = 'PA'"); await setUser(null);
list = await changes();
assert.equal(list.length, 1, "folded into the last unshared change");
assert.equal(list[0].old, 1450); assert.equal(list[0].new, 1390); assert.equal(list[0].source, "admin"); assert.equal(list[0].changed_by_name, "Head Office Admin");
await setUser(ADMIN); await q("UPDATE public.catalog_products SET payload = jsonb_set(payload, '{price}', '1450') WHERE id = 'PA'"); await setUser(null);
assert.equal((await changes()).length, 0, "back to the old price: nothing to tell anyone");

// Other edits of the product, a hidden product, nonsense prices: nothing written.
await q("UPDATE public.catalog_products SET payload = jsonb_set(payload, '{name}', '\"Sample Rice 25 kg Bag\"') WHERE id = 'PA'");
await q("UPDATE public.catalog_products SET payload = jsonb_set(payload, '{price}', '800') WHERE id = 'PH'");
await q("UPDATE public.catalog_products SET payload = jsonb_set(payload, '{price}', '\"abc\"') WHERE id = 'PA'");
await q("UPDATE public.catalog_products SET payload = jsonb_set(payload, '{price}', '1450') WHERE id = 'PA'");
assert.equal((await changes()).length, 0);

// A godown's own price (Zoho price list): written with its godown; listing a product is not a price change.
await q("INSERT INTO public.branch_prices (branch_id, product_id, price, listed, pending) VALUES ('BR-HBL','PA',1500,true,false)");
assert.equal((await changes()).length, 0, "a new listing is not a change");
await db.exec("SET ROLE service_role");
await q(`SELECT public.apply_zoho_branch_prices('BR-HBL', 'Hubli list', '{"PA": 1480}'::jsonb, now() + interval '1 minute')`);
await db.exec("RESET ROLE");
list = await changes();
assert.equal(list.length, 1);
assert.equal(list[0].branch_id, "BR-HBL"); assert.equal(list[0].old, 1500); assert.equal(list[0].new, 1480); assert.equal(list[0].product_name, "Sample Rice 25 kg Bag");
await q("UPDATE public.branch_prices SET listed = false WHERE branch_id = 'BR-HBL' AND product_id = 'PA'");
await q("UPDATE public.branch_prices SET price = 1000 WHERE branch_id = 'BR-HBL' AND product_id = 'PA'");
assert.equal((await changes()).length, 1, "not listed: no price to tell");
await q("UPDATE public.branch_prices SET listed = true, price = 1480 WHERE branch_id = 'BR-HBL' AND product_id = 'PA'");

// A broken recorder never stops the price from saving.
await db.exec("ALTER TABLE public.price_changes RENAME TO price_changes_moved");
await setCatalogPrice("PA", 1440);
assert.equal(Number((await one("SELECT payload->>'price' AS p FROM public.catalog_products WHERE id = 'PA'")).p), 1440, "price saved");
await db.exec("ALTER TABLE public.price_changes_moved RENAME TO price_changes");
await setCatalogPrice("PA", 1450);

// Who reads it: admins only.
await refuses(() => as(null, () => q("SELECT public.my_price_alerts()")), /permission denied/, "visitors read their price messages");
await refuses(() => as(null, () => q("SELECT * FROM public.price_changes")), /permission denied/, "visitors read price changes");
const CUSTOMER = randomUUID();
await q("INSERT INTO auth.users (id, email) VALUES ($1, 'buyer@test.in')", [CUSTOMER]);
await q("INSERT INTO public.user_roles (user_id, role) VALUES ($1, 'customer') ON CONFLICT DO NOTHING", [CUSTOMER]);
await q("INSERT INTO public.profiles (id, full_name, email, phone) VALUES ($1, 'Ravi Kumar', 'buyer@test.in', '9876500001') ON CONFLICT (id) DO UPDATE SET full_name = EXCLUDED.full_name, phone = EXCLUDED.phone", [CUSTOMER]);
assert.equal((await as(CUSTOMER, () => q("SELECT * FROM public.price_changes"))).length, 0, "a customer sees no changes");
assert.ok((await as(ADMIN, () => q("SELECT * FROM public.price_changes"))).length >= 1, "an admin sees them");
await refuses(() => as(CUSTOMER, () => q("INSERT INTO public.price_changes (product_id, old_price, new_price) VALUES ('PA', 1, 2)")), /permission denied/, "a customer writes a change");

// ---------------------------------------------------------------- subscribers
const subscribe = (user, name, phone, branch, consent) => as(user, () => one("SELECT public.price_alerts_subscribe($1, $2, $3, $4) AS r", [name, phone, branch, consent])).then((row) => row.r);
await refuses(() => subscribe(null, "Asha", "12345", null, true), /valid 10-digit/, "bad number");
await refuses(() => subscribe(null, "Asha", "9876500002", null, false), /Tick the box/, "no consent");
assert.equal(await subscribe(null, "Asha  Devi", "+91 98765 00002", "BR-CLK", true), "subscribed");
assert.equal(await subscribe(null, "Asha", "09876500002", "BR-CLK", true), "already_subscribed");
let sub = await one("SELECT * FROM public.price_alert_subscribers WHERE phone = '9876500002'");
assert.equal(sub.name, "Asha Devi"); assert.equal(sub.branch_id, "BR-CLK"); assert.equal(sub.source, "website"); assert.ok(sub.consent_at);
await refuses(() => as(null, () => q("SELECT * FROM public.price_alert_subscribers")), /permission denied/, "visitors read subscribers");
assert.equal((await as(CUSTOMER, () => q("SELECT * FROM public.price_alert_subscribers"))).length, 0, "customers read no subscribers");

// The customer turns it on and off in their account; a number of another account is refused.
let mine = (await as(CUSTOMER, () => one("SELECT public.set_my_price_alerts(true, '9876500001', 'BR-CLK') AS r"))).r;
assert.equal(mine.subscribed, true); assert.equal(mine.phone, "9876500001");
mine = (await as(CUSTOMER, () => one("SELECT public.set_my_price_alerts(false) AS r"))).r;
assert.equal(mine.subscribed, false);
sub = await one("SELECT * FROM public.price_alert_subscribers WHERE phone = '9876500001'");
assert.equal(sub.active, false); assert.equal(sub.stopped_by_name, "Customer");
await refuses(() => subscribe(null, "Someone", "9876500001", null, true), /asked us to stop/, "a stranger restarts a stopped number");
assert.equal((await as(CUSTOMER, () => one("SELECT public.set_my_price_alerts(true, '9876500001', NULL) AS r"))).r.subscribed, true, "the account itself restarts it");
const OTHER = randomUUID();
await q("INSERT INTO auth.users (id, email) VALUES ($1, 'other@test.in')", [OTHER]);
await refuses(() => as(OTHER, () => q("SELECT public.set_my_price_alerts(true, '9876500001', NULL)")), /another account/, "another account's number");

// Admin adds one (said yes on the phone), stops one (replied STOP).
await refuses(() => as(CUSTOMER, () => q("SELECT public.admin_add_price_alert_subscriber('X Y', '9876500003', NULL, 'said yes')")), /Only administrators/, "customer adds");
await refuses(() => as(ADMIN, () => q("SELECT public.admin_add_price_alert_subscriber('Mohan', '9876500003', NULL, '')")), /how the customer agreed/, "no consent note");
const added = (await as(ADMIN, () => one("SELECT public.admin_add_price_alert_subscriber('Mohan Traders', '9876500003', 'BR-HBL', 'Said yes on the phone') AS r"))).r;
sub = await one("SELECT * FROM public.price_alert_subscribers WHERE id = $1", [added]);
assert.equal(sub.source, "admin"); assert.match(sub.consent_note, /Said yes on the phone \(Head Office Admin\)/);
assert.equal((await as(ADMIN, () => one("SELECT public.admin_set_price_alert_subscriber($1, false, 'Replied STOP') AS r", [added]))).r, true);
sub = await one("SELECT * FROM public.price_alert_subscribers WHERE id = $1", [added]);
assert.equal(sub.active, false); assert.equal(sub.stop_reason, "Replied STOP"); assert.equal(sub.stopped_by_name, "Head Office Admin");

// Sharing by hand is written down and marks the changes shared; skipping and reopening.
await setCatalogPrice("PA", 1420, ADMIN);
const [change] = (await changes()).filter((c) => c.status === "new" && c.branch_id === null);
assert.ok(change, "a new change to share");
await refuses(() => as(CUSTOMER, () => q("SELECT public.admin_log_price_alert_share($1::bigint[], 'group', '', '', 'x')", [[change.id]])), /Only administrators/, "customer logs");
await refuses(() => as(ADMIN, () => q("SELECT public.admin_log_price_alert_share('{}'::bigint[], 'group', '', '', 'x')")), /Choose the price changes/, "nothing chosen");
await as(ADMIN, () => q("SELECT public.admin_log_price_alert_share($1::bigint[], 'customer', 'Asha Devi', '9876500002', 'Grain Bazar price update', NULL)", [[change.id]]));
const logged = await one("SELECT * FROM public.price_alert_messages ORDER BY id DESC LIMIT 1");
assert.equal(logged.channel, "whatsapp_link"); assert.equal(logged.status, "opened"); assert.equal(logged.sent_by_name, "Head Office Admin"); assert.deepEqual(logged.change_ids.map(Number), [Number(change.id)]);
assert.equal((await one("SELECT status FROM public.price_changes WHERE id = $1", [change.id])).status, "shared");
// Shared already: a new edit within 30 minutes is a new change (the customer was told the old one).
await setCatalogPrice("PA", 1410, ADMIN);
const after = (await changes()).filter((c) => c.status === "new" && c.branch_id === null);
assert.equal(after.length, 1); assert.equal(after[0].old, 1420); assert.equal(after[0].new, 1410);
assert.equal((await as(ADMIN, () => one("SELECT public.admin_set_price_change_status($1::bigint[], 'skipped') AS r", [[after[0].id]]))).r, 1);
assert.equal((await one("SELECT status, handled_by_name FROM public.price_changes WHERE id = $1", [after[0].id])).handled_by_name, "Head Office Admin");
await refuses(() => as(ADMIN, () => q("SELECT public.admin_set_price_change_status($1::bigint[], 'gone')", [[after[0].id]])), /Unknown status/, "bad status");
assert.equal((await one("SELECT value FROM public.settings WHERE key = 'price_alerts'")).value.auto, false, "automatic sending starts off");

// ---------------------------------------------------------------- 2. who may order
const buyerAddress = async (user) => (await one(`INSERT INTO public.addresses (user_id, name, phone, line, city, state, pin) VALUES ($1, 'Sample Person', '9000000001', '1 Sample Road', 'Challakere', 'Karnataka', '577522') RETURNING id`, [user])).id;
const address = await buyerAddress(CUSTOMER);
/** A UPI checkout through the real function, as the customer. */
const checkout = async (user = CUSTOMER, addr = address) => {
  await setUser(user);
  try {
    return (await one(`SELECT public.start_paid_checkout($1, $2, 'Ravi Kumar', 'buyer@test.in', '9000000001', NULL, $3::jsonb, 'Pickup', 'UPI', $4::jsonb, NULL) AS r`, [
      `T${randomUUID().slice(0, 8)}`, user, JSON.stringify({ id: addr, pin: "577522", name: "Sample Person", phone: "9000000001", line: "1 Sample Road", city: "Challakere", state: "Karnataka" }),
      JSON.stringify([{ product_id: "PA", qty: 1 }]),
    ])).r;
  } finally { await setUser(null); }
};
const permission = (user) => as(user, () => one("SELECT public.order_permission() AS r")).then((row) => row.r);

assert.ok((await checkout()).order_no, "allowed before any restriction");
assert.equal((await permission(CUSTOMER)).allowed, true);
assert.equal((await permission(null)).allowed, true);

// Restrict one customer, with a reason and an end date; the customer sees a general message, never the reason.
await refuses(() => as(CUSTOMER, () => q("SELECT public.admin_restrict_ordering($1::uuid[], 'unpaid dues', NULL)", [[CUSTOMER]])), /Only administrators/, "customer restricts");
await refuses(() => as(ADMIN, () => q("SELECT public.admin_restrict_ordering($1::uuid[], 'x', NULL)", [[CUSTOMER]])), /reason/, "no reason");
await refuses(() => as(ADMIN, () => q("SELECT public.admin_restrict_ordering($1::uuid[], 'unpaid dues', now() - interval '1 day')", [[CUSTOMER]])), /future/, "end date passed");
assert.equal((await as(ADMIN, () => one("SELECT public.admin_restrict_ordering($1::uuid[], 'Unpaid dues of last month', '2099-01-15T06:30:00Z') AS r", [[CUSTOMER, ADMIN]]))).r, 1, "admins are never restricted");
let p = await permission(CUSTOMER);
assert.equal(p.allowed, false); assert.equal(p.paused, false);
assert.match(p.message, /Ordering is on hold for your account until 15 Jan 2099\. You can still look around\. Please call Grain Bazar on 9000000999/);
assert.doesNotMatch(p.message, /Unpaid dues/);
await refuses(() => checkout(), /Ordering is on hold for your account/, "restricted customer's checkout");
// The customer can still browse and read their own things; an admin can still place an order for them.
assert.ok((await as(CUSTOMER, () => q("SELECT id FROM public.addresses WHERE user_id = $1", [CUSTOMER]))).length >= 1);
assert.equal((await as(CUSTOMER, () => q("SELECT * FROM public.customer_order_blocks"))).length, 0, "the reason is for admins only");
assert.equal((await as(ADMIN, () => q("SELECT * FROM public.customer_order_blocks"))).length, 1);
await setUser(ADMIN);
const byAdmin = (await one(`SELECT public.place_marketplace_order($1, $2, 'Ravi Kumar', 'buyer@test.in', '9000000001', NULL, $3::jsonb, 'Pickup', 'Cash', $4::jsonb) AS r`, [
  `A${randomUUID().slice(0, 8)}`, CUSTOMER, JSON.stringify({ id: address, pin: "577522", name: "Sample Person", phone: "9000000001", line: "1 Sample Road", city: "Challakere", state: "Karnataka" }),
  JSON.stringify([{ product_id: "PA", qty: 1 }]),
]).catch((error) => ({ r: { error: error.message } }))).r;
await setUser(null);
assert.ok(byAdmin?.order_no, `an admin places an order for the restricted customer (${byAdmin?.error ?? ""})`);

// Others still order; the end date passing ends the restriction by itself.
const SECOND = randomUUID();
await q("INSERT INTO auth.users (id, email) VALUES ($1, 'second@test.in')", [SECOND]);
await q("INSERT INTO public.user_roles (user_id, role) VALUES ($1, 'customer') ON CONFLICT DO NOTHING", [SECOND]);
await q("INSERT INTO public.profiles (id, full_name, email) VALUES ($1, 'Second Buyer', 'second@test.in') ON CONFLICT (id) DO UPDATE SET full_name = EXCLUDED.full_name", [SECOND]);
const secondAddress = await buyerAddress(SECOND);
assert.ok((await checkout(SECOND, secondAddress)).order_no, "another customer still orders");
await q("UPDATE public.customer_order_blocks SET until = now() - interval '1 minute' WHERE user_id = $1", [CUSTOMER]);
assert.equal((await permission(CUSTOMER)).allowed, true, "ended by its date");
assert.ok((await checkout()).order_no);

// Many at once, then allow them all at once; every step is in the log with who and when.
assert.equal((await as(ADMIN, () => one("SELECT public.admin_restrict_ordering($1::uuid[], 'Stock count day', NULL) AS r", [[CUSTOMER, SECOND]]))).r, 2);
await refuses(() => checkout(SECOND, secondAddress), /on hold/, "second restricted");
assert.match((await permission(SECOND)).message, /^Ordering is on hold for your account\. /, "no end date shown when there is none");
assert.equal((await as(ADMIN, () => one("SELECT public.admin_allow_ordering($1::uuid[], 'Count done') AS r", [[CUSTOMER, SECOND]]))).r, 2);
assert.ok((await checkout(SECOND, secondAddress)).order_no, "allowed again");
const log = await as(ADMIN, () => q("SELECT action, customer_name, reason, by_name FROM public.order_control_log ORDER BY id"));
assert.deepEqual(log.map((row) => `${row.action}:${row.customer_name}:${row.by_name}`), [
  "restricted:Ravi Kumar:Head Office Admin",
  "restricted:Ravi Kumar:Head Office Admin",
  "restricted:Second Buyer:Head Office Admin",
  "allowed:Ravi Kumar:Head Office Admin",
  "allowed:Second Buyer:Head Office Admin",
]);
assert.equal(log[0].reason, "Unpaid dues of last month"); assert.equal(log.at(-1).reason, "Count done");
assert.equal((await as(CUSTOMER, () => q("SELECT * FROM public.order_control_log"))).length, 0, "customers read no log");

// The whole store paused: nobody but admins and the server places an order; everyone sees the message.
await refuses(() => as(CUSTOMER, () => q("SELECT public.admin_set_order_pause(true, 'x')")), /Only administrators/, "customer pauses");
const paused = (await as(ADMIN, () => one("SELECT public.admin_set_order_pause(true, 'Back on Monday after the stock count.') AS r"))).r;
assert.equal(paused.paused, true); assert.equal(paused.byName, "Head Office Admin");
assert.equal((await as(null, () => one("SELECT value FROM public.settings WHERE key = 'order_pause'"))).value.paused, true, "visitors can read the pause");
p = await permission(null);
assert.equal(p.allowed, false); assert.equal(p.paused, true);
assert.equal(p.message, "New orders are paused for now. Back on Monday after the stock count. You can still look around.");
await refuses(() => checkout(SECOND, secondAddress), /New orders are paused for now/, "checkout while paused");
assert.equal((await permission(ADMIN)).allowed, true, "admins may still order");
await as(ADMIN, () => q("SELECT public.admin_set_order_pause(false, 'ignored when resuming')"));
assert.equal((await permission(SECOND)).allowed, true);
assert.ok((await checkout(SECOND, secondAddress)).order_no, "resumed");
const storeLog = await as(ADMIN, () => q("SELECT action, reason, user_id FROM public.order_control_log WHERE user_id IS NULL ORDER BY id"));
assert.deepEqual(storeLog.map((row) => row.action), ["paused", "resumed"]);
assert.equal(storeLog[0].reason, "Back on Monday after the stock count.");

// ---------------------------------------------------------------- 3. too many orders in a few minutes
// Owner, 5 Dec 2026: "one guy placed 6 orders in 3 mins". Ships at 3 checkouts in 10 minutes, for admins only.
const shipped = (await one("SELECT value FROM public.settings WHERE key = 'order_burst_limit'")).value;
assert.equal(shipped.orders, 3); assert.equal(shipped.minutes, 10);
assert.equal((await as(null, () => q("SELECT * FROM public.settings WHERE key = 'order_burst_limit'"))).length, 0, "visitors do not see the limit");
assert.equal((await as(CUSTOMER, () => q("SELECT * FROM public.settings WHERE key = 'order_burst_limit'"))).length, 0, "customers do not see the limit");
await refuses(() => as(CUSTOMER, () => q("SELECT public.admin_set_order_burst_limit(2, 10)")), /Only administrators/, "customer sets the limit");
await refuses(() => as(ADMIN, () => q("SELECT public.admin_set_order_burst_limit(21, 10)")), /0 \(off\) to 20/, "limit too high");
await refuses(() => as(ADMIN, () => q("SELECT public.admin_set_order_burst_limit(2, 0)")), /1 to 120/, "no minutes");
assert.equal((await as(ADMIN, () => one("SELECT public.admin_set_order_burst_limit(2, 10) AS r"))).r.byName, "Head Office Admin");

const QUICK = randomUUID();
await q("INSERT INTO auth.users (id, email) VALUES ($1, 'quick@test.in')", [QUICK]);
await q("INSERT INTO public.user_roles (user_id, role) VALUES ($1, 'customer') ON CONFLICT DO NOTHING", [QUICK]);
await q("INSERT INTO public.profiles (id, full_name, email) VALUES ($1, 'Quick Buyer', 'quick@test.in') ON CONFLICT (id) DO UPDATE SET full_name = EXCLUDED.full_name", [QUICK]);
const quickAddress = await buyerAddress(QUICK);
const quick = () => checkout(QUICK, quickAddress);
/** Partner points on or off (one checkout makes one order per point when on). */
const setSplit = (on) => q(`INSERT INTO public.settings (key, value, is_public) VALUES ('platform_features', jsonb_build_object('marketplace_vendors', $1::boolean), true)
  ON CONFLICT (key) DO UPDATE SET value = jsonb_set(COALESCE(public.settings.value, '{}'::jsonb), '{marketplace_vendors}', to_jsonb($1::boolean))`, [on]);
/**
 * Moves a customer's orders back in time, and ends their unpaid holds (checkout's own rule allows 3 waiting at once;
 * this part is about time). The orders guard would refuse these edits, so triggers wait for them.
 */
const age = async (seconds, user = QUICK) => {
  await db.exec("SET session_replication_role = replica");
  try {
    await q("UPDATE public.orders SET created_at = created_at - make_interval(secs => $2) WHERE user_id = $1", [user, seconds]);
    await q("UPDATE public.orders SET order_status = 'Payment Expired' WHERE user_id = $1 AND order_status = 'Awaiting Payment'", [user]);
  } finally { await db.exec("SET session_replication_role = DEFAULT"); }
};
const BUSY = /Too many orders in a few minutes\. Please try again after \d{1,2}:\d{2} (am|pm)\. To pay for an order already placed, open My Orders\. For help, call Grain Bazar on 9000000999\./;

// One order per checkout (partner points off): the third checkout within 10 minutes waits.
await setSplit(false);
assert.ok((await quick()).order_no, "first");
assert.ok((await quick()).order_no, "second");
await age(0);
await refuses(quick, BUSY, "third within 10 minutes (paid or not)");
p = await permission(QUICK);
assert.equal(p.allowed, false); assert.equal(p.busy, true); assert.equal(p.paused, false); assert.match(p.message, BUSY);
assert.equal((await permission(SECOND)).busy, true, "the second buyer's three orders above count for them too");
await age(660, SECOND);
assert.equal((await permission(SECOND)).allowed, true, "counted per customer: others are not held up");
assert.equal((await permission(ADMIN)).busy, false);
await age(601);
assert.equal((await permission(QUICK)).allowed, true, "opens again by itself");
assert.ok((await quick()).order_no, "after the window");

// Partner points on: orders seconds apart are one checkout, and the next point of a checkout under way goes through.
await setSplit(true);
await age(700);
assert.ok((await quick()).order_no, "checkout A, first point");
assert.ok((await quick()).order_no, "checkout A, second point");
await age(300);
assert.ok((await quick()).order_no, "checkout B (A was 5 minutes ago)");
assert.ok((await quick()).order_no, "checkout B, second point");
assert.equal((await permission(QUICK)).busy, true, "two checkouts in 10 minutes: a third waits");
await age(30);
await refuses(quick, BUSY, "a third checkout");
// Never more than 4 orders per allowed checkout, even one after another seconds apart.
await as(ADMIN, () => q("SELECT public.admin_set_order_burst_limit(1, 10)"));
await age(700);
for (let i = 1; i <= 4; i += 1) { assert.ok((await quick()).order_no, `order ${i} of one checkout`); await age(0); }
await refuses(quick, BUSY, "a fifth order seconds later");
// Switched off: nothing held up. Every change is in the log.
await as(ADMIN, () => q("SELECT public.admin_set_order_burst_limit(0, 10)"));
assert.equal((await permission(QUICK)).allowed, true, "off");
assert.ok((await quick()).order_no, "off: orders again at once");
const limits = await as(ADMIN, () => q("SELECT reason, by_name FROM public.order_control_log WHERE action = 'limit' ORDER BY id"));
assert.deepEqual(limits.map((row) => row.reason), ["2 per 10 min", "1 per 10 min", "Off"]);
assert.equal(limits[0].by_name, "Head Office Admin");
await as(ADMIN, () => q("SELECT public.admin_set_order_burst_limit(3, 10)"));
await setSplit(false);

// Direct writes to the controls are refused to everyone but the server.
await refuses(() => as(CUSTOMER, () => q("DELETE FROM public.customer_order_blocks")), /permission denied/, "customer deletes a block");
await refuses(() => as(ADMIN, () => q("INSERT INTO public.order_control_log (action) VALUES ('paused')")), /permission denied/, "admin writes the log by hand");

console.log("price alerts and order controls OK");
