// Real-Postgres check of 20261213100000_chat_end.sql (client, 13 Dec 2026: "There is no option to end chat"): the person
// or head office ends a chat, a note goes into the conversation, nobody else can end it, ending twice does nothing, and
// the next message starts a new chat. PGlite with every migration in the repo; touches nothing live. Run:
//
//   PGLITE_PATH=<folder with @electric-sql/pglite> node tests/db/chat-end.db-test.mjs
//
// It must end with "chat end OK".
import { readFileSync, readdirSync } from "node:fs";
import { pathToFileURL, fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import assert from "node:assert/strict";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const pgliteHome = process.env.PGLITE_PATH;
if (!pgliteHome) throw new Error("Set PGLITE_PATH to a node_modules folder holding @electric-sql/pglite");
const { PGlite } = await import(pathToFileURL(join(pgliteHome, "@electric-sql/pglite/dist/index.js")).href);
const MIGRATION = "20261213100000_chat_end.sql";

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

const end = (user, threadId = null) => as(user, async () => (await q("SELECT public.chat_end($1) AS r", [threadId]))[0].r);
const notes = async (threadId) => (await q("SELECT body, sender, sender_id::text FROM public.chat_messages WHERE thread_id = $1 AND sender = 'system' ORDER BY id", [threadId]));
const state = async (user) => (await q("SELECT ended_at IS NOT NULL AS ended, ended_by, ended_at >= last_message_at AS still_ended, user_unread, office_unread FROM public.chat_threads WHERE user_id = $1", [user]))[0];

// Nothing to end before anyone writes; nobody signed in is refused.
assert.deepEqual(await end(CUST), { ended: false });
await refuses(() => as(null, () => q("SELECT public.chat_end(NULL)")), /Sign in to chat with us/, "no sign-in");

// The customer writes, head office answers, the customer ends the chat.
const first = await send(CUST, "Is Sona Masoori in stock?");
await reply(ADMIN, first.thread_id, "Yes, 120 bags.");
const ended = await end(CUST);
assert.equal(ended.ended, true);
assert.equal(ended.body, "Chat ended by customer");
assert.equal(ended.by, "user");
assert.deepEqual(await notes(first.thread_id), [{ body: "Chat ended by customer", sender: "system", sender_id: CUST }]);
assert.deepEqual(await state(CUST), { ended: true, ended_by: "user", still_ended: true, user_unread: 0, office_unread: 0 });
// The customer still sees the whole conversation, the note included.
const seen = await as(CUST, async () => (await q("SELECT sender, body FROM public.chat_messages ORDER BY id")).map((r) => `${r.sender}:${r.body}`));
assert.deepEqual(seen, ["user:Is Sona Masoori in stock?", "office:Yes, 120 bags.", "system:Chat ended by customer"]);

// Ending again does nothing (no second note).
assert.equal((await end(CUST)).ended, false);
assert.equal((await notes(first.thread_id)).length, 1);

// Someone else cannot end it, even with its id; an unknown id is refused.
await refuses(() => end(OTHER, first.thread_id), /Chat not found/, "another customer");
await refuses(() => end(ADMIN, uid("ffff")), /Chat not found/, "unknown chat");
// Nobody writes a note directly.
await refuses(() => as(CUST, () => q("INSERT INTO public.chat_messages (thread_id, sender, body) VALUES ($1,'system','fake')", [first.thread_id])), /permission denied/, "direct insert");
await refuses(() => as(CUST, () => q("UPDATE public.chat_threads SET ended_at = now()")), /permission denied/, "direct update");

// The next message starts a new chat in the same conversation: no longer ended, head office has it waiting.
await send(CUST, "One more question");
assert.deepEqual(await state(CUST), { ended: true, ended_by: "user", still_ended: false, user_unread: 0, office_unread: 1 });
assert.equal((await q("SELECT count(*)::int AS n FROM public.chat_threads WHERE user_id = $1", [CUST]))[0].n, 1, "still one conversation");

// Head office ends it: its own waiting count goes, the note says head office.
const byOffice = await end(ADMIN, first.thread_id);
assert.equal(byOffice.body, "Chat ended by head office");
assert.deepEqual(await state(CUST), { ended: true, ended_by: "office", still_ended: true, user_unread: 0, office_unread: 0 });
assert.equal((await notes(first.thread_id)).length, 2);
// An admin with a chat of their own ends their own when no id is given (here: none, so nothing to end).
assert.deepEqual(await end(ADMIN), { ended: false });

// A partner's and a staff member's note say who they are; a customer ending with a question unanswered leaves it waiting.
await send(PARTNER, "Need 50 bags");
assert.equal((await end(PARTNER)).body, "Chat ended by channel partner");
assert.equal((await state(PARTNER)).office_unread, 1, "head office still sees the partner's unanswered message");
await send(STAFF, "Lorry reached");
assert.equal((await end(STAFF)).body, "Chat ended by godown staff");
await send(GUEST, "Can I order without login?", "Gopal");
assert.equal((await end(GUEST)).body, "Chat ended by customer");

// The sender check now allows notes, and nothing else new.
await refuses(() => q("INSERT INTO public.chat_messages (thread_id, sender, body) VALUES ($1,'robot','x')", [first.thread_id]), /violates check constraint/, "unknown sender");
await refuses(() => q("UPDATE public.chat_threads SET ended_by = 'robot' WHERE id = $1", [first.thread_id]), /violates check constraint/, "unknown ender");
const grants = (await q("SELECT has_function_privilege('anon', 'public.chat_end(uuid)', 'EXECUTE') AS anon, has_function_privilege('authenticated', 'public.chat_end(uuid)', 'EXECUTE') AS auth"))[0];
assert.deepEqual(grants, { anon: false, auth: true });

console.log("chat end OK");
