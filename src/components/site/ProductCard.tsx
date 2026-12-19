import { Link } from "@tanstack/react-router";
import { Heart, Star } from "lucide-react";
import { formatRateBasis, getDisplayDiscountPercent, getPricingDisplayMode, showsMrpSavings, type Product, inrShop } from "@/lib/data";
import { useApp } from "@/lib/store";
import { cn } from "@/lib/utils";
import { RATING_TONE_CLASSES, ratingTone } from "@/lib/ratings";
import { showOriginalImage } from "@/lib/image-url";
import { productImages } from "@/lib/product-images";
import { useStorefrontDisplay } from "@/lib/storefront-display";
import { showWishlistNotice } from "@/components/site/CartFloatingNotification";
import { AddToCartPicker } from "@/components/site/AddToCartPicker";
import { CardPictures } from "@/components/site/CardPictures";
import { NotifyMeButton } from "@/components/site/NotifyMe";
import { dayLabel, preorderText } from "@/lib/preorder";
import { gstRateLabel, perUnitLabel } from "@/lib/pricing-display";

const LOW_STOCK_FALLBACK = 20;

function fallbackImage(category: string) {
  const cat = category.toLowerCase();
  return cat.includes("sugar") ? "/products/sugar.jpg" : cat.includes("oil") ? "/products/oil.jpg" : "/products/rice.jpg";
}

function stockState(product: Product, availableStock: number) {
  // Pre-order units only (14 Nov 2026): on sale, collected once they arrive.
  if (availableStock <= 0 && (Number(product.incoming) || 0) > 0)
    return { label: preorderText.badge(dayLabel(product.incomingBy)), dot: "bg-amber-500", text: "text-amber-700" } as const;
  if (availableStock <= 0) return { label: "Out of Stock", dot: "bg-red-500", text: "text-red-600" } as const;
  const threshold = Math.max(1, Number(product.minimumStock) || LOW_STOCK_FALLBACK);
  if (availableStock <= threshold)
    return { label: `Low Stock · ${availableStock} left`, dot: "bg-amber-500", text: "text-amber-700" } as const;
  return { label: "In Stock", dot: "bg-emerald-500", text: "text-emerald-700" } as const;
}

/**
 * Price block shared by grid + list layouts. The selling price is always shown, large and steady, with what it is for
 * ("each", "per bag": client, 3 Dec 2026); the pack size and the trade rate are on one line under it.
 * MRP strike-through, "% off" and "Save ₹N" appear only when the admin switches on
 * "Show MRP & savings" (Settings → Storefront), and then follow the product's Pricing Display Mode.
 */
