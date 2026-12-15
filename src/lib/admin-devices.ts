import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { STATIC_DATA_MODE } from "@/lib/demo-mode";
import { deviceLabel } from "@/lib/admin-screens";
import { clearAdminIdleClock } from "@/lib/admin-idle";
import { forgetPanelAccess } from "@/lib/panel-menu";
import {
  demoCheckIn, demoManage, demoSetLimit, isDeviceKey, newDeviceKey, readKeptNote, readRefusal,
  type AdminDevice, type DemoStore, type DeviceCheck, type DeviceRefusal, type KeptNote,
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
/** Demo only: makes the next check-in refuse this browser ("limit" or "removed"), to try the screen. */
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
    const { data, error } = await rpc("admin_device_checkin", { _key: thisDeviceKey(), _device: deviceLabel() });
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
  const { data, error } = await rpc("admin_device_checkin", { _key: thisDeviceKey(), _device: deviceLabel(), _swap: swapId });
  if (error) throw new Error(error.message);
  const result = data as DeviceCheck;
  if (!result?.ok) throw new Error("This device could not take that place. Try again.");
  return result;
}

export async function listAdminDevices(): Promise<{ limit: number; devices: AdminDevice[] }> {
  if (STATIC_DATA_MODE) {
    const store = readDemo();
    const key = thisDeviceKey();
    return { limit: store.limit, devices: store.devices.map(({ key: k, ...d }) => ({ ...d, this_device: k === key, signed_in: d.signed_in || k === key })) };
  }
  const { data, error } = await rpc("admin_devices_list");
  if (error) throw new Error(error.message);
  const value = (data ?? {}) as { limit?: number; devices?: AdminDevice[] };
  return { limit: Number(value.limit ?? 0), devices: value.devices ?? [] };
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
