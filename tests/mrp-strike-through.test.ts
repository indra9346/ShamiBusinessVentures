import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { showsMrpSavings, showsStruckMrp } from "../src/lib/pricing-display.ts";

// Owner, 19 Nov 2026: E Zandu ultra balm 8ML, price ₹45, MRP ₹50, "Discounted with Strikethrough" chosen in the product
// editor (preview ₹45.00 ₹50.00 10% OFF), but the shop showed only ₹45.00: the site-wide Storefront switch was off.
const zandu = { price: 45, mrp: 50, pricingDisplayMode: "strike_through" as const };
const sugar = { price: 40.5, mrp: 45, pricingDisplayMode: "mrp_only" as const };
const plain = { price: 98.04, mrp: 110 };

test("a product saved as Discounted with Strikethrough shows MRP and savings even with the site-wide switch off", () => {
  assert.equal(showsMrpSavings(zandu, false), true);
  assert.equal(showsStruckMrp(zandu, false), true);
});

test("Direct MRP Only never shows a strike-through; a product without a choice follows the switch", () => {
  assert.equal(showsMrpSavings(sugar, false), false, "keeps today's look: no MRP label either");
  assert.equal(showsStruckMrp(sugar, true), false);
  assert.equal(showsStruckMrp(plain, false), false);
  assert.equal(showsStruckMrp(plain, true), true);
  assert.equal(showsStruckMrp({ ...zandu, mrp: 45 }, false), false, "no MRP above the price: nothing to strike");
});

test("used on the product page, product cards, search and the cart", () => {
  const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
  assert.match(read("src/routes/product.$id.tsx"), /!showsMrpSavings\(product, display\.showMrpSavings\)/);
  assert.match(read("src/components/site/ProductCard.tsx"), /const savings = showsMrpSavings\(product, display\.showMrpSavings\);/);
  assert.match(read("src/components/site/SearchAutosuggest.tsx"), /showsStruckMrp\(product, display\.showMrpSavings\)/);
  assert.match(read("src/routes/cart.tsx"), /showsStruckMrp\(product, display\.showMrpSavings\)/);
  for (const p of ["src/routes/product.$id.tsx", "src/components/site/ProductCard.tsx", "src/components/site/SearchAutosuggest.tsx", "src/routes/cart.tsx"])
    assert.doesNotMatch(read(p), /display\.showMrpSavings && product\.mrp > product\.price/, `${p} must not skip the product's own choice`);
});
