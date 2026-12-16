import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { STATIC_DATA_MODE } from "@/lib/demo-mode";
import { deviceLabel } from "@/lib/admin-screens";
import { clearAdminIdleClock } from "@/lib/admin-idle";
import { forgetPanelAccess } from "@/lib/panel-menu";
import {
  demoCheckIn, demoManage, demoSetLimit, demoSignOutLogin, deviceModelLabel, deviceTitle, isDeviceKey, newDeviceKey, readKeptNote, readRefusal,
  type ActivityDevice, type ActivityEvent, type AdminActivity, type AdminDevice, type DemoStore, type DeviceCheck,
  type DeviceGeo, type DeviceRefusal, type IpPlace, type KeptNote,
} from "@/lib/admin-device-rules";

export * from "@/lib/admin-device-rules";

/*
 * Admin devices (client, 15 Dec 2026): only the devices on the list may use the admin portal, as many as the admin
 * sets in Settings › Security (0 = no limit). The database decides (admin_device_checkin, migration
 * 20261215200000_admin_device_limit.sql) and refuses admin rights to a device that is not on the list. This browser
 * keeps its own random key; clearing the site's data makes it a new device. The static demo keeps a pretend list in
 * this browser so the screens can be tried.
 */

const KEY_STORE = "gb-admin-device-key";
const REFUSAL_STORE = "gb-admin-device-refused";
const DEMO_STORE = "gb-demo-admin-devices";
/** Demo only: makes the next check-in refuse this browser ("limit", "removed" or "signed-out"), to try the screen. */
export const DEMO_REFUSE = "gb-demo-admin-device-refuse";
const CHECK_EVERY_MS = 60_000;

