import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { Heart, Menu, Search, ShoppingCart, User, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Logo } from "@/components/brand/Logo";
import { cn } from "@/lib/utils";
import { useApp } from "@/lib/store";
import { inrShop } from "@/lib/data";
import { LanguageSwitcher } from "@/components/site/LanguageSwitcher";

import { SearchAutosuggest } from "@/components/site/SearchAutosuggest";
import { DiwaliLanterns, HeaderCrackers, HeaderZari } from "@/components/site/DiwaliDecor";
import { useFestiveTheme } from "@/lib/festive";

const nav = [
  { label: "Home", to: "/" },
  { label: "Shop", to: "/shop" },
  { label: "Categories", to: "/categories" },
  { label: "About", to: "/about" },
  { label: "Contact", to: "/contact" },
];

const SEARCH_HINT = "Search category, product, code or SKU…";

/*
 * Phones: logo, language, wishlist, cart and a search icon; the links are in the bottom menu and under Account (client,
 * 19 Dec 2026: "remove this navigation bar. Since account tab has all these … Just a search icon if needed"). Tablets
 * have no bottom menu, so they keep the menu button. Search and menu open as a layer over the page, which stays where it
 * is ("this dropdown is pushing the components downwards. Use z-index and change to a layer").
 */
export function SiteHeader() {
  // The badge counts products (cart lines), not units: one product at qty 150 is "1", not "99+" (client, 3 Dec 2026).
  const { cartItems, subtotal, wishlist, user } = useApp();
  const cartLines = cartItems.length;
  const [layer, setLayer] = useState<"search" | "menu" | null>(null);
  const [q, setQ] = useState("");
  const navigate = useNavigate();
  const festive = useFestiveTheme();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  // The festival decorations are for the home page only.
  const festiveHere = festive.on && pathname === "/";
  const close = () => setLayer(null);
  useEffect(() => { setLayer(null); }, [pathname]);
  useEffect(() => {
    if (!layer) return;
    // The search box is ready to type in as soon as the layer opens.
    if (layer === "search") document.getElementById("header-mobile-search")?.focus();
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setLayer(null); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [layer]);
  const openSearch = () => {
    // The shop has its own search box, which filters the list as you type: go to that one.
    const shopBox = pathname === "/shop" ? document.getElementById("shop-page-search") : null;
    if (shopBox) {
      shopBox.scrollIntoView({ block: "center" });
      shopBox.focus({ preventScroll: true });
      return;
    }
    setLayer((now) => (now === "search" ? null : "search"));
  };
  const searchBox = (id: string) => (
    <SearchAutosuggest
      value={q}
      onChange={setQ}
      onSearch={(query) => {
        navigate({ to: "/shop", search: query ? { q: query } : {} });
        setQ("");
        close();
      }}
      placeholder={SEARCH_HINT}
      variant="header"
      id={id}
    />
  );

  return (
    <header className="sticky top-0 z-50 w-full">
      {/* With the festival crackers playing the header is solid (no live blur under a moving video). */}
      <div className={`relative isolate border-b border-white/10 ${festiveHere ? "bg-navy" : "bg-navy/95 backdrop-blur-md"}`}>
        {festiveHere && <><HeaderCrackers /><DiwaliLanterns place="header" /><HeaderZari /></>}
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-2 px-3.5 py-2.5 sm:gap-3 sm:px-6 sm:py-3">
          {/* Over the festival drawings a soft shadow keeps the white and gold letters clear. On a narrow phone the
              logo gives way a little (same shape) so the icons never run past the right edge; from tablets up it is
              its usual size. */}
          <Logo className={cn("min-w-0 shrink [&_img]:h-auto [&_img]:w-[168px] [&_img]:max-w-full sm:[&_img]:w-[206px] lg:[&_img]:w-[224px]", festiveHere && "[&_img]:drop-shadow-[0_1px_2px_rgba(0,0,0,0.6)]")} />

          <div className="relative hidden min-w-0 flex-1 max-w-xl mx-6 lg:block">
            {searchBox("header-desktop-search")}
          </div>

          <div className="flex shrink-0 items-center gap-0.5 sm:gap-2">
            <LanguageSwitcher light compact className="sm:hidden" />
            <LanguageSwitcher light className="hidden sm:inline-flex" />
            <Link
              to="/wishlist"
              className="relative flex h-9 w-9 items-center justify-center rounded-full text-white transition-colors hover:text-gold sm:h-10 sm:w-10"
              aria-label="Wishlist"
            >
              <Heart className="h-5 w-5" />
              {wishlist.length > 0 && <Badge count={wishlist.length} />}
            </Link>
            <HeaderCartButton cartCount={cartLines} subtotal={subtotal} />
            <Link
              to={user ? (user.role === "admin" ? "/admin/dashboard" : user.role === "vendor" ? "/vendor/dashboard" : "/account") : "/login"}
              className="hidden items-center gap-2 rounded-full border border-white/20 px-4 py-2 text-sm font-medium text-white transition-colors hover:border-gold hover:text-gold sm:flex"
            >
              <User className="h-4 w-4" />
              {user ? user.name.split(" ")[0] : "Login"}
            </Link>
            {/* Phones: search. Tablets: the menu. Computers have both on the bar already. */}
            <button
              type="button"
              onClick={openSearch}
              className="flex h-9 w-9 items-center justify-center rounded-full text-white transition-colors hover:text-gold sm:hidden"
              aria-label={layer === "search" ? "Close search" : "Search"}
              aria-expanded={layer === "search"}
            >
              {layer === "search" ? <X className="h-5 w-5" /> : <Search className="h-5 w-5" />}
            </button>
            <button
              type="button"
              onClick={() => setLayer((now) => (now === "menu" ? null : "menu"))}
              className="hidden h-10 w-10 items-center justify-center rounded-full text-white transition-colors hover:text-gold sm:flex lg:hidden"
              aria-label={layer === "menu" ? "Close menu" : "Menu"}
              aria-expanded={layer === "menu"}
            >
              {layer === "menu" ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
          </div>
        </div>

        <nav className="mx-auto hidden max-w-7xl items-center gap-8 px-6 lg:flex">
          {nav.map((n) => (
            <Link
              key={n.to}
              to={n.to}
              activeOptions={{ exact: n.to === "/" }}
              className="group relative py-3 text-sm font-medium tracking-wide text-white/85 uppercase transition-colors hover:text-gold data-[status=active]:text-gold"
              activeProps={{ className: "text-gold" }}
            >
              {n.label}
              <span className="absolute bottom-0 left-0 h-0.5 w-full origin-left scale-x-0 bg-gold transition-transform duration-300 group-hover:scale-x-100 group-data-[status=active]:scale-x-100" />
            </Link>
          ))}
        </nav>
      </div>

      {layer && (
        <>
          {/* Over the page, under the bar: the page does not move, and a tap on it closes the layer. */}
          <button type="button" tabIndex={-1} aria-label="Close" onClick={close} className="fixed inset-0 -z-10 cursor-default bg-midnight/50 lg:hidden" />
          <div
            data-header-layer={layer}
            className="absolute inset-x-0 top-full border-b border-white/10 bg-navy px-4 py-3 shadow-[0_18px_30px_-18px_rgba(0,0,0,0.6)] animate-in fade-in-0 slide-in-from-top-1 duration-150 sm:px-6 lg:hidden"
          >
            {searchBox("header-mobile-search")}
            {layer === "menu" && (
              <nav aria-label="Menu" className="mt-3 grid gap-1">
                {nav.map((n) => (
                  <Link
                    key={n.to}
                    to={n.to}
                    onClick={close}
                    className="rounded-lg px-3 py-2.5 text-sm font-medium text-white/85 hover:bg-white/5 hover:text-gold"
                    activeOptions={{ exact: n.to === "/" }}
                    activeProps={{ className: "text-gold bg-white/5" }}
                  >
                    {n.label}
                  </Link>
                ))}
              </nav>
            )}
          </div>
        </>
      )}
    </header>
  );
}

function Badge({ count }: { count: number }) {
  return (
    <span className="absolute top-1 right-1 grid h-4 min-w-4 place-items-center rounded-full bg-gold px-1 text-[10px] font-bold text-midnight">
      {count}
    </span>
  );
}

/**
 * Live cart pill. Reads cartCount/subtotal straight from the store context, so it re-renders
 * the instant AddToCartPicker / cart quantity controls change the cart. Whenever the total
 * changes (after first paint) it replays a short "pop" + ring animation.
 */
function HeaderCartButton({ cartCount, subtotal }: { cartCount: number; subtotal: number }) {
  const [pulseKey, setPulseKey] = useState(0);
  const previous = useRef<{ subtotal: number; count: number } | null>(null);

  useEffect(() => {
    const prev = previous.current;
    previous.current = { subtotal, count: cartCount };
    // Skip the first render (and hydration from storage) — only animate real changes.
    if (!prev) return;
    if (prev.subtotal === subtotal && prev.count === cartCount) return;
    setPulseKey((k) => k + 1);
  }, [subtotal, cartCount]);

  const itemsLabel = `${cartCount} ${cartCount === 1 ? "product" : "products"}`;
  const animate = pulseKey > 0;

  return (
    <Link
      to="/cart"
      // Phones have the Cart tab at the bottom (29 Dec 2026, reviewer: "remove the cart here. There is a cart tab").
      className="group relative hidden h-10 items-center justify-center gap-2 rounded-full border border-gold/50 bg-white/5 px-3.5 text-white transition-colors duration-200 hover:border-gold hover:bg-white/10 sm:flex"
      aria-label={`Shopping cart, ${itemsLabel}, total ${inrShop(subtotal)}`}
    >
      <span className="relative flex shrink-0 items-center justify-center">
        {animate && (
          <span
            key={`ring-${pulseKey}`}
            aria-hidden
            className="animate-cart-ring pointer-events-none absolute inset-0 rounded-full border-2 border-gold/70"
          />
        )}
        <ShoppingCart
          key={`icon-${pulseKey}`}
          className={`h-[18px] w-[18px] text-gold transition-transform duration-300 group-hover:scale-110 sm:h-5 sm:w-5 ${animate ? "animate-cart-pop" : ""}`}
        />
        {cartCount > 0 && (
          <span
            key={`count-${pulseKey}`}
            className={`absolute -top-2 -right-2.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-gold px-1 text-[10px] font-bold leading-none text-midnight ring-2 ring-navy ${animate ? "animate-cart-pop" : ""}`}
          >
            {cartCount > 99 ? "99+" : cartCount}
          </span>
        )}
      </span>

      {/* Tablet & desktop: total next to the icon (phones see it on the cart page) */}
      <span
        key={`d-${pulseKey}`}
        className={`hidden origin-left pl-1 text-sm font-bold tabular-nums text-gold-light sm:inline ${animate ? "animate-cart-pop" : ""}`}
      >
        {inrShop(subtotal)}
      </span>

      <span className="sr-only" aria-live="polite">
        {animate ? `Cart updated: ${itemsLabel}, ${inrShop(subtotal)}` : ""}
      </span>
    </Link>
  );
}
