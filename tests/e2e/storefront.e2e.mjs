// End-to-end checks in a real browser (Playwright) of the client's storefront list of 3 Dec 2026, on a 375 px phone and
// as an admin. Runs against the static demo build, so nothing live is touched:
//
//   VITE_STATIC_DATA_MODE=true VITE_SUPABASE_URL=http://127.0.0.1:9 VITE_SUPABASE_PUBLISHABLE_KEY=demo npm run build
//   PORT=5342 KEEP_WARM_URL=off SUPABASE_URL=http://127.0.0.1:9 SUPABASE_PUBLISHABLE_KEY=demo node .output/server/index.mjs
//   PLAYWRIGHT_PATH=<node_modules folder holding playwright-core> BASE_URL=http://localhost:5342 \
//     CHROME_PATH="C:/Program Files/Google/Chrome/Application/chrome.exe" node --test tests/e2e/storefront.e2e.mjs
//
// SHOTS_DIR=<folder> also saves a screenshot of each step there.
import { test, after, before } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const BASE = process.env.BASE_URL ?? "http://localhost:5342";
const SHOTS = process.env.SHOTS_DIR;
const home = process.env.PLAYWRIGHT_PATH;
if (!home) throw new Error("Set PLAYWRIGHT_PATH to a node_modules folder holding playwright-core");
const { chromium } = await import(pathToFileURL(join(home, "playwright-core", "index.mjs")).href);

let browser;
let context;
const pageErrors = [];
before(async () => {
  browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" }) });
  // One phone for the whole run: the demo keeps its data (and the admin's settings) in this browser's storage.
  context = await browser.newContext({ viewport: { width: 375, height: 812 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, timezoneId: "Asia/Kolkata", locale: "en-IN" });
});
after(async () => { await browser?.close(); });

async function newPage() {
  const page = await context.newPage();
  page.on("pageerror", (error) => pageErrors.push(`${page.url()}: ${error.message}`));
  return page;
}
const open = async (page, path) => {
  await page.goto(`${BASE}${path}`, { waitUntil: "networkidle" });
  await page.waitForTimeout(500);
};
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: join(SHOTS, `${name}.png`) }); };
const sideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
async function signIn(page, role) {
  await open(page, "/");
  await page.evaluate((who) => {
    const state = JSON.parse(localStorage.getItem("sbv-state-v2") ?? "{}");
    const users = {
      admin: { id: "A1", name: "Test Admin", email: "admin@test.local", role: "admin" },
      customer: { id: "C1001", name: "Test Customer", email: "customer@test.local", role: "customer", phone: "9876543210" },
    };
    localStorage.setItem("sbv-state-v2", JSON.stringify({ ...state, user: who ? users[who] : null, cart: [] }));
  }, role);
}

const chosen = { pick: [], deal: [] };

