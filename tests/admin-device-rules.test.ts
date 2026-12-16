// Admin devices (client, 15 Dec 2026: "in how many devices this admin portal can be accessible also need to be set
// accurately by admin"): the words and checks of the screens, and the demo copy of the database's rules (the database
// itself is checked by tests/db/admin-device-limit.db-test.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  afterSignInAgain, cleanCode, codeReady, deviceTitle, readKeptNote, demoCheckIn, demoManage, demoSetLimit, isDeviceKey, limitSummary, longestUnused, maskEmail,
  newDeviceKey, parseDeviceLimit, readRefusal, refusalWords, type DemoStore,
  accuracyText, deviceModelLabel, deviceStatus, eventWords, isPublicIp, mapLink, placeFromFreeIpApi, placeFromIpapi, placeText, type ActivityKind,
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
  assert.deepEqual(back, { ok: false, reason: "limit", limit: 2, removed_at: null, removed_by: "", signed_out_at: null, signed_out_by: "", email: "a@b.in",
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
  // The password change signs in again; the email change has its password checked by the database (15 Dec 2026,
  // tests/admin-signout-email.test.ts), so it makes no new sign-in.
  assert.equal((panel.match(/const after = await checkCurrent\([a-zA-Z]+\);\n\s+if \(after === "refused"\) return;/g) ?? []).length, 1, "the password change stops on a refusal");
  assert.equal((panel.match(/finish\(after, \{\s+title: /g) ?? []).length, 1, "the password change finishes through the reload rule");
  assert.match(panel, /if \(after === "reload"\) \{\n\s+keepNoteForReload\(note\);\n\s+window\.location\.reload\(\);/);
  assert.match(panel, /const note = takeNoteAfterReload\(\);\n\s+if \(note\) toast\.success\(note\.title/);
  // The panel's own refusal handling is the same step.
  assert.match(read("src/components/panel/PanelLayout.tsx"), /void leaveRefusedDevice\(refusal, user\?\.email \?\? "", user\?\.id\)\.finally\(/);
});

test("where the admin portal is used: the town, the exact place and the map", () => {
  assert.equal(placeText({ city: "Challakere", region: "Karnataka", country: "India" }), "Challakere, Karnataka, India");
  assert.equal(placeText({ city: "Singapore", region: "Singapore", country: "Singapore" }), "Singapore", "no repeats");
  assert.equal(placeText({ city: " ", region: "", country: "India" }), "India");
  assert.equal(placeText(null), "");
  assert.equal(accuracyText(24.6), "±25 m");
  assert.equal(accuracyText(1234), "±1.2 km");
  assert.equal(accuracyText(25_000), "±25 km");
  for (const none of [0, -3, null, undefined, Number.NaN]) assert.equal(accuracyText(none), "");
  assert.equal(mapLink(14.3122, 76.6516), "https://www.google.com/maps?q=14.312200,76.651600");
});

test("the history's words: refusals are the red lines", () => {
  const kinds: ActivityKind[] = ["signin", "moved", "refused-limit", "refused-removed", "swap", "removed", "allowed", "located"];
  assert.deepEqual(kinds.filter((kind) => eventWords(kind).refused), ["refused-limit", "refused-removed"]);
  assert.equal(eventWords("refused-limit").label, "Refused: all places taken");
  assert.equal(eventWords("moved").label, "New internet address");
  for (const kind of kinds) assert.ok(eventWords(kind).label.length > 0);
});

test("the device name carries the phone model when Chrome on Android tells it", () => {
  assert.equal(deviceModelLabel("Chrome on Android phone", { model: "SM-S918B", platform: "Android", platformVersion: "14.0.0" }),
    "Chrome on Android phone · SM-S918B · Android 14");
  assert.equal(deviceModelLabel("Chrome on Windows", { model: "", platform: "Windows", platformVersion: "15.0.0" }), "Chrome on Windows");
  assert.equal(deviceModelLabel("Safari on iPhone", null), "Safari on iPhone");
  assert.ok(deviceModelLabel("Chrome on Android phone", { model: "x".repeat(300), platform: "Android", platformVersion: "13" }).length <= 120);
});

test("only public internet addresses are looked up", () => {
  for (const ip of ["49.37.10.20", "106.51.2.3", "2401:4900:1c2a::1"]) assert.equal(isPublicIp(ip), true, ip);
  for (const ip of ["10.0.0.4", "192.168.1.9", "172.20.1.1", "127.0.0.1", "100.64.0.1", "169.254.1.1", "0.0.0.0", "300.1.1.1",
    "::1", "fd00::1", "fe80::1", "", "not-an-ip", "1.2.3"]) assert.equal(isPublicIp(ip), false, ip);
});

test("the lookup services' answers become a town; errors and junk become nothing", () => {
  assert.deepEqual(placeFromIpapi({ ip: "49.37.10.20", city: "Bengaluru", region: "Karnataka", country_name: "India", latitude: 12.97, longitude: "77.59", org: "Reliance Jio" }),
    { city: "Bengaluru", region: "Karnataka", country: "India", lat: 12.97, lng: 77.59, network: "Reliance Jio" });
  assert.equal(placeFromIpapi({ error: true, reason: "RateLimited" }), null);
  assert.equal(placeFromIpapi({ ip: "1.1.1.1" }), null, "no town, no country");
  assert.equal(placeFromIpapi("Too many requests"), null);
  assert.deepEqual(placeFromIpapi({ city: "X", country_name: "India", latitude: 999, longitude: null, org: 5 }),
    { city: "X", region: "", country: "India", lat: null, lng: null, network: "" });
  assert.deepEqual(placeFromFreeIpApi({ cityName: "Mysuru", regionName: "Karnataka", countryName: "India", latitude: 12.29, longitude: 76.63, asName: "AIRTEL" }),
    { city: "Mysuru", region: "Karnataka", country: "India", lat: 12.29, lng: 76.63, network: "AIRTEL" });
  assert.equal(placeFromFreeIpApi(null), null);
});

test("the places are wired: My profile and Settings show them, the server sends only the address, the panel asks once", () => {
  const profile = read("src/routes/admin.profile.tsx");
  assert.match(profile, /<AdminCredentials[^\n]+\n\s+<AdminDevicePlaces \/>/, "right below Login and password");
  assert.match(read("src/routes/admin.settings.tsx"), /<AdminDevicesSettings \/><\/div>\n\s+<div className="mt-6"><AdminDevicePlaces \/>/);
  assert.match(read("src/components/panel/PanelLayout.tsx"), /tone === "admin" && deviceChecked && <AdminLocationAsk \/>/);
  const server = read("src/lib/admin-places.functions.ts");
  assert.match(server, /\.middleware\(\[requireSupabaseAuth\]\)/);
  assert.match(server, /`https:\/\/ipapi\.co\/\$\{address\}\/json\/`/);
  assert.match(server, /`https:\/\/freeipapi\.com\/api\/json\/\$\{address\}`/);
  const code = server.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  assert.doesNotMatch(code, /email|full_name|user_id|key=|apikey|token/i, "only the address leaves the website");
  assert.equal((code.match(/fetchJson\(`/g) ?? []).length, 2, "two lookups, both by address only");
  assert.match(server, /if \(!isPublicIp\(ip\)\)/);
  const client = read("src/lib/admin-devices.ts");
  assert.match(client, /getHighEntropyValues\(\["model", "platformVersion"\]\)/);
  assert.match(client, /permission\?\.state !== "granted"\) return;/, "refreshed silently only while the browser allows it");
  assert.match(client, /rpc\("admin_device_locate"/);
  const sql = read("supabase/migrations/20261215210000_admin_device_places.sql");
  for (const name of ["admin_device_activity", "admin_ip_places_todo", "admin_ip_places_save", "admin_device_locate"]) {
    assert.match(sql, new RegExp(`REVOKE ALL ON FUNCTION public\\.${name}\\([^)]*\\) FROM PUBLIC, anon;`), name);
  }
  assert.match(sql, /REVOKE ALL ON public\.admin_device_events FROM PUBLIC, anon, authenticated;/);
  assert.match(sql, /REVOKE ALL ON public\.ip_places FROM PUBLIC, anon, authenticated;/);
});

test("a device is open now when it checked in during the last 3 minutes", () => {
  const now = Date.parse("2026-12-15T12:00:00.000Z");
  const at = (minutes: number) => new Date(now - minutes * 60_000).toISOString();
  assert.equal(deviceStatus({ removed_at: null, signed_in: true, last_seen: at(1) }, now), "open");
  assert.equal(deviceStatus({ removed_at: null, signed_in: true, last_seen: at(4) }, now), "signed-in");
  assert.equal(deviceStatus({ removed_at: null, signed_in: false, last_seen: at(0) }, now), "signed-out");
  assert.equal(deviceStatus({ removed_at: at(10), signed_in: true, last_seen: at(0) }, now), "removed");
  assert.equal(deviceStatus({ removed_at: null, signed_in: true, last_seen: "" }, now), "signed-in");
});
