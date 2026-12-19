// The client's storefront list of 3 Dec 2026 (Website Changes.docx): home page weight and carousel, payment methods,
// Notify me, phone filters and category page, wishlist look, per-item price and cart badge, Today's Pick, GST per
// product, Steal Deals. Rules are tested directly; page wiring by reading the source (as the other round tests do).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import {
  buyableUnits, cartSavings, chosenProducts, cleanPickTitle, cleanProductIds, parseStorefrontPromotions, PROMO_MAX_PRODUCTS,
  stealDealOf, stealDealProblem, stealDeals, STOREFRONT_PROMOTIONS_KEY,
} from "../src/lib/storefront-promotions-rules.ts";
import { askOnWhatsappText, backInStockText, cleanMobile, stockAlertProblem, stockAlertReply, whatsappLink } from "../src/lib/stock-alert-rules.ts";
import { gstRateLabel, perUnitLabel } from "../src/lib/pricing-display.ts";
import { itemCountLabel, visibleFilterTiles } from "../src/lib/category-tiles.ts";
import { adMediaProblem, adMediaWarning, sideTileIndex } from "../src/lib/ad-banner-rules.ts";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("1 · side column: the two places take turns, never show the same tile, and every tile comes round", () => {
  for (const count of [3, 4, 5, 6]) {
    const seen = new Set<number>();
    for (let turn = 0; turn < 4 * count; turn += 1) {
      const a = sideTileIndex(turn, 0, count);
      const b = sideTileIndex(turn, 1, count);
      assert.notEqual(a, b, `count ${count}, turn ${turn}`);
      seen.add(a).add(b);
      if (turn > 0) {
        const moved = Number(a !== sideTileIndex(turn - 1, 0, count)) + Number(b !== sideTileIndex(turn - 1, 1, count));
        assert.equal(moved, 1, `only one place changes at a time (count ${count}, turn ${turn})`);
      }
    }
    assert.equal(seen.size, count, `all ${count} tiles shown`);
  }
  assert.deepEqual([0, 1, 2, 3].map((turn) => [sideTileIndex(turn, 0, 5), sideTileIndex(turn, 1, 5)]), [[0, 1], [2, 1], [2, 3], [4, 3]]);
});

test("1 · side column cross-fades instead of rebuilding its tiles (the flicker)", () => {
  const source = read("src/components/site/AdShowcase.tsx");
  assert.doesNotMatch(source, /key=\{`\$\{banner\.id\}-\$\{offset\}`\}/, "no remount per turn");
  assert.match(source, /transition-opacity duration-700/);
  assert.match(source, /sideTileIndex\(turn, place, count\)/);
  // a video downloads only once its slide or tile has been shown, and never before the page has loaded
  assert.match(source, /!shownOnce/);
  assert.match(source, /!\(eager \|\| pageLoaded\) \|\| !shownOnce/);
  // 19 Dec 2026: the next slide's video loads just before its turn, so it never opens on a black box
  assert.match(source, /preload=\{eager \|\| active \|\| soon \? "auto" : "none"\}/);
});

test("1 · banner uploads: short videos, small GIFs; pictures (served resized) as before", () => {
  const file = (type: string, size: number) => ({ type, size });
  assert.equal(adMediaProblem(file("video/mp4", 2.9 * 1024 * 1024)), null);
  assert.match(adMediaProblem(file("video/mp4", 3.1 * 1024 * 1024))!, /3 MB or smaller/);
  assert.match(adMediaProblem(file("video/webm", 6 * 1024 * 1024))!, /3 MB or smaller/);
  assert.equal(adMediaProblem(file("image/gif", 1.9 * 1024 * 1024)), null);
  assert.match(adMediaProblem(file("image/gif", 2.1 * 1024 * 1024))!, /about 20 times lighter/);
  assert.equal(adMediaProblem(file("image/png", 20 * 1024 * 1024)), null);
  assert.equal(adMediaWarning(file("video/mp4", 300 * 1024)), null);
  assert.match(adMediaWarning(file("video/mp4", 900 * 1024))!, /0\.9 MB/);
  assert.equal(adMediaWarning(file("image/jpeg", 9 * 1024 * 1024)), null);
});

