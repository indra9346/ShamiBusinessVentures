import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { BellOff, BellRing, ChevronDown, Clock3, PackageX, Volume2, X } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import type { Json } from "@/integrations/supabase/types";
import { STATIC_DATA_MODE } from "@/lib/demo-mode";
import { useApp } from "@/lib/store";
import { useBranches } from "@/lib/branches";
import { useOfficeVoice } from "@/hooks/use-office-voice";
import { canSpeak, speak } from "@/lib/voice-speak";
import {
  DEFAULT_LOW_STOCK, INTERVAL_CHOICES, LOW_STOCK_SETTINGS_KEY, LOW_STOCK_SILENCED_KEY, STOP_LABELS, STOP_MODES, bookedUnits,
  cleanLowStockSettings, dueToSpeak, isLow, lowFor, lowStockItems, lowStockSpeech, qtyWords, readSilenceStore, readSpells, rearm,
  silenceItem, stockRow, stopEnds, unsilenceItem,
  type LowItem, type LowSpell, type LowStockSettings, type SilenceStore, type StockRow, type StopMode,
} from "@/lib/low-stock-alerts";
import { cn } from "@/lib/utils";

/*
 * Low-stock alerts in the admin panel (client, 15 Dec 2026; rules in src/lib/low-stock-alerts.ts).
 *
 * The button beside Order alerts counts the products at or below their alert level. The voice says them again every
 * few minutes until an admin stops each one; while it speaks, the button shows sound bars and the low-stock console
 * opens: each low product with its picture, godowns, free stock against its level, booked units and how long it has
 * been low, and a Stop for that product only (until restocked, for 1 hour, or until 9 AM tomorrow). Opened by the voice,
 * it steps aside as soon as the admin works elsewhere on the page, or 20 seconds after the voice ends, unless the admin
 * has used it; opened by the admin, it stays until closed. On a phone the voice does not open it over the page. Stopped products
 * move to their own tab, where "Alert again" brings them back. A banner at the top of every admin page says the same
 * while any alert is still sounding. The bell gets "Low stock alert" from the database when a product reaches its level.
 */
const VOICE_KEY = "gb-low-stock-voice";
const SAID_KEY = "gb-low-stock-said-at";
const KNOWN_KEY = "gb-low-stock-known";
const DEMO_WATCH_KEY = "gb-demo-low_stock_watch";

type Shared = {
  items: LowItem[];
  settings: LowStockSettings;
  ready: boolean;
  speaking: boolean;
  stop: (item: LowItem, mode?: StopMode) => void;
  resume: (item: LowItem) => void;
  stopAll: (mode?: StopMode) => void;
  openMenu: () => void;
};
let shared: Shared = {
  items: [], settings: DEFAULT_LOW_STOCK, ready: false, speaking: false,
  stop: () => {}, resume: () => {}, stopAll: () => {}, openMenu: () => {},
};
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

/** When each low product went low (public.low_stock_watch, kept by the database). Nothing if it cannot be read. */
async function readWatch(): Promise<Map<string, LowSpell>> {
  const { data, error } = await supabase.from("low_stock_watch").select("product_id,low_since,out_since,since_exact");
  if (error) return new Map();
  return readSpells(data ?? []);
}

