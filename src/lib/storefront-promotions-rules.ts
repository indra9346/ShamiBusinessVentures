// Home page "Today's Pick" and the "Steal Deals" strip (client's list, 3 Dec 2026). The admin switches each one on in
// Admin › Home & Deals (or on the dashboard) and chooses the products, in order. Kept in settings.storefront_promotions,
// which is public (the storefront reads it). No app imports, so the tests load it directly.

export const STOREFRONT_PROMOTIONS_KEY = "storefront_promotions";
/** At most this many products in each row: enough to scroll through, few enough to stay light. */
export const PROMO_MAX_PRODUCTS = 12;
export const TODAYS_PICK_DEFAULT_TITLE = "Today's Pick";

export type StorefrontPromotions = {
  todaysPick: { enabled: boolean; title: string; productIds: string[] };
  stealDeals: { enabled: boolean; productIds: string[] };
};

export const defaultStorefrontPromotions: StorefrontPromotions = {
  todaysPick: { enabled: false, title: TODAYS_PICK_DEFAULT_TITLE, productIds: [] },
  stealDeals: { enabled: false, productIds: [] },
};

const objectOf = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

/** Product ids as the admin ordered them: text only, no repeats, at most PROMO_MAX_PRODUCTS. */
export function cleanProductIds(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  for (const item of value) {
    if (typeof item !== "string") continue;
    const id = item.trim();
    if (!id || id.length > 120 || seen.has(id)) continue;
    seen.add(id);
    if (seen.size >= PROMO_MAX_PRODUCTS) break;
  }
  return [...seen];
}

export function cleanPickTitle(value: unknown): string {
  const text = typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, 40) : "";
  return text || TODAYS_PICK_DEFAULT_TITLE;
}

/** Whatever is saved (or nothing) as a safe value: both rows stay off unless switched on with products. */
export function parseStorefrontPromotions(value: unknown): StorefrontPromotions {
  const v = objectOf(value);
  const pick = objectOf(v["todaysPick"]);
  const deals = objectOf(v["stealDeals"]);
  return {
    todaysPick: { enabled: pick["enabled"] === true, title: cleanPickTitle(pick["title"]), productIds: cleanProductIds(pick["productIds"]) },
    stealDeals: { enabled: deals["enabled"] === true, productIds: cleanProductIds(deals["productIds"]) },
  };
}

type PromoProduct = { id: string; mrp: number; price: number; stock?: number | undefined; reserved?: number | undefined; incoming?: number | undefined };

/** Units a shopper can buy now (ready plus pre-order units), as the product cards count them. */
export function buyableUnits(product: Pick<PromoProduct, "stock" | "reserved" | "incoming">): number {
  const ready = Math.max(0, Math.floor((Number(product.stock) || 0) - (Number(product.reserved) || 0)));
  return ready + Math.max(0, Number(product.incoming) || 0);
}

/** The chosen products that are on sale here, in the admin's order (products not sold at this godown drop out). */
export function chosenProducts<T extends { id: string }>(ids: string[], products: T[], onSale: (product: T) => boolean): T[] {
  const byId = new Map(products.map((product) => [product.id, product]));
  return ids.map((id) => byId.get(id)).filter((product): product is T => !!product && onSale(product));
}

/** The deal shown for a product: MRP struck through beside the selling price. Null when the price is not below the MRP. */
export function stealDealOf(product: Pick<PromoProduct, "mrp" | "price">): { mrp: number; price: number; save: number; off: number } | null {
  const mrp = Number(product.mrp);
  const price = Number(product.price);
  if (!(Number.isFinite(mrp) && Number.isFinite(price)) || !(price > 0) || !(mrp > price)) return null;
  const save = Math.round((mrp - price) * 100) / 100;
  return { mrp, price, save, off: Math.floor(((mrp - price) / mrp) * 100) };
}

/**
 * The Steal Deals strip: the chosen products that are on sale here, have a saving to show and can be bought now,
 * leaving out what is already in the cart (the strip offers something new).
 */
export function stealDeals<T extends PromoProduct>(ids: string[], products: T[], onSale: (product: T) => boolean, inCart: ReadonlySet<string> = new Set()): T[] {
  return chosenProducts(ids, products, onSale).filter((product) => !inCart.has(product.id) && stealDealOf(product) && buyableUnits(product) > 0);
}

/** What the admin is told about a chosen deal that the strip will not show. Null when it shows. */
export function stealDealProblem(product: PromoProduct | undefined): string | null {
  if (!product) return "No longer in the catalogue";
  if (!stealDealOf(product)) return "MRP is not above the selling price, so there is no saving to show. Set the MRP in Products.";
  if (buyableUnits(product) <= 0) return "Out of stock: hidden until stock comes in";
  return null;
}

/** Money saved on MRP for the cart lines whose MRP is shown (the green "saved" line in the cart). */
export function cartSavings(lines: { product: Pick<PromoProduct, "mrp" | "price">; qty: number; showsMrp: boolean }[]): number {
  let total = 0;
  for (const line of lines) {
    if (!line.showsMrp) continue;
    const deal = stealDealOf(line.product);
    if (deal) total += deal.save * Math.max(0, line.qty);
  }
  return Math.round(total * 100) / 100;
}
