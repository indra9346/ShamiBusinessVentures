// Low-stock alerts said aloud until stopped (client, 15 Dec 2026: "when the stock reaching the low-alert value set for
// that product by admin … notified in notification and that voice assistance should be able to tell … repeatedly until
// the admin clicked stop notifying … only for that which the admin made stop … stock already may be booked").
//
//   * A product is low when its free stock (what the website can still sell) is at or below the alert level the admin set
//     for it in Admin › Products ("Low-stock alert at"). Units on orders not yet handed over are already taken off the
//     free stock when the order is placed (private.take_order_line), so booked bags never count as free; they are shown
//     beside it.
//   * A level of 0 means no low-stock alert (out of stock still reaches the bell from the database); a product with no
//     level saved counts as 30, as the database's bell alert and the dashboard do.
//   * The voice repeats every few minutes (the office's choice, Admin › Low stock alerts menu) until an admin presses
//     Stop for that product. A stop is for the whole office and lasts only while the product stays low: once its free
//     stock is above the level again, the stop is dropped, and the next fall alerts again.
//   * (15 Dec 2026, later: "admin can click stop low-stock alerts only on that respective product") A stop can also be
//     for one hour or until 9 AM tomorrow (India time); either way it ends early if the product is restocked. A stop
//     belongs to the low spell it was pressed in (low_stock_watch.low_since), so a product restocked and low again
//     while nobody had the panel open alerts again. Only that product leaves the spoken list; the rest keep sounding.
// No app imports, so the tests load it directly.

export type VoiceLanguage = "en" | "kn";

/** One product as the alerts read it (catalog_products: total free stock across godowns, and its alert level). */
export type StockRow = { id: string; name: string; active: boolean; stock: number; level: number; unit: string };

/** How long a stop lasts: until the product is above its level again (default), one hour, or until 9 AM tomorrow. */
export type StopMode = "restock" | "hour" | "tomorrow";
export const STOP_MODES: readonly StopMode[] = ["restock", "hour", "tomorrow"];
export const STOP_LABELS: Record<StopMode, string> = {
  restock: "Until stock is above the level",
  hour: "For 1 hour",
  tomorrow: "Until 9 AM tomorrow",
};

/**
 * A stop pressed by an admin: who, when, the stock it was pressed at, how long it lasts (`until` null = until the
 * product is above its level again) and the low spell it belongs to (`lowSince`, when known).
 */
export type Silence = { at: string; by: string; free: number; level: number; mode: StopMode; until: string | null; lowSince: string | null };
export type SilenceStore = Record<string, Silence>;

/** When a product went low, office-wide (public.low_stock_watch, kept by the database). */
export type LowSpell = { lowSince: string; outSince: string | null; exact: boolean };

export type LowItem = {
  productId: string;
  name: string;
  unit: string;
  /** Free to sell now (booked units already taken off). */
  free: number;
  level: number;
  /** Units on open orders (placed, not handed over or cancelled). */
  booked: number;
  out: boolean;
  /** The stop in force, if any (an expired timed stop is not one). */
  silenced: Silence | null;
  /** When it went low (and empty), if the database knows. */
  spell: LowSpell | null;
};

export type LowStockSettings = { everyMinutes: number };

export const LOW_STOCK_SETTINGS_KEY = "low_stock_alerts";
export const LOW_STOCK_SILENCED_KEY = "low_stock_silenced";
export const INTERVAL_CHOICES = [5, 10, 15, 30, 60, 120] as const;
export const DEFAULT_LOW_STOCK: LowStockSettings = { everyMinutes: 15 };

const num = (value: unknown) => {
  const n = typeof value === "number" ? value : Number.parseFloat(String(value ?? ""));
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
};

/** The office's choice, or the default (15 minutes) for anything not offered. */
export function cleanLowStockSettings(value: unknown): LowStockSettings {
  const every = value && typeof value === "object" ? num((value as Record<string, unknown>)["everyMinutes"]) : 0;
  return { everyMinutes: (INTERVAL_CHOICES as readonly number[]).includes(every) ? every : DEFAULT_LOW_STOCK.everyMinutes };
}

/** At or below the level the admin set ("reaching" it). No level, no alert. */
export const isLow = (free: number, level: number) => level > 0 && free <= level;

/** The level when a product has none saved: 30, as the database's bell alert and the dashboard count it. */
export const DEFAULT_LEVEL = 30;

/** A product row from catalog_products' payload text (stock "413.00", minimumStock "30"; a level of 0 = no alert). */
export function stockRow(raw: { id: string; active?: boolean | null; name?: unknown; stock?: unknown; level?: unknown; unit?: unknown }): StockRow {
  const noLevel = raw.level === null || raw.level === undefined || String(raw.level).trim() === "";
  return {
    id: raw.id, active: raw.active !== false, name: String(raw.name ?? "").trim() || raw.id,
    stock: num(raw.stock), level: noLevel ? DEFAULT_LEVEL : Math.max(0, num(raw.level)), unit: String(raw.unit ?? "").trim(),
  };
}

