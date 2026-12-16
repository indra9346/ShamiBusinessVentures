// Admin devices (client, 15 Dec 2026): "in how many devices this admin portal can be accessible also need to be set
// accurately by admin ... so in that many devices this portal can be accessible and operatable accurately".
//
// The rules the database applies (supabase/migrations/20261215200000_admin_device_limit.sql), the words the screens
// show, and a copy of the rules for the static demo. No app imports, so the tests load it directly.

/** A device on the admin portal's list. */
export type AdminDevice = {
  id: string;
  email: string | null;
  /** "Chrome on Windows", from the browser. */
  device: string;
  /** The admin's own name for it ("Office laptop"), or "". */
  name: string;
  first_seen: string;
  last_seen: string;
  last_ip: string;
  removed_at: string | null;
  removed_by: string;
  this_device: boolean;
  signed_in: boolean;
  /** Set when an admin signed this device out with Sign out now; cleared when it signs in again. */
  signed_out_at?: string | null;
  signed_out_by?: string;
  /** The admin login it belongs to. */
  user_id?: string;
  /** The town of its last internet address. */
  place?: IpPlace | null;
};

/** An allowed device as the "not on the list" screen sees it (no address). */
export type DeviceChoice = { id: string; device: string; name: string; first_seen: string; last_seen: string };

export type DeviceRefusal = {
  ok: false;
  /** signed-out: this sign-in was ended (Sign out now from another device, Log out, or a password change). */
  reason: "limit" | "removed" | "signed-out";
  limit: number;
  removed_at?: string | null;
  removed_by?: string;
  signed_out_at?: string | null;
  signed_out_by?: string;
  devices: DeviceChoice[];
};
/** fresh: this sign-in was tied to the device just now (with a limit, anything loaded before had no admin rights). */
export type DeviceCheck = { ok: true; limit: number; device_id?: string; swapped?: string | null; fresh?: boolean } | DeviceRefusal;

export const DEVICE_LIMIT_MAX = 9999;

/** A device key is 48 hex characters (24 random bytes); the database accepts 32-128 of [A-Za-z0-9_-]. */
export const isDeviceKey = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9_-]{32,128}$/.test(value);

