import { supabase } from "@/integrations/supabase/client";
import { STATIC_DATA_MODE } from "@/lib/demo-mode";
import { appPlatform, INSTALL_SENT_KEY, installReportDue } from "@/lib/pwa";

/*
 * Counting who installs the app (29 Dec 2026, owner: "Have to know how many customers are installing our app"). A device
 * is counted once, by a random id kept in its browser: when Chrome says the app was installed, or when the shop is opened
 * as an app, which is the only sign an iPhone gives and also counts phones that installed it before this was added.
 * Admin > Customers shows the numbers. Nothing here may ever get in a customer's way: every failure is ignored.
 */
const DEVICE_KEY = "gb-app-device";

function deviceId() {
  const kept = window.localStorage.getItem(DEVICE_KEY);
  if (kept && /^[0-9a-f-]{36}$/.test(kept)) return kept;
  const id = crypto.randomUUID();
  window.localStorage.setItem(DEVICE_KEY, id);
  return id;
}

export function openedAsApp() {
  return window.matchMedia?.("(display-mode: standalone)").matches === true || (window.navigator as { standalone?: boolean }).standalone === true;
}

export async function reportAppInstall(event: "installed" | "opened", userId: string) {
  if (STATIC_DATA_MODE) return;
  try {
    // Once a day per account is enough to know the app is still used.
    const sent = `${new Date().toISOString().slice(0, 10)}|${userId}`;
    if (event === "opened" && !installReportDue(window.localStorage.getItem(INSTALL_SENT_KEY), sent)) return;
    const platform = appPlatform(window.navigator.userAgent, window.navigator.maxTouchPoints);
    const { error } = await supabase.rpc("record_app_install", { _device_id: deviceId(), _platform: platform, _event: event });
    if (!error && event === "opened") window.localStorage.setItem(INSTALL_SENT_KEY, sent);
  } catch { /* storage or network blocked: not counted this time */ }
}

export type AppInstall = { userId: string | null; name: string; staff: boolean; platform: string; firstSeenAt: string; lastSeenAt: string };
export type AppInstalls = {
  devices: number; customers: number; notSignedIn: number; staffDevices: number; android: number; iphone: number; computer: number;
  new7Days: number; opened30Days: number; since: string; recent: AppInstall[];
};

export async function loadAppInstalls(): Promise<AppInstalls> {
  if (STATIC_DATA_MODE) {
    const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
    return {
      devices: 3, customers: 2, notSignedIn: 1, staffDevices: 0, android: 2, iphone: 1, computer: 0, new7Days: 2, opened30Days: 3, since: ago(12),
      recent: [
        { userId: null, name: "", staff: false, platform: "android", firstSeenAt: ago(1), lastSeenAt: ago(0) },
        { userId: "demo-1", name: "Ravi Kumar", staff: false, platform: "iphone", firstSeenAt: ago(3), lastSeenAt: ago(1) },
        { userId: "demo-2", name: "Lakshmi Stores", staff: false, platform: "android", firstSeenAt: ago(12), lastSeenAt: ago(2) },
      ],
    };
  }
  const { data, error } = await supabase.rpc("admin_app_installs");
  if (error) throw new Error(error.message);
  const v = (data ?? {}) as Record<string, unknown>;
  const n = (key: string) => Number(v[key]) || 0;
  const s = (value: unknown) => (typeof value === "string" ? value : "");
  return {
    devices: n("devices"), customers: n("customers"), notSignedIn: n("not_signed_in"), staffDevices: n("staff_devices"), android: n("android"),
    iphone: n("iphone"), computer: n("computer"), new7Days: n("new_7_days"), opened30Days: n("opened_30_days"), since: s(v["since"]),
    recent: (Array.isArray(v["recent"]) ? (v["recent"] as Record<string, unknown>[]) : []).map((r) => ({
      userId: s(r["user_id"]) || null, name: s(r["name"]), staff: r["staff"] === true, platform: s(r["platform"]),
      firstSeenAt: s(r["first_seen_at"]), lastSeenAt: s(r["last_seen_at"]),
    })),
  };
}
