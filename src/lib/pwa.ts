// Offering "install Grain Bazar" on a phone. There is deliberately no service worker: this site changes prices, stock
// and code often, and a service worker can keep serving an old copy. Chrome no longer needs one to offer an install.
// No imports, so the tests can load it directly.

export const INSTALL_DISMISSED_KEY = "gb-install-offer-closed";

/** Browsing pages only: never while someone is buying, signing in, or working in a panel. */
const OFFER_PREFIXES = ["/shop", "/categories", "/product", "/about", "/contact"];

export function showsInstallOffer(pathname: string): boolean {
  if (pathname === "/") return true;
  return OFFER_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

/** What the app was put on. An iPad says it is a Mac, but has a touch screen. */
export function appPlatform(userAgent: string, touchPoints = 0): "android" | "iphone" | "computer" | "other" {
  if (/iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && touchPoints > 1)) return "iphone";
  if (/Android/.test(userAgent)) return "android";
  return /Windows|Macintosh|Linux|CrOS/.test(userAgent) ? "computer" : "other";
}

export const INSTALL_SENT_KEY = "gb-app-opened-sent";
/** "2026-12-29|user": sent again on another day, or when someone signs in; not again just because they signed out. */
export function installReportDue(last: string | null, now: string) {
  if (!last) return true;
  const [lastDay, lastUser] = last.split("|");
  const [day, user] = now.split("|");
  return lastDay !== day || (Boolean(user) && user !== lastUser);
}
