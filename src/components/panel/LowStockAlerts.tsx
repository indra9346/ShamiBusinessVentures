import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { BellOff, BellRing, PackageX, Volume2 } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { supabase } from "@/integrations/supabase/client";
import type { Json } from "@/integrations/supabase/types";
import { STATIC_DATA_MODE } from "@/lib/demo-mode";
import { useApp } from "@/lib/store";
import { useOfficeVoice } from "@/hooks/use-office-voice";
import { speak } from "@/lib/voice-speak";
import {
  DEFAULT_LOW_STOCK, INTERVAL_CHOICES, LOW_STOCK_SETTINGS_KEY, LOW_STOCK_SILENCED_KEY, bookedUnits, cleanLowStockSettings, dueToSpeak,
  lowStockItems, lowStockSpeech, qtyWords, readSilenceStore, rearm, silenceItem, stockRow, unsilenceItem,
  type LowItem, type LowStockSettings, type SilenceStore, type StockRow,
} from "@/lib/low-stock-alerts";
import { cn } from "@/lib/utils";

/*
 * Low-stock alerts in the admin panel (client, 15 Dec 2026; rules in src/lib/low-stock-alerts.ts). The speaker-style
 * button beside Order alerts shows how many products are at or below their alert level; the voice repeats them every few
 * minutes until an admin presses Stop for each product. A banner at the top of every admin page says the same while any
 * alert is still running. The bell gets "Low stock alert" from the database when a product reaches its level.
 */
const VOICE_KEY = "gb-low-stock-voice";
const SAID_KEY = "gb-low-stock-said-at";
const KNOWN_KEY = "gb-low-stock-known";

type Shared = {
  items: LowItem[];
  settings: LowStockSettings;
  ready: boolean;
  stop: (item: LowItem) => void;
  resume: (item: LowItem) => void;
  stopAll: () => void;
  openMenu: () => void;
};
let shared: Shared = { items: [], settings: DEFAULT_LOW_STOCK, ready: false, stop: () => {}, resume: () => {}, stopAll: () => {}, openMenu: () => {} };
const listeners = new Set<() => void>();
const publish = (next: Shared) => { shared = next; listeners.forEach((l) => l()); };
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
/** What the header button knows, for the banner. */
export const useLowStockAlerts = () => useSyncExternalStore(subscribe, () => shared, () => shared);

const local = {
  get(key: string) { try { return window.localStorage.getItem(key); } catch { return null; } },
  set(key: string, value: string) { try { window.localStorage.setItem(key, value); } catch { /* this visit only */ } },
};

async function readSetting(key: string): Promise<unknown> {
  if (STATIC_DATA_MODE) { try { return JSON.parse(local.get(`gb-demo-${key}`) ?? "null"); } catch { return null; } }
  const { data, error } = await supabase.from("settings").select("value").eq("key", key).maybeSingle();
  if (error) throw new Error(error.message);
  return data?.value ?? null;
}
async function writeSetting(key: string, value: unknown) {
  if (STATIC_DATA_MODE) { local.set(`gb-demo-${key}`, JSON.stringify(value)); return; }
  const { error } = await supabase.from("settings").upsert({ key, value: value as Json, is_public: false, updated_at: new Date().toISOString() });
  if (error) throw new Error(error.message);
}

/** Every product's total free stock and alert level, straight from the catalogue (not the godown chosen on screen). */
let rowsCache: { at: number; rows: StockRow[] } | null = null;
async function readRows(force = false): Promise<StockRow[]> {
  if (!force && rowsCache && Date.now() - rowsCache.at < 20_000) return rowsCache.rows;
  const { data, error } = await supabase.from("catalog_products")
    .select("id,active,name:payload->>name,stock:payload->>stock,level:payload->>minimumStock,unit:payload->>unit");
  if (error) throw new Error(error.message);
  const rows = ((data ?? []) as unknown as { id: string; active: boolean | null; name: unknown; stock: unknown; level: unknown; unit: unknown }[]).map(stockRow);
  rowsCache = { at: Date.now(), rows };
  return rows;
}

