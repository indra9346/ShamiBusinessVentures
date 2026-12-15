// Admin devices (client, 15 Dec 2026: "in how many devices this admin portal can be accessible also need to be set
// accurately by admin"): the words and checks of the screens, and the demo copy of the database's rules (the database
// itself is checked by tests/db/admin-device-limit.db-test.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  afterSignInAgain, cleanCode, codeReady, deviceTitle, readKeptNote, demoCheckIn, demoManage, demoSetLimit, isDeviceKey, limitSummary, longestUnused, maskEmail,
  newDeviceKey, parseDeviceLimit, readRefusal, refusalWords, type DemoStore,
} from "../src/lib/admin-device-rules.ts";

const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const AT = "2026-12-15T11:00:00.000Z";
const KEY = (c: string) => c.repeat(48);

test("device keys: 48 hex characters from 24 random bytes, and what the database accepts", () => {
  const key = newDeviceKey((n) => Uint8Array.from({ length: n }, (_, i) => i * 11));
  assert.match(key, /^[0-9a-f]{48}$/);
  assert.equal(isDeviceKey(key), true);
  assert.equal(isDeviceKey("short"), false);
  assert.equal(isDeviceKey("x".repeat(129)), false);
  assert.equal(isDeviceKey("has spaces in it but is long enough ok"), false);
  assert.equal(isDeviceKey(null), false);
});

test("the limit typed in Settings: 0 (no limit) to 9999, whole numbers only", () => {
  assert.equal(parseDeviceLimit("3"), 3);
  assert.equal(parseDeviceLimit(" 0 "), 0);
  assert.equal(parseDeviceLimit("9999"), 9999);
  for (const bad of ["", "-1", "2.5", "10000", "two", "1e2"]) assert.equal(parseDeviceLimit(bad), null, bad);
});

test("names, summary, the device unused the longest, the masked email, the code", () => {
  assert.equal(deviceTitle({ name: " Office laptop ", device: "Chrome on Windows" }), "Office laptop");
  assert.equal(deviceTitle({ name: "", device: "Chrome on Windows" }), "Chrome on Windows");
  assert.equal(deviceTitle({ name: "", device: "" }), "Unknown device");
  assert.equal(limitSummary(3, 2), "2 of 3 devices in use");
  assert.equal(limitSummary(1, 1), "1 of 1 device in use");
  assert.equal(limitSummary(0, 4), "No limit · 4 devices used");
  const oldest = longestUnused([{ id: "a", last_seen: "2026-12-15T10:00:00Z" }, { id: "b", last_seen: "2026-12-01T10:00:00Z" }, { id: "c", last_seen: "2026-12-10T10:00:00Z" }]);
  assert.equal(oldest?.id, "b");
  assert.equal(longestUnused([]), null);
  assert.equal(maskEmail("indra@gmail.com"), "i****@gmail.com");
  assert.equal(maskEmail("ab@x.in"), "a***@x.in");
  assert.equal(cleanCode(" 1234 5678 9"), "12345678");
  assert.equal(codeReady("123456"), true);
  assert.equal(codeReady("12345678"), true);
  assert.equal(codeReady("12345"), false);
});

test("what a refused device is told", () => {
  const full = refusalWords({ reason: "limit", limit: 2 });
  assert.equal(full.title, "This device is not on the admin portal's list");
  assert.match(full.body, /can be used on 2 devices, and all are already taken/);
  assert.match(full.body, /code sent to the login email/);
  assert.match(refusalWords({ reason: "limit", limit: 1 }).body, /on 1 device, and it is already taken/);
  const gone = refusalWords({ reason: "removed", limit: 0, removed_by: "Removed by Office Admin", removed_at: "2026-12-15T11:00:00Z" });
  assert.equal(gone.title, "This device was removed from the admin portal");
  assert.match(gone.body, /^Removed by Office Admin on 15 Dec 2026, 4:30 pm\./);
});

