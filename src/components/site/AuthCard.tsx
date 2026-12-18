import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { Logo } from "@/components/brand/Logo";
import { BottomNav } from "@/components/site/BottomNav";
import { LanguageSwitcher } from "@/components/site/LanguageSwitcher";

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

      <div className="flex items-center justify-center bg-background p-6 sm:p-12">
        <div className="w-full max-w-md">
          <div className="flex items-center justify-between gap-3">
            <div className="lg:hidden">
              <Logo variant="dark" />
            </div>
            <LanguageSwitcher className="ml-auto" />
          </div>
          {tabs}
          <h1 className="mt-6 text-2xl font-bold text-navy">{title}</h1>
          <p className="mt-1.5 text-sm text-slate">{subtitle}</p>
          <div className={tabs ? "mt-5 space-y-4" : "mt-8 space-y-4"}>{children}</div>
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

/**
 * "Login | Sign up" side by side at the top of both pages (client, 18 Dec 2026: "create new account is somewhere at the
 * bottom. Try Login | Signup tabs next to each other").
 */
export function CustomerAuthTabs({ current, search }: { current: "login" | "signup"; search: AuthNext }) {
  const tab = (active: boolean) =>
    `flex h-11 items-center justify-center rounded-md text-sm font-bold transition-colors ${active ? "bg-navy text-white shadow-sm" : "text-navy hover:bg-white"}`;
  return (
    <nav aria-label="Login or sign up" data-auth-tabs="" className="mt-6 grid grid-cols-2 gap-1 rounded-lg border border-border bg-ivory p-1">
      <Link to="/login" search={search} replace aria-current={current === "login" ? "page" : undefined} className={tab(current === "login")}>Login</Link>
      <Link to="/register" search={search} replace aria-current={current === "signup" ? "page" : undefined} className={tab(current === "signup")}>Sign up</Link>
    </nav>
  );
}
