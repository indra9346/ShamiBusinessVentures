// End-to-end checks in a real browser (Playwright) of the low-stock console (client, 15 Dec 2026: "when that voice
// assistant alerting on low-stock this UI need like something attractive and interactive accurately … admin can click
// stop low-stock alerts only on that respective product"). Static demo build; nothing live is touched. Same set-up as
// the other e2e files:
//
//   VITE_STATIC_DATA_MODE=true VITE_SUPABASE_URL=http://127.0.0.1:9 VITE_SUPABASE_PUBLISHABLE_KEY=demo npm run build
//   PORT=5332 KEEP_WARM_URL=off SUPABASE_URL=http://127.0.0.1:9 SUPABASE_PUBLISHABLE_KEY=demo node .output/server/index.mjs
//   PLAYWRIGHT_PATH=<node_modules folder holding playwright-core> BASE_URL=http://localhost:5332 \
//     CHROME_PATH="C:/Program Files/Google/Chrome/Application/chrome.exe" node --test tests/e2e/low-stock-console.e2e.mjs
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

/** An admin page with the voice recorded (each sentence "spoken" for `speakMs`) and every low-stock store cleared. */
async function admin(path, { viewport = { width: 1536, height: 900 }, speakMs = 5 } = {}) {
  const context = await browser.newContext({ viewport, timezoneId: "Asia/Kolkata", locale: "en-IN" });
  await context.route(`${SUPABASE}/**`, (route) => route.request().method() === "OPTIONS"
    ? route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" } })
    : route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: "[]" }));
  await context.addInitScript((ms) => {
    window.__said = [];
    if (window.speechSynthesis) {
      window.speechSynthesis.speak = (u) => { window.__said.push(u.text); setTimeout(() => u.onend?.(new Event("end")), ms); };
      window.speechSynthesis.cancel = () => { window.__cancelled = (window.__cancelled ?? 0) + 1; };
    }
  }, speakMs);
  const page = await context.newPage();
  page.on("pageerror", (error) => { if (!/Minified React error #418/.test(error.message)) pageErrors.push(`${page.url()}: ${error.message}`); });
  await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded" });
  await page.evaluate(() => {
    const state = JSON.parse(localStorage.getItem("sbv-state-v2") ?? "{}");
    localStorage.setItem("sbv-state-v2", JSON.stringify({ ...state, user: { id: "A1", name: "Office Admin", email: "admin@test.local", role: "admin" } }));
    for (const key of ["gb-low-stock-said-at", "gb-low-stock-known", "gb-demo-low_stock_silenced", "gb-demo-low_stock_alerts", "gb-demo-low_stock_watch"]) localStorage.removeItem(key);
  });
  await page.goto(`${BASE}${path}`, { waitUntil: "networkidle" });
  return { page, context };
}

const count = async (page) => Number((await page.locator("[data-low-stock-count]").textContent().catch(() => "0")) || 0);
const waitCount = (page, n) => page.waitForFunction((want) => Number(document.querySelector("[data-low-stock-count]")?.textContent ?? 0) === want, n);
const lastSaid = (page) => page.evaluate(() => window.__said.at(-1) ?? "");

test("a small card comes with the voice (sound bars, each sounding product with picture, gauge, how long low); See all opens the full console", async () => {
  const { page, context } = await admin("/admin/dashboard", { speakMs: 2500 });
  const button = page.locator("[data-low-stock-button]");
  const console_ = page.locator("[data-low-stock-console]");
  await console_.waitFor();
  // The voice's card is the small one: no tabs or godown chips, so it covers little of the page.
  assert.equal(await console_.getAttribute("data-low-stock-mode"), "compact");
  assert.equal(await console_.locator("[data-low-stock-tab]").count(), 0);
  assert.equal(await console_.locator("[data-low-stock-godowns]").count(), 0);
  const small = await console_.boundingBox();
  assert.ok(small && small.height <= 23 * 16 + 1 && small.width <= 23 * 16 + 1, `small: ${JSON.stringify(small)}`);
  // While speaking: the header button shows sound bars, the console says "Speaking now".
  await page.locator('[data-low-stock-button][data-low-stock-speaking="true"]').waitFor();
  assert.equal(await console_.locator('[data-low-stock-voice-state="speaking"]').count(), 1);
  assert.match(await console_.locator("header").innerText(), /Speaking now/);
  await page.locator("[data-low-stock-button]:not([data-low-stock-speaking])").waitFor({ timeout: 8000 });
  assert.match(await console_.locator("header").innerText(), /Said every 15 min until stopped/);
  const n = await count(page);
  assert.ok(n > 2, `several demo products low: ${n}`);
  assert.equal(await console_.locator("[data-low-stock-list=sounding] [data-low-stock-item]").count(), n);
  assert.equal((await console_.locator("[data-low-stock-expand]").innerText()).trim(), `See all ${n} low products`);
  await console_.locator("[data-low-stock-expand]").click();
  await page.locator('[data-low-stock-console][data-low-stock-mode="full"]').waitFor();
  assert.equal(await console_.locator("[data-low-stock-tab=sounding] [data-low-stock-tab-count]").innerText(), String(n));
  const cards = console_.locator("[data-low-stock-list=sounding] [data-low-stock-item]");
  assert.equal(await cards.count(), n);
  const card = cards.first();
  assert.equal(await card.locator("img, svg").first().count(), 1, "a picture (or a stand-in)");
  assert.equal(await card.locator("[data-low-stock-gauge] [role=meter]").count(), 1);
  assert.match(await card.locator("[data-low-stock-gauge]").innerText(), /\d+( \w+)? free · alert at \d+/);
  assert.match(await card.locator("[data-low-stock-since]").innerText(), /^(Low|Out) for under a minute$/);
  // The time comes from when the product went low (the database's record; the demo keeps it in this browser).
  const id = await card.getAttribute("data-low-stock-item");
  await page.evaluate((pid) => {
    const watch = JSON.parse(localStorage.getItem("gb-demo-low_stock_watch") ?? "{}");
    const since = new Date(Date.now() - 135 * 60_000).toISOString();
    watch[pid] = { lowSince: since, outSince: watch[pid]?.outSince ? since : null };
    localStorage.setItem("gb-demo-low_stock_watch", JSON.stringify(watch));
  }, id);
  await page.reload({ waitUntil: "networkidle" });
  await button.click();
  assert.match(await page.locator(`[data-low-stock-item="${id}"] [data-low-stock-since]`).innerText(), /^(Low|Out) for 2 h 15 min$/);
  // Close with the X, open again from the button.
  await page.locator("[data-low-stock-close]").click();
  await console_.waitFor({ state: "detached" });
  await button.click();
  await console_.waitFor();
  await context.close();
});

test("stop one product: for 1 hour or until 9 AM tomorrow; only it leaves the spoken list; Alert again brings it back", async () => {
  const { page, context } = await admin("/admin/orders");
  const console_ = page.locator("[data-low-stock-console]");
  await console_.waitFor();
  const n = await count(page);
  const cards = console_.locator("[data-low-stock-list=sounding] [data-low-stock-item]");
  // Stopping straight from the voice's small card.
  const first = cards.first();
  const firstId = await first.getAttribute("data-low-stock-item");
  const firstName = (await first.locator("[data-low-stock-open]").innerText()).trim();
  // The arrow opens the three choices; the plain Stop is "until stock is above the level".
  await first.locator("[data-low-stock-stop-more]").click();
  const choices = first.locator("[data-low-stock-stop-mode]");
  assert.deepEqual(await choices.allInnerTexts(), ["Until stock is above the level", "For 1 hour", "Until 9 AM tomorrow"]);
  await first.locator('[data-low-stock-stop-mode="hour"]').click();
  await waitCount(page, n - 1);
  // Only that product leaves what is said.
  await console_.locator("[data-low-stock-say]").click();
  await page.waitForFunction(() => window.__said.length > 1);
  const said = await lastSaid(page);
  assert.ok(!said.includes(firstName), `not said: ${firstName}`);
  assert.match(said, /^Low stock alert/);
  // A second product until tomorrow morning, from the full console.
  await console_.locator("[data-low-stock-expand]").click();
  const second = cards.first();
  const secondId = await second.getAttribute("data-low-stock-item");
  await second.locator("[data-low-stock-stop-more]").click();
  await second.locator('[data-low-stock-stop-mode="tomorrow"]').click();
  await waitCount(page, n - 2);
  await console_.locator("[data-low-stock-tab=stopped]").click();
  assert.equal(await console_.locator("[data-low-stock-tab=stopped] [data-low-stock-tab-count]").innerText(), "2");
  assert.match(await console_.locator(`[data-low-stock-item="${firstId}"] [data-low-stock-stop-ends]`).innerText(), /^Until \d{1,2}:\d{2} (am|pm)$/);
  assert.equal(await console_.locator(`[data-low-stock-item="${secondId}"] [data-low-stock-stop-ends]`).innerText(), "Until 9:00 am tomorrow");
  assert.match(await console_.locator(`[data-low-stock-item="${firstId}"]`).innerText(), /Stopped by Office Admin/);
  // The same for every admin: the office's store (the demo keeps it in this browser) holds both, with their end times.
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("gb-demo-low_stock_silenced") ?? "{}"));
  assert.equal(saved[firstId].mode, "hour");
  assert.equal(saved[secondId].mode, "tomorrow");
  assert.ok(Date.parse(saved[firstId].until) - Date.parse(saved[firstId].at) === 3_600_000, "one hour");
  // When the hour is over the product sounds again by itself.
  await page.evaluate((pid) => {
    const store = JSON.parse(localStorage.getItem("gb-demo-low_stock_silenced") ?? "{}");
    store[pid].until = new Date(Date.now() - 1000).toISOString();
    localStorage.setItem("gb-demo-low_stock_silenced", JSON.stringify(store));
  }, firstId);
  await page.reload({ waitUntil: "networkidle" });
  await waitCount(page, n - 1);
  await page.waitForFunction((pid) => !(pid in JSON.parse(localStorage.getItem("gb-demo-low_stock_silenced") ?? "{}")), firstId);
  // It is new again, so the small card came with the voice; Alert again from the full console's Stopped list.
  await console_.waitFor();
  await console_.locator("[data-low-stock-expand]").click();
  await page.locator("[data-low-stock-tab=stopped]").click();
  await page.locator(`[data-low-stock-item="${secondId}"] [data-low-stock-resume]`).click();
  await waitCount(page, n);
  await context.close();
});

