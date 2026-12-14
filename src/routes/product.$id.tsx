import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { pageHead, jsonLdScript, breadcrumbJsonLd, deliveryAreasForSeo, ownDescription, productDescription, productJsonLd, ratingSummary, SITE_NAME } from "@/lib/seo";
import { useState, useEffect } from "react";
import { Heart, Minus, Plus, ShieldCheck, Star, Truck, Store, ShoppingCart } from "lucide-react";
import { toast } from "sonner";
import { SiteLayout, Breadcrumbs, SectionHeading } from "@/components/site/SiteLayout";
import { ProductCard } from "@/components/site/ProductCard";
import { getAvailablePurchaseQuantity, getDisplayDiscountPercent, getMaxPurchaseQuantity, getPricingDisplayMode, formatRateBasis, isStorefrontProduct, lineStockKind, showsMrpSavings, stockKindFor, inrShop, type StockKind } from "@/lib/data";
import { useApp } from "@/lib/store";
import { useStorefrontDisplay } from "@/lib/storefront-display";
import { usePickupSettings } from "@/lib/pickup-points";
import { PickupPointCard } from "@/components/site/PickupPointCard";
import { supabase } from "@/integrations/supabase/client";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import { showOriginalImage } from "@/lib/image-url";
import { productImages } from "@/lib/product-images";
import { ProductGallery } from "@/components/site/ProductGallery";
import { showCustomerNotification, showWishlistNotice } from "@/components/site/CartFloatingNotification";
import { NotifyMeButton } from "@/components/site/NotifyMe";
import { PriceAlertsSignup } from "@/components/site/PriceAlertsSignup";
import { PaymentMethodsCard } from "@/components/site/PaymentMethods";
import { gstRateLabel, perUnitLabel } from "@/lib/pricing-display";
import { lineGstInside } from "@/lib/pricing";
import { AddToCartPicker } from "@/components/site/AddToCartPicker";
import { dayLabel, preorderBy, preorderText } from "@/lib/preorder";
import { STATIC_DATA_MODE } from "@/lib/demo-mode";
import { products as demoProducts } from "@/lib/data";
import { storeCategorySlug } from "@/lib/category-slug";

export const Route = createFileRoute("/product/$id")({
  loader: async ({ params, parentMatchPromise }) => {
    if (STATIC_DATA_MODE) {
      const product = demoProducts.find((item) => item.id === params.id);
      if (!product || !isStorefrontProduct(product)) throw notFound();
      return { product, catalogUnavailable: false };
    }
    // The storefront data that came with the page already holds the product: no database call before
    // the page opens (the page shows the store's live copy of it).
    const snapshot = (await parentMatchPromise).loaderData;
    // Google's merchant listing: where the godowns deliver, and the rating from published reviews only.
    const seo = {
      deliveryAreas: deliveryAreasForSeo(snapshot?.branches ?? []),
      rating: ratingSummary(snapshot?.publishedRatings ?? [], params.id),
    };
    const known = snapshot?.products.find((payload) => (payload as { id?: unknown } | null)?.id === params.id) as unknown as
      import("@/lib/data").Product | undefined;
    if (known && isStorefrontProduct(known)) return { product: known, catalogUnavailable: false, seo };
    const { data, error } = await supabase.from("catalog_products").select("payload").eq("id", params.id).maybeSingle();
    const product = data?.payload as unknown as import("@/lib/data").Product | undefined;
    if (error) return { product: null, catalogUnavailable: true };
    if (!product || !isStorefrontProduct(product)) throw notFound();
    return { product, catalogUnavailable: false, seo };
  },
  head: ({ loaderData }) => {
    if (!loaderData?.product) {
      return {
        meta: [
          { title: loaderData?.catalogUnavailable ? `Catalog temporarily unavailable | ${SITE_NAME}` : `Product not found | ${SITE_NAME}` },
          { name: "robots", content: "noindex" },
        ],
      };
    }
    const p = loaderData.product;
    const path = `/product/${encodeURIComponent(p.id)}`;
    const own = ownDescription(p);
    return {
      ...pageHead({
        title: `${p.name} at ${inrShop(p.price)} | ${SITE_NAME}`,
        description: `Buy ${p.name}${p.weight ? ` (${p.weight})` : ""} at ${inrShop(p.price)} (GST included) from Grain Bazar. ${own ? `${own} ` : ""}GST invoice, pickup or delivery from Challakere and Hubli.`,
        path,
        type: "product",
        ...(p.image ? { image: p.image } : {}),
      }),
      scripts: [
        jsonLdScript(productJsonLd({
          id: p.id, name: p.name, price: p.price, stock: p.stock,
          ...(p.description ? { description: p.description } : {}),
          ...(p.weight ? { weight: p.weight } : {}),
          ...(p.image ? { image: p.image } : {}),
          images: productImages(p),
          ...(p.sku ? { sku: p.sku } : {}),
          ...(p.brand ? { brand: p.brand } : {}),
          ...(p.category ? { category: p.category } : {}),
          ...(loaderData.seo?.rating ?? {}),
          ...(loaderData.seo?.deliveryAreas.length ? { deliveryAreas: loaderData.seo.deliveryAreas } : {}),
        })),
        jsonLdScript(breadcrumbJsonLd([
          { name: "Home", path: "/" },
          ...(p.category ? [{ name: p.category, path: `/categories/${storeCategorySlug(p.category)}` }] : []),
          { name: p.name, path },
        ])),
      ],
    };
  },
  component: ProductDetail,
});

