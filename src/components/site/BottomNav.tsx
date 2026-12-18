import { useEffect, useLayoutEffect } from "react";
import { Link, useRouterState } from "@tanstack/react-router";
import { House, ShoppingCart, Store, User } from "lucide-react";
import { useApp } from "@/lib/store";
import { cn } from "@/lib/utils";
import { accountHome, bottomNavHidden, bottomNavTab, type BottomNavTab } from "@/lib/bottom-nav";

const useBrowserLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/**
 * Phones: Home, Shop, Cart and Account always under the thumb (client, 18 Dec 2026: "I insist to have a quick
 * navigation like home shop cart setting. Will enable only when site is opened on phone. No for laptop or big screens").
 * While it shows, `data-bottom-nav` on <html> sets --bottom-nav (styles.css), and everything else pinned to the bottom
 * of the screen (cart bar, chat, notices, filters, keypad) sits above it.
 */
export function BottomNav() {
  const { user, cart } = useApp();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const hidden = bottomNavHidden(pathname);
  useBrowserLayoutEffect(() => {
    if (hidden) return;
    const root = document.documentElement;
    root.setAttribute("data-bottom-nav", "");
    return () => { root.removeAttribute("data-bottom-nav"); };
  }, [hidden]);
  if (hidden) return null;

  const active = bottomNavTab(pathname);
  const count = cart.length;
  const tabs: { key: BottomNavTab; label: string; to: string; icon: typeof House }[] = [
    { key: "home", label: "Home", to: "/", icon: House },
    { key: "shop", label: "Shop", to: "/shop", icon: Store },
    { key: "cart", label: "Cart", to: "/cart", icon: ShoppingCart },
    { key: "account", label: user ? "Account" : "Login", to: accountHome(user?.role), icon: User },
  ];

  return (
    <>
      {/* Room for it, so it never covers the end of the page. */}
      <div aria-hidden className="h-[var(--bottom-nav)] shrink-0 sm:hidden" />
      <nav
        aria-label="Quick menu"
        data-bottom-nav-bar=""
        className="fixed inset-x-0 bottom-0 z-[41] border-t border-border bg-card shadow-[0_-4px_16px_-10px_rgba(60,45,20,0.4)] sm:hidden print:hidden"
        style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
      >
        <ul className="grid h-14 grid-cols-4">
          {tabs.map(({ key, label, to, icon: Icon }) => {
            const current = key === active;
            return (
              <li key={key} className="min-w-0">
                <Link
                  to={to}
                  aria-current={current ? "page" : undefined}
                  className={cn("relative flex h-full flex-col items-center justify-center gap-0.5 text-[11px] font-semibold transition-colors", current ? "text-navy" : "text-slate active:text-navy")}
                >
                  {current && <span aria-hidden className="absolute inset-x-5 top-0 h-0.5 rounded-full bg-gold" />}
                  <span className="relative">
                    <Icon className="h-5 w-5" strokeWidth={current ? 2.5 : 2} aria-hidden />
                    {key === "cart" && count > 0 && (
                      <span data-no-translate="" className="absolute -top-1.5 -right-2.5 grid h-4 min-w-4 place-items-center rounded-full bg-gold px-1 text-[10px] font-black text-midnight ring-2 ring-card">
                        {count > 99 ? "99+" : count}
                      </span>
                    )}
                  </span>
                  <span className="max-w-full truncate px-1">{label}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </>
  );
}