async function readBooked(ids: string[]): Promise<Map<string, number>> {
  if (!ids.length) return new Map();
  const { data, error } = await supabase.from("order_items")
    .select("product_id,qty,orders!inner(order_status)")
    .in("product_id", ids)
    .not("orders.order_status", "in", "(\"Delivered\",\"Cancelled\",\"Payment Expired\")")
    .limit(5000);
  if (error) return new Map();
  return bookedUnits(((data ?? []) as unknown as { product_id: string | null; qty: number; orders: { order_status: string } | { order_status: string }[] }[])
    .map((r) => ({ productId: r.product_id, qty: Number(r.qty) || 0, status: (Array.isArray(r.orders) ? r.orders[0]?.order_status : r.orders?.order_status) ?? "" })));
}

function desktop(title: string, body: string) {
  if (typeof window === "undefined" || !("Notification" in window) || Notification.permission !== "granted" || !document.hidden) return;
  try { new Notification(title, { body, tag: `low-stock-${title}`, icon: "/favicon.ico" }); } catch { /* not allowed here */ }
}

const detail = (i: LowItem) => [
  i.out ? "Out of stock" : `${qtyWords(i.free, i.unit)} free to sell`,
  `alert at ${qtyWords(i.level, i.unit)}`,
  i.booked > 0 ? `${qtyWords(i.booked, i.unit)} booked on open orders` : "",
].filter(Boolean).join(" · ");

const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });

