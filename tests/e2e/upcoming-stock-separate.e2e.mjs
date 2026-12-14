// End-to-end checks in a real browser (Playwright) of the client's 14 Dec 2026 request on the Sugar S1 page ("7 ready to
// collect · 596 arriving by 16 Dec", "Purchase range: 1–18 units"): "Do separately upcoming stock". Ready stock and
// upcoming stock are two choices; a cart line is one of them. Static demo build with PIN matching on and stock on its way
// to the demo godown (localStorage "gb-demo-arriving"); nothing live is touched. Same set-up as the other e2e files:
//
//   VITE_STATIC_DATA_MODE=true VITE_SUPABASE_URL=http://127.0.0.1:9 VITE_SUPABASE_PUBLISHABLE_KEY=demo npm run build
//   PORT=5331 KEEP_WARM_URL=off SUPABASE_URL=http://127.0.0.1:9 SUPABASE_PUBLISHABLE_KEY=demo node .output/server/index.mjs
//   PLAYWRIGHT_PATH=<node_modules folder holding playwright-core> BASE_URL=http://localhost:5331 \
//     CHROME_PATH="C:/Program Files/Google/Chrome/Application/chrome.exe" node --test tests/e2e/upcoming-stock-separate.e2e.mjs
import { test, after, before } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const BASE = process.env.BASE_URL ?? "http://localhost:5331";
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

// Ten days from now in India: the arriving units are on their way, not late.
const inTenDays = new Date(Date.now() + 5.5 * 3600_000 + 10 * 86400_000).toISOString().slice(0, 10);
// P001 has ready stock in the demo; P004 has none. Both get units on their way.
const ARRIVING = { P001: [{ by: inTenDays, qty: 596 }], P004: [{ by: inTenDays, qty: 40 }] };