type Rpc = (name: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>;
const rpc: Rpc = (name, args) => (supabase.rpc as unknown as Rpc).call(supabase, name, args ?? {});

/** This browser's device key, made on first use. */
export function thisDeviceKey(): string {
  try {
    const saved = window.localStorage.getItem(KEY_STORE);
    if (isDeviceKey(saved)) return saved;
    const key = newDeviceKey((length) => window.crypto.getRandomValues(new Uint8Array(length)));
    window.localStorage.setItem(KEY_STORE, key);
    return key;
  } catch {
    // Storage blocked: a key for this visit only (the device then counts as new next time).
    return newDeviceKey((length) => window.crypto.getRandomValues(new Uint8Array(length)));
  }
}

/* ---------- static demo ---------- */
const demoNow = () => new Date().toISOString();
function readDemo(): DemoStore {
  try {
    const saved = JSON.parse(window.localStorage.getItem(DEMO_STORE) ?? "null") as DemoStore | null;
    if (saved && Array.isArray(saved.devices)) return saved;
  } catch { /* start again */ }
  const day = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
  return {
    limit: 0,
    devices: [
      { id: "demo-phone", key: "demo-phone-key-000000000000000000000000", email: "owner@grainbazar.com", device: "Chrome on Android phone", name: "Owner's phone", first_seen: day(20), last_seen: day(1), last_ip: "49.37.10.20", removed_at: null, removed_by: "", signed_in: true },
      { id: "demo-office", key: "demo-office-key-00000000000000000000000", email: "owner@grainbazar.com", device: "Edge on Windows", name: "Challakere office PC", first_seen: day(12), last_seen: day(3), last_ip: "106.51.2.3", removed_at: null, removed_by: "", signed_in: false },
    ],
  };
}
const writeDemo = (store: DemoStore) => { try { window.localStorage.setItem(DEMO_STORE, JSON.stringify(store)); } catch { /* this visit */ } };

/* ---------- the database ---------- */

/** This device's check-in. Null when it could not be checked (offline, or the SQL not run yet): never lock anyone out then. */
export async function checkInAdminDevice(): Promise<DeviceCheck | null> {
  if (STATIC_DATA_MODE) {
    const forced = (() => { try { return window.localStorage.getItem(DEMO_REFUSE); } catch { return null; } })();
    const store = readDemo();
    if (forced === "signed-out") {
      return { ok: false, reason: "signed-out", limit: store.limit, signed_out_at: demoNow(), signed_out_by: "Office Admin", devices: [] };
    }
    if (forced === "limit" || forced === "removed") {
      const choices = store.devices.filter((d) => !d.removed_at).map(({ id, device, name, first_seen, last_seen }) => ({ id, device, name, first_seen, last_seen }));
      return forced === "removed"
        ? { ok: false, reason: "removed", limit: store.limit, removed_at: demoNow(), removed_by: "Removed by Office Admin", devices: choices }
        : { ok: false, reason: "limit", limit: Math.max(1, store.limit || choices.length), devices: choices };
    }
    const { store: next, result } = demoCheckIn(store, thisDeviceKey(), deviceLabel(), demoNow(), "owner@grainbazar.com");
    writeDemo(next);
    return result;
  }
  try {
    const { data, error } = await rpc("admin_device_checkin", { _key: thisDeviceKey(), _device: await thisDeviceLabel() });
    if (error || !data || typeof data !== "object") return null;
    return data as DeviceCheck;
  } catch {
    return null;
  }
}

/** After a sign-in with a code sent to the login email: this device takes the place of `swapId`. Throws on refusal. */
export async function swapInAdminDevice(swapId: string): Promise<DeviceCheck> {
  if (STATIC_DATA_MODE) {
    const { store, result } = demoCheckIn(readDemo(), thisDeviceKey(), deviceLabel(), demoNow(), "owner@grainbazar.com", swapId);
    writeDemo(store);
    try { window.localStorage.removeItem(DEMO_REFUSE); } catch { /* fine */ }
    return result;
  }
  const { data, error } = await rpc("admin_device_checkin", { _key: thisDeviceKey(), _device: await thisDeviceLabel(), _swap: swapId });
  if (error) throw new Error(error.message);
  const result = data as DeviceCheck;
  if (!result?.ok) throw new Error("This device could not take that place. Try again.");
  return result;
}

export async function listAdminDevices(): Promise<{ limit: number; devices: AdminDevice[] }> {
  if (STATIC_DATA_MODE) {
    const store = readDemo();
    const key = thisDeviceKey();
    return {
      limit: store.limit,
      devices: store.devices.map(({ key: k, ...d }) => {
        const ip = d.last_ip || (k === key ? DEMO_HERE_IP : "");
        return { ...d, last_ip: ip, user_id: "demo-admin", place: DEMO_PLACES[ip] ?? null, this_device: k === key, signed_in: d.signed_in || k === key };
      }),
    };
  }
  const { data, error } = await rpc("admin_devices_list");
  if (error) throw new Error(error.message);
  const value = (data ?? {}) as { limit?: number; devices?: AdminDevice[] };
  return { limit: Number(value.limit ?? 0), devices: value.devices ?? [] };
}

/** Sign out now: every sign-in of that device (of any admin login) ends at once; it stays allowed. How many ended. */
export async function signOutAdminDevice(id: string): Promise<number> {
  if (STATIC_DATA_MODE) {
    if (id === DEMO_OTHER_DEVICE) {
      const was = demoOther().signed_in ? 1 : 0;
      writeJson(DEMO_OTHER_STORE, { signed_in: false, signed_out_at: demoNow(), signed_out_by: "Office Admin" });
      if (was) addDemoEvent("signed-out", DEMO_OTHER_DEVICE, "Accounts desk PC", DEMO_OTHER_LOGIN.email);
      return was;
    }
    const store = readDemo();
    const device = store.devices.find((d) => d.id === id);
    const was = device?.signed_in && device.key !== thisDeviceKey() ? 1 : 0;
    writeDemo(demoManage(store, "sign-out", id, thisDeviceKey(), "Office Admin", demoNow()));
    if (was && device) addDemoEvent("signed-out", device.id, deviceTitle(device), device.email ?? "");
    return was;
  }
  const { data, error } = await rpc("admin_device_sign_out", { _id: id });
  if (error) throw new Error(error.message);
  return Number((data as { signed_out?: number } | null)?.signed_out ?? 0);
}

/** Sign out all: your own login = every other device; another admin login = every device. How many sign-ins ended. */
export async function signOutAdminLogin(userId: string): Promise<number> {
  if (STATIC_DATA_MODE) {
    if (userId === DEMO_OTHER_LOGIN.user_id) return signOutAdminDevice(DEMO_OTHER_DEVICE);
    const before = readDemo();
    const { store, count } = demoSignOutLogin(before, "owner@grainbazar.com", thisDeviceKey(), "Office Admin", demoNow());
    writeDemo(store);
    for (const d of before.devices) {
      if (d.signed_in && !d.removed_at && d.key !== thisDeviceKey()) addDemoEvent("signed-out", d.id, deviceTitle(d), d.email ?? "");
    }
    return count;
  }
  const { data, error } = await rpc("admin_sign_out_login", { _user_id: userId });
  if (error) throw new Error(error.message);
  return Number((data as { signed_out?: number } | null)?.signed_out ?? 0);
}

export async function manageAdminDevice(action: "rename" | "remove" | "allow" | "forget", id: string, name = "") {
  if (STATIC_DATA_MODE) { writeDemo(demoManage(readDemo(), action, id, thisDeviceKey(), "Office Admin", demoNow(), name)); return; }
  const { error } = await rpc("admin_device_manage", { _action: action, _id: id, _name: name });
  if (error) throw new Error(error.message);
}

/** Saves the limit; with a limit, admin sign-ins on no allowed device end at once (`signedOut` of them). */
export async function setAdminDeviceLimit(limit: number): Promise<{ limit: number; signedOut: number }> {
  if (STATIC_DATA_MODE) { writeDemo(demoSetLimit(readDemo(), limit, "owner@grainbazar.com")); return { limit, signedOut: 0 }; }
  const { data, error } = await rpc("admin_device_set_limit", { _limit: limit });
  if (error) throw new Error(error.message);
  const value = (data ?? {}) as { limit?: number; signed_out?: number };
  return { limit: Number(value.limit ?? limit), signedOut: Number(value.signed_out ?? 0) };
}


/* ---------- where the admin portal is used ---------- */

let labelCache: string | null = null;
type HighEntropy = { model?: string; platform?: string; platformVersion?: string };
/** This browser's words for itself; on Chrome for Android with the phone model ("… · SM-S918B · Android 14"). */
export async function thisDeviceLabel(): Promise<string> {
  if (labelCache) return labelCache;
  let hints: HighEntropy | null = null;
  try {
    const data = (navigator as Navigator & { userAgentData?: { getHighEntropyValues?: (keys: string[]) => Promise<HighEntropy> } }).userAgentData;
    if (data?.getHighEntropyValues) {
      hints = await Promise.race([
        data.getHighEntropyValues(["model", "platformVersion"]),
        new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 1500)),
      ]);
    }
  } catch {
    hints = null;
  }
  labelCache = deviceModelLabel(deviceLabel(), hints);
  return labelCache;
}

