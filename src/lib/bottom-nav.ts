/*
 * The phone's bottom menu: where it shows and which tab is lit (client, 18 Dec 2026). Pure, for the node tests.
 */

export type BottomNavTab = "home" | "shop" | "cart" | "account";

const under = (pathname: string, prefix: string) => pathname === prefix || pathname.startsWith(`${prefix}/`);

/** Not while paying (checkout has its own Back and Continue at the bottom), nor in the office and vendor panels. */
export function bottomNavHidden(pathname: string) {
  return ["/checkout", "/admin", "/vendor", "/partner"].some((prefix) => under(pathname, prefix));
}

export function bottomNavTab(pathname: string): BottomNavTab | null {
  if (pathname === "/") return "home";
  if (["/shop", "/categories", "/product"].some((prefix) => under(pathname, prefix))) return "shop";
  if (under(pathname, "/cart")) return "cart";
  if (["/account", "/login", "/register"].some((prefix) => under(pathname, prefix))) return "account";
  return null;
}

/** The Account tab: the signed-in person's own home, or Login. */
export function accountHome(role: string | null | undefined) {
  return role === "admin" ? "/admin/dashboard" : role === "vendor" ? "/vendor/dashboard" : role ? "/account" : "/login";
}