async function shopPage(viewport = { width: 1280, height: 900 }) {
  const context = await browser.newContext({ viewport, timezoneId: "Asia/Kolkata", locale: "en-IN" });
  await context.addInitScript((arriving) => {
    localStorage.setItem("gb-demo-pin-matching", "on");
    localStorage.setItem("gb-shopper-pin", "577522");
    localStorage.setItem("gb-demo-arriving", arriving);
  }, JSON.stringify(ARRIVING));
  await context.route(`${SUPABASE}/**`, (route) => route.request().method() === "OPTIONS"
    ? route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" } })
    : route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: "[]" }));
  const page = await context.newPage();
  // React #418 (server and browser HTML differ) comes from the static demo's PIN-matching switch itself: the server
  // cannot read localStorage. It shows with "gb-demo-pin-matching" alone and never without the demo switches.
  page.on("pageerror", (error) => { if (!/Minified React error #418/.test(error.message)) pageErrors.push(`${page.url()}: ${error.message}`); });
  return page;
}
const option = (scope, kind) => scope.locator(`[data-stock-option="${kind}"]`).first();
const range = (page) => page.locator("[data-purchase-range]").innerText();

test("product page: ready stock and upcoming stock are two separate choices with their own range", async () => {
  const page = await shopPage();
  await page.goto(`${BASE}/product/P001`, { waitUntil: "networkidle" });
  const choice = page.locator("[data-stock-choice]");
  await choice.waitFor();
  assert.match(await choice.innerText(), /Choose stock/i);
  const ready = option(page, "ready");
  const upcoming = option(page, "upcoming");
  const readyText = await ready.innerText();
  const readyCount = Number(/(\d+) ready now/.exec(readyText)?.[1]);
  assert.ok(readyCount > 0, readyText);
  assert.match(await upcoming.innerText(), /Upcoming stock\s+596 arriving by \d+ \w+\s+Pre-order · collect after it arrives/);
  // Ready is chosen first; its range is ready stock only (never ready + arriving together).
  assert.equal(await ready.getAttribute("aria-checked"), "true");
  assert.equal(await upcoming.getAttribute("aria-checked"), "false");
  const readyRange = await range(page);
  assert.match(readyRange, /^Purchase range: 1–\d+ units of ready stock \(maximum \d+ per order\)\.$/);
  const readyLimit = Number(/1–(\d+)/.exec(readyRange)[1]);
  assert.ok(readyLimit <= readyCount, `${readyLimit} <= ${readyCount}`);
  assert.equal(await page.locator("[data-upcoming-note]").count(), 0, "no pre-order note for ready stock");
  // Upcoming: its own range and the pay-now-collect-later note.
  await upcoming.click();
  assert.equal(await upcoming.getAttribute("aria-checked"), "true");
  assert.match(await range(page), /^Purchase range: 1–\d+ units of upcoming stock \(maximum \d+ per order\)\.$/);
  assert.match(await page.locator("[data-upcoming-note]").innerText(), /collect at the Challakere godown after the goods arrive/);
  assert.doesNotMatch(await page.locator("main").innerText(), /ready to collect · 596 arriving/, "the old mixed box is gone");
  await page.context().close();
});

test("upcoming stock in the cart is its own line, and can be changed to ready stock", async () => {
  const page = await shopPage();
  await page.goto(`${BASE}/product/P001`, { waitUntil: "networkidle" });
  await option(page, "upcoming").click();
  const qty = page.getByLabel("Product quantity");
  await qty.fill("3");
  await qty.blur();
  await page.getByRole("button", { name: "Add to Cart" }).first().click();
  await page.goto(`${BASE}/cart`, { waitUntil: "networkidle" });
  const line = page.locator("[data-upcoming-line]");
  await line.first().waitFor();
  assert.match(await line.first().innerText(), /^Upcoming stock · arriving by \d+ \w+$/);
  const toReady = page.locator('[data-switch-stock="ready"]');
  assert.equal(await toReady.innerText(), "Change to ready stock");
  await toReady.click();
  await page.locator('[data-switch-stock="upcoming"]').waitFor();
  assert.equal(await page.locator("[data-upcoming-line]").count(), 0, "now a ready-stock line: no arriving note");
  assert.equal(await page.locator('[data-switch-stock="upcoming"]').innerText(), "Change to upcoming stock");
  await page.context().close();
});

test("nothing ready: only upcoming stock can be chosen", async () => {
  const page = await shopPage();
  await page.goto(`${BASE}/product/P004`, { waitUntil: "networkidle" });
  await page.locator("[data-stock-choice]").waitFor();
  const ready = option(page, "ready");
  assert.equal(await ready.isDisabled(), true);
  assert.match(await ready.innerText(), /None ready now/);
  assert.equal(await option(page, "upcoming").getAttribute("aria-checked"), "true");
  assert.match(await range(page), /units of upcoming stock/);
  await page.context().close();
});

test("quick add on a product card: the same two choices, upcoming after a tap", async () => {
  const page = await shopPage({ width: 390, height: 844 });
  await page.goto(`${BASE}/product/P001`, { waitUntil: "networkidle" });
  // The related-products cards and the shop grid use the same picker; open it from the shop.
  await page.goto(`${BASE}/shop`, { waitUntil: "networkidle" });
  const card = page.locator('a[href="/product/P001"]').first().locator("xpath=ancestor::*[.//button[normalize-space()='Add']][1]");
  assert.match(await card.innerText(), /Upcoming: 596 by \d+ \w+/);
  await card.getByRole("button", { name: /^Add/ }).first().click();
  const picker = page.locator("[data-picker-stock]");
  await picker.waitFor();
  assert.equal(await option(picker, "ready").getAttribute("aria-checked"), "true");
  await option(picker, "upcoming").click();
  assert.equal(await option(picker, "upcoming").getAttribute("aria-checked"), "true");
  assert.match(await page.getByRole("dialog").innerText(), /units of upcoming stock/);
  await page.context().close();
});

test("Kannada: the choices and the range read in Kannada", async () => {
  const page = await shopPage();
  await page.addInitScript(() => localStorage.setItem("sbv-language", "kn"));
  await page.goto(`${BASE}/product/P001`, { waitUntil: "networkidle" });
  await page.locator("[data-stock-choice]").waitFor();
  await page.waitForFunction(() => document.querySelector("[data-stock-choice]")?.textContent?.includes("ದಾಸ್ತಾನು"), null, { timeout: 5000 });
  const text = await page.locator("[data-stock-choice]").innerText();
  assert.match(text, /ಸಿದ್ಧ ದಾಸ್ತಾನು/);
  assert.match(text, /ಬರಲಿರುವ ದಾಸ್ತಾನು/);
  assert.match(await range(page), /^ಖರೀದಿ ಮಿತಿ: ಸಿದ್ಧ ದಾಸ್ತಾನಿನ 1–\d+ ಘಟಕಗಳು/);
  await page.context().close();
});