export function newDeviceKey(randomBytes: (length: number) => Uint8Array): string {
  return Array.from(randomBytes(24), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** The limit typed in Settings: a whole number from 0 (no limit) to 9999, or null when it is not one. */
export function parseDeviceLimit(text: string): number | null {
  const trimmed = String(text ?? "").trim();
  if (!/^\d{1,4}$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return value >= 0 && value <= DEVICE_LIMIT_MAX ? value : null;
}

/** What a device is called on the screens: the admin's name for it, else the browser. */
export const deviceTitle = (device: Pick<DeviceChoice, "name" | "device">) => device.name.trim() || device.device.trim() || "Unknown device";

/** The allowed device unused the longest: what an email-code sign-in replaces unless another is chosen. */
export function longestUnused<T extends Pick<DeviceChoice, "last_seen">>(devices: readonly T[]): T | null {
  let pick: T | null = null;
  for (const device of devices) if (!pick || Date.parse(device.last_seen) < Date.parse(pick.last_seen)) pick = device;
  return pick;
}

/** "2 of 3 devices in use" / "No limit · 2 devices used". */
export function limitSummary(limit: number, inUse: number) {
  const devices = (count: number) => `${count} device${count === 1 ? "" : "s"}`;
  return limit > 0 ? `${inUse} of ${devices(limit)} in use` : `No limit · ${devices(inUse)} used`;
}

/** "i*******@gmail.com": where the code goes, without showing the whole address. */
export function maskEmail(email: string) {
  const [name = "", domain = ""] = String(email ?? "").trim().split("@");
  if (!name || !domain) return email;
  return `${name.slice(0, 1)}${"*".repeat(Math.max(3, name.length - 1))}@${domain}`;
}

/** An email code as typed: 6 to 8 digits, spaces dropped. */
export const cleanCode = (text: string) => String(text ?? "").replace(/\D/g, "").slice(0, 8);
export const codeReady = (code: string) => /^\d{6,8}$/.test(code);

const when = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }) : "";

/** The words on the "not on the list" screen. */
export function refusalWords(refusal: Pick<DeviceRefusal, "reason" | "limit" | "removed_at" | "removed_by" | "signed_out_at" | "signed_out_by">) {
  if (refusal.reason === "signed-out") {
    const by = refusal.signed_out_by?.trim();
    const at = when(refusal.signed_out_at);
    return {
      title: "This device was signed out of the admin portal",
      body: by
        ? `${at ? `Signed out by ${by} at ${at}` : `Signed out by ${by}`}. This device is still allowed: sign in again with the login email and password to go on.`
        : "This sign-in has ended (logged out, signed out from another device, or the password was changed). Sign in again with the login email and password to go on.",
    };
  }
  if (refusal.reason === "removed") {
    const by = refusal.removed_by?.trim();
    const at = when(refusal.removed_at);
    return {
      title: "This device was removed from the admin portal",
      body: `${[by, at ? `on ${at}` : ""].filter(Boolean).join(" ") || "An admin removed it"}. It can be used again when an admin allows it in Settings › Security, or by taking the place of an allowed device with a code sent to the login email.`,
    };
  }
  const places = refusal.limit === 1 ? "1 device" : `${refusal.limit} devices`;
  return {
    title: "This device is not on the admin portal's list",
    body: `This admin login can be used on ${places}, and ${refusal.limit === 1 ? "it is" : "all are"} already taken. An admin can remove a device in Settings › Security, or this device can take the place of one of them with a code sent to the login email.`,
  };
}

/** A refusal kept in this tab between the admin page and the login page. Anything else is null. */
export function readRefusal(raw: unknown): (DeviceRefusal & { email: string }) | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;
  if (value["ok"] !== false || (value["reason"] !== "limit" && value["reason"] !== "removed" && value["reason"] !== "signed-out")) return null;
  const devices = Array.isArray(value["devices"]) ? value["devices"] : [];
  return {
    ok: false,
    reason: value["reason"],
    limit: Number.isFinite(Number(value["limit"])) ? Math.max(0, Math.floor(Number(value["limit"]))) : 0,
    removed_at: typeof value["removed_at"] === "string" ? value["removed_at"] : null,
    removed_by: typeof value["removed_by"] === "string" ? value["removed_by"] : "",
    signed_out_at: typeof value["signed_out_at"] === "string" ? value["signed_out_at"] : null,
    signed_out_by: typeof value["signed_out_by"] === "string" ? value["signed_out_by"] : "",
    email: typeof value["email"] === "string" ? value["email"] : "",
    devices: devices.flatMap((d) => {
      if (!d || typeof d !== "object") return [];
      const item = d as Record<string, unknown>;
      if (typeof item["id"] !== "string" || !item["id"]) return [];
      return [{
        id: item["id"],
        device: typeof item["device"] === "string" ? item["device"] : "",
        name: typeof item["name"] === "string" ? item["name"] : "",
        first_seen: typeof item["first_seen"] === "string" ? item["first_seen"] : "",
        last_seen: typeof item["last_seen"] === "string" ? item["last_seen"] : "",
      }];
    }),
  };
}

/* ---------- the same rules for the static demo (no database there) ---------- */

export type DemoDevice = Omit<AdminDevice, "this_device" | "signed_in"> & { key: string; signed_in: boolean };
export type DemoStore = { limit: number; devices: DemoDevice[] };

