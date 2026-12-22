import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { Volume2, VolumeX } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { STATIC_DATA_MODE } from "@/lib/demo-mode";
import { useBranches } from "@/lib/branches";
import {
  DEFAULT_ALERT_SETTINGS, SAMPLE_ORDER, SUGGESTED_WORDING, branchAnnounced, branchWords, cleanAlertSettings, itemDailyAverages, orderAlertText,
  orderSpeech, unusualLines, unusualSpeeches, cleanVoiceSettings, type AlertSettings, type SoldLine, type VoiceSettings,
} from "@/lib/order-alerts";
import { readOfficeVoice, useOfficeVoice } from "@/hooks/use-office-voice";
import { WATCH_EVERY_MS, createOrderWatch, placedClock, type WatchReply } from "@/lib/order-watch";
import { VOICE_BLOCKED, speak } from "@/lib/voice-speak";
import { cn } from "@/lib/utils";

/*
 * Order alerts in the admin panel (client's note, 17 Nov 2026): every new order is announced like Zoho Commerce does,
 * "Order received from Challakere branch, order amount …" (a message here, a desktop notification while the panel is in
 * the background, and said aloud), and an order far above an item's usual sales per day is said aloud as unusual.
 * Works while an admin panel is open in a browser. What is said, the language, speed, chime, godowns and the unusual rule are
 * the office's (Admin › Settings › Order alerts, 19 Nov 2026); voice and desktop on/off are per computer. One tab speaks
 * per order.
 * 22 Dec 2026 (client: "orders came at morning but voice notifications came now"): orders are announced by the moment they
 * were placed (src/lib/order-watch.ts), so an old order the hourly Zoho check touches is never spoken.
 */
const SETTINGS_KEY = "gb-order-alert-settings";
const SAID_KEY = "gb-order-alerts-said";
const AVERAGE_DAYS = 30;
/** Every admin page mounts the panel again: the averages are read at most once an hour per tab. */
let averagesCache: { at: number; map: Map<string, { name: string; perDay: number; units: number }> } | null = null;

type AlertItem = { product_id: string | null; product_name: string; qty: number };
type AlertOrder = { id: string; order_no: string; total: number | string | null; branch_id: string | null; placed_at: string; customer_name?: string | null; items: AlertItem[] };

function readSettings(): AlertSettings {
  try { return cleanAlertSettings(JSON.parse(window.localStorage.getItem(SETTINGS_KEY) ?? "null")); } catch { return DEFAULT_ALERT_SETTINGS; }
}

/** What this tab claimed, for a browser that does not let the page store anything. */
const claimedHere = new Set<string>();
/** Claims an order for this tab (the first tab to see it speaks); remembers for three days. */
function claim(orderId: string) {
  if (claimedHere.has(orderId)) return false;
  claimedHere.add(orderId);
  try {
    const now = Date.now();
    const said = JSON.parse(window.localStorage.getItem(SAID_KEY) ?? "{}") as Record<string, number>;
    for (const [id, at] of Object.entries(said)) if (now - at > 3 * 86_400_000) delete said[id];
    if (said[orderId]) return false;
    said[orderId] = now;
    window.localStorage.setItem(SAID_KEY, JSON.stringify(said));
    return true;
  } catch {
    return true;
  }
}

/** English with the suggested wording: what a computer without a Kannada voice says instead. */
const inEnglish = (v: VoiceSettings): VoiceSettings => ({ ...v, language: "en", ...SUGGESTED_WORDING.en });

function desktop(title: string, body: string, onClick: () => void) {
  if (typeof window === "undefined" || !("Notification" in window) || Notification.permission !== "granted" || !document.hidden) return;
  try {
    const note = new Notification(title, { body, tag: title + body, icon: "/favicon.ico" });
    note.onclick = () => { window.focus(); onClick(); note.close(); };
  } catch { /* some browsers allow notifications only from a service worker */ }
}

