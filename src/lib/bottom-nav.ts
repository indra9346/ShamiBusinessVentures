/*
 * The phone's bottom menu: where it shows and which tab is lit (client, 18 Dec 2026). Pure, for the node tests.
 */

export type BottomNavTab = "home" | "shop" | "cart" | "account";

const under = (pathname: string, prefix: string) => pathname === prefix || pathname.startsWith(`${prefix}/`);

/**
 * Not in the office, vendor and partner panels. On checkout it shows too, with Back and Continue above it (client,
 * 19 Dec 2026: "when I'm on this screen why Home • Shop • Cart • Account tabs are missing?").
 */
export function bottomNavHidden(pathname: string) {
  return ["/admin", "/vendor", "/partner"].some((prefix) => under(pathname, prefix));
}

export function bottomNavTab(pathname: string): BottomNavTab | null {
  if (pathname === "/") return "home";
  if (["/shop", "/categories", "/product"].some((prefix) => under(pathname, prefix))) return "shop";
  if (["/cart", "/checkout"].some((prefix) => under(pathname, prefix))) return "cart";
  if (["/account", "/login", "/register"].some((prefix) => under(pathname, prefix))) return "account";
  return null;
}

/** The Account tab: the signed-in person's own home, or Login. */
export function accountHome(role: string | null | undefined) {
  return role === "admin" ? "/admin/dashboard" : role === "vendor" ? "/vendor/dashboard" : role ? "/account" : "/login";
}