/** The static demo keeps the same record in this browser: first seen low, cleared once above the level. */
function demoWatch(rows: readonly StockRow[], now: number): Map<string, LowSpell> {
  let saved: Record<string, { lowSince: string; outSince: string | null }> = {};
  try { saved = JSON.parse(local.get(DEMO_WATCH_KEY) ?? "{}") as typeof saved; } catch { saved = {}; }
  const next: typeof saved = {};
  const at = new Date(now).toISOString();
  for (const row of rows) {
    if (!isLow(row.stock, row.level)) continue;
    const was = saved[row.id];
    next[row.id] = { lowSince: was?.lowSince ?? at, outSince: row.stock <= 0 ? (was?.outSince ?? at) : null };
  }
  local.set(DEMO_WATCH_KEY, JSON.stringify(next));
  return readSpells(Object.entries(next).map(([id, s]) => ({ product_id: id, low_since: s.lowSince, out_since: s.outSince, since_exact: true })));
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

/** Three bars that rise and fall while the voice is speaking. */
function SoundBars({ className }: { className?: string }) {
  return (
    <span aria-hidden className={cn("flex h-4 w-4 items-end justify-center gap-[2px]", className)}>
      {[0, 0.25, 0.5].map((delay) => (
        <span key={delay} className="gb-sound-bar h-full w-[3px] rounded-full bg-current" style={{ animationDelay: `${delay}s` }} />
      ))}
    </span>
  );
}

/** The header button: runs the alerts for this admin page and opens the console. Mounted once in the admin panel. */
export function LowStockAlerts() {
  const { products, orders, user } = useApp();
  const office = useOfficeVoice();
  const [rows, setRows] = useState<StockRow[]>([]);
  const [booked, setBooked] = useState<Map<string, number>>(new Map());
  const [spells, setSpells] = useState<Map<string, LowSpell>>(new Map());
  const [silenced, setSilenced] = useState<SilenceStore>({});
  const [settings, setSettings] = useState<LowStockSettings>(DEFAULT_LOW_STOCK);
  const [ready, setReady] = useState(false);
  const [open, setOpen] = useState(false);
  // Opened by the voice: a compact "now speaking" card that steps aside on its own unless the admin uses it ("kept").
  // Opened by the admin (button, See all): the full console, kept until closed.
  const [mode, setMode] = useState<"compact" | "full">("full");
  const [kept, setKept] = useState(true);
  const openFull = useCallback(() => { setMode("full"); setKept(true); setOpen(true); }, []);
  const [speaking, setSpeaking] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  // The static demo reads the app's own products and orders; the live site reads the catalogue itself.
  const demoRows = useMemo(() => STATIC_DATA_MODE
    ? products.map((p) => stockRow({ id: p.id, active: p.active, name: p.name, stock: p.stock, level: p.minimumStock, unit: p.unit ?? "" }))
    : [], [products]);
  const demoBooked = useMemo(() => STATIC_DATA_MODE
    ? bookedUnits(orders.flatMap((o) => o.items.map((i) => ({ productId: i.product.id, qty: i.qty, status: o.status }))))
    : new Map<string, number>(), [orders]);

  const load = useCallback(async (force = false) => {
    try {
      const [nextRows, store, officeSettings, watch] = await Promise.all([
        STATIC_DATA_MODE ? Promise.resolve([]) : readRows(force),
        readSetting(LOW_STOCK_SILENCED_KEY).then(readSilenceStore),
        readSetting(LOW_STOCK_SETTINGS_KEY).then(cleanLowStockSettings),
        STATIC_DATA_MODE ? Promise.resolve(null) : readWatch(),
      ]);
      setSettings(officeSettings);
      setSilenced(store);
      if (watch) setSpells(watch);
      if (!STATIC_DATA_MODE) {
        setRows(nextRows);
        const lowIds = lowStockItems(nextRows, {}).map((i) => i.productId);
        setBooked(await readBooked(lowIds));
      }
      setNow(Date.now());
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
  const allSpells = useMemo(() => (STATIC_DATA_MODE ? demoWatch(demoRows, now) : spells), [demoRows, spells, now]);
  const items = useMemo(
    () => lowStockItems(allRows, silenced, STATIC_DATA_MODE ? demoBooked : booked, now, allSpells),
    [allRows, silenced, booked, demoBooked, now, allSpells],
  );
  const active = useMemo(() => items.filter((i) => !i.silenced), [items]);

  // A stop ends once its product is no longer low, its hour or night is over, or the product has gone low again since.
  useEffect(() => {
    if (!ready || !allRows.length) return;
    const { dropped } = rearm(silenced, allRows, now, allSpells);
    if (!dropped.length) return;
    void (async () => {
      try {
        const latest = readSilenceStore(await readSetting(LOW_STOCK_SILENCED_KEY));
        const next = rearm(latest, allRows, Date.now(), allSpells).store;
        await writeSetting(LOW_STOCK_SILENCED_KEY, next);
        setSilenced(next);
      } catch { /* next tick */ }
    })();
  }, [ready, allRows, silenced, now, allSpells]);

  const speakingRef = useRef(false);
  const quiet = useCallback(() => {
    // Only our own words: an order alert waits in line behind them and is never cut.
    if (speakingRef.current && canSpeak()) window.speechSynthesis.cancel();
  }, []);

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
  const stop = useCallback((item: LowItem, mode: StopMode = "restock") => {
    quiet();
    void changeStops((s) => silenceItem(s, item, by, new Date().toISOString(), mode), `Alerts stopped for ${item.name}`);
  }, [changeStops, by, quiet]);
  const resume = useCallback((item: LowItem) => void changeStops((s) => unsilenceItem(s, item.productId), `${item.name} will be said again`), [changeStops]);
  const stopAll = useCallback((mode: StopMode = "restock") => {
    quiet();
    const at = new Date().toISOString();
    const list = active;
    void changeStops((s) => list.reduce((acc, item) => silenceItem(acc, item, by, at, mode), s), `Alerts stopped for ${list.length} product${list.length === 1 ? "" : "s"}`);
  }, [active, changeStops, by, quiet]);

  const chooseInterval = async (everyMinutes: number) => {
    const next = cleanLowStockSettings({ everyMinutes });
    setSettings(next);
    try { await writeSetting(LOW_STOCK_SETTINGS_KEY, next); toast.success(`Low stock is said every ${next.everyMinutes} minutes`); }
    catch (cause) { toast.error("Could not save", { description: cause instanceof Error ? cause.message : "Try again." }); }
  };

  useEffect(() => {
    publish({ items, settings, ready, speaking, stop, resume, stopAll, openMenu: openFull });
  }, [items, settings, ready, speaking, stop, resume, stopAll, openFull]);

  // `pop`: the voice's own turn (not Say now) opens the small "now speaking" card as our words start.
  const say = useCallback((list: LowItem[], pop = false) => {
    if (!list.length) return;
    const v = { language: office.language, rate: office.rate, repeat: 1, chime: office.chime, gender: office.gender };
    // "Speaking" only once our words' turn comes: an order alert ahead in line is never shown as ours, nor cut by a Stop.
    let guard: number | undefined;
    const done = () => { window.clearTimeout(guard); speakingRef.current = false; setSpeaking(false); };
    const start = () => {
      speakingRef.current = true;
      setSpeaking(true);
      guard = window.setTimeout(done, 90_000);
      if (pop) setOpen((was) => { if (!was) { setMode("compact"); setKept(false); } return true; });
    };
    void speak(lowStockSpeech(list, office.language), v, lowStockSpeech(list, "en"), start).finally(done);
  }, [office]);

  // The voice: a product that has just become low is said at once (with a message); the rest again every few minutes,
  // once per computer however many admin tabs are open. The console opens in the tab that speaks.
  const activeRef = useRef(active);
  activeRef.current = active;
  const tick = useCallback(() => {
    if (!ready) return;
    const at = Date.now();
    const list = activeRef.current;
    let known: Record<string, number> = {};
    try { known = JSON.parse(local.get(KNOWN_KEY) ?? "{}") as Record<string, number>; } catch { known = {}; }
    const fresh = list.filter((i) => !known[i.productId]);
    const keep: Record<string, number> = {};
    for (const item of list) keep[item.productId] = known[item.productId] ?? at;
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
    if (!dueToSpeak({ active: list.length, newlyLow: fresh.length, lastSaidAt, everyMinutes: settings.everyMinutes, now: at })) return;
    local.set(SAID_KEY, String(at));
    // The small card comes with the voice: only on a computer that speaks, and not on a phone, where it would cover the
    // page (there the banner, the count and the message carry the alert, and the button or "See all" opens the console).
    if (local.get(VOICE_KEY) !== "0") say(list, window.matchMedia("(min-width: 640px)").matches);
  }, [ready, settings.everyMinutes, say]);
  // Opened by the voice and left alone: it steps aside 20 seconds after the voice ends (the banner and the count stay).
  useEffect(() => {
    if (!open || kept || speaking) return;
    const timer = window.setTimeout(() => setOpen(false), 20_000);
    return () => window.clearTimeout(timer);
  }, [open, kept, speaking]);
  // ...and at once when the admin works elsewhere on the page, so it never sits over what they are doing.
  useEffect(() => {
    if (!open || kept) return;
    const away = (event: PointerEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest("[data-low-stock-console], [data-low-stock-button]")) return;
      setOpen(false);
    };
    document.addEventListener("pointerdown", away, true);
    return () => document.removeEventListener("pointerdown", away, true);
  }, [open, kept]);
  useEffect(() => {
    tick();
    const timer = window.setInterval(tick, 20_000);
    return () => window.clearInterval(timer);
  }, [tick, active.length]);

  const count = active.length;
  return (
    <>
      <button type="button" onClick={() => (open && mode === "full" ? setOpen(false) : openFull())} aria-expanded={open} aria-haspopup="dialog"
        aria-label={count ? `Low stock alerts: ${count}` : "Low stock alerts"} data-low-stock-button=""
        data-low-stock-speaking={speaking ? "true" : undefined}
        className={cn("relative rounded-full border border-border p-2 text-navy transition-colors hover:border-gold hover:text-gold",
          open && "border-gold bg-gold/10 text-gold", count > 0 && "border-danger/60 text-danger", speaking && "bg-danger text-white hover:text-white")}>
        {speaking ? <SoundBars /> : <PackageX className="h-4 w-4" />}
        {count > 0 && (
          <>
            <span aria-hidden className={cn("absolute inset-0 animate-ping rounded-full border-2 motion-reduce:hidden", speaking ? "border-danger" : "border-danger/50")} />
            <span className="absolute -top-1 -right-1 grid h-4 min-w-4 place-items-center rounded-full bg-danger px-1 text-[10px] font-bold leading-none text-white ring-2 ring-white" data-low-stock-count="">{count}</span>
          </>
        )}
      </button>
      {open && mounted && createPortal(
        <LowStockConsole
          items={items} ready={ready} speaking={speaking} settings={settings} now={now}
          compact={mode === "compact"} onExpand={openFull}
          onClose={() => setOpen(false)} onTouched={() => setKept(true)} onStop={stop} onResume={resume} onStopAll={stopAll}
          onSay={() => say(active.length ? active : items)} onInterval={(m) => void chooseInterval(m)}
        />,
        document.body,
      )}
    </>
  );
}

type ConsoleProps = {
  items: LowItem[];
  ready: boolean;
  speaking: boolean;
  settings: LowStockSettings;
  now: number;
  /** The voice's "now speaking" card: only what is sounding, one short row each, See all for the rest. */
  compact: boolean;
  onExpand: () => void;
  onClose: () => void;
  /** The admin used the console, so it stays open. */
  onTouched: () => void;
  onStop: (item: LowItem, mode?: StopMode) => void;
  onResume: (item: LowItem) => void;
  onStopAll: (mode?: StopMode) => void;
  onSay: () => void;
  onInterval: (minutes: number) => void;
};

/** The console: every low product, what is still sounding and what has been stopped, with a stop per product. */
function LowStockConsole({ items, ready, speaking, settings, now, compact, onExpand, onClose, onTouched, onStop, onResume, onStopAll, onSay, onInterval }: ConsoleProps) {
  const { products } = useApp();
  const { branches, stock } = useBranches();
  const sounding = items.filter((i) => !i.silenced);
  const stopped = items.filter((i) => i.silenced);
  const [tab, setTab] = useState<"sounding" | "stopped">(sounding.length || !stopped.length ? "sounding" : "stopped");
  const [voiceOn, setVoiceOn] = useState(true);
  const [allChoices, setAllChoices] = useState(false);
  useEffect(() => { setVoiceOn(local.get(VOICE_KEY) !== "0"); }, []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  // When the last sounding product is stopped, show where it went (the small card grows into the full console for it).
  useEffect(() => { if (tab === "sounding" && !sounding.length && stopped.length) setTab("stopped"); }, [tab, sounding.length, stopped.length]);
  useEffect(() => { if (compact && ready && !sounding.length && stopped.length) onExpand(); }, [compact, ready, sounding.length, stopped.length, onExpand]);

  const byId = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const godownsOf = (productId: string) => {
    const perBranch = stock.get(productId);
    if (!perBranch || !perBranch.size || branches.length < 1) return [];
    return branches
      .filter((b) => perBranch.has(b.id))
      .map((b) => ({ id: b.id, name: b.name.replace(/\s*godown$/i, ""), qty: perBranch.get(b.id) ?? 0 }))
      .sort((a, b) => b.qty - a.qty);
  };
  const list = compact ? sounding : tab === "sounding" ? sounding : stopped;
  const stopAllBar = sounding.length > 1 && (
    <div className="rounded-lg border border-danger/20 bg-red-50/60 p-2">
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 flex-1 text-charcoal">Stop every product still sounding</span>
        <span className="inline-flex shrink-0 overflow-hidden rounded-md whitespace-nowrap">
          <button type="button" onClick={() => onStopAll("restock")} data-low-stock-stop-all=""
            className="inline-flex items-center gap-1 bg-danger px-2.5 py-1.5 font-semibold text-white hover:bg-danger/90"><BellOff className="h-3.5 w-3.5" /> Stop all</button>
          <button type="button" onClick={() => setAllChoices((o) => !o)} aria-expanded={allChoices} aria-label="Choose how long" data-low-stock-stop-all-more=""
            className="border-l border-white/30 bg-danger px-1.5 text-white hover:bg-danger/90"><ChevronDown className={cn("h-3.5 w-3.5 transition-transform", allChoices && "rotate-180")} /></button>
        </span>
      </div>
      {allChoices && <StopChoices onPick={(mode) => { setAllChoices(false); onStopAll(mode); }} />}
    </div>
  );

  return (
    <section role="dialog" aria-modal="false" aria-labelledby="low-stock-console-title" data-low-stock-menu="" data-low-stock-console=""
      data-low-stock-mode={compact ? "compact" : "full"} onPointerDown={onTouched} onFocusCapture={onTouched}
      className={cn("gb-console-in fixed inset-x-2 bottom-2 z-50 flex flex-col overflow-hidden rounded-2xl border border-danger/30 bg-card shadow-2xl sm:inset-x-auto sm:bottom-4 sm:right-4",
        compact ? "max-h-[min(23rem,calc(100dvh-1rem))] sm:w-[23rem]" : "max-h-[min(42rem,calc(100dvh-1rem))] sm:w-[27rem]")}>
      <header className={cn("relative shrink-0 overflow-hidden bg-gradient-to-br from-red-600 via-red-500 to-amber-500 px-4 text-white", compact ? "py-2.5" : "pb-3 pt-3.5")}>
        <span aria-hidden className="pointer-events-none absolute -right-6 -top-10 h-28 w-28 rounded-full bg-white/10" />
        <div className="relative flex items-start gap-3">
          <span className={cn("relative grid h-10 w-10 shrink-0 place-items-center rounded-full bg-white/20 ring-1 ring-white/40", speaking && "bg-white text-danger")}
            data-low-stock-voice-state={speaking ? "speaking" : "quiet"}>
            {speaking ? <SoundBars className="h-5 w-5" /> : <BellRing className="h-5 w-5" />}
            {speaking && <span aria-hidden className="absolute inset-0 animate-ping rounded-full bg-white/40 motion-reduce:hidden" />}
          </span>
          <div className="min-w-0 flex-1">
            <h2 id="low-stock-console-title" className="text-base font-bold leading-tight">Low stock alerts</h2>
            <p className="mt-0.5 text-xs text-white/90">
              {speaking ? <span className="font-semibold">Speaking now</span> : <span>{`Said every ${settings.everyMinutes} min until stopped`}</span>}
            </p>
          </div>
          <button type="button" onClick={onSay} disabled={!items.length} title="Say now" aria-label="Say now" data-low-stock-say=""
            className="grid h-8 w-8 place-items-center rounded-full bg-white/15 hover:bg-white/25 disabled:opacity-40"><Volume2 className="h-4 w-4" /></button>
          <button type="button" onClick={onClose} title="Close" aria-label="Close" data-low-stock-close=""
            className="grid h-8 w-8 place-items-center rounded-full bg-white/15 hover:bg-white/25"><X className="h-4 w-4" /></button>
        </div>
        {!compact && <div role="tablist" aria-label="Low stock lists" className="relative mt-3 grid grid-cols-2 gap-1 rounded-full bg-black/15 p-1 text-xs font-semibold">
          {([["sounding", "Sounding", sounding.length], ["stopped", "Stopped", stopped.length]] as const).map(([key, label, n]) => (
            <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => setTab(key)} data-low-stock-tab={key}
              className={cn("flex items-center justify-center gap-1.5 rounded-full px-3 py-1.5 transition-colors", tab === key ? "bg-white text-danger shadow" : "text-white hover:bg-white/10")}>
              <span>{label}</span>
              <span className={cn("rounded-full px-1.5 text-[10px] leading-4", tab === key ? "bg-danger text-white" : "bg-white/25")} data-low-stock-tab-count="">{n}</span>
            </button>
          ))}
        </div>}
      </header>

      <ul className={cn("min-h-0 flex-1 overflow-y-auto bg-muted/30", compact ? "space-y-1.5 p-2" : "space-y-2 p-2.5")} data-low-stock-list={compact ? "sounding" : tab}>
        {!list.length && (
          <li className="rounded-xl bg-card p-5 text-center text-sm text-slate">
            {!ready ? "Reading stock…" : compact || tab === "sounding" ? "Nothing is sounding. Every low product has been stopped or restocked." : "No product is stopped."}
          </li>
        )}
        {list.map((item) => (
          <LowCard key={item.productId} item={item} now={now} picture={byId.get(item.productId)?.image ?? ""}
            category={byId.get(item.productId)?.category ?? ""} godowns={godownsOf(item.productId)} sounding={!item.silenced}
            speaking={speaking} dense={compact} onStop={(mode) => onStop(item, mode)} onResume={() => onResume(item)} onOpen={onClose} />
        ))}
      </ul>

      {compact ? (
        <footer className="shrink-0 border-t border-border bg-card p-2 text-xs">
          <div className="flex items-center gap-2">
            <button type="button" onClick={onExpand} data-low-stock-expand=""
              className="min-w-0 flex-1 truncate rounded-md border border-border bg-card px-2 py-1.5 font-semibold text-navy hover:border-gold hover:text-gold">
              {`See all ${items.length} low products`}
            </button>
            {sounding.length > 1 && (
              <span className="inline-flex shrink-0 overflow-hidden rounded-md whitespace-nowrap">
                <button type="button" onClick={() => onStopAll("restock")} data-low-stock-stop-all="" title="Stop every product still sounding"
                  className="inline-flex items-center gap-1 bg-danger px-2.5 py-1.5 font-semibold text-white hover:bg-danger/90"><BellOff className="h-3.5 w-3.5" /> Stop all</button>
                <button type="button" onClick={() => setAllChoices((o) => !o)} aria-expanded={allChoices} aria-label="Choose how long" data-low-stock-stop-all-more=""
                  className="border-l border-white/30 bg-danger px-1.5 text-white hover:bg-danger/90"><ChevronDown className={cn("h-3.5 w-3.5 transition-transform", allChoices && "rotate-180")} /></button>
              </span>
            )}
          </div>
          {allChoices && sounding.length > 1 && <StopChoices onPick={(mode) => { setAllChoices(false); onStopAll(mode); }} />}
        </footer>
      ) : (
      <footer className="shrink-0 space-y-2 border-t border-border bg-card p-3 text-xs">
        {stopAllBar}
        <label className="flex items-center justify-between gap-2">
          <span className="text-slate">Say again every (whole office)</span>
          <select value={settings.everyMinutes} onChange={(e) => onInterval(Number(e.target.value))} data-low-stock-interval=""
            className="h-8 rounded-md border border-border bg-card px-2 text-xs">
            {INTERVAL_CHOICES.map((m) => <option key={m} value={m}>{m < 60 ? `${m} minutes` : `${m / 60} hour${m === 60 ? "" : "s"}`}</option>)}
          </select>
        </label>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={voiceOn} data-low-stock-voice=""
              onChange={(e) => { setVoiceOn(e.target.checked); local.set(VOICE_KEY, e.target.checked ? "1" : "0"); }} />
            Say low stock aloud on this computer
          </label>
          <Link to="/admin/products" onClick={onClose} className="font-semibold text-navy hover:underline">Change alert levels</Link>
        </div>
      </footer>
      )}
    </section>
  );
}

/** The three ways to stop, the first (until restocked) being what a plain Stop does. */
function StopChoices({ onPick }: { onPick: (mode: StopMode) => void }) {
  return (
    <div role="group" aria-label="Stop for how long" className="mt-2 flex flex-wrap gap-1.5" data-low-stock-stop-choices="">
      {STOP_MODES.map((mode) => (
        <button key={mode} type="button" onClick={() => onPick(mode)} data-low-stock-stop-mode={mode}
          className={cn("rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors",
            mode === "restock" ? "border-danger bg-danger/10 text-danger hover:bg-danger/15" : "border-border bg-card text-navy hover:border-gold hover:text-gold")}>
          {STOP_LABELS[mode]}
        </button>
      ))}
    </div>
  );
}

type CardProps = {
  item: LowItem;
  now: number;
  picture: string;
  category: string;
  godowns: { id: string; name: string; qty: number }[];
  sounding: boolean;
  speaking: boolean;
  /** One short row (the voice's card): no godowns or gauge bar. */
  dense?: boolean;
  onStop: (mode: StopMode) => void;
  onResume: () => void;
  onOpen: () => void;
};

/** One low product: picture, godowns, free stock against its level, how long it has been low, and its own Stop. */
function LowCard({ item, now, picture, category, godowns, sounding, speaking, dense = false, onStop, onResume, onOpen }: CardProps) {
  const [choosing, setChoosing] = useState(false);
  const [broken, setBroken] = useState(false);
  const share = item.level > 0 ? Math.max(0, Math.min(1, item.free / item.level)) : 0;
  const spell = item.spell;
  const since = spell ? (item.out && spell.outSince ? spell.outSince : spell.lowSince) : null;
  return (
    <li data-low-stock-item={item.productId} data-sounding={sounding ? "true" : "false"}
      className={cn("relative overflow-hidden rounded-xl border bg-card shadow-sm transition-shadow hover:shadow-md", dense ? "p-2.5 pl-3.5" : "p-3 pl-4",
        sounding ? (item.out ? "border-danger/40" : "border-amber-300") : "border-border opacity-90")}>
      <span aria-hidden className={cn("absolute inset-y-0 left-0 w-1.5", !sounding ? "bg-slate/30" : item.out ? "bg-danger" : "bg-amber-500")} />
      <div className="flex items-start gap-3">
        <span className="relative shrink-0">
          {picture && !broken ? (
            <img src={picture} alt="" loading="lazy" onError={() => setBroken(true)} className={cn("rounded-lg border border-border bg-white object-contain", dense ? "h-10 w-10" : "h-12 w-12")} />
          ) : (
            <span className={cn("grid place-items-center rounded-lg bg-muted text-slate", dense ? "h-10 w-10" : "h-12 w-12")}><PackageX className="h-5 w-5" /></span>
          )}
          {sounding && (
            <span aria-hidden className="absolute -right-1 -top-1 flex h-3 w-3">
              <span className={cn("absolute inline-flex h-full w-full rounded-full opacity-60 motion-reduce:hidden", speaking ? "animate-ping" : "", item.out ? "bg-danger" : "bg-amber-500")} />
              <span className={cn("relative inline-flex h-3 w-3 rounded-full ring-2 ring-white", item.out ? "bg-danger" : "bg-amber-500")} />
            </span>
          )}
        </span>
        <div className="min-w-0 flex-1">
          <Link to="/admin/inventory" search={{ q: item.name }} onClick={onOpen} data-low-stock-open="" title="Open in Inventory"
            className="block truncate text-sm font-semibold text-charcoal hover:text-gold hover:underline">{item.name}</Link>
          <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className={cn("rounded-full px-1.5 py-px font-bold uppercase tracking-wide", item.out ? "bg-danger text-white" : "bg-amber-100 text-amber-800")}>{item.out ? "Out of stock" : "Low"}</span>
            {category && <span className="text-slate">{category}</span>}
          </p>
        </div>
        {sounding ? (
          <span className="inline-flex shrink-0 overflow-hidden whitespace-nowrap rounded-lg shadow-sm">
            <button type="button" onClick={() => onStop("restock")} title={`Stop for this product: ${STOP_LABELS.restock.toLowerCase()}`} data-low-stock-stop=""
              className="inline-flex items-center gap-1 bg-danger px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-danger/90"><BellOff className="h-3.5 w-3.5" /> Stop</button>
            <button type="button" onClick={() => setChoosing((o) => !o)} aria-expanded={choosing} aria-label="Choose how long" data-low-stock-stop-more=""
              className="border-l border-white/30 bg-danger px-1.5 text-white hover:bg-danger/90"><ChevronDown className={cn("h-3.5 w-3.5 transition-transform", choosing && "rotate-180")} /></button>
          </span>
        ) : (
          <button type="button" onClick={onResume} data-low-stock-resume=""
            className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-border px-2.5 py-1.5 text-xs font-semibold text-navy hover:border-gold hover:text-gold"><BellRing className="h-3.5 w-3.5" /> Alert again</button>
        )}
      </div>

      {!dense && godowns.length > 0 && (
        <p className="mt-2 flex flex-wrap gap-1" data-low-stock-godowns="">
          {godowns.map((g) => (
            <span key={g.id} className={cn("rounded-md border px-1.5 py-px text-[11px]", g.qty <= 0 ? "border-danger/30 bg-red-50 text-danger" : "border-border bg-muted/40 text-charcoal")}>
              <span>{g.name}</span> <span className="font-semibold">{qtyWords(g.qty, "")}</span>
            </span>
          ))}
        </p>
      )}

      <div className={dense ? "mt-1.5" : "mt-2"} data-low-stock-gauge="">
        <div className={cn("relative overflow-hidden rounded-full bg-muted", dense ? "h-1.5" : "h-2")} role="meter" aria-valuemin={0} aria-valuemax={item.level} aria-valuenow={item.free}
          aria-label={`${qtyWords(item.free, item.unit)} free of an alert level of ${qtyWords(item.level, item.unit)}`}>
          <span className={cn("absolute inset-y-0 left-0 rounded-full transition-[width] duration-500", item.out ? "bg-danger" : share < 0.5 ? "bg-orange-500" : "bg-amber-400")}
            style={{ width: `${Math.max(item.out ? 0 : 4, share * 100)}%` }} />
        </div>
        <p className="mt-1 flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 text-[11px] text-slate">
          <span>
            <span className={cn("font-semibold", item.out ? "text-danger" : "text-charcoal")} data-low-stock-free="">{`${qtyWords(item.free, item.unit)} free`}</span>
            <span> · </span><span>{`alert at ${qtyWords(item.level, item.unit)}`}</span>
            {item.booked > 0 && <><span> · </span><span data-low-stock-booked="">{`${qtyWords(item.booked, item.unit)} booked`}</span></>}
          </span>
          {since && (
            <span className="inline-flex items-center gap-1 font-semibold text-charcoal" data-low-stock-since="" title={`Since ${when(since)}`}>
              <Clock3 className="h-3 w-3" />
              <span>{spell?.exact === false ? `${item.out && spell?.outSince ? "Out" : "Low"} for at least ${lowFor(since, now)}` : `${item.out && spell?.outSince ? "Out" : "Low"} for ${lowFor(since, now)}`}</span>
            </span>
          )}
        </p>
      </div>

      {!sounding && item.silenced && (
        <p className="mt-2 rounded-lg bg-muted/50 px-2 py-1.5 text-[11px] text-slate" data-low-stock-stopped="">
          <span className="font-semibold text-charcoal">{`Stopped by ${item.silenced.by} · ${when(item.silenced.at)}`}</span>
          <br />
          <span data-low-stock-stop-ends="">{stopEnds(item.silenced, item.unit, now)}</span>
        </p>
      )}
      {sounding && choosing && <StopChoices onPick={(mode) => { setChoosing(false); onStop(mode); }} />}
    </li>
  );
}

/** The strip at the top of admin pages while any low-stock alert is still being said. */
export function LowStockBanner() {
  const { items, settings, speaking, stop, stopAll, openMenu } = useLowStockAlerts();
  const active = items.filter((i) => !i.silenced);
  if (!active.length) return null;
  const first = active[0]!;
  return (
    <div role="status" data-low-stock-banner=""
      className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-danger/40 bg-gradient-to-r from-red-50 via-amber-50 to-white px-3 py-2 text-sm shadow-card">
      <span className={cn("relative grid h-8 w-8 shrink-0 place-items-center rounded-full bg-danger/10 text-danger", speaking && "bg-danger text-white")}>
        {speaking ? <SoundBars /> : <PackageX className="h-4 w-4" />}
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