/** Shows a new order, says it, and warns when it is far above an item's usual sales. */
function announceOrder(order: AlertOrder, o: { voice: VoiceSettings; aloud: boolean; godown: string; averages: Map<string, { perDay: number }>; open?: (() => void) | undefined }) {
  const { voice, godown, open } = o;
  const action = open ? { action: { label: "Open", onClick: open } } : {};
  const go = open ?? (() => {});
  const total = Number(order.total) || 0;
  const text = orderAlertText({ order_no: order.order_no, total }, godown);
  toast.success(text.title, { description: text.body, duration: 15000, ...action });
  desktop(text.title, text.body, go);
  const lines = order.items.map((i) => ({ ...i, qty: Number(i.qty) || 0 }));
  const said = { orderNo: order.order_no, total, customer: order.customer_name ?? "", godown, lines };
  if (o.aloud) speak(orderSpeech(voice, said), voice, orderSpeech(inEnglish(voice), said));
  // The order before the new one counts in the average: an unusual order must not raise its own bar.
  const unusual = unusualLines(lines, o.averages, voice);
  if (!unusual.length) return;
  toast.warning(`Unusual order ${order.order_no}`, {
    description: unusual.map((l) => `${l.qty} × ${l.name} (usual ${l.perDay > 0 ? `${l.perDay} a day` : "almost none"})`).join("; "), duration: 30000, ...action,
  });
  desktop(`Unusual order from ${branchWords(godown)}`, `${order.order_no}: ${unusual.map((l) => `${l.qty} × ${l.name}`).join(", ")}`, go);
  if (o.aloud) {
    const english = unusualSpeeches(inEnglish(voice), order.order_no, godown, unusual);
    unusualSpeeches(voice, order.order_no, godown, unusual).forEach((words, i) => speak(words, voice, english[i]));
  }
}

/** Orders this computer could not announce in time (page closed, laptop asleep): shown once with their times, not spoken. */
function showMissed(orders: AlertOrder[], open?: () => void) {
  const first = orders.slice(-3).map((order) => `${placedClock(order.placed_at)} · ${order.order_no}`);
  const title = orders.length === 1 ? "1 order came while this computer was away" : `${orders.length} orders came while this computer was away`;
  const body = first.join(", ") + (orders.length > 3 ? ` and ${orders.length - 3} more` : "");
  toast.info(title, { description: body, duration: 60000, ...(open ? { action: { label: "Open", onClick: open } } : {}) });
  desktop(title, body, open ?? (() => {}));
}

/** Runs a watch while the panel is open: every 20 seconds, and at once when the tab or the internet comes back. */
function keepWatching(check: () => Promise<void>) {
  const now = () => { if (!document.hidden) void check(); };
  const online = () => void check();
  const blocked = () => toast.warning("Click anywhere to hear the new order", { id: VOICE_BLOCKED, description: "The browser keeps this page silent until it is clicked once.", duration: 60000 });
  window.addEventListener(VOICE_BLOCKED, blocked);
  void check();
  const timer = window.setInterval(() => void check(), WATCH_EVERY_MS);
  document.addEventListener("visibilitychange", now);
  window.addEventListener("focus", now);
  window.addEventListener("online", online);
  return () => {
    window.clearInterval(timer);
    window.removeEventListener(VOICE_BLOCKED, blocked);
    document.removeEventListener("visibilitychange", now);
    window.removeEventListener("focus", now);
    window.removeEventListener("online", online);
  };
}