function PriceBlock({ product, size = "sm", showSavings, note }: {
  product: Product; size?: "sm" | "lg"; showSavings: boolean;
  /** Shown small under "per bag", beside the price (the list view puts the GST there). */
  note?: string | null;
}) {
  const mrpOnly = getPricingDisplayMode(product) === "mrp_only";
  const off = getDisplayDiscountPercent(product);
  const priceClass = size === "lg" ? "text-xl sm:text-2xl" : "text-lg sm:text-xl";
  const price = (
    <span className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-1">
      <span className={cn(priceClass, "font-extrabold leading-none tracking-tight text-stone-900")}>
        {inrShop(product.price)}
      </span>
      {note ? (
        <span className="flex flex-col text-[10px] leading-[1.25] text-stone-500 sm:text-[11px]">
          <span className="font-semibold">{perUnitLabel(product)}</span>
          <span>{note}</span>
        </span>
      ) : (
        <span className="text-[11px] font-semibold text-stone-500 sm:text-xs">{perUnitLabel(product)}</span>
      )}
    </span>
  );

  if (!showSavings) return <div className="flex items-baseline">{price}</div>;

  if (mrpOnly) {
    return (
      <div className="flex flex-wrap items-baseline gap-1">
        {price}
        <span className="text-[11px] font-medium text-stone-500">MRP</span>
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
      {price}
      {product.mrp > product.price && (
        <span className="text-[11px] sm:text-xs text-stone-500 line-through">{inrShop(product.mrp)}</span>
      )}
      {off > 0 && <span className="text-[11px] sm:text-xs font-bold text-emerald-600">{off}% off</span>}
      {off > 0 && (
        <span className="basis-full text-[10px] sm:text-[11px] font-medium text-emerald-700">
          Save {inrShop(product.mrp - product.price)}
        </span>
      )}
    </div>
  );
}

/** True stars from buyers' published ratings (the store replaces old made-up ones); none when nobody rated. */
function RatingBadge({ product, className }: { product: Product; className?: string }) {
  const average = Number(product.rating);
  if (!(average > 0) || !(product.reviews > 0)) return null;
  return (
    <div className={cn("flex items-center gap-1.5", className)} data-card-rating={average.toFixed(1)}>
      <span className={cn("inline-flex items-center gap-0.5 rounded-sm px-1.5 py-0.5 text-[10px] font-bold leading-none", RATING_TONE_CLASSES[ratingTone(average)].badge)}>
        {Number.isInteger(average) ? average : average.toFixed(1)}
        <Star className="h-2.5 w-2.5 fill-white" />
      </span>
      <span className="text-[10px] sm:text-[11px] font-medium text-stone-600">({product.reviews.toLocaleString("en-IN")})</span>
    </div>
  );
}

/*
 * The product card (client, 18 Dec 2026: "redesign this product card. See if you can shrink the size. It shouldn't be
 * this long", "Remove the extra space"): the picture, then the name, the price, one line with the pack size and trade
 * rate, one line with stock and GST, and Add beside Buy Now. No empty line is kept for a longer name.
 *
 * List view (client, 19 Dec 2026: "rearrange these elements. Looks clumsy. Keep important one like price name and rest
 * like in stock others are place can be changed"): the name and the price lead; stock sits on the picture, the heart
 * at the end of the name, GST and "per bag" small beside the price, and one quiet line with the pack size and rate.
 */
export function ProductCard({
  product,
  layout = "grid",
}: {
  product: Product;
  layout?: "grid" | "list";
}) {
  const { addToCart, cart, toggleWishlist, wishlist } = useApp();
  const display = useStorefrontDisplay();
  const savings = showsMrpSavings(product, display.showMrpSavings);
  const off = savings ? getDisplayDiscountPercent(product) : 0;
  const wished = wishlist.includes(product.id);
  const readyStock = Math.max(0, Math.floor((Number(product.stock) || 0) - (Number(product.reserved) || 0)));
  const arriving = Math.max(0, Number(product.incoming) || 0);
  const stock = stockState(product, readyStock);
  // Ready or arriving: either can be bought (ready first).
  const availableStock = readyStock + arriving;

  const onWishlist = () => {
    toggleWishlist(product.id);
    showWishlistNotice(!wished, product, () => toggleWishlist(product.id));
  };
  // Nothing ready and nothing arriving: offer "Notify me" in place of the buttons that cannot work.
  const soldOut = availableStock === 0;
  const gstLabel = gstRateLabel(product.gst);

  const pictures = (className: string) => (
    <CardPictures
      productId={product.id}
      images={productImages({ image: product.image || `/products/${product.category.toLowerCase()}.jpg`, images: product.images })}
      alt={product.name}
      sizes={layout === "list" ? "(min-width: 640px) 176px, 112px" : "(min-width: 1280px) 300px, (min-width: 1024px) 25vw, (min-width: 768px) 33vw, 50vw"}
      onImageError={(e) => {
        if (showOriginalImage(e)) return;
        const el = e.currentTarget;
        const next = fallbackImage(product.category);
        if (!el.src.endsWith(next)) el.src = next;
      }}
      className={className}
    />
  );

  const discountBadge = off > 0 && (
    <span className="absolute top-2 left-2 rounded-sm bg-emerald-600 px-1.5 py-0.5 text-[10px] font-bold text-white shadow-xs">
      {off}% OFF
    </span>
  );

  const newBadge = product.tags.includes("new") && (
    <span className={cn(
      "absolute left-2 rounded-sm bg-amber-400 px-1.5 py-0.5 text-[10px] font-bold text-amber-950",
      off > 0 ? "top-7" : "top-2",
    )}>
      NEW
    </span>
  );

  // A plain heart in a small white disc; saved = filled. The icon gives one short "pop" when it changes.
  const heart = (className: string) => (
    <button
      type="button"
      onClick={onWishlist}
      aria-label={wished ? `Remove ${product.name} from wishlist` : `Save ${product.name} to wishlist`}
      aria-pressed={wished}
      title={wished ? "Saved to wishlist" : "Save to wishlist"}
      className={cn(
        "grid place-items-center rounded-full border transition-colors duration-150",
        wished ? "border-rose-200 text-rose-600" : "border-stone-200 text-stone-500 hover:border-stone-300 hover:text-stone-800",
        className,
      )}
    >
      <Heart key={wished ? "on" : "off"} className={cn("h-[18px] w-[18px] stroke-[1.75]", wished && "fill-rose-600 animate-wish-pop")} />
    </button>
  );

  const buyNow = (className?: string) => (
    <Link
      to="/checkout"
      search={{ productId: product.id }}
      onClick={(e) => {
        if (availableStock === 0) {
          e.preventDefault();
          return;
        }
        // Already in the cart: straight to checkout, not one more each time.
        if (!cart.some((line) => line.id === product.id)) addToCart(product.id);
      }}
      tabIndex={availableStock === 0 ? -1 : undefined}
      aria-disabled={availableStock === 0}
      className={cn(
        "flex h-9 min-w-0 items-center justify-center rounded-md bg-gold px-1 text-center text-[11px] leading-tight font-bold text-midnight transition-all duration-200 hover:bg-gold-light active:scale-[0.98] sm:px-2 sm:text-xs",
        availableStock === 0 && "pointer-events-none opacity-40",
        className,
      )}
    >
      Buy Now
    </Link>
  );

  // Pack size and trade rate on one line: "50 kg · ₹5,440/QTL". A long pack size gives way, never the rate.
  const rate = formatRateBasis(product);
  const packLine = (product.weight || rate) && (
    <p className="flex min-w-0 items-center gap-1 text-[11px] font-medium leading-tight text-stone-600 sm:text-xs">
      {product.weight && <span className="truncate">{product.weight}</span>}
      {product.weight && rate && <span aria-hidden="true">·</span>}
      {rate && <span className="shrink-0">{rate}</span>}
    </p>
  );

  const stockIndicator = (
    <span className={cn("inline-flex min-w-0 flex-wrap items-center gap-x-1 text-[10px] sm:text-[11px] font-semibold", stock.text)}>
      <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", stock.dot)} aria-hidden />
      {stock.label}
      {readyStock > 0 && arriving > 0 && <span className="font-medium text-amber-700" data-card-upcoming="">· {preorderText.cardUpcoming(arriving, dayLabel(product.incomingBy))}</span>}
    </span>
  );

  // Product-wise GST, for visibility (client, 3 Dec 2026): prices already include it.
  const gstNote = gstLabel && <span className="text-[10px] font-medium text-stone-500 sm:text-[11px]">{gstLabel}</span>;
  const notifyMe = <NotifyMeButton target={{ productId: product.id, productName: product.name, category: product.category }} />;

  const stockLine = (
    <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 leading-tight">
      {stockIndicator}
      {gstNote}
    </p>
  );

  if (layout === "list") {
    return (
      <article data-card="list" className="group relative flex flex-row overflow-hidden rounded-xl border border-stone-200 bg-card shadow-xs transition-[border-color,box-shadow] duration-200 hover:border-gold/60 hover:shadow-md">
        <div className="relative w-28 shrink-0 overflow-hidden bg-white sm:w-44">
          {pictures("absolute inset-0")}
          <div className="pointer-events-none absolute inset-x-1.5 top-1.5 flex flex-col items-start gap-1">
            <span data-card-stock="" className={cn("inline-flex max-w-full items-center gap-1 rounded-md bg-white/95 px-1.5 py-0.5 text-[10px] leading-tight font-bold shadow-sm ring-1 ring-black/5 sm:text-[11px]", stock.text)}>
              <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", stock.dot)} aria-hidden />
              <span className="min-w-0">{stock.label}</span>
            </span>
            {off > 0 && <span className="rounded-sm bg-emerald-600 px-1.5 py-0.5 text-[10px] font-bold text-white shadow-xs">{off}% OFF</span>}
            {product.tags.includes("new") && <span className="rounded-sm bg-amber-400 px-1.5 py-0.5 text-[10px] font-bold text-amber-950">NEW</span>}
          </div>
        </div>

        <div className="flex min-w-0 flex-1 flex-col justify-between gap-2.5 p-3 sm:p-4">
          <div className="min-w-0 space-y-1.5">
            {display.showVendor && (
              <p className="truncate text-[10px] font-semibold uppercase tracking-wider text-stone-500">{product.vendor}</p>
            )}
            <div className="flex items-start gap-1">
              <Link
                to="/product/$id"
                params={{ id: product.id }}
                className="line-clamp-2 min-w-0 flex-1 text-[15px] leading-snug font-bold text-navy transition-colors hover:text-gold sm:text-base"
              >
                {product.name}
              </Link>
              {heart("-mt-1.5 -mr-1.5 h-9 w-9 shrink-0 border-transparent bg-transparent shadow-none hover:border-stone-200")}
            </div>
            {display.showRatings && <RatingBadge product={product} />}
            <PriceBlock product={product} size="lg" showSavings={savings} note={gstLabel} />
            {packLine}
            {readyStock > 0 && arriving > 0 && (
              <p className="text-[10px] leading-tight font-medium text-amber-700 sm:text-[11px]" data-card-upcoming="">{preorderText.cardUpcoming(arriving, dayLabel(product.incomingBy))}</p>
            )}
          </div>

          {soldOut ? (
            <div className="w-full sm:w-56">{notifyMe}</div>
          ) : (
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1 sm:w-40 sm:flex-none">
                <AddToCartPicker product={product} compact />
              </div>
              {buyNow("flex-1 sm:flex-none sm:w-28")}
            </div>
          )}
        </div>
      </article>
    );
  }

  return (
    <article className="group relative flex h-full min-w-0 flex-col overflow-hidden rounded-xl border border-stone-200 bg-card shadow-xs transition-[border-color,box-shadow] duration-200 hover:border-gold/60 hover:shadow-md">
      <div className="relative overflow-hidden bg-white">
        {pictures("aspect-[5/4] w-full")}
        {discountBadge}
        {newBadge}
        {heart("absolute top-1.5 right-1.5 h-9 w-9 bg-white shadow-sm")}
      </div>

      <div className="flex flex-1 flex-col gap-1 p-2 sm:p-2.5">
        {display.showVendor && (
          <p className="truncate text-[10px] font-semibold uppercase tracking-wider text-stone-500">{product.vendor}</p>
        )}
        <Link
          to="/product/$id"
          params={{ id: product.id }}
          className="line-clamp-2 text-[13px] leading-[1.3] font-bold text-navy transition-colors hover:text-gold sm:text-sm"
        >
          {product.name}
        </Link>
        {display.showRatings && <RatingBadge product={product} />}
        <PriceBlock product={product} showSavings={savings} />
        {packLine}
        {stockLine}

        {soldOut ? (
          <div className="mt-auto pt-1">{notifyMe}</div>
        ) : (
          <div className="mt-auto grid grid-cols-2 gap-1.5 pt-1">
            <AddToCartPicker product={product} compact />
            {buyNow()}
          </div>
        )}
      </div>
    </article>
  );
}
