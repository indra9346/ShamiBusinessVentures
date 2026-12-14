/*
 * Ready stock and upcoming stock (client, 14 Dec 2026: "Do separately upcoming stock"). A cart line is one or the other,
 * never both; the order takes only that stock (place_marketplace_order's per-line "stock"). Kept free of app imports so
 * the node tests can load it.
 */
export type StockKind = "ready" | "upcoming";

type Units = { stock?: number | undefined; reserved?: number | undefined; incoming?: number | undefined };

/** Ready units (in the godown now, less the reserved): what can be collected without waiting. */
export const readyUnits = (product: Units) => Math.max(0, Math.floor((Number(product.stock) || 0) - (Number(product.reserved) || 0)));

/** Upcoming units (pre-order, arriving at the godown): ordered now, collected after they arrive. */
export const upcomingUnits = (product: Units) => Math.max(0, Math.floor(Number(product.incoming) || 0));

/** Units of one stock, or (no kind: older callers) ready plus upcoming, less the reserved. */
export function unitsOf(product: Units, kind?: StockKind) {
  if (kind === "ready") return readyUnits(product);
  if (kind === "upcoming") return upcomingUnits(product);
  return Math.max(0, Math.floor((Number(product.stock) || 0) + (Number(product.incoming) || 0) - (Number(product.reserved) || 0)));
}

/** What a shopper is offered first: ready stock when there is any, else upcoming stock, else nothing. */
export function defaultStockKind(product: Units): StockKind | null {
  if (readyUnits(product) > 0) return "ready";
  if (upcomingUnits(product) > 0) return "upcoming";
  return null;
}

/** The stock offered: the wanted kind when it has some to sell (limit > 0), else ready, else upcoming, else none. */
export function chooseStockKind(product: Units, wanted: StockKind | null | undefined, limit: (kind: StockKind) => number): StockKind | null {
  if (wanted && limit(wanted) > 0) return wanted;
  return defaultStockKind(product);
}

/** A cart line's stock: upcoming when it says so, else ready. */
export const lineStockKind = (line: { upcoming?: boolean | undefined }): StockKind => (line.upcoming ? "upcoming" : "ready");

/** What the checkout sends for a line: place_marketplace_order takes only that stock for it. */
export const orderLineStock = (line: { upcoming?: boolean | undefined }) => (line.upcoming ? "upcoming" : "ready");