function ProductDetail() {
  const { product: loadedProduct, catalogUnavailable } = Route.useLoaderData();
  const { addToCart, cart, toggleWishlist, wishlist, products, reviews, vendors } = useApp();
  const display = useStorefrontDisplay();
  const pickup = usePickupSettings();
  const product = products.find((candidate) => candidate.id === loadedProduct?.id) ?? loadedProduct;
  // Ready stock or upcoming stock, chosen separately (client, 14 Dec 2026: "Do separately upcoming stock"). First the
  // shopper's pick, else what is in the cart, else ready when there is any; a choice with nothing left falls back.
  const [chosenKind, setChosenKind] = useState<StockKind | null>(null);
  useEffect(() => setChosenKind(null), [product?.id]);
  const cartLine = product ? cart.find((line) => line.id === product.id) : undefined;
  const stockKind = product ? stockKindFor(product, chosenKind ?? (cartLine ? lineStockKind(cartLine) : null)) : null;
  const currentPurchaseLimit = product ? (stockKind ? getAvailablePurchaseQuantity(product, stockKind) : 0) : 1;
  const [qty, setQty] = useState(1);
  const [typedQty, setTypedQty] = useState("1");

  useEffect(() => {
    setTypedQty(String(qty));
  }, [qty]);

  useEffect(() => {
    setQty((current) => Math.min(Math.max(1, current), currentPurchaseLimit || 1));
  }, [currentPurchaseLimit]);

  if (!product) {
    return (
      <SiteLayout>
        <div className="mx-auto max-w-xl px-6 py-20 text-center">
          <h1 className="text-2xl font-bold text-navy">Product details are temporarily unavailable</h1>
          <p className="mt-3 text-sm text-slate">
            {catalogUnavailable
              ? "The live product catalog could not be reached. Please try again later."
              : "This product is not available."}
          </p>
          <Link to="/shop" className="mt-6 inline-block rounded-md bg-navy px-5 py-3 text-sm font-semibold text-white hover:bg-midnight">
            Browse the shop
          </Link>
        </div>
      </SiteLayout>
    );
  }
  const readyStock = Math.max(0, Math.floor((Number(product.stock) || 0) - (Number(product.reserved) || 0)));
  // Pre-order units (14 Nov 2026): on sale after the ready ones, collected once they arrive.
  const arriving = Math.max(0, Number(product.incoming) || 0);
  // All the arriving units are in by the date of the last lot they come from (review fix: the earliest date was shown);
  // with more than one date, each date's units are listed.
  const arrivingBy = dayLabel(preorderBy(product.incomingDetail, arriving, product.incomingBy ?? null));
  const arrivingDates = (product.incomingDetail ?? []).filter((entry) => entry.qty > 0);
  const availableStock = readyStock + arriving;
  const purchaseLimit = currentPurchaseLimit;
  const configuredMax = getMaxPurchaseQuantity(product);
  const vendor = vendors.find((v) => v.id === product.vendorId);
  const off = getDisplayDiscountPercent(product);
  const mrpOnly = getPricingDisplayMode(product) === "mrp_only";
  const productImg = product.image || `/products/${product.category.toLowerCase()}.jpg`;
  // The main picture first, then the others the admin added (none: the main picture alone, as before).
  const gallery = productImages({ image: productImg, images: product.images });
  const related = products.filter((p) => isStorefrontProduct(p) && p.id !== product.id).slice(0, 4);
  const productReviews = reviews.filter((review) => review.productId === product.id && review.status === "Published");

  const handleQtyChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    if (raw === "") {
      setTypedQty("");
      return;
    }
    if (!/^\d+$/.test(raw)) {
      return;
    }
    const max = purchaseLimit;
    const num = parseInt(raw, 10);
    // Above the limit: quietly cap it (the purchase range is shown above the box).
    if (num > max) {
      setTypedQty(String(max || 1));
      setQty(max || 1);
      return;
    }
    setTypedQty(raw);
    if (num >= 1) {
      setQty(num);
    }
  };

  const handleQtyBlur = () => {
    const parsed = parseInt(typedQty, 10);
    if (isNaN(parsed) || parsed < 1) {
      // Cleared: quietly put the current quantity back.
      setTypedQty(String(qty || 1));
    } else {
      const clamped = Math.min(purchaseLimit || 1, parsed);
      setQty(clamped);
      setTypedQty(String(clamped));
    }
  };

  return (
    <SiteLayout>
      <div className="border-b border-border bg-ivory">
        <div className="mx-auto max-w-7xl px-4 py-4 sm:px-6 sm:py-6">
          <Breadcrumbs items={[{ label: "Shop", to: "/shop" }, { label: product.category }, { label: product.name }]} />
        </div>
      </div>

      <div className="mx-auto grid max-w-7xl gap-8 px-4 py-6 sm:gap-10 sm:px-6 sm:py-10 lg:grid-cols-2">
        <div className="min-w-0">
          <ProductGallery
            key={product.id}
            images={gallery}
            alt={product.name}
            onImageError={(e) => {
              if (showOriginalImage(e)) return;
              const cat = product.category.toLowerCase();
              const fallback = cat.includes("sugar")
                ? "/products/sugar.jpg"
                : cat.includes("oil")
                ? "/products/oil.jpg"
                : "/products/rice.jpg";
              // Once only: a missing fallback must not retry for ever.
              if (!e.currentTarget.src.endsWith(fallback)) e.currentTarget.src = fallback;
            }}
          />
        </div>

        <div>
          <p className="text-[11px] font-bold tracking-[0.18em] text-gold uppercase">{product.brand}</p>
          <h1 className="mt-2 text-2xl font-bold text-navy sm:text-3xl">{product.name}</h1>
          <div className="mt-3 flex flex-wrap items-center gap-3 text-sm text-slate">
            {display.showRatings && (
              <>
                <span className="flex items-center gap-1 font-semibold text-gold">
                  <Star className="h-4 w-4 fill-gold" /> {product.rating}
                </span>
                <span>{product.reviews} reviews</span>
                <span className="text-border">|</span>
              </>
            )}
            {display.showVendor && (
              <>
                <span>
                  Sold by <span className="font-semibold text-navy">{product.vendor}</span>
                </span>
                <span className="text-border">|</span>
              </>
            )}
            <span>SKU {product.sku}</span>
          </div>

          <div className="mt-6 flex flex-wrap items-baseline gap-3">
            <span className="text-3xl font-extrabold text-stone-900 sm:text-4xl">{inrShop(product.price)}</span>
            <span className="text-sm font-semibold text-stone-500">{perUnitLabel(product)}</span>
            {formatRateBasis(product) && (
              <span className="text-sm font-semibold text-stone-600">({formatRateBasis(product)})</span>
            )}
            {!showsMrpSavings(product, display.showMrpSavings) ? null : mrpOnly ? (
              <span className="text-sm font-medium text-stone-500">MRP</span>
            ) : (
              <>
                {product.mrp > product.price && <span className="text-lg text-slate line-through">{inrShop(product.mrp)}</span>}
                {off > 0 && <span className="rounded-sm bg-emerald-600 px-2 py-0.5 text-xs font-bold text-white">{off}% OFF</span>}
                {off > 0 && <span className="text-sm font-semibold text-emerald-700">Save {inrShop(product.mrp - product.price)}</span>}
              </>
            )}
          </div>
          <p className="mt-1 text-xs text-slate">
            {gstRateLabel(product.gst)
              ? <>Price includes <span className="font-semibold text-navy">{product.gst}% GST</span> ({inrShop(lineGstInside(product.price, 1, product.gst))} {perUnitLabel(product)})</>
              : "Price includes GST"}
            {product.weight ? <> · Pack size {product.weight}</> : null}
          </p>
          <PriceAlertsSignup className="mt-1.5" />

          {arriving > 0 ? (
            // Two separate choices: ready stock (collect now) and upcoming stock (pre-order). An order line takes one.
            <div className="mt-4" data-stock-choice="">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate" id="stock-choice-label">{preorderText.chooseStock}</p>
              <div className="mt-2 grid gap-2 sm:grid-cols-2" role="radiogroup" aria-labelledby="stock-choice-label">
                <StockOption
                  kind="ready"
                  selected={stockKind === "ready"}
                  disabled={getAvailablePurchaseQuantity(product, "ready") === 0}
                  onSelect={() => setChosenKind("ready")}
                  title={preorderText.readyTitle}
                  count={readyStock > 0 ? preorderText.readyCount(readyStock) : preorderText.readyNone}
                  hint={preorderText.readyHint}
                />
                <StockOption
                  kind="upcoming"
                  selected={stockKind === "upcoming"}
                  disabled={getAvailablePurchaseQuantity(product, "upcoming") === 0}
                  onSelect={() => setChosenKind("upcoming")}
                  title={preorderText.upcomingTitle}
                  count={preorderText.upcomingCount(arriving, arrivingBy)}
                  hint={preorderText.upcomingHint}
                />
              </div>
              {stockKind === "upcoming" && (
                <div className="mt-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950" data-upcoming-note="">
                  {arrivingDates.length > 1 && (
                    <ul className="mb-1">
                      {arrivingDates.map((entry) => <li key={entry.by}>{preorderText.arrivingByCount(dayLabel(entry.by), entry.qty)}</li>)}
                    </ul>
                  )}
                  <p>{preorderText.explanation(product.incomingGodown || "nearest")}</p>
                </div>
              )}
            </div>
          ) : (
            <p className={cn("mt-4 text-sm font-semibold", availableStock > 0 ? "text-success" : "text-danger")}>
              {availableStock > 0 ? `In stock — ${availableStock} units available` : "Currently out of stock"}
            </p>
          )}
          {/* 8 Dec 2026 (owner's screenshot "Purchase range: 1–0 units"): no range when nothing can be bought. */}
          {purchaseLimit > 0 && (arriving > 0
            ? <p className="mt-1 text-xs text-slate" data-purchase-range="">{preorderText.rangeOf(purchaseLimit, configuredMax, stockKind === "upcoming")}</p>
            : <p className="mt-1 text-xs text-slate">Purchase range: 1–{purchaseLimit} units (maximum {configuredMax} per order, subject to stock).</p>)}

          {availableStock === 0 && (
            <div className="mt-6 flex items-center gap-2.5 sm:gap-3">
              <NotifyMeButton variant="page" target={{ productId: product.id, productName: product.name, category: product.category }} />
              <WishlistButton product={product} wished={wishlist.includes(product.id)} onToggle={() => toggleWishlist(product.id)} />
            </div>
          )}

          {/* One row, except 1024-1279 px where the half-width column is too narrow for it (stacked there). */}
          {availableStock > 0 && <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-3 lg:flex-col lg:items-stretch xl:flex-row xl:items-center">
            <div className="flex items-center gap-2.5 sm:gap-3">
              <div className="flex h-11 items-center rounded-md border border-border bg-card shadow-xs focus-within:border-gold focus-within:ring-1 focus-within:ring-gold">
                <button
                  type="button"
                  onClick={() => {
                    const next = Math.max(1, qty - 1);
                    setQty(next);
                    setTypedQty(String(next));
                  }}
                  disabled={qty <= 1}
                  className="flex h-full w-10 items-center justify-center text-navy transition-colors hover:text-gold disabled:opacity-30"
                  aria-label="Decrease quantity"
                >
                  <Minus className="h-4 w-4" />
                </button>
                <input
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  value={typedQty}
                  onChange={handleQtyChange}
                  onBlur={handleQtyBlur}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      (e.target as HTMLInputElement).blur();
                    }
                  }}
                  aria-label="Product quantity"
                  className="h-full w-12 sm:w-14 border-0 bg-transparent text-center font-bold text-navy outline-none focus:outline-none focus:ring-0"
                />
                <button
                  type="button"
                  onClick={() => {
                    const next = Math.min(purchaseLimit || 1, qty + 1);
                    setQty(next);
                    setTypedQty(String(next));
                  }}
                  disabled={qty >= purchaseLimit}
                  className="flex h-full w-10 items-center justify-center text-navy transition-colors hover:text-gold disabled:opacity-30"
                  aria-label="Increase quantity"
                >
                  <Plus className="h-4 w-4" />
                </button>
              </div>

              <button
                type="button"
                disabled={availableStock === 0}
                onClick={() => {
                  addToCart(product.id, qty, stockKind ?? undefined);
                  showCustomerNotification(
                    "Added to cart",
                    `${product.name} (Qty ${qty})${stockKind === "upcoming" ? ` · ${preorderText.upcomingTitle}` : ""}`,
                    "success",
                    productImg,
                  );
                }}
                className="flex h-11 flex-1 sm:flex-initial sm:min-w-44 lg:flex-1 xl:flex-initial items-center justify-center gap-2 rounded-md bg-navy px-4 text-sm font-bold text-white transition-colors hover:bg-midnight disabled:opacity-40 shadow-xs"
              >
                <ShoppingCart className="h-4 w-4" /> Add to Cart
              </button>
            </div>

            <div className="flex items-center gap-2.5 sm:gap-3 sm:flex-1">
              <Link
                to="/checkout"
                search={{ productId: product.id }}
                onClick={(e) => {
                  if (availableStock === 0) {
                    e.preventDefault();
                    return;
                  }
                  addToCart(product.id, qty, stockKind ?? undefined);
                }}
                tabIndex={availableStock === 0 ? -1 : undefined}
                aria-disabled={availableStock === 0}
                className={cn(
                  "flex h-11 flex-1 items-center justify-center rounded-md bg-gold px-6 text-sm font-bold text-midnight transition-colors hover:bg-gold-light shadow-xs sm:flex-none sm:min-w-36 lg:flex-1 xl:flex-none",
                  availableStock === 0 && "pointer-events-none opacity-40",
                )}
              >
                Buy Now
              </Link>
              <WishlistButton product={product} wished={wishlist.includes(product.id)} onToggle={() => toggleWishlist(product.id)} />
            </div>
          </div>}

          <div className="mt-8 grid gap-3 rounded-lg border border-border bg-ivory p-5 text-sm sm:grid-cols-3">
            {[
              [pickup.homeDelivery ? Truck : Store, pickup.homeDelivery ? "Delivery in 2–4 days" : "Pickup from our godown"],
              [ShieldCheck, "FSSAI certified batch"],
              [Store, "GST invoice provided"],
            ].map(([Icon, label]) => {
              const I = Icon as React.ComponentType<{ className?: string }>;
              return (
                <div key={label as string} className="flex items-center gap-2 text-charcoal">
                  <I className="h-4 w-4 shrink-0 text-gold" /> {label as string}
                </div>
              );
            })}
          </div>
          <PaymentMethodsCard className="mt-4" />
        </div>
      </div>

      <div className="mx-auto max-w-7xl px-4 pb-12 sm:px-6 sm:pb-14">
        <Tabs defaultValue="desc">
          <TabsList className="flex-wrap">
            <TabsTrigger value="desc">Description</TabsTrigger>
            <TabsTrigger value="spec">Specifications</TabsTrigger>
            {display.showVendor && <TabsTrigger value="vendor">Vendor</TabsTrigger>}
            <TabsTrigger value="delivery">{pickup.homeDelivery ? "Delivery" : "Pickup"}</TabsTrigger>
            {display.showRatings && <TabsTrigger value="reviews">Reviews</TabsTrigger>}
          </TabsList>
          <TabsContent value="desc" className="rounded-lg border border-border bg-card p-6 text-sm leading-relaxed text-charcoal">
            {productDescription(product)}
          </TabsContent>
          <TabsContent value="spec" className="rounded-lg border border-border bg-card p-6">
            <dl className="grid gap-4 text-sm sm:grid-cols-2">
              {[
                ["Category", product.category],
                ["Subcategory", product.subcategory],
                ["Pack size", product.weight],
                ["SKU", product.sku],
                ["Brand", product.brand],
                ["Tax", `${product.gst}% GST, included in the price`],
              ].map(([k, v]) => (
                <div key={k} className="flex justify-between border-b border-border pb-2">
                  <dt className="text-slate">{k}</dt>
                  <dd className="font-semibold text-navy">{v}</dd>
                </div>
              ))}
            </dl>
          </TabsContent>
          <TabsContent value="vendor" className="rounded-lg border border-border bg-card p-6 text-sm">
            <p className="text-lg font-bold text-navy">{vendor?.business ?? product.vendor}</p>
            <p className="mt-1 text-slate">
              {vendor ? `${vendor.city} · GSTIN ${vendor.gst}` : "Verified marketplace vendor"}
            </p>
            <p className="mt-4 text-charcoal">
              {vendor ? `${vendor.products} active listings · ${vendor.orders} orders fulfilled · ` : ""}Verified vendor.
            </p>
          </TabsContent>
          <TabsContent value="delivery" className="space-y-3 rounded-lg border border-border bg-card p-6 text-sm text-charcoal">
            {pickup.homeDelivery ? (
              <p>Standard freight delivery in 2–4 business days. Free delivery applies to eligible orders above ₹10,000.</p>
            ) : (
              <>
                <p>Home delivery is not available yet. Collect your order from our godown; checkout shows the godown for your PIN code with directions.</p>
                <PickupPointCard pin={null} heading="Our godown" />
              </>
            )}
            Payment options are shown at checkout, by order value: UPI, or bank transfer by NEFT or RTGS. Cash on Delivery is not available.
          </TabsContent>
          <TabsContent value="reviews" className="rounded-lg border border-border bg-card p-6">
            <div className="space-y-5">
              {productReviews.map((r) => (
                <div key={r.id} className="border-b border-border pb-5 last:border-0 last:pb-0">
                  <div className="flex items-center gap-2">
                    <span className="flex items-center gap-1 rounded bg-gold/12 px-2 py-0.5 text-xs font-bold text-gold">
                      <Star className="h-3 w-3 fill-gold" /> {r.rating}
                    </span>
                    <p className="font-semibold text-navy">{r.title}</p>
                  </div>
                  <p className="mt-2 text-sm text-charcoal">{r.body}</p>
                  <p className="mt-2 text-xs text-slate">
                    {r.customer} · {r.date}
                  </p>
                </div>
              ))}
              {productReviews.length === 0 && <p className="text-sm text-slate">No published reviews yet.</p>}
            </div>
          </TabsContent>
        </Tabs>
      </div>

      <div className="bg-ivory">
        <div className="mx-auto max-w-7xl px-6 py-14">
          <SectionHeading eyebrow="You may also like" title="Related Products" />
          <div className="grid grid-cols-2 gap-2.5 sm:gap-4 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
            {related.map((p) => (
              <ProductCard key={p.id} product={p} />
            ))}
          </div>
        </div>
      </div>
    </SiteLayout>
  );
}

