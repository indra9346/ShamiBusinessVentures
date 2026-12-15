// End-to-end checks in a real browser (Playwright) of the client's 15 Dec 2026 requests: low-stock alerts said aloud until
// stopped, every Orders filter in one row with a smaller search, and live stock & sales cards that turn over to show
// purchases (dashboard: all products / a category / chosen products; Orders: only the orders listed). Static demo build;
// nothing live is touched. Same set-up as the other e2e files:
//
//   VITE_STATIC_DATA_MODE=true VITE_SUPABASE_URL=http://127.0.0.1:9 VITE_SUPABASE_PUBLISHABLE_KEY=demo npm run build
//   PORT=5332 KEEP_WARM_URL=off SUPABASE_URL=http://127.0.0.1:9 SUPABASE_PUBLISHABLE_KEY=demo node .output/server/index.mjs
//   PLAYWRIGHT_PATH=<node_modules folder holding playwright-core> BASE_URL=http://localhost:5332 \
//     CHROME_PATH="C:/Program Files/Google/Chrome/Application/chrome.exe" node --test tests/e2e/low-stock-live-cards.e2e.mjs
import { test, after, before } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const BASE = process.env.BASE_URL ?? "http://localhost:5332";
const SUPABASE = "http://127.0.0.1:9";
const home = process.env.PLAYWRIGHT_PATH;
if (!home) throw new Error("Set PLAYWRIGHT_PATH to a node_modules folder holding playwright-core");
const { chromium } = await import(pathToFileURL(join(home, "playwright-core", "index.mjs")).href);

let browser;
const pageErrors = [];
before(async () => {
  browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" }) });
});
after(async () => {
  await browser?.close();
  assert.deepEqual(pageErrors, [], "no script errors on any page");
});