test("1 · every storefront <img> has alt, width and height", () => {
  const files = [
    ...readdirSync(new URL("../src/components/site/", import.meta.url)).map((name) => `src/components/site/${name}`),
    "src/routes/index.tsx", "src/routes/shop.tsx", "src/routes/cart.tsx", "src/routes/categories.$slug.tsx", "src/routes/product.$id.tsx",
    "src/routes/wishlist.tsx", "src/routes/checkout.tsx", "src/routes/account.tsx", "src/routes/account.orders.$id.tsx", "src/components/brand/Logo.tsx",
  ].filter((path) => path.endsWith(".tsx"));
  const missing: string[] = [];
  for (const path of files) {
    const source = read(path);
    for (const match of source.matchAll(/<img\b[\s\S]*?\/>/g)) {
      const tag = match[0];
      if (tag.includes("{...props}")) continue;
      for (const attr of ["alt=", "width=", "height="]) {
        if (!tag.includes(attr)) missing.push(`${path}: ${attr} in ${tag.slice(0, 80).replace(/\s+/g, " ")}`);
      }
    }
  }
  assert.deepEqual(missing, []);
});

test("2 · payment methods are on every page (footer), the product page and the cart, and match the rules", () => {
  const card = read("src/components/site/PaymentMethods.tsx");
  assert.match(card, /UPI_BELOW/);
  assert.match(card, /RTGS_FROM/);
  assert.match(card, /never ask for card details or your UPI PIN/);
  assert.doesNotMatch(card, /Cashfree|Razorpay|PayU|Visa|Mastercard/i, "no gateway that is not live");
  assert.match(read("src/components/site/SiteFooter.tsx"), /<PaymentMethodsFooterLine \/>/);
  assert.match(read("src/routes/product.$id.tsx"), /<TabsContent value="pay"[^>]*>\s*<PaymentMethodsCard/);
  assert.match(read("src/routes/cart.tsx"), /<PaymentMethodsCard className="mt-5" \/>/);
});

test("3 · notify me: mobile and form rules match the database", () => {
  assert.equal(cleanMobile("+91 98765-43210"), "9876543210");
  assert.equal(cleanMobile("09876543210"), "9876543210");
  assert.equal(cleanMobile("98765 43210"), "9876543210");
  assert.equal(cleanMobile("5876543210"), null);
  assert.equal(cleanMobile("12345"), null);
  assert.equal(stockAlertProblem({ name: "A", phone: "9876543210", consent: true }), "Enter your name");
  assert.equal(stockAlertProblem({ name: "Asha", phone: "98765", consent: true }), "Enter a valid 10-digit mobile number");
  assert.match(stockAlertProblem({ name: "Asha", phone: "9876543210", consent: false })!, /Tick the box/);
  assert.equal(stockAlertProblem({ name: "Asha", phone: "9876543210", consent: true }), null);
  assert.match(stockAlertReply("requested", "M Sambar 17GM"), /We will message you on WhatsApp or SMS when M Sambar 17GM is back in stock/);
  assert.match(stockAlertReply("already_requested", "M Sambar 17GM"), /already on the list/);
  assert.equal(whatsappLink("+91 93532 95398", "Hi there"), "https://wa.me/919353295398?text=Hi%20there");
  assert.equal(whatsappLink("9876543210", "x"), "https://wa.me/919876543210?text=x");
  assert.equal(whatsappLink("123", "x"), "");
  assert.match(askOnWhatsappText("Sugar S1"), /tell me when Sugar S1 is back in stock/);
  assert.equal(backInStockText("naresh babu", "Sugar S1", "https://grainbazar.com/product/1"), "Hello naresh, Sugar S1 is back in stock at Grain Bazar. Order here: https://grainbazar.com/product/1");
});

