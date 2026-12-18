import { lineStockKind, type StockKind } from "./stock-kind.ts";

/*
 * Changes to the cart's lines, always worked out from the cart as it is now (client, 18 Dec 2026: "this undo is not
 * working. Try delete from cart and undo" and "after reaching 18, I still receive success and failure message").
 * Undo used to run against the cart from before the removal, so it changed a line that was no longer there.
 * Pure, so the node tests can load it.
 */

export type CartLineLike = { id: string; qty: number; upcoming?: boolean };

/** What adding to the cart did. */
export type AddToCartResult = {
  /** Units added now (0: the cart is as it was). */
  added: number;
  /** Units of this product in the cart now. */
  inCart: number;
  /** The shopper was already told (limit reached, out of stock, stock switched…): show no "Added to cart" as well. */
  told: boolean;
};

const lineOf = (id: string, qty: number, kind: StockKind): CartLineLike => (kind === "upcoming" ? { id, qty, upcoming: true } : { id, qty });

/** How many of this product, of this stock, are in the cart. */
export function qtyInCart(cart: readonly CartLineLike[], id: string, kind: StockKind | null) {
  const line = cart.find((entry) => entry.id === id);
  return line && kind && lineStockKind(line) === kind ? line.qty : 0;
}

/**
 * `units` more of a product. A line is ready or upcoming stock, never both: the other stock starts the line again at the
 * quantity just chosen. `available`: the most the cart may hold of that stock (null: not known, no limit).
 */
export function addUnits<Line extends CartLineLike>(cart: readonly Line[], id: string, units: number, kind: StockKind, available: number | null) {
  const existing = cart.find((line) => line.id === id);
  const switched = !!existing && lineStockKind(existing) !== kind;
  const before = existing && !switched ? existing.qty : 0;
  const requested = before + Math.max(1, Math.floor(Number(units) || 1));
  // Never fewer than the cart already has: adding must not take bags away.
  const qty = Math.max(before, Math.min(requested, available ?? requested));
  const next = lineOf(id, qty, kind) as Line;
  return {
    cart: qty < 1 ? [...cart] : existing ? cart.map((line) => (line.id === id ? next : line)) : [...cart, next],
    added: qty - before,
    inCart: qty,
    switched,
    /** The limit stopped some or all of it. */
    limited: qty < requested,
  };
}

/** Undo of a removal: the same line (quantity and stock) back where it was. Already back in the cart: nothing changes. */
export function putBack<Line extends CartLineLike>(cart: readonly Line[], line: Line, index: number): Line[] {
  if (cart.some((entry) => entry.id === line.id)) return [...cart];
  const next = [...cart];
  next.splice(index < 0 ? next.length : Math.min(index, next.length), 0, line);
  return next;
}

/** Undo of "Clear cart": every line back, in order, before anything added since. */
export function putAllBack<Line extends CartLineLike>(cart: readonly Line[], lines: readonly Line[]): Line[] {
  const back = new Set(lines.map((line) => line.id));
  return [...lines, ...cart.filter((line) => !back.has(line.id))];
}