const DEMO_GEO_STORE = "gb-demo-admin-device-geo";
const DEMO_EVENTS_STORE = "gb-demo-admin-device-events";
/** Demo only: show the one-time "share this device's place" question (it is off in the demo otherwise). */
export const DEMO_ASK_LOCATION = "gb-demo-ask-location";
const DEMO_PLACES: Record<string, IpPlace> = {
  "49.37.10.20": { city: "Bengaluru", region: "Karnataka", country: "India", lat: 12.9716, lng: 77.5946, network: "Reliance Jio Infocomm" },
  "106.51.2.3": { city: "Challakere", region: "Karnataka", country: "India", lat: 14.3122, lng: 76.6516, network: "Atria Convergence Technologies" },
  "103.21.58.4": { city: "Davanagere", region: "Karnataka", country: "India", lat: 14.4644, lng: 75.9218, network: "BSNL" },
  "157.45.9.9": { city: "Mysuru", region: "Karnataka", country: "India", lat: 12.2958, lng: 76.6394, network: "Bharti Airtel" },
};
const DEMO_HERE_IP = "103.21.58.4";
function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}
const writeJson = (key: string, value: unknown) => { try { window.localStorage.setItem(key, JSON.stringify(value)); } catch { /* this visit */ } };

/** Demo only: a second admin login with one device, to try Sign out all devices on another login. */
const DEMO_OTHER_STORE = "gb-demo-admin-other-login";
const DEMO_OTHER_LOGIN = { user_id: "demo-accounts", email: "accounts@grainbazar.com", name: "Accounts desk" };
const DEMO_OTHER_DEVICE = "demo-accounts-pc";
type DemoOther = { signed_in: boolean; signed_out_at: string | null; signed_out_by: string };
const demoOther = () => readJson<DemoOther>(DEMO_OTHER_STORE, { signed_in: true, signed_out_at: null, signed_out_by: "" });
function addDemoEvent(kind: ActivityEvent["kind"], deviceId: string, device: string, email: string) {
  const kept = readJson<ActivityEvent[]>(DEMO_EVENTS_STORE, []);
  const at = demoNow();
  const detail = kind === "signed-out" ? "Signed out by Office Admin" : "";
  writeJson(DEMO_EVENTS_STORE, [{ id: `${kind}-${deviceId}-${Date.now()}`, at, email, kind, device_id: deviceId, device, ip: "", detail, place: null }, ...kept].slice(0, 20));
}

