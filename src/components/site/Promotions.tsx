import { Link } from "@tanstack/react-router";
import { ArrowRight, BadgePercent, Plus, Sparkles } from "lucide-react";
import { inrShop, isStorefrontProduct, type Product } from "@/lib/data";
import { useApp } from "@/lib/store";
import { responsiveImage, showOriginalImage } from "@/lib/image-url";
import { perUnitLabel } from "@/lib/pricing-display";
import { storeCategorySlug } from "@/lib/category-slug";
import { chosenProducts, stealDealOf, stealDeals, useStorefrontPromotions } from "@/lib/storefront-promotions";
import { showCustomerNotification } from "@/components/site/CartFloatingNotification";
import { cn } from "@/lib/utils";

/*
 * Today's Pick (home page) and Steal Deals (cart and home page), from Admin › Home & Deals (client's list, 3 Dec 2026).
 * Today's Pick: tapping a product opens it; its category chip opens the category. Steal Deals: the product's MRP struck
 * through beside the price it sells at today, with one-tap Add, like a quick-commerce cart strip (our own look).
 * The deal price is the product's normal selling price at the shopper's godown, so the cart, checkout and Zoho bill
 * charge exactly what the strip shows.
 */

function fallbackImage(category: string) {
  const cat = category.toLowerCase();
  return cat.includes("sugar") ? "/products/sugar.jpg" : cat.includes("oil") ? "/products/oil.jpg" : "/products/rice.jpg";
}

function Thumb({ product, sizes, className }: { product: Product; sizes: string; className?: string }) {
  return (
    <img
      {...responsiveImage(product.image || fallbackImage(product.category), [160, 256, 400], sizes)}
      alt={product.name}
      width={160}
      height={160}
      loading="lazy"
      decoding="async"
      onError={(e) => {
        if (showOriginalImage(e)) return;
        const next = fallbackImage(product.category);
        if (!e.currentTarget.src.endsWith(next)) e.currentTarget.src = next;
      }}
      className={cn("h-full w-full object-contain", className)}
    />
  );
}