test("a refusal kept between pages is read back safely", () => {
  assert.equal(readRefusal(null), null);
  assert.equal(readRefusal({ ok: true }), null);
  assert.equal(readRefusal({ ok: false, reason: "other" }), null);
  const back = readRefusal({ ok: false, reason: "limit", limit: "2", email: "a@b.in", devices: [{ id: "d1", device: "Chrome", name: 5 }, { id: "" }, "x", null] });
  assert.deepEqual(back, { ok: false, reason: "limit", limit: 2, removed_at: null, removed_by: "", email: "a@b.in",
    devices: [{ id: "d1", device: "Chrome", name: "", first_seen: "", last_seen: "" }] });
});

test("the demo follows the database: first N in, the next refused, removal, allow again, swap, forget, limit", () => {
  let store: DemoStore = { limit: 0, devices: [] };
  const step = (key: string, device: string, swap: string | null = null) => {
    const out = demoCheckIn(store, key, device, AT, "owner@test.local", swap);
    store = out.store;
    return out.result;
  };
  const a = step(KEY("a"), "Chrome on Windows");
  const b = step(KEY("b"), "Chrome on Android phone");
  assert.ok(a.ok && b.ok);
  assert.equal(store.devices.length, 2);
  assert.throws(() => demoSetLimit(store, 1, "owner@test.local"), /owner@test.local is used on 2 devices: remove 1 of them first, or set the limit to at least 2/);
  store = demoSetLimit(store, 2, "owner@test.local");
  const c = step(KEY("c"), "Safari on iPhone");
  assert.equal(c.ok, false);
  assert.ok(!c.ok && c.reason === "limit" && c.devices.length === 2);
  assert.equal(store.devices.length, 2, "a refused device is not added");
  const bId = store.devices[1]!.id;
  assert.throws(() => demoManage(store, "remove", store.devices[0]!.id, KEY("a"), "Office Admin", AT), /device you are using/);
  store = demoManage(store, "remove", bId, KEY("a"), "Office Admin", AT);
  const back = step(KEY("b"), "Chrome on Android phone");
  assert.ok(!back.ok && back.reason === "removed" && back.removed_by === "Removed by Office Admin");
  store = demoManage(store, "allow", bId, KEY("a"), "Office Admin", AT);
  assert.equal(step(KEY("b"), "Chrome on Android phone").ok, true);
  // The iPhone takes the phone's place with an email code.
  const swapped = step(KEY("c"), "Safari on iPhone", bId);
  assert.ok(swapped.ok && swapped.swapped === "Chrome on Android phone");
  assert.equal(store.devices.find((d) => d.id === bId)?.removed_by, "Swapped for Safari on iPhone with a code sent to the login email");
  assert.throws(() => demoManage(store, "allow", bId, KEY("a"), "Office Admin", AT), /All 2 places are taken/);
  assert.throws(() => demoManage(store, "forget", store.devices[0]!.id, KEY("a"), "Office Admin", AT), /Remove the device first/);
  store = demoManage(store, "forget", bId, KEY("a"), "Office Admin", AT);
  assert.equal(store.devices.length, 2);
  store = demoManage(store, "rename", store.devices[0]!.id, KEY("a"), "Office Admin", AT, "  Office   laptop  ");
  assert.equal(store.devices[0]!.name, "Office laptop");
  assert.throws(() => demoSetLimit(store, -1, ""), /whole number/);
});