/** Listens for orders and announces them. Mounted once in the admin panel. */
export function OrderAlerts() {
  const { branches } = useBranches();
  const navigate = useNavigate();
  const office = useOfficeVoice();
  const [settings, setSettings] = useState<AlertSettings>(DEFAULT_ALERT_SETTINGS);
  const averages = useRef<Map<string, { name: string; perDay: number; units: number }>>(new Map());
  const settingsRef = useRef(settings);
  const branchesRef = useRef(branches);
  branchesRef.current = branches;
  settingsRef.current = settings;

  useEffect(() => { setSettings(readSettings()); }, []);
  const save = (next: AlertSettings) => {
    setSettings(next);
    try { window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(next)); } catch { /* this visit only */ }
  };

  // Each item's average sales per day over the last 30 days, read now and every hour.
  const loadAverages = useCallback(async () => {
    if (averagesCache && Date.now() - averagesCache.at < 3600_000) { averages.current = averagesCache.map; return; }
    const since = new Date(Date.now() - AVERAGE_DAYS * 86_400_000).toISOString();
    const { data } = await supabase.from("order_items")
      .select("product_id,product_name,qty,orders!inner(created_at,order_status)")
      .gte("orders.created_at", since)
      .not("orders.order_status", "in", "(\"Awaiting Payment\",\"Payment Expired\",\"Cancelled\")")
      .limit(5000);
    const lines: SoldLine[] = ((data ?? []) as unknown as { product_id: string | null; product_name: string; qty: number; orders: { created_at: string } | { created_at: string }[] }[])
      .map((row) => ({ product_id: row.product_id, product_name: row.product_name, qty: Number(row.qty) || 0,
        created_at: (Array.isArray(row.orders) ? row.orders[0]?.created_at : row.orders?.created_at) ?? "" }));
    averages.current = itemDailyAverages(lines, Date.now(), AVERAGE_DAYS);
    averagesCache = { at: Date.now(), map: averages.current };
  }, []);

  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;
  useEffect(() => {
    if (STATIC_DATA_MODE) return;
    let voice: VoiceSettings = cleanVoiceSettings(null);
    const watch = createOrderWatch<AlertOrder>({
      read: async (since) => {
        const { data, error } = await supabase.rpc("admin_order_alerts", { _since: since });
        if (error || !data) return null;
        const reply = data as unknown as WatchReply<AlertOrder>;
        if (reply.orders.length) voice = await readOfficeVoice();
        return reply;
      },
      wanted: (order) => branchAnnounced(voice, order.branch_id),
      claim,
      say: (order) => announceOrder(order, {
        voice, aloud: settingsRef.current.voice, averages: averages.current,
        godown: branchesRef.current.find((b) => b.id === order.branch_id)?.name ?? "",
        open: () => void navigateRef.current({ to: "/admin/orders/$id", params: { id: order.order_no } }),
      }),
      missed: (orders) => showMissed(orders, () => void navigateRef.current({ to: "/admin/orders" })),
    });
    void loadAverages().catch(() => {});
    const averagesTimer = window.setInterval(() => void loadAverages().catch(() => {}), 3600_000);
    const stopWatching = keepWatching(watch.check);
    // The live connection makes an alert come within a second; the 20-second check covers it whenever it drops. A burst of
    // changes (the hourly Zoho check) is one read.
    let soon = 0;
    const changed = () => { window.clearTimeout(soon); soon = window.setTimeout(() => void watch.check(), 400); };
    const channel = supabase.channel(`order-alerts-${Math.random().toString(36).slice(2)}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "orders" }, changed)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "orders" }, changed)
      .subscribe();
    return () => {
      watch.stop();
      stopWatching();
      window.clearTimeout(soon);
      window.clearInterval(averagesTimer);
      void supabase.removeChannel(channel);
    };
  }, [loadAverages]);

  return <AlertsMenu settings={settings} save={save} office={office} admin />;
}

/** The speaker button and its menu: this computer's voice and desktop switches, a test, and (admin) the wording. */
function AlertsMenu({ settings, save, office, admin }: { settings: AlertSettings; save: (next: AlertSettings) => void; office: VoiceSettings; admin?: boolean }) {
  const [open, setOpen] = useState(false);
  const on = settings.voice || settings.desktop;
  const test = () => speak(orderSpeech(office, SAMPLE_ORDER), office, orderSpeech(inEnglish(office), SAMPLE_ORDER));
  return (
    <div className="relative">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-label="Order alerts"
        className={cn("relative rounded-full border border-border p-2 text-navy transition-colors hover:border-gold hover:text-gold", open && "border-gold bg-gold/10 text-gold")}>
        {on ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
      </button>
      {open && (
        <div className="absolute right-0 z-50 mt-2 w-72 rounded-lg border border-border bg-white p-3 text-sm shadow-lg">
          <p className="font-semibold text-navy">Order alerts</p>
          <p className="mt-0.5 text-xs text-slate">{admin ? "Each new order is shown and said aloud; unusual orders get a warning." : "Each new order of your godown is shown and said aloud; unusual orders get a warning."}</p>
          <label className="mt-2 flex items-center gap-2">
            <input type="checkbox" checked={settings.voice} onChange={(e) => { save({ ...settings, voice: e.target.checked }); if (e.target.checked) test(); }} />
            Say orders aloud
          </label>
          <label className="mt-1 flex items-center gap-2">
            <input type="checkbox" checked={settings.desktop} onChange={(e) => {
              save({ ...settings, desktop: e.target.checked });
              if (e.target.checked && "Notification" in window && Notification.permission === "default") void Notification.requestPermission();
            }} />
            Desktop notification when this tab is in the background
          </label>
          <p className="mt-2 text-xs text-slate">{`Unusual: an item more than ${office.factor} days of its average sales (last ${AVERAGE_DAYS} days), at least ${office.minUnits} units.`}</p>
          <div className="mt-2 flex items-center gap-3">
            <button type="button" className="text-xs font-semibold text-gold hover:underline" onClick={test}>Play a test</button>
            {admin && <Link to="/admin/settings" search={{ tab: "alerts" }} onClick={() => setOpen(false)} className="text-xs font-semibold text-navy hover:underline">Change wording</Link>}
          </div>
          <p className="mt-1 text-[11px] text-slate">{admin ? "Alerts sound while an admin page is open in this browser." : "Alerts sound while this page is open in this browser. Tap anywhere on the page once after opening it, so the browser lets it speak."}</p>
        </div>
      )}
    </div>
  );
}

type GodownAlerts = { now: string; godowns: string[]; orders: AlertOrder[]; averages: { product_id: string; product_name: string; units: number }[]; voice: unknown };

/**
 * Order alerts for a channel partner or godown staff (owner, 19 Nov 2026: "order notification sound enable for channel
 * partner login and staff portal login"). They cannot read the orders table, so the panel asks
 * my_godown_order_alerts every 20 seconds for their own godown's orders. Same wording, language and unusual rule as the office; voice and desktop on/off per computer.
 */
export function GodownOrderAlerts({ ordersPage }: { ordersPage?: string }) {
  const { branches } = useBranches();
  const navigate = useNavigate();
  const [settings, setSettings] = useState<AlertSettings>(DEFAULT_ALERT_SETTINGS);
  const [office, setOffice] = useState<VoiceSettings>(cleanVoiceSettings(null));
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const branchesRef = useRef(branches);
  branchesRef.current = branches;
  useEffect(() => { setSettings(readSettings()); }, []);
  const save = (next: AlertSettings) => {
    setSettings(next);
    try { window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(next)); } catch { /* this visit only */ }
  };

  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;
  useEffect(() => {
    if (STATIC_DATA_MODE) return;
    let voice: VoiceSettings = cleanVoiceSettings(null);
    let averages = new Map<string, { perDay: number }>();
    let averagesAt = 0;
    const open = ordersPage ? () => void navigateRef.current({ to: ordersPage }) : undefined;
    const watch = createOrderWatch<AlertOrder>({
      read: async (since) => {
        const withAverages = Date.now() - averagesAt > 3600_000;
        const { data, error } = await supabase.rpc("my_godown_order_alerts", { _since: since, _with_averages: withAverages });
        if (error || !data) return null;
        const reply = data as unknown as GodownAlerts;
        voice = cleanVoiceSettings(reply.voice);
        setOffice(voice);
        if (withAverages) {
          averagesAt = Date.now();
          averages = new Map(reply.averages.map((a) => [a.product_id, { perDay: Math.round((Number(a.units) / AVERAGE_DAYS) * 100) / 100 }]));
        }
        return reply;
      },
      claim,
      say: (order) => announceOrder(order, {
        voice, aloud: settingsRef.current.voice, averages, open,
        godown: branchesRef.current.find((b) => b.id === order.branch_id)?.name ?? "",
      }),
      missed: (orders) => showMissed(orders, open),
    });
    const stopWatching = keepWatching(watch.check);
    return () => { watch.stop(); stopWatching(); };
  }, [ordersPage]);

  return <AlertsMenu settings={settings} save={save} office={office} />;
}
