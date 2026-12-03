// Real-Postgres check of 20261203180000_online_signatures.sql (3 Dec 2026), on PGlite with every migration in the
// repo and small stand-ins for what Supabase provides. Touches nothing live. Run:
//
//   PGLITE_PATH=<folder with @electric-sql/pglite> node tests/db/online-signatures.db-test.mjs
//
// It must end with "online signatures OK".
import { readFileSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { pathToFileURL, fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import assert from "node:assert/strict";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const pgliteHome = process.env.PGLITE_PATH;
if (!pgliteHome) throw new Error("Set PGLITE_PATH to a node_modules folder holding @electric-sql/pglite");
const { PGlite } = await import(pathToFileURL(join(pgliteHome, "@electric-sql/pglite/dist/index.js")).href);
const MIGRATION = "20261203180000_online_signatures.sql";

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
const ADMIN = uid("a1"), CUSTOMER = uid("c1"), PARTNER_USER = uid("b1"), OTHER_PARTNER_USER = uid("b2"), STAFF_USER = uid("d1"), OTHER_STAFF_USER = uid("d2");
await q(`INSERT INTO auth.users (id, email) VALUES ('${ADMIN}','a@test.local'),('${CUSTOMER}','c@test.local'),('${PARTNER_USER}','p@test.local'),
  ('${OTHER_PARTNER_USER}','p2@test.local'),('${STAFF_USER}','9000000002@staff.test.local'),('${OTHER_STAFF_USER}','9000000003@staff.test.local') ON CONFLICT DO NOTHING`);
await q(`DELETE FROM public.user_roles WHERE user_id IN ('${ADMIN}','${CUSTOMER}')`);
await q(`INSERT INTO public.user_roles (user_id, role) VALUES ('${ADMIN}','admin'),('${CUSTOMER}','customer')`);
await q(`INSERT INTO public.profiles (id, full_name, email) VALUES ('${ADMIN}','Head Office Admin','a@test.local') ON CONFLICT (id) DO UPDATE SET full_name = EXCLUDED.full_name`);
await q("INSERT INTO public.branches (id, code, name, active) VALUES ('BR-CLK','CLK','Challakere Godown',true),('BR-HBL','HBL','Hubli Godown',true) ON CONFLICT (id) DO UPDATE SET active = EXCLUDED.active, name = EXCLUDED.name");
const [{ id: PARTNER }] = await q("INSERT INTO public.channel_partners (user_id, branch_id, name, email, phone) VALUES ($1,'BR-CLK','Ramesh Partner','p@test.local','9000000001') RETURNING id", [PARTNER_USER]);
const [{ id: OTHER_PARTNER }] = await q("INSERT INTO public.channel_partners (user_id, branch_id, name, email) VALUES ($1,'BR-HBL','Other Partner','p2@test.local') RETURNING id", [OTHER_PARTNER_USER]);
const [{ id: STAFF }] = await q("INSERT INTO public.staff_employees (user_id, branch_id, name, phone, designation) VALUES ($1,'BR-CLK','Suresh Staff','9000000002','Loader') RETURNING id", [STAFF_USER]);
const [{ id: OTHER_STAFF }] = await q("INSERT INTO public.staff_employees (user_id, branch_id, name, phone) VALUES ($1,'BR-HBL','Other Staff','9000000003') RETURNING id", [OTHER_STAFF_USER]);

const HEADERS = JSON.stringify({ "x-forwarded-for": "49.37.10.20, 172.64.0.1", "user-agent": "Mozilla/5.0 (Linux; Android 14) Test Phone" });
async function as(user, fn, headers = HEADERS) {
  await db.query("UPDATE auth.cur SET uid = $1", [user]);
  await db.query("SELECT set_config('request.headers', $1, false)", [headers]);
  await db.exec("SET ROLE " + (user ? "authenticated" : "anon"));
  try { return await fn(); } finally { await db.exec("RESET ROLE"); await db.query("UPDATE auth.cur SET uid = NULL"); }
}
const refuses = async (fn, pattern, label) => {
  let message = "";
  try { await fn(); } catch (error) { message = error.message; }
  assert.match(message, pattern, `${label}: expected a refusal, got "${message}"`);
};
const send = (user, args) => as(user, async () => (await q("SELECT public.send_sign_document($1,$2,$3,$4,$5,$6,$7,$8,$9) AS r", args))[0].r);
const contentHash = (title, body, file = "") => createHash("sha256").update(`${title}\n\n${body}\n\nAttachment: ${file}`, "utf8").digest("hex");
const PNG = "data:image/png;base64," + "iVBORw0KGgo".padEnd(400, "A");
const CONSENT = "I have read this document and agree to sign it electronically.";
const BODY = "I, Ramesh Partner, agree to run the Challakere Godown as a channel partner of Grain Bazar.\r\nTerms follow.";

// ---- only head office sends, and checks what it sends
for (const user of [null, CUSTOMER, PARTNER_USER, STAFF_USER]) {
  await refuses(() => send(user, ["partner_agreement", "Partner agreement", BODY, "partner", PARTNER, null, null, null, null]), /Only head office|permission denied/, `send as ${user}`);
}
await refuses(() => send(ADMIN, ["partner_agreement", "Hi", BODY, "partner", PARTNER, null, null, null, null]), /title/, "short title");
await refuses(() => send(ADMIN, ["partner_agreement", "Partner agreement", "Deposit Rs ____ only, all good", "partner", PARTNER, null, null, null, null]), /blanks/, "blanks left");
await refuses(() => send(ADMIN, ["partner_agreement", "Partner agreement", "short", "partner", PARTNER, null, null, null, null]), /Write the document/, "empty body");
await refuses(() => send(ADMIN, ["partner_agreement", "Partner agreement", BODY, "partner", STAFF, null, null, null, null]), /not an active/, "wrong kind of id");
await refuses(() => send(ADMIN, ["partner_agreement", "Partner agreement", BODY, "vendor", PARTNER, null, null, null, null]), /Choose a channel partner/, "unknown kind");
await refuses(() => send(ADMIN, ["partner_agreement", "Partner agreement", BODY, "partner", PARTNER, "2020-01-01", null, null, null]), /past/, "due date past");
await refuses(() => send(ADMIN, ["partner_agreement", "Partner agreement", BODY, "partner", PARTNER, null, "x/a.pdf", "a.pdf", null]), /finish uploading/, "file without hash");
await refuses(() => send(ADMIN, ["partner_agreement", "Partner agreement", BODY, "partner", PARTNER, null, "../etc/a.pdf", "a.pdf", "a".repeat(64)]), /finish uploading/, "bad path");

const sent = await send(ADMIN, ["partner_agreement", "  Channel   partner agreement ", BODY, "partner", PARTNER, null, null, null, null]);
assert.match(sent.doc_no, /^SIGN-\d{6}$/);
const [doc] = await q("SELECT * FROM public.sign_documents WHERE id = $1", [sent.id]);
assert.equal(doc.title, "Channel partner agreement");
assert.equal(doc.body, BODY.replace(/\r\n/g, "\n"), "line ends are kept as plain new lines");
assert.equal(doc.content_sha256, contentHash(doc.title, doc.body), "the page can compute the same fingerprint");
assert.equal(doc.signer_name, "Ramesh Partner");
assert.equal(doc.signer_role, "Channel partner");
assert.equal(doc.godown_name, "Challakere Godown");
assert.equal(doc.sent_by_name, "Head Office Admin");
assert.equal(doc.sent_ip, "49.37.10.20", "the first forwarded address is the visitor's");
assert.equal(doc.status, "sent");
const [note] = await q("SELECT * FROM public.notifications WHERE recipient_id = $1 AND title = 'Document to sign'", [PARTNER_USER]);
assert.ok(note && note.message.includes(sent.doc_no), "the partner is told");

// ---- who sees it
const visible = (user) => as(user, async () => (await q("SELECT id FROM public.sign_documents")).map((row) => row.id));
assert.deepEqual(await visible(PARTNER_USER), [sent.id]);
assert.deepEqual(await visible(ADMIN), [sent.id]);
for (const user of [OTHER_PARTNER_USER, STAFF_USER, CUSTOMER]) assert.deepEqual(await visible(user), [], `${user} sees nothing`);
await refuses(() => as(null, () => q("SELECT id FROM public.sign_documents")), /permission denied/, "visitors read nothing");
await as(PARTNER_USER, async () => assert.equal((await q("SELECT count(*)::int AS n FROM public.sign_document_events")).at(0).n, 1));
await as(OTHER_PARTNER_USER, async () => assert.equal((await q("SELECT count(*)::int AS n FROM public.sign_document_events")).at(0).n, 0));

// ---- nobody writes the tables directly
for (const user of [ADMIN, PARTNER_USER]) {
  await refuses(() => as(user, () => q("UPDATE public.sign_documents SET status = 'signed' WHERE id = $1", [sent.id])), /permission denied/, `direct update by ${user}`);
  await refuses(() => as(user, () => q("INSERT INTO public.sign_document_events (document_id, event) VALUES ($1, 'signed')", [sent.id])), /permission denied/, `direct event by ${user}`);
  await refuses(() => as(user, () => q("DELETE FROM public.sign_documents WHERE id = $1", [sent.id])), /permission denied/, `direct delete by ${user}`);
}
// Even the database owner cannot quietly change what was sent, or the trail.
await refuses(() => q("UPDATE public.sign_documents SET body = 'changed text here for sure' WHERE id = $1", [sent.id]), /cannot be changed/, "owner edits text");
await refuses(() => q("DELETE FROM public.sign_documents WHERE id = $1", [sent.id]), /kept/, "owner deletes document");
await refuses(() => q("DELETE FROM public.sign_document_events WHERE document_id = $1", [sent.id]), /cannot be changed/, "owner deletes trail");

// ---- opening it
await refuses(() => as(OTHER_PARTNER_USER, () => q("SELECT public.sign_document_seen($1,'document')", [sent.id])), /not sent to you/, "someone else opens");
await as(PARTNER_USER, () => q("SELECT public.sign_document_seen($1,'document')", [sent.id]));
await as(PARTNER_USER, () => q("SELECT public.sign_document_seen($1,'document')", [sent.id]));
const views = await q("SELECT * FROM public.sign_document_events WHERE document_id = $1 AND event = 'viewed'", [sent.id]);
assert.equal(views.length, 1, "a reload within 10 minutes is not written twice");
assert.equal(views[0].ip, "49.37.10.20");
assert.match(views[0].user_agent, /Android 14/);
assert.ok((await q("SELECT first_viewed_at FROM public.sign_documents WHERE id = $1", [sent.id]))[0].first_viewed_at);

// ---- signing
const sign = (user, args) => as(user, async () => (await q("SELECT public.sign_document($1,$2,$3,$4,$5) AS r", args))[0].r);
await refuses(() => sign(OTHER_PARTNER_USER, [sent.id, "Other", PNG, doc.content_sha256, CONSENT]), /not sent to you/, "someone else signs");
await refuses(() => sign(ADMIN, [sent.id, "Admin", PNG, doc.content_sha256, CONSENT]), /not sent to you/, "admin signs for them");
await refuses(() => sign(PARTNER_USER, [sent.id, "Ramesh Partner", PNG, "0".repeat(64), CONSENT]), /not the one that was sent/, "changed text");
await refuses(() => sign(PARTNER_USER, [sent.id, "R", PNG, doc.content_sha256, CONSENT]), /full name/, "no name");
await refuses(() => sign(PARTNER_USER, [sent.id, "Ramesh Partner", "data:image/jpeg;base64,abc", doc.content_sha256, CONSENT]), /Draw your signature/, "no drawing");
await refuses(() => sign(PARTNER_USER, [sent.id, "Ramesh Partner", PNG, doc.content_sha256, ""]), /Tick the box/, "no consent");
// A suspended partner can't sign any more.
await q("UPDATE public.channel_partners SET status = 'suspended' WHERE id = $1", [PARTNER]);
await refuses(() => sign(PARTNER_USER, [sent.id, "Ramesh Partner", PNG, doc.content_sha256, CONSENT]), /not sent to you/, "suspended partner");
await q("UPDATE public.channel_partners SET status = 'active' WHERE id = $1", [PARTNER]);

const signed = await sign(PARTNER_USER, [sent.id, "  Ramesh   Partner ", PNG, doc.content_sha256.toUpperCase(), CONSENT]);
assert.equal(signed.status, "signed");
const [after] = await q("SELECT * FROM public.sign_documents WHERE id = $1", [sent.id]);
assert.equal(after.signed_name, "Ramesh Partner");
assert.equal(after.signed_ip, "49.37.10.20");
assert.match(after.signed_user_agent, /Test Phone/);
assert.equal(after.consent_text, CONSENT);
assert.ok((await q("SELECT 1 FROM public.notifications WHERE recipient_id = $1 AND title = 'Document signed'", [ADMIN])).length, "head office is told");
await refuses(() => sign(PARTNER_USER, [sent.id, "Ramesh Partner", PNG, doc.content_sha256, CONSENT]), /already signed/, "signs twice");
await refuses(() => as(PARTNER_USER, () => q("SELECT public.decline_sign_document($1,'changed my mind')", [sent.id])), /already signed/, "declines after signing");
await refuses(() => as(ADMIN, () => q("SELECT public.cancel_sign_document($1,'by mistake')", [sent.id])), /already signed/, "cancels a signed one");
await refuses(() => q("UPDATE public.sign_documents SET signature_png = $2 WHERE id = $1", [sent.id, PNG + "B"]), /already signed/, "owner swaps the signature");
const trail = (await q("SELECT event FROM public.sign_document_events WHERE document_id = $1 ORDER BY at, id", [sent.id])).map((row) => row.event);
assert.deepEqual(trail, ["sent", "viewed", "signed"]);

// ---- staff, an attached file, reminders, decline and cancel
const FILE_HASH = createHash("sha256").update("pdf bytes").digest("hex");
const staffDoc = await send(ADMIN, ["appointment_letter", "Appointment letter", "Dear Suresh Staff, you are appointed as Loader at the Challakere Godown.", "staff", STAFF, null, "ab12/letter.pdf", "letter.pdf", FILE_HASH]);
const [sd] = await q("SELECT * FROM public.sign_documents WHERE id = $1", [staffDoc.id]);
assert.equal(sd.signer_role, "Loader");
assert.equal(sd.content_sha256, contentHash(sd.title, sd.body, FILE_HASH), "the file's fingerprint is part of what is signed");
// The file: the employee may read it, others may not; nobody but admins uploads; nobody replaces or deletes it.
await q("INSERT INTO storage.objects (bucket_id, name) VALUES ('sign-documents','ab12/letter.pdf'),('sign-documents','zz99/other.pdf')");
const bucketFiles = (user) => as(user, async () => (await q("SELECT name FROM storage.objects WHERE bucket_id = 'sign-documents' ORDER BY name")).map((row) => row.name));
assert.deepEqual(await bucketFiles(STAFF_USER), ["ab12/letter.pdf"]);
assert.deepEqual(await bucketFiles(ADMIN), ["ab12/letter.pdf", "zz99/other.pdf"]);
assert.deepEqual(await bucketFiles(OTHER_STAFF_USER), []);
assert.deepEqual(await bucketFiles(PARTNER_USER), []);
await refuses(() => as(STAFF_USER, () => q("INSERT INTO storage.objects (bucket_id, name) VALUES ('sign-documents','ab12/x.pdf')")), /row-level security/, "staff uploads");
await as(ADMIN, () => q("INSERT INTO storage.objects (bucket_id, name) VALUES ('sign-documents','cd34/new.pdf')"));
assert.equal((await as(ADMIN, () => q("UPDATE storage.objects SET name = 'ab12/x.pdf' WHERE name = 'ab12/letter.pdf' RETURNING id"))).length, 0, "no one renames a signed file");
assert.equal((await as(ADMIN, () => q("DELETE FROM storage.objects WHERE name = 'ab12/letter.pdf' RETURNING id"))).length, 0, "no one deletes a signed file");

await refuses(() => sign(STAFF_USER, [staffDoc.id, "Suresh Staff", PNG, sd.content_sha256, CONSENT]), /Open the attached file/, "signs without opening the file");
await refuses(() => as(ADMIN, () => q("SELECT public.remind_sign_document($1)", [staffDoc.id])), /last hour/, "reminder right after sending");
await db.exec("SET session_replication_role = replica"); // step around the trail guard to age the 'sent' line, as an hour passing would
await q("UPDATE public.sign_document_events SET at = at - interval '2 hours' WHERE document_id = $1", [staffDoc.id]);
await db.exec("SET session_replication_role = origin");
await as(ADMIN, () => q("SELECT public.remind_sign_document($1)", [staffDoc.id]));
assert.ok((await q("SELECT 1 FROM public.notifications WHERE recipient_id = $1 AND title LIKE 'Reminder%'", [STAFF_USER])).length);
await refuses(() => as(PARTNER_USER, () => q("SELECT public.remind_sign_document($1)", [staffDoc.id])), /Only head office/, "partner reminds");

await as(STAFF_USER, () => q("SELECT public.sign_document_seen($1,'attachment')", [staffDoc.id]));
await refuses(() => as(STAFF_USER, () => q("SELECT public.decline_sign_document($1,'')", [staffDoc.id])), /why/, "decline without reason");
await as(STAFF_USER, () => q("SELECT public.decline_sign_document($1,'Salary is not written in the letter')", [staffDoc.id]));
const [declined] = await q("SELECT status, decline_reason FROM public.sign_documents WHERE id = $1", [staffDoc.id]);
assert.deepEqual(declined, { status: "declined", decline_reason: "Salary is not written in the letter" });
assert.ok((await q("SELECT 1 FROM public.notifications WHERE recipient_id = $1 AND title = 'Document not signed'", [ADMIN])).length);

const third = await send(ADMIN, ["handover_sheet", "Stock handover sheet", "I have received the stock of the Challakere Godown as per the count sheet.", "staff", STAFF, null, null, null, null]);
await refuses(() => as(ADMIN, () => q("SELECT public.cancel_sign_document($1,'')", [third.id])), /why/, "cancel without reason");
await refuses(() => as(STAFF_USER, () => q("SELECT public.cancel_sign_document($1,'not mine')", [third.id])), /Only head office/, "staff cancels");
await as(ADMIN, () => q("SELECT public.cancel_sign_document($1,'Wrong godown')", [third.id]));
await refuses(() => sign(STAFF_USER, [third.id, "Suresh Staff", PNG, contentHash("Stock handover sheet", "I have received the stock of the Challakere Godown as per the count sheet."), CONSENT]), /already cancelled/, "signs a cancelled one");

// ---- an account removed later: the record and its name stay
await q("DELETE FROM auth.users WHERE id = $1", [PARTNER_USER]);
const [kept] = await q("SELECT partner_id, signer_name, status FROM public.sign_documents WHERE id = $1", [sent.id]);
assert.deepEqual(kept, { partner_id: null, signer_name: "Ramesh Partner", status: "signed" });

// ---- without request headers (a direct SQL call), the address is simply blank
const quiet = await as(ADMIN, async () => (await q("SELECT public.send_sign_document('other','Code of conduct','Please read and follow the Grain Bazar code of conduct at work.','staff',$1) AS r", [OTHER_STAFF]))[0].r, "");
assert.equal((await q("SELECT sent_ip FROM public.sign_documents WHERE id = $1", [quiet.id]))[0].sent_ip, "");

console.log("online signatures OK");
