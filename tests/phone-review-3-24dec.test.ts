import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// The client's third phone review (24 Dec 2026): five points from Bharath's screenshots.
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("the bottom Filters button leaves when the product list ends, so it never covers the footer", () => {
  const shop = read("src/routes/shop.tsx");
  assert.match(shop, /showFiltersPill = toolbarGone && !listOver/);
  assert.ok(shop.indexOf("ref={listEndRef}") < shop.indexOf("<SupplyDeskStrip />"), "the end of the list is before the supply desk box");
});

test("phones have no cart bar: the top bar and the bottom menu already show the cart", () => {
  const bar = read("src/components/site/StickyCartBar.tsx");
  assert.equal(bar.match(/max-sm:hidden/g)?.length, 2, "the bar and the room kept for it");
});

test("Related Products shows only when there is another product", () => {
  assert.match(read("src/routes/product.$id.tsx"), /\{related\.length > 0 && \(\s*<div className="bg-ivory">/);
});

test("the customer's account has the shop's green top bar; the office and vendor bars stay light", () => {
  const green = /bg-navy\/95 backdrop-blur-md/;
  assert.match(read("src/components/site/SiteHeader.tsx"), green);
  assert.match(read("src/components/panel/PanelLayout.tsx"), /tone === "customer" \? "border-white\/10 bg-navy\/95 backdrop-blur-md" : "border-border bg-card\/90 backdrop-blur"/);
});