function demoActivity(): AdminActivity {
  const store = readDemo();
  const key = thisDeviceKey();
  const geo = readJson<Record<string, DeviceGeo>>(DEMO_GEO_STORE, {});
  const email = "owner@grainbazar.com";
  const devices: ActivityDevice[] = store.devices.map(({ key: k, ...d }) => {
    const ip = d.last_ip || (k === key ? DEMO_HERE_IP : "");
    return { ...d, last_ip: ip, user_id: "demo-admin", this_device: k === key, signed_in: d.signed_in || k === key, place: DEMO_PLACES[ip] ?? null, geo: geo[d.id] ?? null };
  });
  const other = demoOther();
  const otherDevice: ActivityDevice = {
    id: DEMO_OTHER_DEVICE, user_id: DEMO_OTHER_LOGIN.user_id, email: DEMO_OTHER_LOGIN.email, device: "Chrome on Windows", name: "Accounts desk PC",
    first_seen: new Date(Date.now() - 9 * 86_400_000).toISOString(), last_seen: new Date(Date.now() - 40 * 60_000).toISOString(), last_ip: "157.45.9.9",
    removed_at: null, removed_by: "", this_device: false, signed_in: other.signed_in, signed_out_at: other.signed_out_at, signed_out_by: other.signed_out_by,
    place: DEMO_PLACES["157.45.9.9"] ?? null, geo: null,
  };
  const day = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
  const events: ActivityEvent[] = [
    ...readJson<ActivityEvent[]>(DEMO_EVENTS_STORE, []),
    ...devices.filter((d) => d.removed_at).map((d): ActivityEvent => ({
      id: `removed-${d.id}`, at: d.removed_at ?? day(0), email, kind: "removed", device_id: d.id, device: deviceTitle(d), ip: "", detail: d.removed_by, place: null,
    })),
    ...devices.map((d): ActivityEvent => ({
      id: `signin-${d.id}`, at: d.last_seen, email, kind: "signin", device_id: d.id, device: deviceTitle(d), ip: d.last_ip, detail: "", place: DEMO_PLACES[d.last_ip] ?? null,
    })),
    { id: "refused-1", at: day(2), email, kind: "refused-limit" as const, device_id: null, device: "Safari on iPhone", ip: "157.45.9.9", detail: "All 2 places were taken", place: DEMO_PLACES["157.45.9.9"] ?? null },
  ].sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, 50);
  return {
    limit: store.limit,
    logins: [
      { user_id: "demo-admin", email, name: "Office Admin", me: true, in_use: devices.filter((d) => !d.removed_at).length,
        sessions: devices.filter((d) => !d.removed_at && d.signed_in).length },
      { ...DEMO_OTHER_LOGIN, me: false, in_use: 1, sessions: other.signed_in ? 1 : 0 },
    ],
    devices: [...devices, otherDevice],
    events,
    places_missing: 0,
  };
}

/** Every admin login, its devices with their places, and the last 50 lines of history. */
export async function listAdminActivity(): Promise<AdminActivity> {
  if (STATIC_DATA_MODE) return demoActivity();
  const { data, error } = await rpc("admin_device_activity");
  if (error) throw new Error(error.message);
  const value = (data ?? {}) as Partial<AdminActivity>;
  return {
    limit: Number(value.limit ?? 0),
    logins: Array.isArray(value.logins) ? value.logins : [],
    devices: Array.isArray(value.devices) ? value.devices : [],
    events: Array.isArray(value.events) ? value.events : [],
    places_missing: Number(value.places_missing ?? 0),
  };
}