/** The stops as saved; anything malformed is left out. */
export function readSilenceStore(value: unknown): SilenceStore {
  const out: SilenceStore = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return out;
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    if (!key || !raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    if (typeof r["at"] !== "string" || !r["at"]) continue;
    const timed = (r["mode"] === "hour" || r["mode"] === "tomorrow") && typeof r["until"] === "string" && Number.isFinite(Date.parse(r["until"]));
    out[key] = {
      at: r["at"], by: typeof r["by"] === "string" ? r["by"] : "", free: num(r["free"]), level: num(r["level"]),
      // Stops saved before timed stops existed, or with no readable end, last until the product is restocked.
      mode: timed ? (r["mode"] as StopMode) : "restock",
      until: timed ? (r["until"] as string) : null,
      lowSince: typeof r["lowSince"] === "string" && r["lowSince"] ? r["lowSince"] : null,
    };
  }
  return out;
}

const IST_MS = 5.5 * 3_600_000;
/** When a stop chosen now ends: in one hour, at 9 AM tomorrow India time, or never by the clock (restock). */
export function stopUntil(mode: StopMode, now: number): string | null {
  if (mode === "hour") return new Date(now + 3_600_000).toISOString();
  if (mode === "tomorrow") {
    const ist = new Date(now + IST_MS);
    const nineTomorrowIst = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate() + 1, 9, 0, 0);
    return new Date(nineTomorrowIst - IST_MS).toISOString();
  }
  return null;
}

/** A stop still holds: no end time, or its end is still ahead. */
export const stopHolds = (silence: Silence | null | undefined, now: number): silence is Silence =>
  !!silence && (silence.until === null || Date.parse(silence.until) > now);

/** The spells as read from low_stock_watch; rows without a readable time are left out. */
export function readSpells(rows: readonly { product_id: string; low_since: string | null; out_since: string | null; since_exact: boolean | null }[]): Map<string, LowSpell> {
  const out = new Map<string, LowSpell>();
  for (const r of rows) {
    if (!r.product_id || !r.low_since || !Number.isFinite(Date.parse(r.low_since))) continue;
    out.set(r.product_id, { lowSince: r.low_since, outSince: r.out_since && Number.isFinite(Date.parse(r.out_since)) ? r.out_since : null, exact: r.since_exact !== false });
  }
  return out;
}

/** Low products, the empty ones first, then the furthest below their level. */
export function lowStockItems(
  rows: readonly StockRow[], silenced: SilenceStore, booked: ReadonlyMap<string, number> = new Map(),
  now = Date.now(), spells: ReadonlyMap<string, LowSpell> = new Map(),
): LowItem[] {
  return rows
    .filter((r) => r.active && isLow(r.stock, r.level))
    .map((r): LowItem => {
      const stop = silenced[r.id];
      return {
        productId: r.id, name: r.name, unit: r.unit, free: r.stock, level: r.level, booked: num(booked.get(r.id) ?? 0),
        out: r.stock <= 0, silenced: stopHolds(stop, now) ? stop : null, spell: spells.get(r.id) ?? null,
      };
    })
    .sort((a, b) => Number(b.out) - Number(a.out) || a.free / a.level - b.free / b.level || a.name.localeCompare(b.name));
}

/**
 * The stops still in force. A stop ends when its product is no longer low (stock back above its level, switched off or
 * deleted), when its hour or night has passed, or when the product has gone low again since (a new spell: restocked and
 * fallen while nobody had the panel open). Rows that could not be read leave every stop as it is.
 */
export function rearm(
  store: SilenceStore, rows: readonly StockRow[], now = Date.now(), spells?: ReadonlyMap<string, LowSpell>,
): { store: SilenceStore; dropped: string[] } {
  if (!rows.length) return { store, dropped: [] };
  const byId = new Map(rows.map((r) => [r.id, r]));
  const kept: SilenceStore = {};
  const dropped: string[] = [];
  for (const [key, entry] of Object.entries(store)) {
    const row = byId.get(key);
    const spell = spells?.get(key);
    const stillLow = !!row && row.active && isLow(row.stock, row.level);
    const sameSpell = !spell || !entry.lowSince || entry.lowSince === spell.lowSince;
    if (stillLow && stopHolds(entry, now) && sameSpell) kept[key] = entry;
    else dropped.push(key);
  }
  return { store: dropped.length ? kept : store, dropped };
}

export function silenceItem(
  store: SilenceStore, item: Pick<LowItem, "productId" | "free" | "level"> & { spell?: LowSpell | null }, by: string, at: string,
  mode: StopMode = "restock",
): SilenceStore {
  return {
    ...store,
    [item.productId]: {
      at, by: by.trim() || "Admin", free: item.free, level: item.level, mode, until: stopUntil(mode, Date.parse(at)),
      lowSince: item.spell?.lowSince ?? null,
    },
  };
}