test("stopping while the voice speaks quiets it; Stop all with a choice; a product name opens it in Inventory", async () => {
  const { page, context } = await admin("/admin/orders", { speakMs: 4000 });
  const console_ = page.locator("[data-low-stock-console]");
  await page.locator('[data-low-stock-button][data-low-stock-speaking="true"]').waitFor();
  await console_.locator("[data-low-stock-list=sounding] [data-low-stock-item] [data-low-stock-stop]").first().click();
  assert.ok(await page.evaluate(() => (window.__cancelled ?? 0) > 0), "the voice stopped at once");
  // Stop all until 9 AM tomorrow.
  await console_.locator("[data-low-stock-stop-all-more]").click();
  await console_.locator('[data-low-stock-stop-choices] [data-low-stock-stop-mode="tomorrow"]').click();
  await page.waitForFunction(() => !document.querySelector("[data-low-stock-count]"));
  await page.locator("[data-low-stock-banner]").waitFor({ state: "detached" });
  // Nothing sounds any more, so the small card grew into the full console, on its Stopped list.
  await page.locator('[data-low-stock-console][data-low-stock-mode="full"]').waitFor();
  const stopped = console_.locator("[data-low-stock-list=stopped] [data-low-stock-item]");
  await stopped.first().waitFor();
  assert.equal(await stopped.locator("[data-low-stock-stop-ends]", { hasText: "Until 9:00 am tomorrow" }).count(), (await stopped.count()) - 1);
  // A product's name opens Inventory on that product.
  const name = (await stopped.first().locator("[data-low-stock-open]").innerText()).trim();
  await stopped.first().locator("[data-low-stock-open]").click();
  await page.waitForURL(/\/admin\/inventory\?q=/);
  await console_.waitFor({ state: "detached" });
  assert.equal(new URL(page.url()).searchParams.get("q"), name);
  await page.waitForFunction((want) => [...document.querySelectorAll("input")].some((input) => input.value === want), name);
  await page.getByText(name, { exact: true }).first().waitFor();
  await context.close();
});

