// Real-Postgres check (PGlite, nothing live) of 20261221190000_join_bill_lines.sql and 20261221193000_utr_correction_limit.sql:
//   PGLITE_PATH=<folder with @electric-sql/pglite> node tests/db/join-bill-lines.db-test.mjs
// It must end with "join bill lines OK".
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { pathToFileURL, fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import assert from "node:assert/strict";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const pgliteHome = process.env.PGLITE_PATH;
if (!pgliteHome) throw new Error("Set PGLITE_PATH to a node_modules folder holding @electric-sql/pglite");
const { PGlite } = await import(pathToFileURL(join(pgliteHome, "@electric-sql/pglite/dist/index.js")).href);
const MIGRATIONS = ["20261221190000_join_bill_lines.sql", "20261221193000_utr_correction_limit.sql"];

const db = new PGlite();
await db.exec(`
  CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE ROLE supabase_auth_admin; CREATE ROLE postgres_stub;
  CREATE SCHEMA auth; CREATE SCHEMA storage; CREATE SCHEMA extensions;
  GRANT USAGE ON SCHEMA public, auth, storage TO anon, authenticated, service_role;
  -- What Supabase does for every new table: the migration has to take it back itself.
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
for (const m of MIGRATIONS) assert.ok(files.includes(m));
for (const file of files) await db.exec(readFileSync(join(dir, file), "utf8"));

for (const m of MIGRATIONS) await db.exec(readFileSync(join(dir, m), "utf8")); // safe to run twice
const q = async (text, params) => (await db.query(text, params)).rows;
const uid = (n) => `00000000-0000-4000-8000-0000000000${n}`;
const ADMIN = uid("a1"), CUSTOMER = uid("c1"), OTHER = uid("c2");
await q(`INSERT INTO auth.users (id, email) VALUES ('${ADMIN}','a@test.local'),('${CUSTOMER}','c@test.local'),('${OTHER}','d@test.local') ON CONFLICT DO NOTHING`);
await q(`DELETE FROM public.user_roles WHERE user_id IN ('${ADMIN}','${CUSTOMER}','${OTHER}')`);
await q(`INSERT INTO public.user_roles (user_id, role) VALUES ('${ADMIN}','admin'),('${CUSTOMER}','customer'),('${OTHER}','customer')`);
await q(`INSERT INTO public.branches (id, code, name, active, zoho_location_id) VALUES ('BR-CLK','CLK','Challakere Godown',true,'LOC-CLK') ON CONFLICT (id) DO UPDATE SET active = true, zoho_location_id = 'LOC-CLK'`);
await q("ALTER TABLE public.catalog_products DISABLE TRIGGER USER");
await q(`INSERT INTO public.catalog_products (id, vendor_id, category, status, active, payload) VALUES ('S1','V1','Sugar','approved',true,'{"id":"S1","name":"Sugar S1","sku":"S1","stock":200,"unit":"bag"}')`);
await q("ALTER TABLE public.catalog_products ENABLE TRIGGER USER");
await q("INSERT INTO public.branch_stock (branch_id, product_id, stock, zoho_pending) VALUES ('BR-CLK','S1',200,false) ON CONFLICT (branch_id, product_id) DO UPDATE SET stock = 200");
await q("INSERT INTO public.zoho_item_links (product_id, zoho_item_id) VALUES ('S1','I-S1')");
const as = async (role, user, fn) => { await db.query("UPDATE auth.cur SET uid = $1", [user]); await db.exec("SET ROLE " + role); try { return await fn(); } finally { await db.exec("RESET ROLE"); await db.query("UPDATE auth.cur SET uid = NULL"); } };
const server = (fn) => as("service_role", null, fn);
const refused = async (fn, pattern) => { let m = ""; try { await fn(); } catch (e) { m = e.message; } assert.match(m, pattern, "got: " + m); };

const BILL = { bill_id: "B-45", bill_number: "45", vendor_name: "TEST Traders", date: "2026-12-21", modified: "m1", total: 526598.25 };
const L1 = { line_id: "L1", qty: 100, unit_ex_gst: 2517.5, unit_inc_gst: 2643.38 }, L2 = { line_id: "L2", qty: 100, unit_ex_gst: 2502.5, unit_inc_gst: 2627.63 };
const one = (over = {}) => ({ line_id: "L1", product_id: "S1", zoho_item_id: "I-S1", qty: 200, unit_ex_gst: 2510, unit_inc_gst: 2635.5, name: "Sugar S1", unit: "bag", action: "new", notes: "n", joined: [L1, L2], ...over });
const receive = (lines, bill = BILL) => server(() => q("SELECT public.receive_bill_here('BR-CLK',$1,$2,'ex_gst',$3,'Admin') AS r", [JSON.stringify(bill), JSON.stringify(lines), ADMIN]));
const stock = async () => (await q("SELECT stock FROM public.branch_stock WHERE product_id = 'S1'"))[0].stock;

// wrong asks change nothing
await refused(() => receive([one({ joined: [L1] })]), /at least two bill lines/);
await refused(() => receive([one({ qty: 199 })]), /do not add up/);
await refused(() => receive([one({ joined: [L2, L1] })]), /do not add up/);
await refused(() => receive([one({ joined: [L1, L1] })]), /do not add up/);
assert.equal((await q("SELECT count(*)::int n FROM public.batches"))[0].n, 0);

// one batch from two lines: 200 at the average, stock untouched, both lines on record
const [{ r: made }] = await receive([one()]);
assert.equal(made.length, 1);
const [b] = await q("SELECT id, quantity::float q, remaining_quantity::float r, unit_cost::float c, unit_cost_inc_gst::float i, zoho_bill_line_id l FROM public.batches");
assert.deepEqual([b.q, b.r, b.c, b.i, b.l], [200, 200, 2510, 2635.5, "L1"]);
assert.equal(Number(await stock()), 200);
assert.deepEqual((await q("SELECT zoho_bill_line_id l, quantity::float q, unit_cost_ex_gst::float c FROM public.batch_bill_lines ORDER BY 1")), [{ l: "L1", q: 100, c: 2517.5 }, { l: "L2", q: 100, c: 2502.5 }]);

// neither line makes another batch: here, through a move from another godown, or by linking another batch to it
const plain = (l) => ({ ...one(), joined: undefined, line_id: l.line_id, qty: l.qty, unit_ex_gst: l.unit_ex_gst, unit_inc_gst: l.unit_inc_gst });
await refused(() => receive([plain(L1)]), /already (in )?batch/);
await refused(() => receive([plain(L2)]), /already in batch/);
await refused(() => receive([one()]), /already (in )?batch/);
await refused(() => server(() => q("SELECT public.begin_bill_receive('BR-CLK','LOC-X','X',$1,$2,'ex_gst',$3,'Admin')", [JSON.stringify(BILL), JSON.stringify([plain(L2)]), ADMIN])), /already in batch/);
assert.equal((await q("SELECT count(*)::int n FROM public.batch_transfers"))[0].n, 0, "refused before Zoho moves anything");

// two separate batches still work, and then the lines can't be joined
const BILL2 = { ...BILL, bill_id: "B-46", bill_number: "46" };
assert.equal((await receive([plain(L1), plain(L2)], BILL2))[0].r.length, 2);
assert.equal((await q("SELECT count(*)::int n FROM public.batch_bill_lines"))[0].n, 2, "only joined batches have rows");
await refused(() => receive([one()], BILL2), /already (in )?batch/);
await refused(() => q("UPDATE public.batches SET zoho_bill_id = 'B-45', zoho_bill_line_id = 'L2' WHERE zoho_bill_id = 'B-46' AND zoho_bill_line_id = 'L2'"), /already in batch/);

// a joined receive that first moves in Zoho keeps its lines and makes one batch when Zoho is done
const BILL3 = { ...BILL, bill_id: "B-47", bill_number: "47", created_time: "2026-12-21T10:00:00+0530" };
const [{ t }] = await server(() => q("SELECT public.begin_bill_receive('BR-CLK','LOC-X','X',$1,$2,'ex_gst',$3,'Admin') AS t", [JSON.stringify(BILL3), JSON.stringify([one()]), ADMIN]));
assert.ok(t);
const [tr] = await q("SELECT id, lines FROM public.batch_transfers");
assert.equal(tr.lines[0].joined.length, 2);
const [{ r: later }] = await server(() => q("SELECT public.create_batches_from_bill('BR-CLK',$1,$2,'ex_gst',$3,'Admin') AS r", [JSON.stringify(BILL3), JSON.stringify(tr.lines), ADMIN]));
assert.equal(later.length, 1);

// linked to the same purchase entered again: the old lines are let go; deleted: they go with it and can be used again
await q("UPDATE public.batches SET zoho_bill_id = 'B-48', zoho_bill_line_id = 'L9' WHERE zoho_bill_id = 'B-47'");
assert.equal((await q("SELECT count(*)::int n FROM public.batch_bill_lines WHERE zoho_bill_id = 'B-47'"))[0].n, 0);
await as("authenticated", ADMIN, () => q("SELECT public.admin_delete_batch($1)", [b.id]));
assert.equal((await q("SELECT count(*)::int n FROM public.batch_bill_lines"))[0].n, 0);
assert.equal((await receive([one()]))[0].r.length, 1, "the bill can be received again");

// who may read
assert.equal((await as("authenticated", CUSTOMER, () => q("SELECT count(*)::int n FROM public.batch_bill_lines")))[0].n, 0);
assert.equal((await as("authenticated", ADMIN, () => q("SELECT count(*)::int n FROM public.batch_bill_lines")))[0].n, 2);
await refused(() => as("anon", null, () => q("SELECT * FROM public.batch_bill_lines")), /permission denied/);
await refused(() => as("authenticated", ADMIN, () => q("DELETE FROM public.batch_bill_lines")), /permission denied/);

// ---------- a wrong UTR: two corrections, then call us
for (const t2 of ["orders", "upi_payment_submissions", "order_tracking"]) await q("ALTER TABLE public." + t2 + " DISABLE TRIGGER USER");
const [{ id: oid }] = await q("INSERT INTO public.orders (order_no, user_id, order_status, branch_id, total) VALUES ('TEST-U1',$1,'Awaiting Payment','BR-CLK',100) RETURNING id", [CUSTOMER]);
await q("INSERT INTO public.upi_payment_submissions (order_id, order_no, user_id, utr, amount, status) VALUES ($1,'TEST-U1',$2,'612345678901',100,'submitted')", [oid, CUSTOMER]);
const left = async (who) => (await as("authenticated", who, () => q("SELECT public.my_utr_corrections_left('TEST-U1') AS n")))[0].n;
const takeBack = (who = CUSTOMER) => as("authenticated", who, () => q("SELECT public.customer_withdraw_utr('TEST-U1') AS r"));
const again = (utr) => q("UPDATE public.upi_payment_submissions SET status = 'submitted', utr = $1 WHERE order_id = $2", [utr, oid]);
assert.equal(await left(CUSTOMER), 2); assert.equal(await left(OTHER), null);
await refused(() => takeBack(OTHER), /Order not found/);
assert.equal((await takeBack())[0].r.left, 1); await again("612345678902");
assert.equal((await takeBack())[0].r.left, 0); await again("612345678903");
assert.equal(await left(CUSTOMER), 0);
await refused(() => takeBack(), /already corrected 2 times/);
assert.equal((await q("SELECT status FROM public.upi_payment_submissions WHERE order_id = $1", [oid]))[0].status, "submitted", "the third UTR stays with our office");
await refused(() => as("anon", null, () => q("SELECT public.my_utr_corrections_left('TEST-U1')")), /permission denied/);
console.log("join bill lines OK");