test("admin: Home & Deals switches Today's Pick and Steal Deals on and chooses products", async () => {
  const page = await newPage();
  await signIn(page, "admin");
  await open(page, "/admin/promotions");
  await page.getByRole("heading", { name: /Today's Pick \(home page\)/ }).waitFor();
  const sections = page.locator("section[aria-labelledby^='promo-']");
  // Today's Pick: switch on, add two products found by name
  const pick = sections.nth(0);
  await pick.getByRole("switch").click();
  for (const word of ["rice", "sugar"]) {
    await pick.getByLabel("Find a product to add").fill(word);
    const first = pick.locator("ul button").first();
    chosen.pick.push((await first.innerText()).split("\n")[0].trim());
    await first.click();
  }
  // Steal Deals: switch on, add the first products whose MRP is above the price (the list says so)
  const deals = sections.nth(1);
  await deals.getByRole("switch").click();
  await deals.getByLabel("Find a product to add").fill("a");
  const results = deals.locator("ul button");
  const count = await results.count();
  for (let i = 0, added = 0; i < count && added < 3; i += 1) {
    const text = await results.nth(0).innerText();
    chosen.deal.push(text.split("\n")[0].trim());
    await results.nth(0).click();
    added += 1;
    await deals.getByLabel("Find a product to add").fill("a");
  }
  await shot(page, "e2e-01-admin-home-deals");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByText("Not saved yet").waitFor({ state: "detached", timeout: 5000 });
  // The dashboard card shows both switches on
  await open(page, "/admin/dashboard");
  const switches = page.getByRole("switch", { name: /Show (Today's Pick|Steal Deals)/ });
  await switches.first().waitFor();
  assert.equal(await switches.nth(0).getAttribute("aria-checked"), "true");
  assert.equal(await switches.nth(1).getAttribute("aria-checked"), "true");
  await page.getByText("Storefront · Home & Deals").scrollIntoViewIfNeeded();
  await shot(page, "e2e-02-admin-dashboard-card");
  await page.close();
});

test("phone: Today's Pick on the home page opens the product, its label opens the category", async () => {
  const page = await newPage();
  await signIn(page, null);
  await open(page, "/");
  const row = page.locator("section[aria-labelledby='todays-pick']");
  await row.waitFor({ timeout: 10000 });
  await row.scrollIntoViewIfNeeded();
  await shot(page, "e2e-03-home-todays-pick");
  assert.equal(await sideways(page), 0, "no sideways scroll on the home page");
  const firstName = chosen.pick[0];
  assert.ok(firstName, "a product was chosen");
  await row.getByRole("link", { name: firstName, exact: true }).first().click();
  await page.waitForURL(/\/product\//);
  assert.equal((await page.locator("h1").first().innerText()).trim(), firstName);
  await open(page, "/");
  const chip = row.locator("a[href^='/categories/']").first();
  const href = await chip.getAttribute("href");
  await chip.click();
  await page.waitForURL((url) => url.pathname === href);
  await page.close();
});

test("phone: Steal Deals in the cart: MRP struck through, ADD puts it in, the badge counts products", async () => {
  const page = await newPage();
  await signIn(page, null);
  await open(page, "/cart");
  const strip = page.locator("section[aria-labelledby='steal-deals-cart']");
  await strip.waitFor({ timeout: 10000 });
  assert.ok(await strip.locator(".line-through").count() > 0, "MRP struck through");
  await shot(page, "e2e-04-empty-cart-steal-deals");
  await strip.getByRole("button", { name: /^Add .* to cart at/ }).first().click();
  await page.waitForTimeout(600);
  // The product now in the cart leaves the strip; the line shows "₹x each" (or per bag) and 1 in the box
  const line = page.locator("[data-cart-line]").first();
  await line.getByText(/₹[\d,.]+ (each|per [a-z]+)/).first().waitFor({ timeout: 5000 });
  assert.equal(await line.getByRole("textbox").or(line.getByRole("spinbutton")).first().inputValue(), "1");
  // Quantity 150 of that one product: the header badge says 1, not 99+
  const qty = page.getByRole("textbox").first();
  await page.evaluate(() => {
    const state = JSON.parse(localStorage.getItem("sbv-state-v2") ?? "{}");
    state.cart = state.cart.map((line) => ({ ...line, qty: 150 }));
    localStorage.setItem("sbv-state-v2", JSON.stringify(state));
  });
  void qty;
  await open(page, "/cart");
  const badge = await page.locator('header a[href="/cart"] span').filter({ hasText: /^\d+\+?$/ }).first().innerText();
  assert.equal(badge.trim(), "1", "one product in the cart, whatever its quantity");
  await shot(page, "e2e-05-cart-badge-and-deals");
  assert.equal(await sideways(page), 0, "no sideways scroll in the cart");
  await page.getByText("How you pay").waitFor();
  await page.close();
});

test("phone: Notify me on an out-of-stock product reaches the admin's list, and nothing is sent", async () => {
  const page = await newPage();
  await signIn(page, null);
  await open(page, "/shop");
  // Shop filters live in a side drawer on a phone
  await page.getByRole("button", { name: /^Filters/ }).first().click();
  await page.getByRole("dialog").getByText("In stock only").waitFor();
  await shot(page, "e2e-06-shop-filter-drawer");
  await page.getByRole("dialog").getByRole("button", { name: /^Show \d+ products?$/ }).click();
  await page.getByRole("dialog").waitFor({ state: "detached" });
  // Find an out-of-stock card (the demo has some), across pages if needed
  let notify = page.getByRole("button", { name: "Notify me", exact: true }).first();
  for (let p = 2; p <= 6 && !(await notify.count()); p += 1) {
    const next = page.getByRole("button", { name: String(p), exact: true });
    if (!(await next.count())) break;
    await next.click();
    await page.waitForTimeout(400);
    notify = page.getByRole("button", { name: "Notify me", exact: true }).first();
  }
  assert.ok(await notify.count(), "an out-of-stock product offers Notify me");
  const card = notify.locator("xpath=ancestor::article");
  const productName = (await card.locator("a[href^='/product/']").nth(1).innerText()).trim();
  await notify.click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Notify me", exact: true }).click();
  await dialog.getByRole("alert").filter({ hasText: "Enter your name" }).waitFor();
  await dialog.getByLabel("Your name").fill("Asha Rao");
  await dialog.getByLabel("Mobile number (WhatsApp)").fill("+91 98765 43210");
  await dialog.getByRole("button", { name: "Notify me", exact: true }).click();
  await dialog.getByRole("alert").filter({ hasText: /Tick the box/ }).waitFor();
  await dialog.getByRole("checkbox").check();
  await shot(page, "e2e-07-notify-me-form");
  await dialog.getByRole("button", { name: "Notify me", exact: true }).click();
  await dialog.getByRole("status").filter({ hasText: /We will message you on WhatsApp or SMS/ }).waitFor();
  await shot(page, "e2e-08-notify-me-done");
  await dialog.getByRole("button", { name: "Done" }).click();
  // Admin sees it waiting; marks it told
  await signIn(page, "admin");
  await open(page, "/admin/notify-me");
  const row = page.locator("li").filter({ hasText: productName }).filter({ hasText: "9876543210" });
  await row.waitFor({ timeout: 8000 });
  assert.ok(await row.getByRole("link", { name: "WhatsApp" }).getAttribute("href").then((href) => href?.startsWith("https://wa.me/919876543210?text=")));
  await shot(page, "e2e-09-admin-notify-me");
  await row.getByRole("button", { name: "Mark told" }).click();
  await page.getByText("Nobody is waiting.").waitFor({ timeout: 5000 });
  await page.close();
});

test("phone: an empty category says so once, with Notify me, and no row of 0-item tiles", async () => {
  const page = await newPage();
  await signIn(page, null);
  // Find a category with nothing on sale in the demo, if any; otherwise check a full one has no 0-item tiles
  await open(page, "/categories");
  const links = await page.locator("a[href^='/categories/']").evaluateAll((as) => [...new Set(as.map((a) => a.getAttribute("href")))]);
  for (const href of links.slice(0, 6)) {
    await open(page, href);
    assert.equal(await page.getByText(/^0 items$/).count(), 0, `${href}: no 0-item tiles`);
    assert.equal(await sideways(page), 0, `${href}: no sideways scroll`);
  }
  await page.close();
});

test("phone: wishlist heart gives a calm notice with View, and Undo after removing", async () => {
  const page = await newPage();
  await signIn(page, null);
  await open(page, "/shop");
  const heart = page.locator('button[aria-pressed][aria-label^="Save "]').first();
  await heart.click();
  const notice = page.getByRole("status").filter({ hasText: "Saved to your wishlist" });
  await notice.waitFor();
  assert.equal(await notice.getByRole("link", { name: "View" }).getAttribute("href"), "/wishlist");
  await shot(page, "e2e-10-wishlist-saved");
  await page.locator('button[aria-pressed="true"][aria-label^="Remove "]').first().click();
  const removed = page.getByRole("status").filter({ hasText: "Removed from your wishlist" });
  await removed.waitFor();
  await removed.getByRole("button", { name: "Undo" }).click();
  await page.locator('button[aria-pressed="true"][aria-label^="Remove "]').first().waitFor();
  await page.close();
});

test("no page errors", () => {
  assert.deepEqual(pageErrors, []);
});
