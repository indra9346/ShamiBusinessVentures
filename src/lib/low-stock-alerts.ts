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
// No app imports, so the tests load it directly.

export type VoiceLanguage = "en" | "kn";

/** One product as the alerts read it (catalog_products: total free stock across godowns, and its alert level). */
export type StockRow = { id: string; name: string; active: boolean; stock: number; level: number; unit: string };

/** A stop pressed by an admin: who, when, and the stock it was pressed at. */
export type Silence = { at: string; by: string; free: number; level: number };
export type SilenceStore = Record<string, Silence>;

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
  silenced: Silence | null;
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
    out[key] = { at: r["at"], by: typeof r["by"] === "string" ? r["by"] : "", free: num(r["free"]), level: num(r["level"]) };
  }
  return out;
}

/** Low products, the empty ones first, then the furthest below their level. */
export function lowStockItems(rows: readonly StockRow[], silenced: SilenceStore, booked: ReadonlyMap<string, number> = new Map()): LowItem[] {
  return rows
    .filter((r) => r.active && isLow(r.stock, r.level))
    .map((r): LowItem => ({
      productId: r.id, name: r.name, unit: r.unit, free: r.stock, level: r.level, booked: num(booked.get(r.id) ?? 0),
      out: r.stock <= 0, silenced: silenced[r.id] ?? null,
    }))
    .sort((a, b) => Number(b.out) - Number(a.out) || a.free / a.level - b.free / b.level || a.name.localeCompare(b.name));
}

/**
 * The stops still in force: a product no longer low (stock back above its level, switched off or deleted) loses its
 * stop, so its next fall is said again. Rows that could not be read leave every stop as it is.
 */
export function rearm(store: SilenceStore, rows: readonly StockRow[]): { store: SilenceStore; dropped: string[] } {
  if (!rows.length) return { store, dropped: [] };
  const byId = new Map(rows.map((r) => [r.id, r]));
  const kept: SilenceStore = {};
  const dropped: string[] = [];
  for (const [key, entry] of Object.entries(store)) {
    const row = byId.get(key);
    if (row && row.active && isLow(row.stock, row.level)) kept[key] = entry;
    else dropped.push(key);
  }
  return { store: dropped.length ? kept : store, dropped };
}

export function silenceItem(store: SilenceStore, item: Pick<LowItem, "productId" | "free" | "level">, by: string, at: string): SilenceStore {
  return { ...store, [item.productId]: { at, by: by.trim() || "Admin", free: item.free, level: item.level } };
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
