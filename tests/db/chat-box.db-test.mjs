// Real-Postgres check of 20261207210000_chat_box_and_whatsapp_invoice.sql (owner, 7 Dec 2026: "Chat Box option in app",
// "After payment received invoice get in whatsapp to customer"): who can write and read chats, floods, live updates, and
// the WhatsApp invoice records. PGlite with every migration in the repo; touches nothing live. Run:
//
//   PGLITE_PATH=<folder with @electric-sql/pglite> node tests/db/chat-box.db-test.mjs
//
// It must end with "chat box OK".
import { readFileSync, readdirSync } from "node:fs";
import { pathToFileURL, fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import assert from "node:assert/strict";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const pgliteHome = process.env.PGLITE_PATH;
if (!pgliteHome) throw new Error("Set PGLITE_PATH to a node_modules folder holding @electric-sql/pglite");
const { PGlite } = await import(pathToFileURL(join(pgliteHome, "@electric-sql/pglite/dist/index.js")).href);
const MIGRATION = "20261207210000_chat_box_and_whatsapp_invoice.sql";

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
const ADMIN = uid("a1"), CUST = uid("c1"), OTHER = uid("c2"), GUEST = uid("d1"), PARTNER = uid("b1"), STAFF = uid("e1");
await q(`INSERT INTO auth.users (id, email, phone, is_anonymous, raw_user_meta_data) VALUES
  ('${ADMIN}','a@test.local',NULL,false,'{}'),('${CUST}','c@test.local',NULL,false,'{}'),('${OTHER}','o@test.local',NULL,false,'{}'),
  ('${GUEST}',NULL,NULL,true,'{"full_name":"Guest Gopal","phone":"+919876543210"}'),
  ('${PARTNER}','p@test.local',NULL,false,'{}'),('${STAFF}','s@test.local',NULL,false,'{}') ON CONFLICT DO NOTHING`);
await q(`DELETE FROM public.user_roles WHERE user_id IN ('${ADMIN}','${CUST}','${OTHER}')`);
await q(`INSERT INTO public.user_roles (user_id, role) VALUES ('${ADMIN}','admin'),('${CUST}','customer'),('${OTHER}','customer')`);
for (const [id, name, email, phone] of [[ADMIN, "Office Admin", "a@test.local", null], [CUST, "Ravi Kumar", "c@test.local", "9845012345"], [OTHER, "Other Buyer", "o@test.local", null]]) {
  await q("INSERT INTO public.profiles (id, full_name, email, phone) VALUES ($1,$2,$3,$4) ON CONFLICT (id) DO UPDATE SET full_name = $2, phone = $4", [id, name, email, phone]);
}
// A guest has no profile name of their own (the sign-in keeps it in the account's details).
await q(`UPDATE public.profiles SET full_name = '', phone = NULL WHERE id = '${GUEST}'`);
await q("INSERT INTO public.branches (id, code, name, active) VALUES ('BR-CLK','CLK','Challakere Godown',true) ON CONFLICT (id) DO UPDATE SET active = true");
await q(`INSERT INTO public.channel_partners (user_id, branch_id, name, email, phone, status) VALUES ('${PARTNER}','BR-CLK','Ramesh','p@test.local','9900011111','active')`);
await q(`INSERT INTO public.staff_employees (user_id, branch_id, name, phone) VALUES ('${STAFF}','BR-CLK','Suresh','9900022222')`);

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
const send = (user, body, name = null, phone = null) => as(user, async () => (await q("SELECT public.chat_send($1,$2,$3) AS r", [body, name, phone]))[0].r);
const reply = (user, thread, body) => as(user, async () => (await q("SELECT public.chat_office_reply($1,$2) AS r", [thread, body]))[0].r);
const thread = async (user) => (await q("SELECT id, who, name, phone, branch_id, last_message, last_from, user_unread, office_unread FROM public.chat_threads WHERE user_id = $1", [user]))[0];

// Nobody signed in: refused. Empty or too long: refused.
await refuses(() => as(null, () => q("SELECT public.chat_send('hi')")), /Sign in to chat with us/, "no sign-in");
await refuses(() => send(CUST, "   "), /Type a message/, "empty");
await refuses(() => send(CUST, "x".repeat(1001)), /at most 1000 characters/, "too long");

// Each kind of person starts their conversation; who they are comes from the database, not from what the page says.
const first = await send(CUST, "  Is Sona Masoori in stock?  ", "Somebody Else", "9000000000");
assert.ok(first.thread_id && first.id);
assert.deepEqual(await thread(CUST), { id: first.thread_id, who: "customer", name: "Ravi Kumar", phone: "9845012345", branch_id: null,
  last_message: "Is Sona Masoori in stock?", last_from: "user", user_unread: 0, office_unread: 1 });
await send(GUEST, "Can I order without login?", "Gopal");
assert.equal((await thread(GUEST)).who, "guest");
assert.equal((await thread(GUEST)).name, "Gopal", "a guest's own name when they give it");
assert.equal((await thread(GUEST)).phone, "+919876543210");
await send(PARTNER, "Need 50 bags sugar");
assert.deepEqual([(await thread(PARTNER)).who, (await thread(PARTNER)).name, (await thread(PARTNER)).branch_id], ["partner", "Ramesh", "BR-CLK"]);
await send(STAFF, "Lorry reached");
assert.deepEqual([(await thread(STAFF)).who, (await thread(STAFF)).name], ["staff", "Suresh"]);
await send(CUST, "Hello?");
assert.equal((await thread(CUST)).office_unread, 2, "two waiting for head office");
assert.equal((await q("SELECT count(*)::int AS n FROM public.chat_threads WHERE user_id = $1", [CUST]))[0].n, 1, "one conversation per person");

// Each person reads only their own conversation; head office reads all.
const mine = (user) => as(user, async () => ({
  threads: (await q("SELECT user_id::text FROM public.chat_threads")).map((r) => r.user_id),
  messages: (await q("SELECT body FROM public.chat_messages ORDER BY id")).map((r) => r.body),
}));
assert.deepEqual(await mine(CUST), { threads: [CUST], messages: ["Is Sona Masoori in stock?", "Hello?"] });
assert.deepEqual(await mine(OTHER), { threads: [], messages: [] });
assert.equal((await mine(ADMIN)).threads.length, 4);
assert.equal((await mine(ADMIN)).messages.length, 5);
// Nobody writes the tables directly, and only head office answers.
await refuses(() => as(CUST, () => q("INSERT INTO public.chat_messages (thread_id, sender, body) VALUES ($1,'office','fake')", [first.thread_id])), /permission denied/, "direct insert");
await refuses(() => as(CUST, () => q("UPDATE public.chat_threads SET office_unread = 0")), /permission denied/, "direct update");
await refuses(() => reply(CUST, first.thread_id, "I am the office"), /Only head office can answer chats/, "a customer answers");
await refuses(() => reply(ADMIN, uid("ffff"), "hello"), /Chat not found/, "unknown chat");

// Head office answers: named, the customer has one unread, head office none.
await reply(ADMIN, first.thread_id, "Yes, 120 bags at Challakere.");
const answered = await thread(CUST);
assert.deepEqual([answered.last_from, answered.user_unread, answered.office_unread, answered.last_message], ["office", 1, 0, "Yes, 120 bags at Challakere."]);
assert.equal((await q("SELECT sender_name FROM public.chat_messages WHERE sender = 'office'"))[0].sender_name, "Office Admin");
// Reading: the customer's own unread goes; an admin opening the guest's chat clears head office's.
await as(CUST, () => q("SELECT public.chat_mark_read($1)", [first.thread_id]));
assert.equal((await thread(CUST)).user_unread, 0);
await as(OTHER, () => q("SELECT public.chat_mark_read($1)", [first.thread_id]));
await reply(ADMIN, first.thread_id, "Anything else?");
await as(OTHER, () => q("SELECT public.chat_mark_read($1)", [first.thread_id]));
assert.equal((await thread(CUST)).user_unread, 1, "someone else cannot mark it read");
const guestThread = (await thread(GUEST)).id;
await as(ADMIN, () => q("SELECT public.chat_mark_read($1)", [guestThread]));
assert.equal((await thread(GUEST)).office_unread, 0);

// Floods: 8 a minute from one person.
for (let i = 0; i < 6; i += 1) await send(CUST, `message ${i}`);
await refuses(() => send(CUST, "one too many"), /Too many messages in a minute/, "flood");
await send(OTHER, "I can still write");

// Live updates, and the WhatsApp invoice records.
const published = (await q("SELECT tablename FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND tablename LIKE 'chat_%' ORDER BY 1")).map((r) => r.tablename);
assert.deepEqual(published, ["chat_messages", "chat_threads"]);
await q("ALTER TABLE public.orders DISABLE TRIGGER USER");
const [order] = await q(`INSERT INTO public.orders (order_no, user_id, customer_name, customer_email, total, payment_status, order_status)
  VALUES ('ORD-T1', '${CUST}', 'Ravi Kumar', 'c@test.local', 100, 'Paid', 'Processing') RETURNING id`);
await q("ALTER TABLE public.orders ENABLE TRIGGER USER");
for (const kind of ["invoice_whatsapp", "invoice_whatsapp_share"]) {
  await q("INSERT INTO public.order_customer_messages (order_id, order_no, kind, status) VALUES ($1, 'ORD-T1', $2, 'sent')", [order.id, kind]);
}
await refuses(() => q("INSERT INTO public.order_customer_messages (order_id, order_no, kind) VALUES ($1, 'ORD-T1', 'pigeon')", [order.id]), /violates check constraint/, "unknown kind");
assert.deepEqual((await q("SELECT value FROM public.settings WHERE key = 'whatsapp_invoice'"))[0].value, { auto: false, templateName: "grain_bazar_invoice", templateLanguage: "en", since: "" });

console.log("chat box OK");
