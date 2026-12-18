import { createFileRoute, Link, notFound, Outlet, useMatch, useNavigate } from "@tanstack/react-router";
import { pageHead, jsonLdScript, breadcrumbJsonLd, SITE_NAME } from "@/lib/seo";
import { ProductCard } from "@/components/site/ProductCard";
import { LayoutGrid } from "lucide-react";
import { SiteLayout } from "@/components/site/SiteLayout";
import { FlipkartCategoryBar } from "@/components/site/FlipkartCategoryBar";
import { getCategoryNode, categorySlug, type Tile } from "@/lib/category-tree";
import { findStoreCategory } from "@/lib/category-slug";
import type { StorefrontSnapshot } from "@/lib/storefront-snapshot";
import { storeCategoryIsMissing } from "@/lib/storefront-snapshot.functions";
import { cn } from "@/lib/utils";
import { isStorefrontProduct, type Product } from "@/lib/data";
import { availableProductBrands, normalizeFacetValue, productMatchesBrand } from "@/lib/search";
import { useApp } from "@/lib/store";
import { resizedImage } from "@/lib/image-url";
import { NotifyMeButton } from "@/components/site/NotifyMe";
import { storeCategorySlug } from "@/lib/category-slug";
import { itemCountLabel, visibleFilterTiles } from "@/lib/category-tiles";

type CategorySearch = { subcategory?: string; brand?: string };

function cleanText(value: unknown, maxLength: number) {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, maxLength) : undefined;
}

export const Route = createFileRoute("/categories/$slug")({
  validateSearch: (search: Record<string, unknown>): CategorySearch => {
    const subcategory = cleanText(search["subcategory"], 100);
    const brand = cleanText(search["brand"], 100);
    return {
      ...(subcategory ? { subcategory } : {}),
      ...(brand ? { brand } : {}),
    };
  },
  loader: async ({ params }) => {
    // The server gives an address that is no category a real 404. In the browser the store's live
    // list decides (see CategoryLevel), so a category added since the page opened still opens.
    if (typeof window !== "undefined" || getCategoryNode(params.slug)) return;
    if (await storeCategoryIsMissing({ data: params.slug })) throw notFound();
  },
  head: ({ params, match, matches }) => {
    const notFoundAnswer = match.status === "notFound";
    const snapshot = matches[0]?.loaderData as StorefrontSnapshot | null | undefined;
    const stored = findStoreCategory(params.slug, snapshot?.categories) as { name: string; image?: string } | undefined;
    const node = notFoundAnswer ? undefined : (getCategoryNode(params.slug) ?? stored);
    // Not a page search engines should keep: not found, or the server could not tell yet.
    if (!node) {
      return {
        meta: [
          { title: `${notFoundAnswer ? "Category not found" : "Categories"} | ${SITE_NAME}` },
          { name: "robots", content: "noindex" },
        ],
      };
    }
    const { name } = node;
    const path = `/categories/${params.slug}`;
    return {
      ...pageHead({
        title: `Buy ${name} Online at Godown Price | ${SITE_NAME}`,
        description: `Buy ${name.toLowerCase()} online at Grain Bazar: every grade and pack size with today's godown price and stock, GST invoice, pickup or delivery from Challakere and Hubli.`,
        path,
        ...(node.image ? { image: node.image } : {}),
      }),
      scripts: [jsonLdScript(breadcrumbJsonLd([{ name: "Home", path: "/" }, { name: "Categories", path: "/categories" }, { name, path }]))],
    };
  },
  component: CategoryLevel,
  notFoundComponent: CategoryNotFound,
});

function CategoryNotFound() {
  return (
    <SiteLayout>
      <div className="mx-auto max-w-7xl px-4 py-16 text-center sm:px-6">
        <h1 className="text-2xl font-bold text-navy">Category not found</h1>
        <Link to="/categories" className="mt-4 inline-block text-sm font-semibold text-gold">
          Back to categories
        </Link>
      </div>
    </SiteLayout>
  );
}