/** Save / remove from the wishlist: a plain heart, filled once saved, with a "View" / "Undo" notice. */
function WishlistButton({ product, wished, onToggle }: { product: { name: string; image?: string | undefined }; wished: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      onClick={() => {
        onToggle();
        showWishlistNotice(!wished, product, onToggle);
      }}
      aria-label={wished ? "Remove from wishlist" : "Save to wishlist"}
      aria-pressed={wished}
      title={wished ? "Saved to wishlist" : "Save to wishlist"}
      className={cn(
        "flex h-11 w-11 shrink-0 items-center justify-center rounded-md border bg-white shadow-xs transition-colors",
        wished ? "border-rose-200 text-rose-600" : "border-border text-slate hover:border-stone-400 hover:text-stone-800",
      )}
    >
      <Heart key={wished ? "on" : "off"} className={cn("h-5 w-5 stroke-[1.75]", wished && "fill-rose-600 animate-wish-pop")} />
    </button>
  );
}

/** One of the two stock choices on a product page: ready stock or upcoming stock. */
function StockOption({ kind, selected, disabled, onSelect, title, count, hint }: {
  kind: StockKind; selected: boolean; disabled: boolean; onSelect: () => void; title: string; count: string; hint: string;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      disabled={disabled}
      onClick={onSelect}
      data-stock-option={kind}
      className={cn(
        "flex min-w-0 items-start gap-2.5 rounded-md border p-3 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-50",
        selected
          ? kind === "upcoming" ? "border-amber-500 bg-amber-50 ring-1 ring-amber-500" : "border-emerald-600 bg-emerald-50 ring-1 ring-emerald-600"
          : "border-border bg-card hover:border-gold",
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border-2",
          selected ? (kind === "upcoming" ? "border-amber-600" : "border-emerald-700") : "border-slate-400",
        )}
      >
        {selected && <span className={cn("h-2 w-2 rounded-full", kind === "upcoming" ? "bg-amber-600" : "bg-emerald-700")} />}
      </span>
      <span className="min-w-0">
        <span className="block text-sm font-bold text-navy">{title}</span>
        <span className={cn("block text-sm font-semibold", kind === "upcoming" ? "text-amber-800" : "text-emerald-700")}>{count}</span>
        <span className="block text-xs text-slate">{hint}</span>
      </span>
    </button>
  );
}
