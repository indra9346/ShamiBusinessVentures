// No app imports, so the tests load it directly.

/**
 * Whether the storefront shows a product's MRP and savings (owner, 19 Nov 2026: a product set to "Discounted with
 * Strikethrough" with MRP ₹50 and price ₹45 showed only ₹45, because the site-wide switch in Admin › Settings ›
 * Storefront was off). A product saved as "Discounted with Strikethrough" shows them; any other follows the site-wide
 * switch.
 */
export function showsMrpSavings(product: { pricingDisplayMode?: string | undefined }, siteWide: boolean): boolean {
  // "Direct MRP Only" never adds anything (no strike-through, no discount), so it keeps today's look either way.
  if (product.pricingDisplayMode === "strike_through") return true;
  return siteWide;
}

/** Whether a struck-through MRP is shown for a product: its mode allows it and its MRP is above the price. */
export function showsStruckMrp(product: { mrp: number; price: number; pricingDisplayMode?: string | undefined }, siteWide: boolean): boolean {
  return showsMrpSavings(product, siteWide) && product.pricingDisplayMode !== "mrp_only" && Number(product.mrp) > Number(product.price);
}

/**
 * What one unit of the price is, for "₹98.04 each" / "₹2,700 per bag" (client, 3 Dec 2026: show the per-item price on
 * cards and in the cart). From the product's selling unit when it names a pack, else from the pack size text.
 */
export function perUnitLabel(product: { unit?: string | undefined; weight?: string | undefined }): string {
  const named = (text: string) => {
    const match = text.toLowerCase().match(/\b(bag|tin|can|carton|box|jar|bottle|pouch|packet|pack|pkt|sack|drum|bucket)s?\b/);
    if (!match) return null;
    const word = match[1] === "pkt" ? "packet" : match[1];
    return `per ${word}`;
  };
  // Grain sold as a 10 kg or bigger pack with no unit named ("50 kg") comes in a bag.
  const bulk = /^\s*(\d+(?:\.\d+)?)\s*kg\b/i.exec(String(product.weight ?? ""));
  const bag = bulk && Number(bulk[1]) >= 10 ? "per bag" : null;
  return named(String(product.unit ?? "")) ?? named(String(product.weight ?? "")) ?? bag ?? "each";
}

/** "5% GST included" for a product's GST rate; null when the product has none set. */
export function gstRateLabel(gstPercent: number | null | undefined): string | null {
  const rate = Number(gstPercent);
  if (!Number.isFinite(rate) || rate <= 0) return null;
  return `${Number.isInteger(rate) ? rate : rate.toFixed(1)}% GST included`;
}