test("the screens are wired: every admin page checks the device, the login shows refusals, Settings holds the list", () => {
  const layout = read("src/components/panel/PanelLayout.tsx");
  assert.match(layout, /const deviceCheckOn = tone === "admin" && hydrated && Boolean\(user\);\n\s+const deviceChecked = useAdminDeviceCheck\(deviceCheckOn,/);
  assert.match(layout, /verifiedRole && Boolean\(user\?\.id\) && deviceChecked/, "the screen limit waits for the device check");
  assert.match(layout, /\(deviceCheckOn && !deviceChecked\)/, "the page waits for the first device check");
  const login = read("src/routes/admin.login.tsx");
  assert.match(login, /const device = await checkInAdminDevice\(\);\n\s+if \(device && !device\.ok\) \{ await refuse\(device, email\.trim\(\)\.toLowerCase\(\)\); return; \}/);
  assert.match(login, /<AdminDeviceRefused /);
  // With a limit there is no grace in the database: a sign-in tied just now opens the panel as a fresh page.
  assert.match(login, /if \(device\?\.ok && device\.fresh && device\.limit > 0\) \{[\s\S]{0,240}window\.location\.assign\("\/admin\/dashboard"\);/);
  assert.match(read("src/lib/admin-devices.ts"), /if \(result\?\.ok && result\.fresh && result\.limit > 0 && reloadOnce\(\)\) return;/);
  assert.match(read("src/routes/admin.settings.tsx"), /<AdminDevicesSettings \/>/);
  const sql = read("supabase/migrations/20261215200000_admin_device_limit.sql");
  assert.match(sql, /AND \(private\.admin_screen_blocked\(\) OR private\.admin_device_blocked\(\)\)/);
  assert.match(sql, /REVOKE ALL ON public\.admin_devices FROM PUBLIC, anon, authenticated;/);
  assert.doesNotMatch(sql, /signed_in_within/, "no time window: a password alone never gives admin rights");
});

test("My profile signs in again to check the current password: that sign-in checks this device in at once", () => {
  // What happens next, from the check-in's answer.
  assert.equal(afterSignInAgain(null), "carry-on", "not checked (offline, SQL not run): never lock anyone out");
  assert.equal(afterSignInAgain({ ok: true, limit: 0, fresh: true }), "carry-on", "no limit: admin rights never depended on it");
  assert.equal(afterSignInAgain({ ok: true, limit: 2, fresh: false }), "carry-on", "already tied to this device");
  assert.equal(afterSignInAgain({ ok: true, limit: 2, fresh: true }), "reload", "tied just now with a limit");
  assert.equal(afterSignInAgain({ ok: true, limit: 2 }), "carry-on");
  assert.equal(afterSignInAgain({ ok: false, reason: "removed", limit: 2, devices: [] }), "refused");
  // The message kept across that one reload.
  assert.deepEqual(readKeptNote({ title: " Password changed ", description: "Use the new password." }), { title: "Password changed", description: "Use the new password." });
  assert.deepEqual(readKeptNote({ title: "Check your email" }), { title: "Check your email", description: "" });
  for (const bad of [null, "x", {}, { title: "" }, { title: 5 }]) assert.equal(readKeptNote(bad), null);

  const panel = read("src/components/panel/AdminCredentials.tsx");
  assert.match(panel, /await supabase\.auth\.signInWithPassword\(\{ email, password \}\);\n\s+if \(error\) throw new Error\("The current password is not right"\);\n\s+const check = await checkInAdminDevice\(\);\n\s+const after = afterSignInAgain\(check\);/,
    "checked in right after the password is checked");
  assert.match(panel, /if \(after === "refused" && check && !check\.ok\) \{\n\s+await leaveRefusedDevice\(check, email, user\?\.id\);\n\s+logout\(\);\n\s+navigate\(\{ to: "\/admin\/login", replace: true \}\);/);
  assert.equal((panel.match(/const after = await checkCurrent\([a-zA-Z]+\);\n\s+if \(after === "refused"\) return;/g) ?? []).length, 2, "both changes stop on a refusal");
  assert.equal((panel.match(/finish\(after, \{ title: /g) ?? []).length, 2, "both changes finish through the reload rule");
  assert.match(panel, /if \(after === "reload"\) \{\n\s+keepNoteForReload\(note\);\n\s+window\.location\.reload\(\);/);
  assert.match(panel, /const note = takeNoteAfterReload\(\);\n\s+if \(note\) toast\.success\(note\.title/);
  // The panel's own refusal handling is the same step.
  assert.match(read("src/components/panel/PanelLayout.tsx"), /void leaveRefusedDevice\(refusal, user\?\.email \?\? "", user\?\.id\)\.finally\(/);
});
