import { useState } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { pageHead, jsonLdScript, organizationJsonLd, websiteJsonLd, DEFAULT_DESCRIPTION } from "@/lib/seo";
import { ArrowRight } from "lucide-react";
import { SiteLayout } from "@/components/site/SiteLayout";
import { Button } from "@/components/ui/button";
import { useApp } from "@/lib/store";
import { useLanguage } from "@/lib/i18n";
import { SearchAutosuggest } from "@/components/site/SearchAutosuggest";
import { ProductCard } from "@/components/site/ProductCard";
import { FlipkartCategoryBar } from "@/components/site/FlipkartCategoryBar";
import { useVisibleCategories } from "@/components/site/CategoryCards";
import { AdShowcase } from "@/components/site/AdShowcase";
import { HowToOrderRow } from "@/components/site/HowToOrder";
import { DiyaLedge, RangoliCorners } from "@/components/site/DiwaliDecor";
import { useFestiveTheme } from "@/lib/festive";
import { homeProducts } from "@/lib/home-products";
import { useStorefrontDisplay } from "@/lib/storefront-display";
import { StealDealsStrip, TodaysPickRow } from "@/components/site/Promotions";

export const Route = createFileRoute("/")({
  head: () => ({
    ...pageHead({
      title: "Grain Bazar | Buy Rice, Sugar & Cooking Oil Online in Karnataka",
      description: DEFAULT_DESCRIPTION,
      path: "/",
    }),
    scripts: [jsonLdScript(organizationJsonLd()), jsonLdScript(websiteJsonLd())],
  }),
  component: Index,
});

/*
 * Home (client, 19 Dec 2026: "Just list all available products. Filter are above and a button to see all products"): one
 * banner, "How to order and pay", the category buttons, and under them every product in stock, ready to add to the cart.
 * A category button filters that list without leaving the page.
 */
function Index() {
  const { products, productCatalogStatus } = useApp();
  const { t } = useLanguage();
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<string | null>(null);
  const navigate = useNavigate();
  const festive = useFestiveTheme();
  const categories = useVisibleCategories();

  // Admin → Settings → Storefront can switch the product list off; the category buttons then open their own pages.
  const { showHomeProducts } = useStorefrontDisplay();
  const list = showHomeProducts ? homeProducts(products, categories.map((c) => c.name), category) : [];
  const loading = showHomeProducts && productCatalogStatus === "loading" && list.length === 0;

  return (
    <SiteLayout>
      {/* The offers (Admin > Ad Banners), the how-to-order row and the category buttons */}
      <AdShowcase between={<HowToOrderRow />}>
        {showHomeProducts
          ? <FlipkartCategoryBar active={category ?? undefined} onSelect={setCategory} />
          : <FlipkartCategoryBar />}
      </AdShowcase>

      {/* Search (phones have it behind the icon in the top bar) */}
      <section className="mx-auto hidden max-w-7xl px-4 sm:block sm:px-6 sm:pt-6">
        <div className="max-w-xl">
          <SearchAutosuggest
            value={query}
            onChange={setQuery}
            onSearch={(q) => {
              if (q) navigate({ to: "/shop", search: { q } });
              else navigate({ to: "/shop" });
            }}
            placeholder={t("Search category, product, code or brand")}
            variant="home"
          />
        </div>
      </section>

      {/* Today's Pick and Steal Deals: switched on and filled in Admin › Home & Deals (3 Dec 2026). They step aside while
          a category is chosen, so its products come straight under the buttons. */}
      {!category && <>
        <TodaysPickRow />
        <div className="mx-auto max-w-7xl px-4 sm:px-6 [&:has(section)]:pt-6">
          <StealDealsStrip place="home" />
        </div>
      </>}

      <section aria-labelledby={showHomeProducts ? "home-products" : undefined} className="relative isolate mt-3 bg-ivory/60 sm:mt-8">
        {/* Festival dates: lit diyas and the greeting on the line above the products, rangoli in the corners */}
        {festive.on && <><DiyaLedge /><RangoliCorners /></>}
        <div className="mx-auto max-w-7xl px-4 pt-4 pb-8 sm:px-6 sm:py-10">
          {showHomeProducts && <>
            <div className="mb-3 flex items-center justify-between gap-4 sm:mb-5">
              <h2 id="home-products" className="min-w-0 text-lg font-bold text-navy sm:text-2xl" aria-live="polite">
                {category ?? "Products in stock"}
              </h2>
              <Link to="/shop" className="shrink-0 text-sm font-semibold text-navy transition-colors hover:text-gold">View all</Link>
            </div>
            <div className="grid grid-cols-2 gap-2.5 sm:gap-4 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
              {loading && Array.from({ length: 4 }, (_, i) => (
                <div key={i} aria-hidden className="flex flex-col overflow-hidden rounded-xl border border-stone-200 bg-card">
                  <span className="block aspect-[4/3] w-full animate-pulse bg-stone-200/70" />
                  <div className="space-y-2 p-2.5 sm:p-3">
                    <span className="block h-3.5 w-11/12 animate-pulse rounded bg-stone-200/70" />
                    <span className="block h-3.5 w-2/3 animate-pulse rounded bg-stone-200/60" />
                    <span className="block h-5 w-1/3 animate-pulse rounded bg-stone-200/70" />
                    <span className="block h-9 w-full animate-pulse rounded-md bg-stone-200/60" />
                  </div>
                </div>
              ))}
              {list.map((product) => <ProductCard key={product.id} product={product} />)}
            </div>
            {!loading && list.length === 0 && (
              <p className="rounded-xl border border-dashed border-border bg-card px-4 py-8 text-center text-sm text-slate">
                {category ? "Nothing in stock in this category right now." : "No products are in stock right now."}
              </p>
            )}
          </>}
          <div className={showHomeProducts ? "mt-6 text-center sm:mt-8" : "text-center"}>
            <Button asChild size="lg" className="h-11 px-7 font-bold bg-navy text-white hover:bg-midnight">
              <Link to="/shop">
                See all products <ArrowRight className="ml-2 h-4 w-4" />
              </Link>
            </Button>
          </div>
        </div>
      </section>
    </SiteLayout>
  );
}
