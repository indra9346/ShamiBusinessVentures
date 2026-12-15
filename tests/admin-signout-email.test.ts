// Sign out any admin device at once, and a login email change that cannot half-finish (client, 15 Dec 2026: "after
// changing we didn't set new password only set new email ... and saved then got updated popup ... when try to sign in
// new password and old email only getting access, need more accurately and admin portal can have access to disconnect
// any device active account accurately"). The words and the demo copy of the rules; the database itself is checked by
// tests/db/admin-signout-email.db-test.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  demoCheckIn, demoManage, demoSignOutLogin, eventWords, readRefusal, refusalWords, signOutWords, signedOutText, type ActivityKind, type DemoStore,
} from "../src/lib/admin-device-rules.ts";
import { emailLinkProblem, isEmailLinkReturn, readLoginEmailState, waitingEmailWords } from "../src/lib/admin-credentials.ts";
import { kn } from "../src/lib/i18n-kn.ts";

const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const code = (file: string) => read(file).replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
const sqlCode = (file: string) => read(file).replace(/--.*$/gm, "");
const MIGRATION = "supabase/migrations/20261215230000_admin_signout_email.sql";
const AT = "2026-12-15T13:45:00.000Z"; // 7:15 pm in India
const KEY = (c: string) => c.repeat(48);

test("a signed-out device is told who signed it out and when, and that it can sign in again", () => {
  const by = refusalWords({ reason: "signed-out", limit: 0, signed_out_by: "Office Admin", signed_out_at: AT });
  assert.equal(by.title, "This device was signed out of the admin portal");
  assert.equal(by.body, "Signed out by Office Admin at 15 Dec 2026, 7:15 pm. This device is still allowed: sign in again with the login email and password to go on.");
  const own = refusalWords({ reason: "signed-out", limit: 2, signed_out_by: "", signed_out_at: null });
  assert.match(own.body, /^This sign-in has ended \(logged out, signed out from another device, or the password was changed\)\./);
  // Kept between the admin page and the login page.
  const kept = readRefusal({ ok: false, reason: "signed-out", limit: 0, signed_out_by: "Office Admin", signed_out_at: AT, devices: [], email: "a@b.in" });
  assert.deepEqual([kept?.reason, kept?.signed_out_by, kept?.signed_out_at, kept?.email], ["signed-out", "Office Admin", AT, "a@b.in"]);
  assert.equal(readRefusal({ ok: false, reason: "kicked", limit: 0 }), null);
});

