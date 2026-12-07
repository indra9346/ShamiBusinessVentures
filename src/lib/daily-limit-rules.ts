/*
 * Daily order limits (7 Dec 2026, owner: "Give option to admin to set maximum orders per day, per item wise, option for
 * selected customers and all customers"). Pure rules and words, so the node tests load them; the database
 * (20261207120000) decides at checkout and says the same thing.
 *
 * A limit is for one item (orders a day with it, units a day, or both) or for all items together (orders a day). It is
 * for every customer, or for chosen customers; a customer's own limit wins over the one for everybody. Days are India
 * days; checkouts not paid in time and cancelled orders do not count.
 */

export type DailyLimit = {
  id: number;
  /** Null: all items together. */
  productId: string | null;
  productName: string;
  maxOrders: number | null;
  maxQty: number | null;
  allCustomers: boolean;
  note: string;
  byName: string;
  updatedAt: string;
  /** The chosen customers (empty for a limit for everybody). */
  customerIds: string[];
};

/** An item to pick in the limit form. */
export type LimitItemOption = { id: string; label: string };
type LimitProduct = { id: string; name: string; vendorId?: string | null | undefined; sku?: string | null | undefined; productCode?: string | null | undefined };

/** Zoho's own copy of an item (vendor "zoho:..."): kept for the Zoho link, never sold on the shop. */
export const isZohoCopy = (product: Pick<LimitProduct, "vendorId">) => (product.vendorId ?? "").startsWith("zoho:");

/**
 * The items a limit can be set on (7 Dec 2026, owner: "item showing 2 times"): each shop item once, by name, never
 * Zoho's hidden copy of it (a limit there would do nothing: customers buy the shop item). Two shop items with the
 * same name show their code too, so they can be told apart.
 */
export function limitItemOptions(products: readonly LimitProduct[]): LimitItemOption[] {
  const seen = new Set<string>();
  const shop = products.filter((product) => !isZohoCopy(product) && !seen.has(product.id) && seen.add(product.id));
  const names = new Map<string, number>();
  for (const product of shop) names.set(product.name.trim().toLowerCase(), (names.get(product.name.trim().toLowerCase()) ?? 0) + 1);
  return shop
    .map((product) => {
      const twin = (names.get(product.name.trim().toLowerCase()) ?? 0) > 1;
      const code = (product.productCode || product.sku || product.id).trim();
      return { id: product.id, label: twin ? `${product.name} · ${code}` : product.name };
    })
    .sort((a, b) => a.label.localeCompare(b.label));
}

/** A limit made before 7 Dec 2026 on Zoho's copy of an item: it never applies. */
export function limitOnZohoCopy(limit: Pick<DailyLimit, "productId">, products: readonly LimitProduct[]): boolean {
  if (!limit.productId) return false;
  const product = products.find((item) => item.id === limit.productId);
  return product ? isZohoCopy(product) : limit.productId.startsWith("zoho-");
}

/** A limit as the shopper sees it, with what they used today. */
export type MyDailyLimit = { productId: string | null; productName: string; maxOrders: number | null; maxQty: number | null; ordersToday: number; qtyToday: number };

const num = (value: unknown): number | null => (value === null || value === undefined || value === "" || !Number.isFinite(Number(value)) ? null : Number(value));

export function cleanMyDailyLimits(value: unknown): MyDailyLimit[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((row) => {
    if (!row || typeof row !== "object") return [];
    const r = row as Record<string, unknown>;
    const maxOrders = num(r["maxOrders"]);
    const maxQty = num(r["maxQty"]);
    if (maxOrders === null && maxQty === null) return [];
    return [{
      productId: typeof r["productId"] === "string" && r["productId"] ? (r["productId"] as string) : null,
      productName: String(r["productName"] ?? ""),
      maxOrders, maxQty,
      ordersToday: num(r["ordersToday"]) ?? 0,
      qtyToday: num(r["qtyToday"]) ?? 0,
    }];
  });
}

const units = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/\.?0+$/, ""));
const ordersWord = (n: number) => (n === 1 ? "1 order" : `${n} orders`);

/** "2 orders and 5 units a day", "1 order a day". */
export function limitText(limit: Pick<DailyLimit, "maxOrders" | "maxQty">): string {
  const parts = [
    limit.maxOrders !== null ? ordersWord(limit.maxOrders) : "",
    limit.maxQty !== null ? `${units(limit.maxQty)} units` : "",
  ].filter(Boolean);
  return `${parts.join(" and ")} a day`;
}

/** What is wrong with a new limit before it is sent, or null. The database checks the same. */
export function dailyLimitProblem(input: { productId: string | null; maxOrders: string; maxQty: string; chosen: number; forChosen: boolean }): string | null {
  const orders = input.maxOrders.trim();
  const qty = input.maxQty.trim();
  if (!orders && !qty) return "Set the orders a day, the units a day, or both";
  if (orders && !/^\d{1,3}$/.test(orders)) return "Orders a day: a whole number from 1 to 100";
  if (orders && (Number(orders) < 1 || Number(orders) > 100)) return "Orders a day: 1 to 100";
  if (qty && !(Number(qty) > 0 && Number(qty) <= 100000)) return "Units a day: more than 0, at most 1,00,000";
  if (!input.productId && qty) return "A units-a-day limit is for one item. Choose the item, or set only orders a day for all items.";
  if (input.forChosen && input.chosen < 1) return "Tick the customers in the list first, or choose All customers";
  return null;
}

/**
 * What the cart says for an item with a limit. warn: checkout will be refused as the cart is now.
 * cartQty: the units of this item in the cart.
 */
export function cartLimitNote(limit: MyDailyLimit, cartQty: number): { warn: boolean; text: string } {
  if (limit.maxOrders !== null && limit.ordersToday >= limit.maxOrders) {
    return { warn: true, text: `You can order this ${limit.maxOrders === 1 ? "once" : limit.maxOrders === 2 ? "twice" : `${limit.maxOrders} times`} a day, and you already have today. Order it again tomorrow, or take it out of your cart.` };
  }
  if (limit.maxQty !== null) {
    const room = Math.max(0, limit.maxQty - limit.qtyToday);
    if (cartQty > room) {
      return { warn: true, text: room > 0 ? `Limit ${units(limit.maxQty)} a day: you can add ${units(room)} more today. Lower the quantity to ${units(room)}.` : `Limit ${units(limit.maxQty)} a day, reached today. Order it again tomorrow, or take it out of your cart.` };
    }
    return { warn: false, text: `Limit ${units(limit.maxQty)} a day${limit.qtyToday > 0 ? ` · ${units(room)} left today` : ""}${limit.maxOrders !== null ? ` · ${ordersWord(limit.maxOrders)} a day` : ""}` };
  }
  return { warn: false, text: `Limit ${ordersWord(limit.maxOrders ?? 0)} a day with this item` };
}

/** The shopper's "all items" limit for the cart's top line, or null. */
export function allItemsNote(limit: MyDailyLimit | undefined): { warn: boolean; text: string } | null {
  if (!limit || limit.maxOrders === null) return null;
  if (limit.ordersToday >= limit.maxOrders) return { warn: true, text: `You can place ${ordersWord(limit.maxOrders)} a day, and you have placed ${limit.ordersToday} today. Please order again tomorrow.` };
  return { warn: false, text: `You can place ${ordersWord(limit.maxOrders)} a day (${limit.ordersToday} placed today).` };
}