/** One check-in, as the database does it (`swap`: an email-code sign-in takes that device's place). */
export function demoCheckIn(store: DemoStore, key: string, device: string, at: string, email: string, swap: string | null = null): { store: DemoStore; result: DeviceCheck } {
  const active = store.devices.filter((d) => !d.removed_at);
  const choices = active.map(({ id, device: label, name, first_seen, last_seen }) => ({ id, device: label, name, first_seen, last_seen }));
  const me = store.devices.find((d) => d.key === key);
  let devices = store.devices;
  let swapped: string | null = null;
  if (me && !me.removed_at) {
    // on the list
  } else if (swap) {
    const out = active.find((d) => d.id === swap && d.key !== key);
    if (!out) throw new Error("That device is no longer on the list");
    swapped = deviceTitle(out);
    devices = devices.map((d) => d.id === out.id ? { ...d, removed_at: at, removed_by: `Swapped for ${device || "another device"} with a code sent to the login email`, signed_in: false } : d);
  } else if (me) {
    return { store, result: { ok: false, reason: "removed", limit: store.limit, removed_at: me.removed_at, removed_by: me.removed_by, devices: choices } };
  } else if (store.limit > 0 && active.length >= store.limit) {
    return { store, result: { ok: false, reason: "limit", limit: store.limit, devices: choices } };
  }
  let id = me?.id ?? "";
  if (me) {
    devices = devices.map((d) => d.id === me.id ? { ...d, last_seen: at, device: device || d.device, removed_at: null, removed_by: "", signed_out_at: null, signed_out_by: "", signed_in: true } : d);
  } else {
    id = `demo-${key.slice(0, 8)}`;
    devices = [...devices, { id, key, email, device, name: "", first_seen: at, last_seen: at, last_ip: "", removed_at: null, removed_by: "", signed_in: true }];
  }
  return { store: { ...store, devices }, result: { ok: true, limit: store.limit, device_id: id, swapped } };
}

/** Rename, remove, allow again, forget or sign out, as the database does it. */
export function demoManage(store: DemoStore, action: string, id: string, thisKey: string, byName: string, at: string, name = ""): DemoStore {
  const d = store.devices.find((item) => item.id === id);
  if (!d) throw new Error("That device is no longer on the list");
  const put = (patch: Partial<DemoDevice>) => ({ ...store, devices: store.devices.map((item) => item.id === id ? { ...item, ...patch } : item) });
  if (action === "rename") return put({ name: name.replace(/\s+/g, " ").trim().slice(0, 60) });
  if (action === "remove") {
    if (d.removed_at) throw new Error("That device is already removed");
    if (d.key === thisKey) throw new Error("This is the device you are using: use Log out, or remove it from another device");
    return put({ removed_at: at, removed_by: `Removed by ${byName || "an admin"}`, signed_in: false });
  }
  if (action === "allow") {
    if (!d.removed_at) throw new Error("That device is already allowed");
    if (store.limit > 0 && store.devices.filter((item) => !item.removed_at).length >= store.limit) {
      throw new Error(`All ${store.limit} places are taken: remove a device or raise the limit first`);
    }
    return put({ removed_at: null, removed_by: "" });
  }
  if (action === "sign-out") {
    if (d.removed_at) throw new Error("That device is removed: it has no sign-ins");
    if (d.key === thisKey) throw new Error("This is the device you are using: use Log out");
    return put({ signed_in: false, signed_out_at: at, signed_out_by: byName || "an admin" });
  }
  if (action === "forget") {
    if (!d.removed_at) throw new Error("Remove the device first");
    return { ...store, devices: store.devices.filter((item) => item.id !== id) };
  }
  throw new Error(`Unknown action ${action}`);
}

/** Sign out all devices of a login (your own: all but this one), as the database does it. Returns how many were signed in. */
export function demoSignOutLogin(store: DemoStore, email: string, thisKey: string, byName: string, at: string): { store: DemoStore; count: number } {
  let count = 0;
  const devices = store.devices.map((d) => {
    if (d.email !== email || d.removed_at || d.key === thisKey || !d.signed_in) return d;
    count += 1;
    return { ...d, signed_in: false, signed_out_at: at, signed_out_by: byName || "an admin" };
  });
  return { store: { ...store, devices }, count };
}

/** The limit, as the database checks it. */
export function demoSetLimit(store: DemoStore, limit: number, email: string): DemoStore {
  if (!Number.isInteger(limit) || limit < 0 || limit > DEVICE_LIMIT_MAX) throw new Error("Enter a whole number from 0 (no limit) to 9999");
  const inUse = store.devices.filter((d) => !d.removed_at).length;
  if (limit > 0 && inUse > limit) {
    throw new Error(`${email || "An admin login"} is used on ${inUse} devices: remove ${inUse - limit} of them first, or set the limit to at least ${inUse}`);
  }
  return { ...store, limit };
}

/* ---------- signing in again on this device (My profile checks the current password that way) ---------- */

/**
 * A new sign-in has no admin rights until it is tied to this device, so it checks in at once. Refused: leave like any
 * refused device. Tied just now with a limit: whatever the page loaded in between had no admin rights, so finish the
 * change, then load the page again once. Otherwise (no limit, already tied, or not checked): carry on.
 */