async function admin(path, { viewport = { width: 1536, height: 900 }, reducedMotion = "no-preference", speakMs = 5 } = {}) {
  const context = await browser.newContext({ viewport, timezoneId: "Asia/Kolkata", locale: "en-IN", reducedMotion });
  await context.route(`${SUPABASE}/**`, (route) => route.request().method() === "OPTIONS"
    ? route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" } })
    : route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: "[]" }));
  // What the voice says is recorded instead of spoken.
  await context.addInitScript((ms) => {
    window.__said = [];
    if (window.speechSynthesis) {
      window.speechSynthesis.speak = (u) => { window.__said.push(u.text); setTimeout(() => u.onend?.(new Event("end")), ms); };
    }
  }, speakMs);
  const page = await context.newPage();
  page.on("pageerror", (error) => { if (!/Minified React error #418/.test(error.message)) pageErrors.push(`${page.url()}: ${error.message}`); });
  await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded" });
  await page.evaluate(() => {
    const state = JSON.parse(localStorage.getItem("sbv-state-v2") ?? "{}");
    localStorage.setItem("sbv-state-v2", JSON.stringify({ ...state, user: { id: "A1", name: "Office Admin", email: "admin@test.local", role: "admin" } }));
    for (const key of ["gb-low-stock-said-at", "gb-low-stock-known", "gb-demo-low_stock_silenced", "gb-demo-low_stock_alerts", "gb-demo-low_stock_watch", "gb-live-cards-orders", "gb-live-cards-dashboard"]) localStorage.removeItem(key);
  });
  await page.goto(`${BASE}${path}`, { waitUntil: "networkidle" });
  return { page, context };
}

const count = async (page) => Number((await page.locator("[data-low-stock-count]").textContent().catch(() => "0")) || 0);

test("low stock: counted in the header, shown in a banner, said aloud; Stop per product is kept, Alert again brings it back", async () => {
  const { page, context } = await admin("/admin/orders");
  await page.locator("[data-low-stock-banner]").waitFor();
  const before = await count(page);
  assert.ok(before > 1, `several demo products at their level: ${before}`);
  await page.waitForFunction(() => window.__said.length > 0, null, { timeout: 8000 });
  const said = await page.evaluate(() => window.__said[0]);
  assert.match(said, /^Low stock alert for \d+ products\. .*Please restock, or stop this alert\.$/);
  // One message for many products at once; its "See all" opens the list. The list shows each product with free stock,
  // the level and booked units.
  const note = page.locator("[data-sonner-toast]", { hasText: `Low stock: ${before} products at their alert level` });
  await note.waitFor();
  await note.getByRole("button", { name: "See all" }).click();
  await note.waitFor({ state: "detached" });
  // The console opened by itself when the voice spoke; it lists each product with free stock, the level and booked units.
  const menu = page.locator("[data-low-stock-menu]");
  await menu.waitFor();
  assert.equal(await menu.locator("[data-low-stock-item]").count(), before);
  assert.match(await menu.locator("[data-low-stock-item]").first().innerText(), /\d+( \w+)? free · alert at \d+/);
  const first = menu.locator("[data-low-stock-item]").first();
  const id = await first.getAttribute("data-low-stock-item");
  await first.locator("[data-low-stock-stop]").click();
  await page.waitForFunction((n) => Number(document.querySelector("[data-low-stock-count]")?.textContent ?? 0) === n, before - 1);
  // It moves to the Stopped list.
  assert.equal(await menu.locator(`[data-low-stock-list=sounding] [data-low-stock-item="${id}"]`).count(), 0);
  await menu.locator("[data-low-stock-tab=stopped]").click();
  assert.match(await menu.locator(`[data-low-stock-item="${id}"]`).innerText(), /Stopped by Office Admin[\s\S]*Until stock is above \d+/);
  await menu.locator("[data-low-stock-tab=sounding]").click();
  // The office interval.
  await menu.locator("[data-low-stock-interval]").selectOption("30");
  await page.keyboard.press("Escape");
  await page.locator("[data-low-stock-banner]", { hasText: "every 30 min" }).waitFor();
  // Kept after a reload (the office's store; the demo keeps it in this browser).
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForFunction((n) => Number(document.querySelector("[data-low-stock-count]")?.textContent ?? 0) === n, before - 1);
  await page.locator("[data-low-stock-button]").click();
  await page.locator("[data-low-stock-tab=stopped]").click();
  await page.locator(`[data-low-stock-item="${id}"] [data-low-stock-resume]`).click();
  await page.waitForFunction((n) => Number(document.querySelector("[data-low-stock-count]")?.textContent ?? 0) === n, before);
  // Alerting again says it at once, with its own message.
  await page.locator("[data-sonner-toast]", { hasText: "Low stock:" }).first().waitFor();
  // Stop all from the banner: the banner goes, the button has no count left.
  await page.keyboard.press("Escape");
  await page.locator("[data-low-stock-banner-stop]").click();
  await page.locator("[data-low-stock-banner]").waitFor({ state: "detached" });
  assert.equal(await page.locator("[data-low-stock-count]").count(), 0);
  await context.close();
});

test("Orders: search and every filter in one row on a laptop, a smaller search; wraps on a phone without sideways scroll", async () => {
  const { page, context } = await admin("/admin/orders");
  const row = page.locator("[data-orders-filter-row]");
  await row.waitFor();
  const boxes = await row.evaluate((r) => [...r.querySelectorAll("input[type=search], button[role=combobox], [data-period-picker], [data-more-filters], [data-saved-views]")]
    .map((el) => { const b = el.getBoundingClientRect(); return { top: Math.round(b.top), width: Math.round(b.width) }; }));
  assert.equal(boxes.length, 8, "search, 4 lists, period, advanced filters, saved views");
  assert.equal(new Set(boxes.map((b) => b.top)).size, 1, `one row: ${JSON.stringify(boxes)}`);
  assert.ok(boxes[0].width <= 273, `a smaller search: ${boxes[0].width}`);
  await page.setViewportSize({ width: 375, height: 800 });
  await page.waitForTimeout(300);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "no sideways scroll on a phone");
  await context.close();
});

test("Orders: live cards above the column headings follow the filters; a card turns over to its purchases", async () => {
  const { page, context } = await admin("/admin/orders");
  const cards = page.locator("[data-live-cards=orders]");
  await cards.waitFor();
  // The low-stock console the voice opened is closed first (it sits over the bottom right of the page).
  await page.locator("[data-low-stock-close]").click({ timeout: 8000 }).catch(() => {});
  await page.locator("[data-low-stock-console]").waitFor({ state: "detached" });
  // Just above the table's headings.
  assert.equal(await page.evaluate(() => {
    const c = document.querySelector("[data-live-cards=orders]");
    const head = document.querySelector("#all-orders table thead") ?? document.querySelector("table thead");
    return !!c && !!head && (c.compareDocumentPosition(head) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
  }), true);
  const listed = Number((await page.locator("[data-orders-count]").innerText()).match(/^(\d+)/)[1]);
  assert.match(await cards.innerText(), new RegExp(`${listed} orders as filtered`));
  // One order searched: the cards cover that order only.
  const firstId = (await page.locator("table tbody tr").first().locator("a").first().innerText()).trim();
  await page.getByRole("searchbox", { name: "Search orders" }).fill(firstId);
  await page.locator("[data-live-cards=orders]", { hasText: "1 order as filtered" }).waitFor();
  const productCards = await cards.locator("[data-live-card]:not([data-live-card=all])").count();
  assert.ok(productCards >= 1, "the order's products");
  assert.match(await cards.locator("[data-live-card=all] [data-live-sales]").innerText(), / · 1 order$/);
  // Turn a product card over and back.
  const card = cards.locator("[data-live-card]:not([data-live-card=all])").first();
  await card.locator("[data-live-flip]").click();
  await page.waitForTimeout(800);
  assert.equal(await card.locator("[data-flipped]").getAttribute("data-flipped"), "true");
  assert.match(await card.locator("[data-live-face=back]").innerText(), /Purchases · All dates/i);
  await card.locator("[data-live-flip-back]").click();
  assert.equal(await card.locator("[data-flipped]").getAttribute("data-flipped"), "false");
  // Hide the cards; the choice is kept.
  await cards.locator("[data-live-toggle]").click();
  assert.equal(await cards.locator("[data-live-grid]").count(), 0);
  await page.reload({ waitUntil: "networkidle" });
  await page.locator("[data-live-cards=orders]").waitFor();
  assert.equal(await page.locator("[data-live-cards=orders] [data-live-grid]").count(), 0, "still hidden");
  await page.locator("[data-live-cards=orders] [data-live-toggle]").click();
  await page.locator("[data-live-cards=orders] [data-live-grid]").waitFor();
  await context.close();
});

test("dashboard: all products, a category, chosen products; purchases on the back (all turned at once too); works with reduced motion", async () => {
  const { page, context } = await admin("/admin/dashboard", { reducedMotion: "reduce" });
  const cards = page.locator("[data-live-cards=dashboard]");
  await cards.waitFor();
  assert.match(await cards.locator("[data-live-card=all]").innerText(), /All products/);
  await page.locator("[data-live-cards=dashboard] [data-live-pos-status]", { hasText: "Purchase orders read" }).waitFor();
  // A category.
  const category = cards.locator("[data-live-scope-category]");
  const options = await category.locator("option").allInnerTexts();
  const pick = options.find((o) => o !== "Category…");
  await category.selectOption(pick);
  assert.match(await cards.locator("[data-live-card=all]").innerText(), new RegExp(pick));
  // Two chosen products.
  await cards.locator("[data-live-scope-products]").click();
  const boxes = page.locator("[data-live-choose] input[type=checkbox]");
  await boxes.nth(0).check();
  await boxes.nth(1).check();
  await page.keyboard.press("Escape");
  await page.waitForTimeout(200);
  assert.equal(await cards.locator("[data-live-card]:not([data-live-card=all])").count(), 2);
  assert.match(await cards.locator("[data-live-scope-products]").innerText(), /2 chosen/);
  // All of them turned over to purchases, and back.
  await cards.locator("[data-live-scope-all]").click();
  await cards.locator("[data-live-flip-all]").click();
  const flipped = await cards.locator("[data-flipped]").evaluateAll((els) => els.map((e) => e.getAttribute("data-flipped")));
  assert.ok(flipped.length > 1 && flipped.every((f) => f === "true"), "every card shows purchases");
  assert.match(await cards.locator("[data-live-card=all] [data-live-face=back]").innerText(), /Purchase orders\s*\d+/);
  // Tapping the card itself turns it back.
  await cards.locator("[data-live-card=all] [data-live-face=back] [data-live-pos]").click();
  assert.equal(await cards.locator("[data-live-card=all] [data-flipped]").getAttribute("data-flipped"), "false");
  await page.setViewportSize({ width: 375, height: 800 });
  await page.waitForTimeout(300);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "no sideways scroll on a phone");
  await context.close();
});