test("3 · notify me: nothing is sent automatically; the request is saved and admins are told", () => {
  const migration = read("supabase/migrations/20261203200000_stock_alert_requests.sql");
  assert.match(migration, /INSERT INTO public\.notifications/);
  assert.match(migration, /'Notify-me request'/);
  assert.match(migration, /REVOKE ALL ON public\.stock_alert_requests FROM PUBLIC, anon, authenticated/);
  assert.doesNotMatch(migration, /net\.http|http_post|pg_net/i, "no message leaves the database");
  const client = read("src/lib/stock-alerts.ts") + read("src/components/site/NotifyMe.tsx");
  assert.doesNotMatch(client, /fetch\(|api\.whatsapp|graph\.facebook/i);
  // out-of-stock cards and the product page offer it instead of disabled buttons
  assert.match(read("src/components/site/ProductCard.tsx"), /soldOut \? \(/);
  assert.match(read("src/routes/product.$id.tsx"), /<NotifyMeButton variant="page"/);
  assert.match(read("src/lib/notification-target.ts"), /notify-me"\)\) return "\/admin\/notify-me"/);
});

test("4 · phone shop: filters in a side drawer and a bottom button, not a list above the products", () => {
  const shop = read("src/routes/shop.tsx");
  assert.doesNotMatch(shop, /Hide Filters/);
  assert.match(shop, /<SheetContent side="left"/);
  assert.match(shop, /aside className="hidden h-max[^"]*lg:block"/, "the sidebar is for wide screens only");
  assert.match(shop, /fixed left-1\/2 z-40/, "the bottom Filters button");
  assert.match(shop, /Show \{filtered\.length\}/);
});

test("4 · category page: no row of 0-item tiles; an empty category says so once, with Notify me", () => {
  const tiles = [
    { key: "a", count: 0, active: false }, { key: "b", count: 2, active: false }, { key: "c", count: 0, active: true },
  ];
  assert.equal(visibleFilterTiles(tiles, 0), null);
  assert.deepEqual(visibleFilterTiles(tiles, 2)!.map((tile) => tile.key), ["b", "c"]);
  assert.equal(itemCountLabel(1), "1 item");
  assert.equal(itemCountLabel(0), "0 items");
  assert.equal(itemCountLabel(12), "12 items");
  const page = read("src/routes/categories.$slug.tsx");
  assert.match(page, /is not on sale at your godown right now/);
  assert.match(page, /<NotifyMeButton variant="block" target=\{\{ category:/);
  assert.doesNotMatch(page, /\{tile\.count\} items/);
});

test("5 · wishlist: a calm notice with View / Undo instead of the floating droplets", () => {
  const notice = read("src/components/site/CartFloatingNotification.tsx");
  assert.doesNotMatch(notice, /water-droplet-trail|animate-cart-droplet/);
  assert.match(notice, /export function showWishlistNotice/);
  assert.match(notice, /\{ label: "View", to: "\/wishlist" \}/);
  assert.match(notice, /\{ label: "Undo", onClick: undo \}/);
  assert.match(read("src/components/site/ProductCard.tsx"), /showWishlistNotice\(!wished, product, \(\) => toggleWishlist\(product\.id\)\)/);
  assert.match(read("src/styles.css"), /@utility animate-wish-pop/);
});

test("6 · per-item price: each / per bag, and the cart badges count products, not units", () => {
  assert.equal(perUnitLabel({ unit: "", weight: "17 g" }), "each");
  assert.equal(perUnitLabel({ unit: "pcs", weight: "850 ml" }), "each");
  assert.equal(perUnitLabel({ weight: "50 kg bag" }), "per bag");
  assert.equal(perUnitLabel({ unit: "Bags", weight: "50 kg" }), "per bag");
  assert.equal(perUnitLabel({ unit: "tin", weight: "15 L" }), "per tin");
  assert.equal(perUnitLabel({ unit: "pkt" }), "per packet");
  assert.equal(perUnitLabel({ weight: "50 kg" }), "per bag", "Sugar S1: a 50 kg grain pack is a bag");
  assert.equal(perUnitLabel({ weight: "25kg" }), "per bag");
  assert.equal(perUnitLabel({ weight: "1 kg" }), "each");
  assert.equal(perUnitLabel({ unit: "pcs", weight: "5 kg" }), "each");
  assert.equal(perUnitLabel({}), "each");
  const header = read("src/components/site/SiteHeader.tsx");
  assert.match(header, /const cartLines = cartItems\.length;/);
  assert.match(header, /<HeaderCartButton cartCount=\{cartLines\}/);
  assert.match(read("src/components/site/StickyCartBar.tsx"), /\{distinct > 99 \? "99\+" : distinct\}/);
  const cart = read("src/routes/cart.tsx");
  assert.match(cart, /\{perUnitLabel\(product\)\} × \{qty\.toLocaleString\("en-IN"\)\}/);
  assert.match(read("src/components/site/ProductCard.tsx"), /\{perUnitLabel\(product\)\}/);
});

test("7 + 9 · Today's Pick and Steal Deals settings: off unless switched on, clean ids, admin order", () => {
  assert.equal(STOREFRONT_PROMOTIONS_KEY, "storefront_promotions");
  const none = parseStorefrontPromotions(null);
  assert.equal(none.todaysPick.enabled, false);
  assert.equal(none.stealDeals.enabled, false);
  assert.equal(none.todaysPick.title, "Today's Pick");
  const parsed = parseStorefrontPromotions({
    todaysPick: { enabled: true, title: "  Fresh   today ", productIds: ["b", "a", "b", 7, "", "  c "] },
    stealDeals: { enabled: "yes", productIds: Array.from({ length: 20 }, (_, i) => `p${i}`) },
  });
  assert.deepEqual(parsed.todaysPick, { enabled: true, title: "Fresh today", productIds: ["b", "a", "c"] });
  assert.equal(parsed.stealDeals.enabled, false, "only true switches on");
  assert.equal(parsed.stealDeals.productIds.length, PROMO_MAX_PRODUCTS);
  assert.deepEqual(cleanProductIds("x"), []);
  assert.equal(cleanPickTitle("   "), "Today's Pick");
  assert.equal(cleanPickTitle("x".repeat(60)).length, 40);
  const products = [{ id: "a" }, { id: "b" }, { id: "hidden" }];
  assert.deepEqual(chosenProducts(["b", "zz", "hidden", "a"], products, (p) => p.id !== "hidden").map((p) => p.id), ["b", "a"]);
  // the snapshot brings the setting with the page, and the storefront switches read it
  assert.match(read("src/lib/storefront-snapshot.functions.ts"), /storefront_promotions/);
  assert.match(read("src/routes/index.tsx"), /<TodaysPickRow \/>/);
  assert.match(read("src/routes/admin.dashboard.tsx"), /<StorefrontPromotionsCard \/>/);
  assert.match(read("src/lib/panel-nav.ts"), /\{ label: "Home & Deals", to: "\/admin\/promotions"/);
});

test("8 · GST rate per product", () => {
  assert.equal(gstRateLabel(5), "5% GST included");
  assert.equal(gstRateLabel(18), "18% GST included");
  assert.equal(gstRateLabel(2.5), "2.5% GST included");
  assert.equal(gstRateLabel(0), null);
  assert.equal(gstRateLabel(undefined), null);
  assert.match(read("src/components/site/ProductCard.tsx"), /gstRateLabel\(product\.gst\)/);
  assert.match(read("src/routes/product.$id.tsx"), /Price includes <span className="font-semibold text-navy">\{product\.gst\}% GST<\/span>/);
});

test("9 · Steal Deals: MRP struck through beside the selling price; only real savings, in stock, not already in the cart", () => {
  assert.deepEqual(stealDealOf({ mrp: 30, price: 14 }), { mrp: 30, price: 14, save: 16, off: 53 });
  assert.deepEqual(stealDealOf({ mrp: 102.94, price: 98.04 }), { mrp: 102.94, price: 98.04, save: 4.9, off: 4 });
  assert.equal(stealDealOf({ mrp: 98.04, price: 98.04 }), null);
  assert.equal(stealDealOf({ mrp: 0, price: 50 }), null);
  assert.equal(buyableUnits({ stock: 10, reserved: 3 }), 7);
  assert.equal(buyableUnits({ stock: 0, reserved: 0, incoming: 5 }), 5);
  assert.equal(buyableUnits({ stock: 2, reserved: 5 }), 0);
  const items = [
    { id: "deal", mrp: 50, price: 45, stock: 5, reserved: 0 },
    { id: "no-saving", mrp: 45, price: 45, stock: 5, reserved: 0 },
    { id: "sold-out", mrp: 50, price: 40, stock: 0, reserved: 0 },
    { id: "in-cart", mrp: 60, price: 50, stock: 5, reserved: 0 },
    { id: "other-godown", mrp: 60, price: 50, stock: 5, reserved: 0 },
  ];
  const onSale = (p: { id: string }) => p.id !== "other-godown";
  assert.deepEqual(stealDeals(items.map((p) => p.id), items, onSale, new Set(["in-cart"])).map((p) => p.id), ["deal"]);
  assert.equal(stealDealProblem(undefined), "No longer in the catalogue");
  assert.match(stealDealProblem(items[1])!, /no saving to show/);
  assert.match(stealDealProblem(items[2])!, /Out of stock/);
  assert.equal(stealDealProblem(items[0]), null);
  assert.equal(cartSavings([
    { product: { mrp: 30, price: 14 }, qty: 2, showsMrp: true },
    { product: { mrp: 50, price: 45 }, qty: 3, showsMrp: false },
    { product: { mrp: 10, price: 12 }, qty: 1, showsMrp: true },
  ]), 32);
  const strip = read("src/components/site/Promotions.tsx");
  assert.match(strip, /line-through/);
  assert.match(strip, /addToCart\(product\.id, 1\)/);
  assert.doesNotMatch(strip, /Swiggy|Instamart/i, "the idea, not their branding");
  assert.match(read("src/routes/cart.tsx"), /<StealDealsStrip place="cart" \/>/);
});