function CategoryLevel() {
  const { slug } = Route.useParams();
  const search = Route.useSearch();
  const navigate = useNavigate();
  const { categories, products, productCatalogStatus, categoryCatalogStatus } = useApp();
  const node = getCategoryNode(slug);
  const category = findStoreCategory(slug, categories);
  const displayName = node?.name ?? category?.name;
  const catalogCategory =
    category?.name === "Cooking Oil"
      ? "Oil"
      : (category?.name ?? (node?.slug === "oil" ? "Oil" : node?.name));
  const isRice = catalogCategory?.toLowerCase() === "rice";
  const catalogCategoryNames = new Set(
    [catalogCategory, ...(slug === "oil" ? ["Cooking Oil"] : [])]
      .filter((name): name is string => Boolean(name))
      .map(normalizeFacetValue),
  );
  const childMatch = useMatch({ from: "/categories/$slug/$child", shouldThrow: false });

  if (childMatch) return <Outlet />;

  if (!displayName || !catalogCategory) {
    return (
      <SiteLayout>
        <div className="mx-auto max-w-7xl px-4 py-16 text-center sm:px-6">
          <p className="text-sm text-slate">
            {categoryCatalogStatus === "loading" ? "Loading category…" : "Category not found"}
          </p>
          <Link to="/categories" className="mt-4 inline-block text-sm font-semibold text-gold">
            Back to categories
          </Link>
        </div>
      </SiteLayout>
    );
  }

  const categoryProducts = products.filter(
    (product) =>
      (catalogCategoryNames.has(normalizeFacetValue(product.category)) ||
        categorySlug(safeText(product.category)) === slug) &&
      isStorefrontProduct(product),
  );
  const configuredSubcategories = [
    ...(category?.grades ?? []),
    ...Object.values(node?.children ?? {}).map((child) => child.name),
  ];
  const subcategories = availableSubcategories(categoryProducts, isRice, configuredSubcategories);
  const configuredBrands = Object.values(node?.children ?? {}).flatMap((child) =>
    child.tiles.filter((tile) => !tile.slug).map((tile) => tile.label),
  );
  const brands = availableProductBrands(categoryProducts, configuredBrands);
  const filteredProducts = categoryProducts.filter((product) => {
    if (search.brand && !productMatchesBrand(product, search.brand)) return false;
    if (
      search.subcategory &&
      normalizeFacetValue(productSubcategory(product, isRice)) !==
        normalizeFacetValue(search.subcategory)
    ) {
      return false;
    }
    return true;
  });

  // Image for each tile: a real product image from that group when one exists,
  // otherwise the configured tile image from the category tree, otherwise the category image.
  const treeTiles: Tile[] = [
    ...(node?.tiles ?? []),
    ...Object.values(node?.children ?? {}).flatMap((child) => child.tiles),
  ];
  const tileImageFor = (label: string, matcher: (product: Product) => boolean) => {
    const fromProduct = categoryProducts.find(
      (product) => matcher(product) && safeText(product.image).trim(),
    )?.image;
    if (fromProduct) return fromProduct;
    const key = normalizeFacetValue(label);
    const fromTree = treeTiles.find((tile) => normalizeFacetValue(tile.label) === key)?.image;
    return fromTree ?? category?.image ?? node?.image ?? "";
  };
  const filterTiles: FilterTile[] = [
    ...subcategories.map((value) => ({
      key: `type:${value}`,
      label: value,
      image: tileImageFor(
        value,
        (product) =>
          normalizeFacetValue(productSubcategory(product, isRice)) === normalizeFacetValue(value),
      ),
      search: { subcategory: value } as CategorySearch,
      active:
        !!search.subcategory &&
        normalizeFacetValue(search.subcategory) === normalizeFacetValue(value) &&
        !search.brand,
      count: categoryProducts.filter(
        (product) =>
          normalizeFacetValue(productSubcategory(product, isRice)) === normalizeFacetValue(value),
      ).length,
    })),
    // A brand on every product here (the house brand, Shami Select) filters nothing, so no tile for it.
    ...brands.filter((value) => categoryProducts.some((product) => !productMatchesBrand(product, value))).map((value) => ({
      key: `brand:${value}`,
      label: value,
      image: tileImageFor(value, (product) => productMatchesBrand(product, value)),
      search: { brand: value } as CategorySearch,
      active: !!search.brand && normalizeFacetValue(search.brand) === normalizeFacetValue(value),
      count: categoryProducts.filter((product) => productMatchesBrand(product, value)).length,
      isBrand: true,
    })),
  ];
  const hasActiveFilter = Boolean(search.subcategory || search.brand);
  // Client, 3 Dec 2026: a row of "0 items" tiles above "No rice products" was confusing. Tiles with nothing on sale
  // are left out (unless chosen), and a category with nothing on sale shows no tiles at all, only the message below.
  // (while the catalogue loads, the row keeps its place with the "All" tile)
  const shownTiles = visibleFilterTiles(filterTiles, productCatalogStatus === "ready" ? categoryProducts.length : Number.POSITIVE_INFINITY);
  // One type holding every product ("Grade S1 · 1 item" beside "All Sugar · 1 item") is no choice: no row for it
  // (client, 18 Dec 2026). A chosen filter always keeps the row, so it can be taken off again.
  const hasChoice = hasActiveFilter || (shownTiles ?? []).some((tile) => tile.count < categoryProducts.length);
  const otherCategories = categories
    .filter((other) => other.enabled && normalizeFacetValue(other.name) !== normalizeFacetValue(category?.name ?? displayName))
    .filter((other) => products.some((product) => isStorefrontProduct(product) && normalizeFacetValue(product.category) === normalizeFacetValue(other.name)))
    .slice(0, 4);
  const goTo = (query: CategorySearch) =>
    void navigate({ to: "/categories/$slug", params: { slug }, search: query, replace: true });

  return (
    <SiteLayout>
      <FlipkartCategoryBar active={slug} />
      {shownTiles !== null && <h1 className="sr-only">{displayName}</h1>}
      {/* Phones: the types as one row of text chips, only when there is something to choose between. */}
      {shownTiles !== null && hasChoice && (
        <div className="border-b border-border bg-ivory sm:hidden">
          <ul className="flex gap-2 overflow-x-auto overscroll-x-contain scrollbar-none px-4 py-2" aria-label={`Types of ${displayName}`}>
            <li className="shrink-0">
              <TypeChip label="All" count={categoryProducts.length} active={!hasActiveFilter} onClick={() => goTo({})} />
            </li>
            {shownTiles.map((tile) => (
              <li key={tile.key} className="shrink-0">
                <TypeChip label={tile.label} count={tile.count} active={tile.active} onClick={() => goTo(tile.active ? {} : tile.search)} />
              </li>
            ))}
          </ul>
        </div>
      )}
      {shownTiles !== null && hasChoice && <div className="hidden border-b border-border bg-ivory sm:block">
        <div className="mx-auto max-w-7xl px-4 py-3 sm:px-6 sm:py-4">
          {/* Flipkart-style sub-category tiles (image + label) */}
          <div className="-mx-4 overflow-x-auto scrollbar-none px-4 sm:mx-0 sm:px-0">
            <ul className="flex w-max min-w-full gap-3 pb-1 sm:gap-4">
              <li className="shrink-0">
                <button
                  type="button"
                  onClick={() => goTo({})}
                  aria-pressed={!hasActiveFilter}
                  className="group flex w-24 flex-col items-center gap-1.5 transition-all duration-200 hover:-translate-y-1"
                >
                  <span
                    className={cn(
                      "grid h-20 w-20 place-items-center rounded-2xl border-2 bg-card transition-all duration-200",
                      !hasActiveFilter
                        ? "border-gold bg-amber-50 shadow-[0_0_0_3px_rgba(212,175,55,0.18)]"
                        : "border-stone-200 group-hover:border-navy/40 group-hover:shadow-md",
                    )}
                  >
                    <LayoutGrid
                      className={cn(
                        "h-7 w-7",
                        !hasActiveFilter ? "text-gold" : "text-navy",
                      )}
                    />
                  </span>
                  <span className="w-full truncate text-center text-xs font-semibold text-stone-800">
                    All {displayName}
                  </span>
                  <span className="text-[10px] text-stone-500">
                    {itemCountLabel(categoryProducts.length)}
                  </span>
                </button>
              </li>
              {shownTiles.map((tile) => (
                <li key={tile.key} className="shrink-0">
                  <button
                    type="button"
                    onClick={() => goTo(tile.active ? {} : tile.search)}
                    aria-pressed={tile.active}
                    title={tile.isBrand ? `${tile.label} (brand)` : tile.label}
                    className="group flex w-24 flex-col items-center gap-1.5 transition-all duration-200 hover:-translate-y-1"
                  >
                    <span
                      className={cn(
                        "relative grid h-20 w-20 place-items-center overflow-hidden rounded-lg border-2 bg-card transition-all duration-200",
                        tile.active
                          ? "border-gold shadow-[0_0_0_3px_rgba(212,175,55,0.18)]"
                          : "border-stone-200 group-hover:border-navy/40 group-hover:shadow-md",
                      )}
                    >
                      {tile.image ? (
                        <img
                          src={resizedImage(tile.image, 160)}
                          alt={tile.label}
                          loading="lazy"
                          decoding="async"
                          width={80}
                          height={80}
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <span className="text-lg font-bold text-navy">
                          {tile.label.slice(0, 1)}
                        </span>
                      )}
                      {tile.isBrand && (
                        <span className="absolute bottom-0 inset-x-0 bg-navy/85 py-0.5 text-[9px] font-bold uppercase tracking-wider text-white">
                          Brand
                        </span>
                      )}
                    </span>
                    <span
                      className={cn(
                        "w-full truncate text-center text-xs font-semibold",
                        tile.active ? "text-navy" : "text-stone-800",
                      )}
                    >
                      {tile.label}
                    </span>
                    <span className="text-[10px] text-stone-500">{itemCountLabel(tile.count)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>}

      <div className="mx-auto max-w-7xl px-4 py-4 sm:px-6 sm:py-10">
        {productCatalogStatus !== "ready" ? (
          <p className="rounded-lg border border-dashed border-border bg-card p-8 text-center text-sm text-slate">
            {productCatalogStatus === "loading"
              ? "Loading available products…"
              : `${displayName} products are temporarily unavailable. Please try again shortly.`}
          </p>
        ) : categoryProducts.length === 0 ? (
          <div className="mx-auto max-w-xl rounded-xl border border-border bg-card p-6 text-center shadow-card sm:p-8">
            <h1 className="text-xl font-bold text-navy sm:text-2xl">{displayName}</h1>
            <p className="mt-2 text-sm text-slate">
              {displayName} is not on sale at your godown right now. We can tell you as soon as it is back.
            </p>
            <div className="mt-5 flex justify-center">
              <NotifyMeButton variant="block" target={{ category: category?.name ?? displayName }} />
            </div>
            {otherCategories.length > 0 && (
              <div className="mt-6 border-t border-border pt-5">
                <p className="text-xs font-bold uppercase tracking-wide text-stone-500">On sale now</p>
                <div className="mt-3 flex flex-wrap justify-center gap-2">
                  {otherCategories.map((other) => (
                    <Link
                      key={other.id}
                      to="/categories/$slug"
                      params={{ slug: storeCategorySlug(other.name) }}
                      className="rounded-full border border-border bg-ivory px-3.5 py-1.5 text-sm font-semibold text-navy transition-colors hover:border-gold hover:text-gold"
                    >
                      {other.name}
                    </Link>
                  ))}
                </div>
              </div>
            )}
            <p className="mt-5 text-xs text-slate">
              Need it in bulk?{" "}
              <Link to="/contact" className="font-semibold text-gold hover:underline">Talk to our supply desk</Link>
            </p>
          </div>
        ) : filteredProducts.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border bg-card p-8 text-center">
            <p className="text-sm text-slate">
              {hasActiveFilter
                ? `No ${displayName.toLowerCase()} products match the selected filters right now.`
                : `No ${displayName.toLowerCase()} products are available right now.`}
            </p>
            {hasActiveFilter ? (
              <>
                <p className="mt-2 text-sm text-slate">
                  Our supply desk can review a request for this configuration.
                </p>
                <Link
                  to="/contact"
                  search={{
                    request: "product-configuration",
                    category: displayName,
                    ...(search.subcategory ? { subcategory: search.subcategory } : {}),
                    ...(search.brand ? { brand: search.brand } : {}),
                  }}
                  className="mt-4 inline-flex rounded-md bg-navy px-4 py-2 text-sm font-semibold text-white hover:bg-navy/90"
                >
                  Request this configuration
                </Link>
              </>
            ) : (
              <p className="mt-2 text-sm text-slate">
                Please check back soon or contact our supply desk.
              </p>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2.5 sm:gap-4 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
            {filteredProducts.map((product) => (
              <ProductCard key={product.id} product={product} />
            ))}
          </div>
        )}
      </div>
    </SiteLayout>
  );
}

/** A type or brand on phones: "Raw Rice 6". */
function TypeChip({ label, count, active, onClick }: { label: string; count: number; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "flex h-9 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 text-[13px] font-semibold transition-colors",
        active ? "border-navy bg-navy text-white" : "border-stone-200 bg-white text-stone-800",
      )}
    >
      {label}
      <span className={cn("text-[11px] font-medium tabular-nums", active ? "text-white/75" : "text-stone-500")}>{count}</span>
    </button>
  );
}

type FilterTile = {
  key: string;
  label: string;
  image: string;
  search: CategorySearch;
  active: boolean;
  count: number;
  isBrand?: boolean;
};

function safeText(value: unknown) {
  return typeof value === "string" ? value : "";
}

function riceType(product: Product) {
  const value = `${safeText(product.subcategory)} ${safeText(product.name)}`.toLocaleLowerCase();
  if (/\bsteam(?:ed)?\b/.test(value)) return "Steam Rice";
  if (/\braw\b/.test(value)) return "Raw Rice";
  return undefined;
}

function productSubcategory(product: Product, isRice: boolean) {
  return (isRice ? riceType(product) : undefined) ?? safeText(product.subcategory).trim();
}

function availableSubcategories(products: Product[], isRice: boolean, configured: string[]) {
  const values = [
    ...configured.map((value) => value.trim()).filter(Boolean),
    ...products.map((product) => productSubcategory(product, isRice)).filter(Boolean),
  ];
  const unique = new Map<string, string>();
  for (const value of values) {
    const key = normalizeFacetValue(value);
    if (key && !unique.has(key)) unique.set(key, value);
  }
  return [...unique.values()].sort((a, b) => a.localeCompare(b));
}