export type AfterSignInAgain = "refused" | "reload" | "carry-on";
export function afterSignInAgain(check: DeviceCheck | null): AfterSignInAgain {
  if (!check) return "carry-on";
  if (!check.ok) return "refused";
  return check.fresh && check.limit > 0 ? "reload" : "carry-on";
}

/** A message kept across that one reload (sessionStorage), so "Password changed" is still shown. */
export type KeptNote = { title: string; description: string };
export function readKeptNote(raw: unknown): KeptNote | null {
  if (!raw || typeof raw !== "object") return null;
  const note = raw as { title?: unknown; description?: unknown };
  const title = typeof note.title === "string" ? note.title.trim().slice(0, 120) : "";
  if (!title) return null;
  return { title, description: typeof note.description === "string" ? note.description.slice(0, 400) : "" };
}

/* ---------- where the admin portal is used ---------- */

/** The town of an internet address (approximate: mobile data often shows another city). */
export type IpPlace = { city: string; region: string; country: string; lat: number | null; lng: number | null; network: string };
/** The exact place a device shared from its browser. */
export type DeviceGeo = { lat: number; lng: number; accuracy_m: number | null; label: string; at: string };
export type ActivityDevice = AdminDevice & { user_id: string; place: IpPlace | null; geo: DeviceGeo | null };
/** sessions: its sign-ins alive now, on any device (Sign out all is offered while there are others). */
export type ActivityLogin = { user_id: string; email: string; name: string; me: boolean; in_use: number; sessions?: number };
export type ActivityKind = "signin" | "moved" | "refused-limit" | "refused-removed" | "swap" | "removed" | "allowed" | "located"
  | "signed-out" | "email-changed" | "email-change-cancelled";
export type ActivityEvent = {
  id: number | string; at: string; email: string | null; kind: ActivityKind; device_id: string | null; device: string;
  ip: string; detail: string; place: IpPlace | null;
};
export type AdminActivity = { limit: number; logins: ActivityLogin[]; devices: ActivityDevice[]; events: ActivityEvent[]; places_missing: number };

/** "Challakere, Karnataka, India" (no repeats), or "". */
export function placeText(place: Pick<IpPlace, "city" | "region" | "country"> | null | undefined): string {
  if (!place) return "";
  const parts = [place.city, place.region, place.country].map((part) => (part ?? "").trim()).filter(Boolean);
  return parts.filter((part, index) => parts.indexOf(part) === index).join(", ");
}

/**
 * What a device is doing: an open admin page checks in every minute, so a device seen in the last 3 minutes is open now;
 * "signed-in" keeps a sign-in that has not ended; "signed-out" has none.
 */
export type DeviceStatus = "removed" | "open" | "signed-in" | "signed-out";
export function deviceStatus(device: Pick<AdminDevice, "removed_at" | "signed_in" | "last_seen">, nowMs: number): DeviceStatus {
  if (device.removed_at) return "removed";
  if (!device.signed_in) return "signed-out";
  const seen = Date.parse(device.last_seen);
  return Number.isFinite(seen) && nowMs - seen < 3 * 60_000 ? "open" : "signed-in";
}

/** "±25 m", "±1.2 km", or "". */
export function accuracyText(metres: number | null | undefined): string {
  if (metres === null || metres === undefined || !Number.isFinite(metres) || metres <= 0) return "";
  return metres < 1000 ? `±${Math.round(metres)} m` : `±${(metres / 1000).toFixed(metres < 10_000 ? 1 : 0)} km`;
}

/** A map of the exact place. */
export const mapLink = (lat: number, lng: number) => `https://www.google.com/maps?q=${lat.toFixed(6)},${lng.toFixed(6)}`;

/** What a line of the history says, and whether it is a refusal (shown in red). */
export function eventWords(kind: ActivityKind): { label: string; refused: boolean } {
  switch (kind) {
    case "signin": return { label: "Signed in", refused: false };
    case "moved": return { label: "New internet address", refused: false };
    case "refused-limit": return { label: "Refused: all places taken", refused: true };
    case "refused-removed": return { label: "Refused: removed device", refused: true };
    case "swap": return { label: "Took a place with an email code", refused: false };
    case "removed": return { label: "Removed", refused: false };
    case "allowed": return { label: "Allowed again", refused: false };
    case "located": return { label: "Shared its exact place", refused: false };
    case "signed-out": return { label: "Signed out", refused: false };
    case "email-changed": return { label: "Login email changed", refused: false };
    case "email-change-cancelled": return { label: "Email change cancelled", refused: false };
    default: return { label: String(kind), refused: false };
  }
}