test("the confirm box names the login, the device and its town", () => {
  const device = signOutWords({ kind: "device", id: "d1", login: "Office Admin (owner@grainbazar.com)", device: "Owner's phone", town: "Bengaluru, Karnataka, India" });
  assert.equal(device.title, "Sign out Owner's phone?");
  assert.match(device.body, /^Office Admin \(owner@grainbazar\.com\) is signed out on Owner's phone \(Bengaluru, Karnataka, India\) at once: it loses admin rights now/);
  assert.match(device.body, /stays allowed[\s\S]*use Remove\.$/);
  assert.equal(device.action, "Sign out now");
  assert.doesNotMatch(signOutWords({ kind: "device", id: "d1", login: "x@y.in", device: "Edge on Windows", town: "" }).body, /\(\)/, "no empty town");
  const mine = signOutWords({ kind: "login", userId: "u", login: "x@y.in", me: true, open: 2 });
  assert.deepEqual([mine.title, mine.action], ["Sign out all your other devices?", "Sign out other devices"]);
  assert.match(mine.body, /every device except this one \(2 open sign-ins\)/);
  const other = signOutWords({ kind: "login", userId: "u", login: "Accounts desk (accounts@grainbazar.com)", me: false, open: 1 });
  assert.deepEqual([other.title, other.action], ["Sign out Accounts desk (accounts@grainbazar.com) on every device?", "Sign out all devices"]);
  assert.match(other.body, /on every device \(1 open sign-in\)\./);
  assert.equal(signedOutText(1), "1 sign-in ended");
  assert.equal(signedOutText(3), "3 sign-ins ended");
  assert.equal(signedOutText(0), "No device was signed in");
});

test("the history says who signed out and when the login email changed; none of it is a red line", () => {
  const kinds: ActivityKind[] = ["signed-out", "email-changed", "email-change-cancelled"];
  assert.deepEqual(kinds.map((kind) => eventWords(kind).label), ["Signed out", "Login email changed", "Email change cancelled"]);
  for (const kind of kinds) assert.equal(eventWords(kind).refused, false);
});

test("the demo follows the database: sign out keeps the device allowed, never this one, and a sign-in clears it", () => {
  const store: DemoStore = {
    limit: 0,
    devices: [
      { id: "phone", key: KEY("a"), email: "o@g.in", device: "Chrome on Android phone", name: "", first_seen: AT, last_seen: AT, last_ip: "", removed_at: null, removed_by: "", signed_in: true },
      { id: "pc", key: KEY("b"), email: "o@g.in", device: "Edge on Windows", name: "", first_seen: AT, last_seen: AT, last_ip: "", removed_at: null, removed_by: "", signed_in: true },
      { id: "old", key: KEY("c"), email: "o@g.in", device: "Safari", name: "", first_seen: AT, last_seen: AT, last_ip: "", removed_at: AT, removed_by: "Removed by X", signed_in: false },
    ],
  };
  assert.throws(() => demoManage(store, "sign-out", "pc", KEY("b"), "Office Admin", AT), /device you are using: use Log out/);
  assert.throws(() => demoManage(store, "sign-out", "old", KEY("b"), "Office Admin", AT), /removed: it has no sign-ins/);
  const out = demoManage(store, "sign-out", "phone", KEY("b"), "Office Admin", AT);
  const phone = out.devices.find((d) => d.id === "phone");
  assert.deepEqual([phone?.signed_in, phone?.removed_at, phone?.signed_out_by, phone?.signed_out_at], [false, null, "Office Admin", AT]);
  const back = demoCheckIn(out, KEY("a"), "Chrome on Android phone", AT, "o@g.in");
  assert.equal(back.result.ok, true);
  assert.deepEqual(back.store.devices.find((d) => d.id === "phone")?.signed_out_by, "");
  // Sign out all: every other signed-in device of the login, removed ones untouched.
  const all = demoSignOutLogin(store, "o@g.in", KEY("b"), "Office Admin", AT);
  assert.equal(all.count, 1);
  assert.deepEqual(all.store.devices.map((d) => d.signed_in), [false, true, false]);
});

test("the login email change: the waiting change is read safely and said plainly", () => {
  assert.equal(readLoginEmailState(null), null);
  assert.equal(readLoginEmailState({ pending_email: "x" }), null);
  const waiting = readLoginEmailState({ email: "old@g.in", pending_email: "new@g.in", pending_since: AT, new_confirmed: false, password_fresh: true, locked_until: null });
  assert.deepEqual(waiting, { email: "old@g.in", pending_email: "new@g.in", pending_since: AT, new_confirmed: false, password_fresh: true, locked_until: null });
  assert.deepEqual(readLoginEmailState({ email: "a@b.in", pending_email: null, new_confirmed: "yes" })?.new_confirmed, false);
  const link = waitingEmailWords({ email: "old@g.in", pending_email: "new@g.in", new_confirmed: false });
  assert.equal(link.title, "Waiting for the link sent to new@g.in");
  assert.match(link.body, /Until then the login email stays old@g\.in: sign in with it\. The link sent to old@g\.in is not needed\.$/);
  const done = waitingEmailWords({ email: "old@g.in", pending_email: "new@g.in", new_confirmed: true });
  assert.equal(done.title, "new@g.in is confirmed");
  assert.match(done.body, /^Enter your current password and press Finish to make new@g\.in the login email\. Until then, sign in with old@g\.in\.$/);
  // Back from Supabase's link.
  assert.equal(isEmailLinkReturn("#message=Confirmation+link+accepted.+Please+proceed+to+confirm+link+sent+to+the+other+email"), true);
  assert.equal(isEmailLinkReturn("#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired"), true);
  assert.equal(isEmailLinkReturn(""), false);
  assert.equal(isEmailLinkReturn("#section-2"), false);
  assert.equal(emailLinkProblem("#message=Confirmation+link+accepted"), "", "the other-email message is not shown");
  assert.match(emailLinkProblem("#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired"), /expired or was already used/);
  assert.equal(emailLinkProblem("#error=server_error&error_description=Boom"), "The email link did not work: Boom");
});

test("sign-out takes effect at once: an ended sign-in has no admin rights, from one look-up by its id", () => {
  const sql = sqlCode(MIGRATION);
  const blocked = sql.slice(sql.indexOf("CREATE OR REPLACE FUNCTION private.admin_device_blocked()"), sql.indexOf("END $function$;", sql.indexOf("private.admin_device_blocked()")));
  assert.match(blocked, /IF sid IS NULL THEN RETURN false; END IF;\n\s+IF NOT EXISTS \(SELECT 1 FROM auth\.sessions s WHERE s\.id = sid\) THEN RETURN true; END IF;/,
    "right after the session id, before the device list");
  assert.match(blocked, /role = 'admin'::public\.app_role\) THEN\s+RETURN false;/, "only admin logins are looked up");
  assert.doesNotMatch(sql, /FUNCTION public\.has_role/, "has_role itself is unchanged: it already asks admin_device_blocked");
  // The sign-out functions: admins only, never this device, the device stays allowed, written to the history.
  assert.match(sql, /FUNCTION public\.admin_device_sign_out\(_id uuid\)[\s\S]{0,400}IF NOT public\.has_role\(auth\.uid\(\), 'admin'::public\.app_role\) THEN RAISE EXCEPTION 'Admins only';/);
  assert.match(sql, /'This is the device you are using: use Log out'/);
  assert.match(sql, /UPDATE public\.admin_devices SET session_ids = '\{\}', signed_out_at = now\(\), signed_out_by = /);
  assert.doesNotMatch(sql.slice(sql.indexOf("FUNCTION private.admin_device_sign_out"), sql.indexOf("FUNCTION private.password_ok")), /removed_at = now\(\)/);
  assert.match(sql, /'That is not an admin login'/);
  assert.match(sql, /admin_device_events_kind_check CHECK \(kind IN \([\s\S]*'signed-out', 'email-changed', 'email-change-cancelled'\)\)/);
  // The check-in answers "signed-out" instead of tying a dead sign-in to the device again.
  assert.match(sql, /AND NOT EXISTS \(SELECT 1 FROM auth\.sessions s WHERE s\.id = sid\) THEN\n\s+RETURN jsonb_build_object\('ok', false, 'reason', 'signed-out'/);
});

test("the login email: the password is checked by the database, and only the server's key sets the email", () => {
  const sql = sqlCode(MIGRATION);
  assert.match(sql, /extensions\.crypt\(_password, hashed\) = hashed/);
  assert.match(sql, /c\.wrong_tries \+ 1 >= 5 THEN[\s\S]{0,120}locked_until = now\(\) \+ interval '15 minutes'/);
  assert.match(sql, /c\.password_ok_at > now\(\) - interval '30 minutes'/);
  assert.match(sql, /'new_confirmed', waiting IS NOT NULL AND COALESCE\(u\.email_change_confirm_status, 0\) >= 1 AND COALESCE\(u\.email_change_token_new, ''\) = ''/,
    "the link sent to the NEW address was opened");
  assert.doesNotMatch(sql, /SET email\s*=/, "the database never sets the email itself");
  assert.match(sql, /REVOKE ALL ON public\.admin_email_changes FROM PUBLIC, anon, authenticated;/);
  const server = code("src/lib/admin-email.functions.ts");
  const ready = server.indexOf('rpc("admin_login_email_ready"');
  const set = server.indexOf("updateUserById(context.userId, { email: ready.email, email_confirm: true })");
  const done = server.indexOf('rpc("admin_login_email_done")');
  assert.ok(ready > 0 && set > ready && done > set, "ready, then the key sets it, then the tidy-up");
  assert.match(server, /if \(!ready\.ok \|\| !ready\.email\) \{\n\s+return \{ ok: false/);
  assert.match(server, /\.middleware\(\[requireSupabaseAuth\]\)/);
  assert.match(server, /process\.env\["SUPABASE_SERVICE_ROLE_KEY"\]/);
  const client = code("src/lib/admin-email.ts");
  assert.match(client, /await import\("@\/lib\/admin-email\.functions"\)/, "the server part is never in the browser's bundle");
  assert.ok(client.indexOf('rpc("admin_login_email_check"') < client.indexOf("supabase.auth.updateUser({ email: next }"), "the password is checked before any link is sent");
  const card = code("src/components/panel/AdminCredentials.tsx");
  assert.doesNotMatch(card, /updateUser\(\{ email/, "the card never changes the email by itself");
  assert.match(card, /if \(waiting\?\.new_confirmed && waiting\.password_fresh && !autoFinished\.current\) \{/);
  assert.match(card, /data-email-waiting=/);
  assert.match(card, /data-email-cancel=/);
});

test("the screens are wired: both device lists sign out, never this device, and the login page says who did it", () => {
  for (const file of ["src/components/panel/AdminDevicePlaces.tsx", "src/components/panel/AdminDevices.tsx"]) {
    const ui = code(file);
    assert.match(ui, /<SignOutConfirm target=\{signOut\} onClose=\{\(\) => setSignOut\(null\)\} onDone=\{\(\) => void load\(\)\} \/>/, file);
    assert.match(ui, /!device\.this_device && (device\.signed_in|\(\n?\s*<div)/, file);
  }
  const places = code("src/components/panel/AdminDevicePlaces.tsx");
  assert.match(places, /label=\{login\.me \? "Sign out all other devices" : "Sign out all devices"\}/);
  assert.match(places, /town: placeText\(device\.place\)/);
  assert.match(code("src/routes/admin.login.tsx"), /refusal\.reason === "signed-out" \? "This device's sign-in has ended\."/);
  assert.match(code("src/components/panel/AdminDevices.tsx"), /const signedOut = refusal\.reason === "signed-out";/);
});

test("every new sentence has Kannada", () => {
  for (const english of [
    "This device was signed out of the admin portal", "Signed out by {0} at {1}. This device is still allowed: sign in again with the login email and password to go on.",
    "Sign in again", "This device's sign-in has ended.", "Sign out now", "Sign out all devices", "Sign out all other devices", "Sign out {0}?",
    "Sign out all your other devices?", "Sign out other devices", "Signed out by {0} at {1}", "{0} sign-in{1} ended", "No device was signed in",
    "Login email changed", "Email change cancelled", "Waiting for the link sent to {0}", "{0} is confirmed", "Finish", "Cancel this change",
    "Send link to the new address", "I opened it: check now", "Or change to another address instead", "Link sent to {0}",
  ]) assert.ok(kn[english], english);
});
