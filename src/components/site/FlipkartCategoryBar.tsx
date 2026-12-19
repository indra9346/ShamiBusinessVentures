import { useState, type MouseEvent } from "react";
import { Link } from "@tanstack/react-router";
import {
  Bean,
  Candy,
  Droplets,
  Flame,
  LayoutGrid,
  ShoppingBasket,
  Wheat,
  type LucideIcon,
} from "lucide-react";
import { useVisibleCategories } from "@/components/site/CategoryCards";
import { categorySlug } from "@/lib/category-tree";
import type { StoreCategory } from "@/lib/data";
import { cn } from "@/lib/utils";
import { CategoryImage } from "@/components/site/CategoryImage";

/** URL slug used by /categories/$slug for a store category ("Cooking Oil" lives at /categories/oil). */
function storeCategoryRouteSlug(name: string) {
  return categorySlug(name === "Cooking Oil" ? "Oil" : name);
}

function iconFor(name: string): LucideIcon {
  const n = name.toLowerCase();
  if (n.includes("oil")) return Droplets;
  if (n.includes("sugar") || n.includes("jaggery")) return Candy;
  if (n.includes("pulse") || n.includes("dal") || n.includes("bean")) return Bean;
  if (n.includes("spice") || n.includes("masala") || n.includes("chilli")) return Flame;
  if (
    n.includes("rice") ||
    n.includes("grain") ||
    n.includes("wheat") ||
    n.includes("atta") ||
    n.includes("millet")
  )
    return Wheat;
  return ShoppingBasket;
}

type Props = {
  /**
   * "category" → each badge opens /categories/$slug (default).
   * "shop"     → each badge filters the shop listing via /shop?category=…
   */
  target?: "category" | "shop";
  /** Route slug (category mode) or category name (shop mode) of the active badge. */
  active?: string | undefined;
  /** Show a leading "All" badge (links to /shop or /categories). */
  showAll?: boolean;
  /**
   * The home page: a tap filters the list under the strip (null = All) instead of leaving the page. The badges stay
   * links, so search engines and "open in a new tab" still reach the category pages.
   */
  onSelect?: ((name: string | null) => void) | undefined;
  className?: string | undefined;
};

/**
 * The category strip, scrolling sideways. Phones: one slim row of pills, a small round picture beside the name
 * (client, 18 Dec 2026: "can we optimise this filters in UX friendly? This alone eats lot of space on Home Screen").
 * From tablets up: the picture tiles with the name under them, centred.
 */