/** The browser's own words plus, on Chrome for Android, the phone model ("Chrome on Android phone · SM-S918B · Android 14"). */
export function deviceModelLabel(base: string, hints: { model?: string; platform?: string; platformVersion?: string } | null | undefined): string {
  const model = (hints?.model ?? "").replace(/\s+/g, " ").trim().slice(0, 40);
  const version = (hints?.platformVersion ?? "").trim();
  const android = (hints?.platform ?? "") === "Android" && /^\d+/.test(version) ? `Android ${version.split(".")[0]}` : "";
  return [base, model, android].filter(Boolean).join(" · ").slice(0, 120);
}

/** True for an address on the public internet (a private or local one has no town). */
export function isPublicIp(ip: string): boolean {
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    if (v4.slice(1).some((part) => Number(part) > 255)) return false;
    return !(a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254)
      || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224);
  }
  if (/^[0-9a-f:]+$/i.test(ip) && ip.includes(":")) {
    const low = ip.toLowerCase();
    return !(low === "::1" || low === "::" || /^f[cd]/.test(low) || /^fe[89ab]/.test(low));
  }
  return false;
}

const text = (value: unknown, max = 80) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "");
const coord = (value: unknown, limit: number) => {
  const n = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
  return Number.isFinite(n) && Math.abs(n) <= limit ? n : null;
};

/** ipapi.co's answer as a place (null when it has none, e.g. {"error": true, "reason": "RateLimited"}). */
export function placeFromIpapi(raw: unknown): IpPlace | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (r["error"]) return null;
  const place = { city: text(r["city"]), region: text(r["region"]), country: text(r["country_name"]), lat: coord(r["latitude"], 90), lng: coord(r["longitude"], 180), network: text(r["org"], 120) };
  return place.city || place.country ? place : null;
}

/** freeipapi.com's answer as a place. */
export function placeFromFreeIpApi(raw: unknown): IpPlace | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const place = { city: text(r["cityName"]), region: text(r["regionName"]), country: text(r["countryName"]), lat: coord(r["latitude"], 90), lng: coord(r["longitude"], 180), network: text(r["asName"], 120) };
  return place.city || place.country ? place : null;
}

/* ---------- signing a device out ---------- */

/** What the confirm box signs out: one device, or every device of a login (your own: all but this one). */
export type SignOutTarget =
  | { kind: "device"; id: string; login: string; device: string; town: string }
  | { kind: "login"; userId: string; login: string; me: boolean; open: number };

/** The words of the confirm box, naming the login, the device and its town. */
export function signOutWords(target: SignOutTarget): { title: string; body: string; action: string } {
  if (target.kind === "device") {
    const where = target.town ? `${target.device} (${target.town})` : target.device;
    return {
      title: `Sign out ${target.device}?`,
      body: `${target.login} is signed out on ${where} at once: it loses admin rights now, and an admin page open there goes to the admin login within a minute. The device stays allowed, so its user can sign in again with the password. To keep it out, use Remove.`,
      action: "Sign out now",
    };
  }
  const count = target.open > 0 ? ` (${target.open} open sign-in${target.open === 1 ? "" : "s"})` : "";
  if (target.me) {
    return {
      title: "Sign out all your other devices?",
      body: `${target.login} is signed out at once on every device except this one${count}. They can sign in again with the password: change the password too if someone else knows it.`,
      action: "Sign out other devices",
    };
  }
  return {
    title: `Sign out ${target.login} on every device?`,
    body: `${target.login} is signed out at once on every device${count}. It can sign in again with the password: change that login's password too if someone else knows it.`,
    action: "Sign out all devices",
  };
}

/** The message after signing out: "1 sign-in ended" / "No device was signed in". */
export function signedOutText(count: number): string {
  return count > 0 ? `${count} sign-in${count === 1 ? "" : "s"} ended` : "No device was signed in";
}
