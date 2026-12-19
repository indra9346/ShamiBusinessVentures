/*
 * The products on the home page (client, 19 Dec 2026: "Just list all available products. Filter are above and a button to
 * see all products"): everything a customer can buy now, ready stock first, then what can be ordered before it arrives.
 * Sold-out products are left to the shop. No browser or database code, so it can be unit-tested.
 */
import { normalizeFacetValue } from "./facet-key.ts";
import { shownOnStorefront, type StorefrontFields } from "./storefront-visibility.ts";

export type HomeProduct = StorefrontFields & { category: string; stock: number; reserved?: number | undefined; incoming?: number | undefined };

/** A product's category and a category shown to shoppers are the same one ("Oil" and "Cooking Oil" too). */
export function categoryMatches(productCategory: string, visibleCategory: string) {
  const productKey = normalizeFacetValue(productCategory);
  const visibleKey = normalizeFacetValue(visibleCategory);
  if (!productKey || !visibleKey) return false;
  if (productKey === visibleKey) return true;
  return (productKey === "oil" && visibleKey === "cookingoil") || (productKey === "cookingoil" && visibleKey === "oil");
}

const readyOf = (product: HomeProduct) => Math.max(0, (Number(product.stock) || 0) - (Number(product.reserved) || 0));
const canBuy = (product: HomeProduct) => readyOf(product) > 0 || (Number(product.incoming) || 0) > 0;

/** `category`: the chosen category button, or null for all of them. Catalogue order is kept within each half. */
export function homeProducts<T extends HomeProduct>(products: readonly T[], visibleCategories: readonly string[], category: string | null): T[] {
  const list = products.filter((product) =>
    shownOnStorefront(product) && canBuy(product) &&
    (category ? [category] : visibleCategories).some((name) => categoryMatches(product.category, name)));
  return [...list.filter((product) => readyOf(product) > 0), ...list.filter((product) => readyOf(product) === 0)];
}