export function FlipkartCategoryBar({
  target = "category",
  active,
  showAll = true,
  onSelect,
  className,
}: Props) {
  const categories = useVisibleCategories();
  if (categories.length === 0) return null;

  const activeKey = active?.trim().toLowerCase();
  const isActive = (c: StoreCategory) =>
    !!activeKey &&
    (activeKey === c.name.toLowerCase() ||
      activeKey === storeCategoryRouteSlug(c.name) ||
      activeKey === categorySlug(c.name));

  const pick = (name: string | null) => (event: MouseEvent) => {
    if (!onSelect || event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    onSelect(name);
  };

  return (
    <nav
      aria-label="Shop by category"
      className={cn(
        "border-b border-stone-200 bg-card shadow-[0_1px_2px_rgba(60,45,20,0.08)]",
        className,
      )}
    >
      <div className="mx-auto max-w-7xl overflow-x-auto scrollbar-none overscroll-x-contain">
        <ul className="mx-auto flex w-max min-w-full justify-start gap-2 px-4 py-2 sm:justify-center sm:gap-6 sm:px-6 sm:py-3">
          {showAll && (
            <li className="shrink-0">
              {target === "shop" ? (
                <Link
                  to="/shop"
                  search={{}}
                  className="block"
                  aria-current={!activeKey ? "page" : undefined}
                >
                  <BadgeBody label="All" Icon={LayoutGrid} active={!activeKey} />
                </Link>
              ) : (
                <Link
                  to="/categories"
                  className="block"
                  onClick={pick(null)}
                  aria-current={!activeKey ? (onSelect ? "true" : "page") : undefined}
                >
                  <BadgeBody label="All" Icon={LayoutGrid} active={!activeKey} />
                </Link>
              )}
            </li>
          )}
          {categories.map((c) => {
            const on = isActive(c);
            const body = (
              <BadgeBody label={c.name} image={c.image} fit={c.imageFit} Icon={iconFor(c.name)} active={on} />
            );
            return (
              <li key={c.id} className="shrink-0">
                {target === "shop" ? (
                  <Link
                    to="/shop"
                    search={{ category: c.name }}
                    className="block"
                    aria-current={on ? "page" : undefined}
                  >
                    {body}
                  </Link>
                ) : (
                  <Link
                    to="/categories/$slug"
                    params={{ slug: storeCategoryRouteSlug(c.name) }}
                    className="block"
                    onClick={pick(c.name)}
                    aria-current={on ? (onSelect ? "true" : "page") : undefined}
                  >
                    {body}
                  </Link>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </nav>
  );
}

function BadgeBody({
  label,
  image,
  fit,
  Icon,
  active,
}: {
  label: string;
  image?: string;
  fit?: StoreCategory["imageFit"];
  Icon: LucideIcon;
  active: boolean;
}) {
  const [broken, setBroken] = useState(false);
  const showImage = !!image && !broken;

  const picture = showImage ? (
    <CategoryImage
      src={image}
      fit={fit}
      width={80}
      height={80}
      sizes="80px"
      // Small and at the top of the page: load with it.
      loading="eager"
      onError={() => setBroken(true)}
      className=""
    />
  ) : (
    <Icon className={cn("h-4 w-4 sm:h-7 sm:w-7", active ? "text-gold" : "text-navy")} aria-hidden />
  );

  return (
    // One element for both sizes, so each picture loads once: a pill on phones, a tile with the name under it above.
    <span
      className={cn(
        "group flex items-center gap-2 transition-all duration-200",
        "max-sm:h-10 max-sm:rounded-full max-sm:border max-sm:py-1 max-sm:pr-3.5 max-sm:pl-1",
        active ? "max-sm:border-navy max-sm:bg-navy" : "max-sm:border-stone-200 max-sm:bg-white",
        "sm:w-24 sm:flex-col sm:gap-1.5 sm:hover:-translate-y-1",
      )}
    >
      {/* Tablets up: a square tile with a brand-colour frame; the photo fills the whole tile. */}
      <span
        className={cn(
          "shrink-0 transition-all duration-200 sm:rounded-lg sm:p-[2px] sm:shadow-xs",
          active
            ? "sm:bg-gradient-to-br sm:from-gold sm:to-amber-500 sm:shadow-[0_2px_8px_rgba(212,175,55,0.35)]"
            : "sm:bg-gradient-to-br sm:from-gold sm:to-gold/60 sm:group-hover:to-amber-500 sm:group-hover:shadow-md",
        )}
      >
        <span
          className={cn(
            "relative grid h-8 w-8 place-items-center overflow-hidden rounded-full sm:h-20 sm:w-20 sm:rounded-md",
            active ? "bg-amber-50" : "bg-stone-100 sm:bg-card",
          )}
        >
          {picture}
        </span>
      </span>
      <span
        className={cn(
          "whitespace-nowrap text-[13px] font-semibold sm:w-full sm:truncate sm:text-center sm:text-xs",
          active ? "text-white sm:text-navy" : "text-stone-800 group-hover:text-navy",
        )}
      >
        {label}
      </span>
      <span
        aria-hidden
        className={cn(
          "hidden h-0.5 rounded-full bg-gold transition-all duration-200 sm:block",
          active ? "w-6" : "w-0",
        )}
      />
    </span>
  );
}