test("on a phone the voice leaves the page clear; the button opens the console full width, no sideways scroll, choices wrap", async () => {
  const { page, context } = await admin("/admin/orders", { viewport: { width: 375, height: 800 } });
  const console_ = page.locator("[data-low-stock-console]");
  await page.waitForFunction(() => window.__said.length > 0, null, { timeout: 8000 });
  await page.locator("[data-low-stock-banner]").waitFor();
  assert.equal(await console_.count(), 0, "not opened over the page by the voice");
  await page.locator("[data-low-stock-button]").click();
  await console_.waitFor();
  const box = await console_.boundingBox();
  assert.ok(box && box.x >= 0 && box.x + box.width <= 375 && box.width >= 340, `fits: ${JSON.stringify(box)}`);
  assert.ok(box.y + box.height <= 800, "inside the screen");
  const first = console_.locator("[data-low-stock-list=sounding] [data-low-stock-item]").first();
  await first.locator("[data-low-stock-stop-more]").click();
  for (const choice of await first.locator("[data-low-stock-stop-mode]").all()) {
    const b = await choice.boundingBox();
    assert.ok(b && b.x >= 0 && b.x + b.width <= 375, "each choice on screen");
  }
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, "no sideways scroll");
  await context.close();
});

test("left alone, the console the voice opened steps aside 20 seconds after it ends; the banner and count stay", async () => {
  const { page, context } = await admin("/admin/orders");
  const console_ = page.locator("[data-low-stock-console]");
  await console_.waitFor();
  const n = await count(page);
  await console_.waitFor({ state: "detached", timeout: 30_000 });
  assert.equal(await count(page), n, "still counted");
  await page.locator("[data-low-stock-banner]").waitFor();
  // Opened by the admin, it stays, even while they click around the page.
  await page.locator("[data-low-stock-button]").click();
  await page.locator("h1, h2").first().click();
  await page.waitForTimeout(22_000);
  assert.equal(await console_.count(), 1);
  await context.close();
});

test("opened by the voice, the console steps aside as soon as the admin clicks elsewhere on the page", async () => {
  const { page, context } = await admin("/admin/orders");
  const console_ = page.locator("[data-low-stock-console]");
  await console_.waitFor();
  await page.locator("[data-orders-filter-row] input[type=search]").click();
  await console_.waitFor({ state: "detached" });
  await page.locator("[data-low-stock-banner]").waitFor();
  await context.close();
});