/** The header button: runs the alerts for this admin page and lists them. Mounted once in the admin panel. */
export function LowStockAlerts() {
  const { products, orders, user } = useApp();
  const office = useOfficeVoice();
  const [rows, setRows] = useState<StockRow[]>([]);
  const [booked, setBooked] = useState<Map<string, number>>(new Map());
  const [silenced, setSilenced] = useState<SilenceStore>({});
  const [settings, setSettings] = useState<LowStockSettings>(DEFAULT_LOW_STOCK);
  const [ready, setReady] = useState(false);
  const [open, setOpen] = useState(false);
  const [voiceOn, setVoiceOn] = useState(true);
  useEffect(() => { setVoiceOn(local.get(VOICE_KEY) !== "0"); }, []);

  // The static demo reads the app's own products and orders; the live site reads the catalogue itself.
  const demoRows = useMemo(() => STATIC_DATA_MODE
    ? products.map((p) => stockRow({ id: p.id, active: p.active, name: p.name, stock: p.stock, level: p.minimumStock, unit: p.unit ?? "" }))
    : [], [products]);
  const demoBooked = useMemo(() => STATIC_DATA_MODE
    ? bookedUnits(orders.flatMap((o) => o.items.map((i) => ({ productId: i.product.id, qty: i.qty, status: o.status }))))
    : new Map<string, number>(), [orders]);

  const load = useCallback(async (force = false) => {
    try {
      const [nextRows, store, officeSettings] = await Promise.all([
        STATIC_DATA_MODE ? Promise.resolve([]) : readRows(force),
        readSetting(LOW_STOCK_SILENCED_KEY).then(readSilenceStore),
        readSetting(LOW_STOCK_SETTINGS_KEY).then(cleanLowStockSettings),
      ]);
      setSettings(officeSettings);
      setSilenced(store);
      if (!STATIC_DATA_MODE) {
        setRows(nextRows);
        const lowIds = lowStockItems(nextRows, {}).map((i) => i.productId);
        setBooked(await readBooked(lowIds));
      }
      setReady(true);
    } catch { /* tried again on the next tick */ }
  }, []);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(true), 60_000);
    const onFocus = () => void load(true);
    window.addEventListener("focus", onFocus);
    let channel: ReturnType<typeof supabase.channel> | null = null;
    let soon: number | undefined;
    if (!STATIC_DATA_MODE) {
      channel = supabase.channel(`low-stock-${Math.random().toString(36).slice(2)}`)
        .on("postgres_changes", { event: "*", schema: "public", table: "catalog_products" }, () => {
          window.clearTimeout(soon);
          soon = window.setTimeout(() => void load(true), 1500);
        })
        .subscribe();
    }
    return () => {
      window.clearInterval(timer);
      window.clearTimeout(soon);
      window.removeEventListener("focus", onFocus);
      if (channel) void supabase.removeChannel(channel);
    };
  }, [load]);

  const allRows = STATIC_DATA_MODE ? demoRows : rows;
  const items = useMemo(() => lowStockItems(allRows, silenced, STATIC_DATA_MODE ? demoBooked : booked), [allRows, silenced, booked, demoBooked]);
  const active = useMemo(() => items.filter((i) => !i.silenced), [items]);

  // A stop ends once the product is no longer low (restocked or its level lowered), so its next fall is said again.
  useEffect(() => {
    if (!ready || !allRows.length) return;
    const { dropped } = rearm(silenced, allRows);
    if (!dropped.length) return;
    void (async () => {
      try {
        const latest = readSilenceStore(await readSetting(LOW_STOCK_SILENCED_KEY));
        const next = rearm(latest, allRows).store;
        await writeSetting(LOW_STOCK_SILENCED_KEY, next);
        setSilenced(next);
      } catch { /* next tick */ }
    })();
  }, [ready, allRows, silenced]);

  const changeStops = useCallback(async (change: (store: SilenceStore) => SilenceStore, done: string) => {
    setSilenced((s) => change(s));
    try {
      const latest = readSilenceStore(await readSetting(LOW_STOCK_SILENCED_KEY));
      const next = change(latest);
      await writeSetting(LOW_STOCK_SILENCED_KEY, next);
      setSilenced(next);
      toast.success(done);
    } catch (cause) {
      toast.error("Could not save", { description: cause instanceof Error ? cause.message : "Try again." });
      void load(true);
    }
  }, [load]);

  const by = user?.name || "Admin";
  const stop = useCallback((item: LowItem) => void changeStops((s) => silenceItem(s, item, by, new Date().toISOString()), `Alerts stopped for ${item.name}`), [changeStops, by]);
  const resume = useCallback((item: LowItem) => void changeStops((s) => unsilenceItem(s, item.productId), `${item.name} will be said again`), [changeStops]);
  const stopAll = useCallback(() => {
    const at = new Date().toISOString();
    const list = active;
    void changeStops((s) => list.reduce((acc, item) => silenceItem(acc, item, by, at), s), `Alerts stopped for ${list.length} product${list.length === 1 ? "" : "s"}`);
  }, [active, changeStops, by]);

  const chooseInterval = async (everyMinutes: number) => {
    const next = cleanLowStockSettings({ everyMinutes });
    setSettings(next);
    try { await writeSetting(LOW_STOCK_SETTINGS_KEY, next); toast.success(`Low stock is said every ${next.everyMinutes} minutes`); }
    catch (cause) { toast.error("Could not save", { description: cause instanceof Error ? cause.message : "Try again." }); }
  };

  useEffect(() => {
    publish({ items, settings, ready, stop, resume, stopAll, openMenu: () => setOpen(true) });
  }, [items, settings, ready, stop, resume, stopAll]);

  const say = useCallback((list: LowItem[]) => {
    if (!list.length) return;
    const v = { language: office.language, rate: office.rate, repeat: 1, chime: office.chime, gender: office.gender };
    void speak(lowStockSpeech(list, office.language), v, lowStockSpeech(list, "en"));
  }, [office]);

  // The voice: a product that has just become low is said at once (with a message); the rest again every few minutes,
  // once per computer however many admin tabs are open.
  const activeRef = useRef(active);
  activeRef.current = active;
  const tick = useCallback(() => {
    if (!ready) return;
    const now = Date.now();
    const list = activeRef.current;
    let known: Record<string, number> = {};
    try { known = JSON.parse(local.get(KNOWN_KEY) ?? "{}") as Record<string, number>; } catch { known = {}; }
    const fresh = list.filter((i) => !known[i.productId]);
    const keep: Record<string, number> = {};
    for (const item of list) keep[item.productId] = known[item.productId] ?? now;
    local.set(KNOWN_KEY, JSON.stringify(keep));
    // One message per product that has just become low; many at once (e.g. the first page opened today) make one.
    if (fresh.length > 2) {
      const names = fresh.slice(0, 3).map((i) => i.name).join(", ");
      toast.warning(`Low stock: ${fresh.length} products at their alert level`, {
        description: `${names}${fresh.length > 3 ? ` and ${fresh.length - 3} more` : ""}`, duration: 15_000,
        action: { label: "See all", onClick: () => shared.openMenu() },
      });
      desktop(`Low stock: ${fresh.length} products`, names);
    } else {
      for (const item of fresh) {
        toast.warning(`Low stock: ${item.name}`, {
          description: detail(item), duration: 15_000,
          action: { label: "Stop alerts", onClick: () => shared.stop(item) },
        });
        desktop(`Low stock: ${item.name}`, detail(item));
      }
    }
    const lastSaidAt = Number(local.get(SAID_KEY) ?? 0) || 0;
    if (!dueToSpeak({ active: list.length, newlyLow: fresh.length, lastSaidAt, everyMinutes: settings.everyMinutes, now })) return;
    local.set(SAID_KEY, String(now));
    if (local.get(VOICE_KEY) !== "0") say(list);
  }, [ready, settings.everyMinutes, say]);
  useEffect(() => {
    tick();
    const timer = window.setInterval(tick, 20_000);
    return () => window.clearInterval(timer);
  }, [tick, active.length]);

  const count = active.length;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" aria-label={count ? `Low stock alerts: ${count}` : "Low stock alerts"} data-low-stock-button=""
          className={cn("relative rounded-full border border-border p-2 text-navy transition-colors hover:border-gold hover:text-gold",
            open && "border-gold bg-gold/10 text-gold", count > 0 && "border-danger/60 text-danger")}>
          <PackageX className="h-4 w-4" />
          {count > 0 && (
            <>
              <span aria-hidden className="absolute inset-0 animate-ping rounded-full border-2 border-danger/50 motion-reduce:hidden" />
              <span className="absolute -top-1 -right-1 grid h-4 min-w-4 place-items-center rounded-full bg-danger px-1 text-[10px] font-bold leading-none text-white" data-low-stock-count="">{count}</span>
            </>
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(25rem,calc(100vw-1.5rem))] p-0" data-low-stock-menu="">
        <div className="border-b border-border p-3">
          <p className="flex items-center gap-2 font-semibold text-navy"><BellRing className="h-4 w-4 text-danger" /> Low stock alerts</p>
          <p className="mt-0.5 text-xs text-slate">
            Products at or below the alert level set in Products. Said aloud every {settings.everyMinutes} minutes until you press Stop.
            Free stock already leaves out bags booked on open orders.
          </p>
        </div>
        <ul className="max-h-80 divide-y divide-border overflow-y-auto">
          {!items.length && <li className="p-4 text-center text-sm text-slate">{ready ? "No product is at its alert level." : "Reading stock…"}</li>}
          {items.map((item) => (
            <li key={item.productId} className={cn("flex items-start gap-3 p-3", item.silenced && "bg-muted/40")} data-low-stock-item={item.productId}>
              <span className={cn("mt-1 h-2.5 w-2.5 shrink-0 rounded-full", item.silenced ? "bg-slate/40" : item.out ? "bg-danger" : "bg-amber-500")} aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-charcoal" title={item.name}>{item.name}</p>
                <p className="text-xs text-slate">{detail(item)}</p>
                {item.silenced && <p className="mt-0.5 text-[11px] text-slate">Stopped by {item.silenced.by} · {when(item.silenced.at)}</p>}
              </div>
              {item.silenced ? (
                <button type="button" onClick={() => resume(item)} data-low-stock-resume=""
                  className="shrink-0 rounded-md border border-border px-2 py-1 text-xs font-semibold text-navy hover:border-gold">Alert again</button>
              ) : (
                <button type="button" onClick={() => stop(item)} data-low-stock-stop=""
                  className="inline-flex shrink-0 items-center gap-1 rounded-md bg-danger px-2 py-1 text-xs font-semibold text-white hover:bg-danger/90">
                  <BellOff className="h-3.5 w-3.5" /> Stop
                </button>
              )}
            </li>
          ))}
        </ul>
        <div className="space-y-2 border-t border-border p-3 text-xs">
          <label className="flex items-center justify-between gap-2">
            <span className="text-slate">Say again every (whole office)</span>
            <select value={settings.everyMinutes} onChange={(e) => void chooseInterval(Number(e.target.value))} data-low-stock-interval=""
              className="h-8 rounded-md border border-border bg-card px-2 text-xs">
              {INTERVAL_CHOICES.map((m) => <option key={m} value={m}>{m < 60 ? `${m} minutes` : `${m / 60} hour${m === 60 ? "" : "s"}`}</option>)}
            </select>
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={voiceOn} data-low-stock-voice=""
              onChange={(e) => { setVoiceOn(e.target.checked); local.set(VOICE_KEY, e.target.checked ? "1" : "0"); }} />
            Say low stock aloud on this computer
          </label>
          <div className="flex flex-wrap items-center gap-3 pt-1">
            <button type="button" onClick={() => say(active.length ? active : items)} disabled={!items.length}
              className="inline-flex items-center gap-1 font-semibold text-gold hover:underline disabled:opacity-40"><Volume2 className="h-3.5 w-3.5" /> Say now</button>
            {active.length > 1 && <button type="button" onClick={stopAll} className="font-semibold text-danger hover:underline" data-low-stock-stop-all="">Stop all</button>}
            <Link to="/admin/products" onClick={() => setOpen(false)} className="font-semibold text-navy hover:underline">Change alert levels</Link>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** The strip at the top of admin pages while any low-stock alert is still being said. */
export function LowStockBanner() {
  const { items, settings, stop, stopAll, openMenu } = useLowStockAlerts();
  const active = items.filter((i) => !i.silenced);
  if (!active.length) return null;
  const first = active[0]!;
  return (
    <div role="status" data-low-stock-banner=""
      className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-danger/40 bg-gradient-to-r from-red-50 via-amber-50 to-white px-3 py-2 text-sm shadow-card">
      <span className="relative grid h-8 w-8 shrink-0 place-items-center rounded-full bg-danger/10 text-danger">
        <PackageX className="h-4 w-4" />
        <span aria-hidden className="absolute inset-0 animate-ping rounded-full bg-danger/15 motion-reduce:hidden" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="font-semibold text-danger">
          {active.length === 1 ? `Low stock: ${first.name}` : `Low stock: ${active.length} products at their alert level`}
        </p>
        <p className="truncate text-xs text-charcoal/80">
          {active.length === 1 ? detail(first) : active.slice(0, 3).map((i) => `${i.name} (${i.out ? "out" : qtyWords(i.free, i.unit)})`).join(" · ")}
          {` · said aloud every ${settings.everyMinutes} min until stopped`}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <button type="button" onClick={openMenu} className="rounded-md border border-border bg-white px-3 py-1.5 text-xs font-semibold text-navy hover:border-gold">See all</button>
        <button type="button" onClick={() => (active.length === 1 ? stop(first) : stopAll())} data-low-stock-banner-stop=""
          className="inline-flex items-center gap-1 rounded-md bg-danger px-3 py-1.5 text-xs font-semibold text-white hover:bg-danger/90">
          <BellOff className="h-3.5 w-3.5" /> {active.length === 1 ? "Stop alerts" : "Stop all"}
        </button>
      </div>
    </div>
  );
}