/** The website's server looks up the towns still missing (only the internet addresses are sent). */
export async function lookUpPlacesNow(): Promise<number> {
  if (STATIC_DATA_MODE) return 0;
  const { lookUpAdminPlaces } = await import("@/lib/admin-places.functions");
  const done = await lookUpAdminPlaces();
  return Number(done?.lookedUp ?? 0);
}

const ASK_STORE = "gb-admin-location";
const LOCATED_AT = "gb-admin-location-at";
export type LocationAnswer = "shared" | "declined" | null;
export function locationAnswer(): LocationAnswer {
  try {
    const value = window.localStorage.getItem(ASK_STORE);
    return value === "shared" || value === "declined" ? value : null;
  } catch {
    return null;
  }
}
export function setLocationAnswer(answer: "shared" | "declined") {
  try { window.localStorage.setItem(ASK_STORE, answer); } catch { /* asked again next visit */ }
}
/** The one-time question can be asked here (a browser with location; in the demo only when a test asks for it). */
export function canAskLocation(): boolean {
  if (typeof navigator === "undefined" || !("geolocation" in navigator)) return false;
  if (!STATIC_DATA_MODE) return true;
  try { return window.localStorage.getItem(DEMO_ASK_LOCATION) === "1"; } catch { return false; }
}

function currentPosition(): Promise<GeolocationPosition> {
  return new Promise((resolve, reject) => {
    if (!("geolocation" in navigator)) { reject(new Error("This browser cannot share its place.")); return; }
    navigator.geolocation.getCurrentPosition(resolve, (failure) => {
      reject(new Error(failure.code === 1
        ? "Location is not allowed for grainbazar.com on this device. Allow it in the browser's site settings, then try again."
        : failure.code === 3 ? "Finding this device's place took too long. Try again." : "This device could not find its place right now."));
    }, { enableHighAccuracy: true, timeout: 20_000, maximumAge: 300_000 });
  });
}

