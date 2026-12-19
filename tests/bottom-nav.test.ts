import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { accountHome, bottomNavHidden, bottomNavTab } from "../src/lib/bottom-nav.ts";
import { kn } from "../src/lib/i18n-kn.ts";

// The phone's bottom menu (client, 18 Dec 2026): "quick navigation like home shop cart setting … only when site is
// opened on phone. No for laptop or big screens".
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("the lit tab follows the page", () => {
  assert.equal(bottomNavTab("/"), "home");
  for (const path of ["/shop", "/product/P001", "/categories", "/categories/sugar/s1"]) assert.equal(bottomNavTab(path), "shop", path);
  // Client, 19 Dec 2026: "this button section should have home • shop • cart • account" (checkout).
  for (const path of ["/cart", "/checkout"]) assert.equal(bottomNavTab(path), "cart", path);
  for (const path of ["/account", "/account/orders", "/login", "/register"]) assert.equal(bottomNavTab(path), "account", path);
  for (const path of ["/about", "/shopping", "/wishlist"]) assert.equal(bottomNavTab(path), null, path);
});

test("hidden in the office, partner and vendor panels only", () => {
  for (const path of ["/admin/dashboard", "/vendor/orders", "/partner"]) assert.equal(bottomNavHidden(path), true, path);
  for (const path of ["/", "/shop", "/cart", "/checkout", "/account/orders", "/login"]) assert.equal(bottomNavHidden(path), false, path);
});

test("Account opens the person's own home, or Login", () => {
  assert.equal(accountHome(undefined), "/login");
  assert.equal(accountHome("customer"), "/account");
  assert.equal(accountHome("admin"), "/admin/dashboard");
  assert.equal(accountHome("vendor"), "/vendor/dashboard");
});

test("phones only, and what is pinned to the bottom sits above it", () => {
  const nav = read("src/components/site/BottomNav.tsx");
  assert.match(nav, /data-bottom-nav-bar=""\n\s+className="fixed inset-x-0 bottom-0 [^"]*sm:hidden/);
  assert.match(nav, /return \(\) => \{ root\.removeAttribute\("data-bottom-nav"\); \};/);
  const css = read("src/styles.css");
  assert.match(css, /@media \(max-width: 639px\) \{\n\s+html\[data-bottom-nav\] \{/);
  for (const [file, piece] of [
    ["src/components/site/StickyCartBar.tsx", "bottom-[var(--bottom-nav)]"],
    ["src/components/site/CartFloatingNotification.tsx", "var(--bottom-clear) + 5.75rem"],
    ["src/components/site/CartReviewSheet.tsx", "5.25rem + var(--bottom-clear)"],
    ["src/components/site/AddToCartPicker.tsx", "5.25rem+var(--bottom-clear)"],
    ["src/components/site/PwaInstallBanner.tsx", "5rem+var(--bottom-nav)"],
    ["src/components/chat/ChatLauncher.tsx", "var(--bottom-clear)"],
    ["src/routes/checkout.tsx", "sticky bottom-[var(--bottom-nav)]"],
    ["src/routes/shop.tsx", "calc(var(--bottom-clear) + ${cartItems.length"],
  ] as const) assert.ok(read(file).includes(piece), file);
  assert.match(read("src/components/site/SiteLayout.tsx"), /<BottomNav \/>/);
  assert.match(read("src/components/panel/PanelLayout.tsx"), /\{tone === "customer" && <BottomNav \/>\}/);
});

test("Kannada for the menu", () => {
  for (const text of ["Home", "Shop", "Cart", "Account", "Login", "Quick menu"]) assert.ok(kn[text], text);
});
