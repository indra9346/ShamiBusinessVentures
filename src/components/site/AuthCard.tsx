import { useEffect, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { Logo } from "@/components/brand/Logo";
import { BottomNav } from "@/components/site/BottomNav";
import { LanguageSwitcher } from "@/components/site/LanguageSwitcher";
import { cn } from "@/lib/utils";

/*
 * Login and Sign up (client, 19 Dec 2026: "When I tab b/w login and signup screen shrinks and expands. For both set the
 * same fixed height so that animation looks clean neat"): with `tabs` the card hangs from the top instead of being
 * centred, and its contents keep one height (AUTH_STEP_HEIGHT), so nothing on it moves when the tab or the step changes.
 */
export const AUTH_STEP_HEIGHT = "min-h-[21.5rem]";

export function AuthCard({
  title,
  subtitle,
  children,
  footer,
  tabs,
}: {
  title: string;
  subtitle: string;
  children: ReactNode;
  footer?: ReactNode;
  /** Above the title: the customer's "Login | Sign up" (CustomerAuthTabs). */
  tabs?: ReactNode;
}) {
  return (
    <>
    <div className="grid min-h-[calc(100vh-var(--bottom-nav))] bg-hero-gradient lg:grid-cols-2">
      <div className="relative hidden flex-col justify-between p-12 lg:flex">
        <Logo variant="light" layout="full" />
        <div>
          <h2 className="max-w-md text-3xl leading-tight font-extrabold text-white">
            Grain Bazar for <span className="text-gold">business essentials</span>
          </h2>
          <p className="mt-4 max-w-md text-sm text-white/60">
            A simpler way to source grains and essentials, manage orders and work with verified
            vendors.
          </p>
        </div>
        <p className="text-xs text-white/40">
          © 2026 Grain Bazar · Shami Business Ventures Pvt. Ltd.
        </p>
      </div>

      <div className={cn("flex justify-center bg-background p-6 sm:p-12", tabs ? "items-start lg:pt-[14vh]" : "items-center")}>
        <div className="w-full max-w-md">
          <div className="flex items-center justify-between gap-3">
            <div className="lg:hidden">
              <Logo variant="dark" />
            </div>
            {/* The short switch on the narrowest phones, so the logo and it fit in one row. */}
            <LanguageSwitcher compact className="ml-auto min-[360px]:hidden" />
            <LanguageSwitcher className="ml-auto hidden min-[360px]:inline-flex" />
          </div>
          {tabs}
          <h1 className="mt-6 text-2xl font-bold text-navy">{title}</h1>
          <p className="mt-1.5 text-sm text-slate">{subtitle}</p>
          <div className={tabs ? cn("mt-5", AUTH_STEP_HEIGHT) : "mt-8 space-y-4"}>{children}</div>
          {footer && <div className="mt-6 text-sm text-slate">{footer}</div>}
        </div>
      </div>
    </div>
    {/* Customer login and sign up only; office, staff and partner sign-in have no shop menu. */}
    {tabs && <BottomNav />}
    </>
  );
}

/** Where to go after signing in (checkout keeps its product). Kept when switching between the two tabs. */
export type AuthNext = { next?: "/checkout" | undefined; productId?: string | undefined };

// The tab shown last, so the dark pill slides over from it. Set in the browser only.
let lastTab: "login" | "signup" | null = null;

/**
 * "Login | Sign up" side by side at the top of both pages (client, 18 Dec 2026: "create new account is somewhere at the
 * bottom. Try Login | Signup tabs next to each other").
 */
export function CustomerAuthTabs({ current, search }: { current: "login" | "signup"; search: AuthNext }) {
  const [at, setAt] = useState(lastTab ?? current);
  useEffect(() => {
    lastTab = current;
    const frame = requestAnimationFrame(() => setAt(current));
    return () => cancelAnimationFrame(frame);
  }, [current]);
  const tab = (active: boolean) =>
    cn("relative flex h-11 items-center justify-center rounded-md text-sm font-bold transition-colors duration-200", active ? "text-white" : "text-navy hover:text-gold");
  return (
    <nav aria-label="Login or sign up" data-auth-tabs="" className="relative mt-6 grid grid-cols-2 rounded-lg border border-border bg-ivory p-1">
      <span aria-hidden className={cn("absolute inset-y-1 left-1 w-[calc(50%-0.25rem)] rounded-md bg-navy shadow-sm transition-transform duration-200 ease-out motion-reduce:transition-none", at === "signup" && "translate-x-full")} />
      {/* Both pages are fetched ahead, so the other tab opens at once. */}
      <Link to="/login" search={search} replace preload="render" aria-current={current === "login" ? "page" : undefined} className={tab(at === "login")}>Login</Link>
      <Link to="/register" search={search} replace preload="render" aria-current={current === "signup" ? "page" : undefined} className={tab(at === "signup")}>Sign up</Link>
    </nav>
  );
}