/** This device shares its exact place with head office (the browser asks its user first). */
export async function shareThisDeviceLocation(): Promise<{ label: string; accuracy: number }> {
  const { latitude: lat, longitude: lng, accuracy } = (await currentPosition()).coords;
  const metres = Math.round(accuracy || 0);
  let label = "";
  if (!STATIC_DATA_MODE) {
    try {
      const { reverseGeocode } = await import("@/lib/geocode.functions");
      const found = await reverseGeocode({ data: { lat, lng } });
      label = [found.line, found.city, found.state].map((part) => part.trim()).filter(Boolean)
        .filter((part, index, all) => all.indexOf(part) === index).join(", ").slice(0, 160);
    } catch { /* the map position is enough */ }
    const { error } = await rpc("admin_device_locate", { _lat: lat, _lng: lng, _accuracy: metres, _label: label });
    if (error) throw new Error(error.message);
  } else {
    const store = readDemo();
    const mine = store.devices.find((d) => d.key === thisDeviceKey() && !d.removed_at);
    if (!mine) throw new Error("This device is not on the list yet: reload the page, then try again");
    const at = demoNow();
    writeJson(DEMO_GEO_STORE, { ...readJson<Record<string, DeviceGeo>>(DEMO_GEO_STORE, {}), [mine.id]: { lat, lng, accuracy_m: metres, label, at } });
    const coords = `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
    writeJson(DEMO_EVENTS_STORE, [{ id: `located-${at}`, at, email: "owner@grainbazar.com", kind: "located", device_id: mine.id, device: deviceTitle(mine), ip: DEMO_HERE_IP, detail: coords, place: DEMO_PLACES[DEMO_HERE_IP] ?? null },
      ...readJson<ActivityEvent[]>(DEMO_EVENTS_STORE, [])].slice(0, 20));
  }
  setLocationAnswer("shared");
  try { window.localStorage.setItem(LOCATED_AT, String(Date.now())); } catch { /* fine */ }
  return { label, accuracy: metres };
}

/** A device that shared its place updates it every 6 hours, without asking again (only while the browser allows it). */
async function refreshLocationIfAllowed() {
  if (STATIC_DATA_MODE || locationAnswer() !== "shared") return;
  try {
    if (Date.now() - Number(window.localStorage.getItem(LOCATED_AT) ?? 0) < 6 * 3_600_000) return;
    const permission = await navigator.permissions?.query({ name: "geolocation" as PermissionName });
    if (permission?.state !== "granted") return;
    window.localStorage.setItem(LOCATED_AT, String(Date.now()));
    await shareThisDeviceLocation();
  } catch { /* next time */ }
}

/* ---------- the refusal, carried from an admin page to the login page in this tab ---------- */
export function keepRefusal(refusal: DeviceRefusal, email: string) {
  try { window.sessionStorage.setItem(REFUSAL_STORE, JSON.stringify({ ...refusal, email })); } catch { /* the login page then shows the plain form */ }
}
export function takeRefusal() {
  try {
    const raw = window.sessionStorage.getItem(REFUSAL_STORE);
    return raw ? readRefusal(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}
export function forgetRefusal() {
  try { window.sessionStorage.removeItem(REFUSAL_STORE); } catch { /* fine */ }
}

/**
 * This device is not on the list (the database has already ended its sign-in): keep why for the admin login page and
 * end the sign-in in this browser too. The caller then forgets the user and opens /admin/login.
 */
export async function leaveRefusedDevice(refusal: DeviceRefusal, email: string, userId?: string): Promise<void> {
  keepRefusal(refusal, email);
  if (userId) clearAdminIdleClock(userId);
  forgetPanelAccess();
  await supabase.auth.signOut({ scope: "local" }).catch(() => undefined);
}

/** A message to show after the page loads again (My profile: "Password changed"). */
const NOTE_STORE = "gb-admin-note-after-reload";
export function keepNoteForReload(note: KeptNote) {
  try { window.sessionStorage.setItem(NOTE_STORE, JSON.stringify(note)); } catch { /* the message is lost, the change is not */ }
}
export function takeNoteAfterReload(): KeptNote | null {
  try {
    const raw = window.sessionStorage.getItem(NOTE_STORE);
    window.sessionStorage.removeItem(NOTE_STORE);
    return raw ? readKeptNote(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

/** When this tab last found its device on the list: pages opened soon after show at once (and check again behind). */
let okAt = 0;

/**
 * With a limit, a sign-in has no admin rights until it checks in from an allowed device, so whatever this page loaded
 * before its first check-in came back empty: load the page again, once (the login page already does this itself).
 */
const RELOADED_STORE = "gb-admin-device-reloaded";
function reloadOnce(): boolean {
  if (STATIC_DATA_MODE) return false;
  try {
    const last = Number(window.sessionStorage.getItem(RELOADED_STORE) ?? 0);
    if (Date.now() - last < 60_000) return false;
    window.sessionStorage.setItem(RELOADED_STORE, String(Date.now()));
  } catch {
    return false;
  }
  window.location.reload();
  return true;
}

/**
 * Checks this device in now, every minute and when the page comes back into view. Until the first answer, `checked`
 * is false (unless the device was found on the list in the last 5 minutes). `onRefused` runs when the database says
 * this device is not on the list (its sign-in has already been ended there).
 */
export function useAdminDeviceCheck(enabled: boolean, onRefused: (refusal: DeviceRefusal) => void) {
  const [checked, setChecked] = useState(() => Date.now() - okAt < 300_000);
  const refused = useRef(onRefused);
  refused.current = onRefused;
  const check = useCallback(async () => {
    const result = await checkInAdminDevice();
    if (result && !result.ok) { okAt = 0; refused.current(result); return; }
    if (result?.ok && result.fresh && result.limit > 0 && reloadOnce()) return;
    // On the list, or it could not be checked (never lock anyone out on an error).
    okAt = Date.now();
    setChecked(true);
    if (result?.ok) void refreshLocationIfAllowed();
  }, []);
  useEffect(() => {
    if (!enabled || typeof window === "undefined") return;
    void check();
    const timer = window.setInterval(() => void check(), CHECK_EVERY_MS);
    const onVisible = () => { if (document.visibilityState === "visible") void check(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [enabled, check]);
  return checked;
}