/** Home page row. Shown only when the admin switched it on and at least one chosen product is on sale here. */
export function TodaysPickRow() {
  const { products } = useApp();
  const { todaysPick } = useStorefrontPromotions();
  if (!todaysPick.enabled) return null;
  const picks = chosenProducts(todaysPick.productIds, products, isStorefrontProduct);
  if (!picks.length) return null;
  return (
    <section aria-labelledby="todays-pick" className="mx-auto max-w-7xl px-4 pt-6 sm:px-6 sm:pt-8">
      <div className="mb-3 flex items-end justify-between gap-3">
        <h2 id="todays-pick" className="flex items-center gap-2 text-xl font-bold text-navy sm:text-2xl">
          <Sparkles className="h-5 w-5 text-gold" aria-hidden /> {todaysPick.title}
        </h2>
        <Link to="/shop" className="shrink-0 text-sm font-semibold text-navy hover:text-gold">View all</Link>
      </div>
      <ul className="-mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-2 scrollbar-none sm:mx-0 sm:px-0">
        {picks.map((product) => {
          const slug = storeCategorySlug(product.category);
          return (
            <li key={product.id} className="w-[9.5rem] shrink-0 snap-start sm:w-44">
              <article className="flex h-full flex-col overflow-hidden rounded-xl border border-stone-200 bg-card shadow-xs transition-[border-color,box-shadow] hover:border-gold/60 hover:shadow-md">
                <Link to="/product/$id" params={{ id: product.id }} className="block aspect-square overflow-hidden bg-white" aria-label={`${product.name}, ${inrShop(product.price)} ${perUnitLabel(product)}`}>
                  <Thumb product={product} sizes="(min-width: 640px) 176px, 152px" className="object-cover" />
                </Link>
                <div className="flex flex-1 flex-col gap-1 p-2.5">
                  <Link to="/categories/$slug" params={{ slug }} className="w-max max-w-full truncate rounded-sm bg-emerald-50 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-emerald-800 hover:bg-emerald-100">
                    {product.category}
                  </Link>
                  <Link to="/product/$id" params={{ id: product.id }} className="line-clamp-2 text-xs font-bold leading-snug text-navy hover:text-gold">
                    {product.name}
                  </Link>
                  <p className="mt-auto pt-1 text-sm font-extrabold text-stone-900">
                    {inrShop(product.price)} <span className="text-[11px] font-semibold text-stone-500">{perUnitLabel(product)}</span>
                  </p>
                </div>
              </article>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/**
 * The Steal Deals strip. `place`: in the cart (leaves out what is already in it) or on the home page.
 * Shown only when switched on and at least one chosen product has a saving and stock here.
 */
export function StealDealsStrip({ place, className }: { place: "cart" | "home"; className?: string }) {
  const { products, cartItems, addToCart } = useApp();
  const { stealDeals: setting } = useStorefrontPromotions();
  if (!setting.enabled) return null;
  const inCart = new Set(place === "cart" ? cartItems.map((line) => line.product.id) : []);
  const deals = stealDeals(setting.productIds, products, isStorefrontProduct, inCart);
  if (!deals.length) return null;
  return (
    <section aria-labelledby={`steal-deals-${place}`} className={cn("rounded-xl border border-gold/40 bg-gradient-to-br from-[#fffaf0] to-white p-3 shadow-card sm:p-4", className)}>
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <h2 id={`steal-deals-${place}`} className="flex items-center gap-1.5 text-base font-extrabold text-navy sm:text-lg">
          Steal Deals <BadgePercent className="h-5 w-5 text-gold" aria-hidden />
        </h2>
        {place === "home" && (
          <Link to="/shop" className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-navy hover:text-gold">
            Shop all <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        )}
      </div>
      <ul className="-mx-3 flex snap-x gap-2.5 overflow-x-auto px-3 pb-1 scrollbar-none sm:-mx-4 sm:px-4">
        {deals.map((product) => {
          const deal = stealDealOf(product)!;
          return (
            <li key={product.id} className="w-[17rem] max-w-[82vw] shrink-0 snap-start">
              <article className="flex h-full flex-col overflow-hidden rounded-lg border border-stone-200 bg-white">
                <div className="flex gap-3 p-2.5">
                  <Link to="/product/$id" params={{ id: product.id }} className="h-16 w-16 shrink-0 overflow-hidden rounded-md bg-stone-50 p-1" tabIndex={-1} aria-hidden>
                    <Thumb product={product} sizes="64px" />
                  </Link>
                  <div className="min-w-0 flex-1">
                    <Link to="/product/$id" params={{ id: product.id }} className="line-clamp-2 text-[13px] font-semibold leading-snug text-navy hover:text-gold">
                      {product.name}
                    </Link>
                    {product.weight && <p className="mt-0.5 truncate text-[11px] text-stone-500">{product.weight}</p>}
                    <p className="mt-1 flex flex-wrap items-baseline gap-x-1.5">
                      <span className="text-[11px] text-stone-500 line-through" aria-label={`MRP ${inrShop(deal.mrp)}`}>{inrShop(deal.mrp)}</span>
                      <span className="text-sm font-extrabold text-stone-900">{inrShop(deal.price)}</span>
                      <span className="text-[10px] font-semibold text-stone-500">{perUnitLabel(product)}</span>
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      if (addToCart(product.id, 1).told) return;
                      showCustomerNotification("Added to cart", product.name, "success", product.image, { action: { label: "View", to: "/cart" } });
                    }}
                    className="inline-flex h-8 shrink-0 items-center gap-1 self-start rounded-md border border-emerald-700/40 bg-white px-2.5 text-xs font-extrabold text-emerald-800 shadow-xs transition-colors hover:bg-emerald-50"
                    aria-label={`Add ${product.name} to cart at ${inrShop(deal.price)}`}
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden /> ADD
                  </button>
                </div>
                <p className="mt-auto bg-emerald-50 px-2.5 py-1.5 text-[11px] font-bold text-emerald-800">
                  {deal.off > 0 ? `${deal.off}% off · ` : ""}You save {inrShop(deal.save)} {perUnitLabel(product)}
                </p>
              </article>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