/** "Until stock is above 30 bags", "Until 7:05 pm", "Until 9:00 am tomorrow" — when a stop ends, in words (India time). */
export function stopEnds(silence: Silence, unit = "", now = Date.now()): string {
  if (silence.mode === "restock" || !silence.until) return `Until stock is above ${qtyWords(silence.level, unit)}`;
  const end = Date.parse(silence.until);
  const time = new Date(end).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" });
  const day = (ms: number) => Math.floor((ms + IST_MS) / 86_400_000);
  const ahead = day(end) - day(now);
  if (ahead <= 0) return `Until ${time}`;
  if (ahead === 1) return `Until ${time} tomorrow`;
  return `Until ${time}, ${new Date(end).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" })}`;
}

/** "45 min", "2 h 15 min", "3 days 4 h" — how long a product has been low. */
export function lowFor(since: string, now: number): string {
  const minutes = Math.max(0, Math.floor((now - Date.parse(since)) / 60_000));
  if (!Number.isFinite(minutes)) return "";
  if (minutes < 1) return "under a minute";
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return minutes % 60 ? `${hours} h ${minutes % 60} min` : `${hours} h`;
  const days = Math.floor(hours / 24);
  return hours % 24 ? `${days} day${days === 1 ? "" : "s"} ${hours % 24} h` : `${days} day${days === 1 ? "" : "s"}`;
}

export function unsilenceItem(store: SilenceStore, productId: string): SilenceStore {
  const next = { ...store };
  delete next[productId];
  return next;
}

/**
 * Whether to speak now: something not stopped is low, and either a product has just become low or the office's
 * interval has passed since any tab on this computer last said it.
 */
export function dueToSpeak(input: { active: number; newlyLow: number; lastSaidAt: number; everyMinutes: number; now: number }) {
  if (input.active <= 0) return false;
  if (input.newlyLow > 0) return true;
  return input.now - input.lastSaidAt >= input.everyMinutes * 60_000 - 5_000;
}

const PLURAL_UNITS = /^(bag|tin|box|carton|jar|can|packet|pack|pouch|bottle|sack|piece|unit|case|drum|crate)$/i;
/** "12 bags", "1 bag", "0.5 qtl", "8 pcs". */
export function qtyWords(n: number, unit: string) {
  const amount = Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);
  const u = unit.trim();
  if (!u) return amount;
  return `${amount} ${n !== 1 && PLURAL_UNITS.test(u) ? `${u}s` : u}`;
}

/** What is said: every low product not stopped, at most four by name. */
export function lowStockSpeech(items: readonly LowItem[], language: VoiceLanguage): string {
  const said = items.slice(0, 4);
  const more = items.length - said.length;
  if (!said.length) return "";
  if (language === "kn") {
    const parts = said.map((i) => i.out ? `${i.name} ಸ್ಟಾಕ್ ಖಾಲಿಯಾಗಿದೆ` : `${i.name}, ${qtyWords(i.free, i.unit)} ಮಾತ್ರ ಉಳಿದಿದೆ, ಎಚ್ಚರಿಕೆ ಮಟ್ಟ ${qtyWords(i.level, "")}`);
    return [
      items.length === 1 ? "ಕಡಿಮೆ ಸ್ಟಾಕ್ ಎಚ್ಚರಿಕೆ." : `ಕಡಿಮೆ ಸ್ಟಾಕ್ ಎಚ್ಚರಿಕೆ, ${items.length} ಉತ್ಪನ್ನಗಳು.`,
      ...parts.map((p) => `${p}.`),
      more > 0 ? `ಇನ್ನೂ ${more} ಉತ್ಪನ್ನಗಳು.` : "",
      "ಸ್ಟಾಕ್ ತುಂಬಿಸಿ, ಅಥವಾ ಎಚ್ಚರಿಕೆ ನಿಲ್ಲಿಸಿ.",
    ].filter(Boolean).join(" ");
  }
  const parts = said.map((i) => i.out ? `${i.name} is out of stock` : `${i.name}, only ${qtyWords(i.free, i.unit)} left, alert level ${qtyWords(i.level, "")}`);
  return [
    items.length === 1 ? "Low stock alert." : `Low stock alert for ${items.length} products.`,
    ...parts.map((p) => `${p}.`),
    more > 0 ? `And ${more} more.` : "",
    "Please restock, or stop this alert.",
  ].filter(Boolean).join(" ");
}

/** Units on open orders per product: placed and not yet handed over (delivered), cancelled or expired. */
export function bookedUnits(lines: readonly { productId: string | null; qty: number; status: string }[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const line of lines) {
    if (!line.productId || /^(Delivered|Cancelled|Payment Expired)$/i.test(line.status)) continue;
    out.set(line.productId, Math.round(((out.get(line.productId) ?? 0) + num(line.qty)) * 100) / 100);
  }
  return out;
}
