// Ordering without login (7 Dec 2026), in a real browser (Playwright) against the static demo build, so nothing live is
// touched. Build and serve the demo as in tests/e2e/reports.e2e.mjs, then:
//
//   PLAYWRIGHT_PATH=<node_modules folder holding playwright-core> BASE_URL=http://localhost:5331 \
//     CHROME_PATH="C:/Program Files/Google/Chrome/Application/chrome.exe" node --test tests/e2e/guest-checkout.e2e.mjs
import { test, after, before } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const BASE = process.env.BASE_URL ?? "http://localhost:5331";
const home = process.env.PLAYWRIGHT_PATH;
if (!home) throw new Error("Set PLAYWRIGHT_PATH to a node_modules folder holding playwright-core");
const { chromium } = await import(pathToFileURL(join(home, "playwright-core", "index.mjs")).href);

let browser;
const pageErrors = [];
before(async () => {
  browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" }) });
});
after(async () => { await browser?.close(); });

async function freshPage(viewport) {
  const context = await browser.newContext({ viewport, timezoneId: "Asia/Kolkata", locale: "en-IN" });
  const page = await context.newPage();
  page.on("pageerror", (error) => pageErrors.push(`${page.url()}: ${error.message}`));
  return { page, context };
}
const open = async (page, path) => {
  await page.goto(`${BASE}${path}`, { waitUntil: "networkidle" });
  await page.waitForTimeout(400);
};

/** From the shop to a product's Buy now, signed out (as a customer who scanned a product's QR). */
async function scanAndBuy(page) {
  await open(page, "/shop");
  const productLink = page.locator('a[href^="/product/"]').first();
  await productLink.waitFor({ timeout: 8000 });
  await open(page, await productLink.getAttribute("href"));
  const buy = page.getByRole("link", { name: /buy now/i }).first();
  await buy.waitFor({ timeout: 8000 });
  await buy.click();
  await page.waitForURL(/\/checkout/, { timeout: 8000 });
}

test("signed out at checkout: order without login, or log in for a GST bill (no jump to the login page)", async () => {
  const { page, context } = await freshPage({ width: 1366, height: 900 });
  await scanAndBuy(page);
  const guest = page.getByRole("form", { name: "Order without login" });
  await guest.waitFor({ timeout: 8000 });
  assert.match(page.url(), /\/checkout/, "stays on checkout");
  await page.getByRole("region", { name: "Log in" }).or(page.getByLabel("Log in")).first().waitFor();
  assert.equal(await page.getByRole("link", { name: "Log in" }).first().getAttribute("href"), "/login?next=%2Fcheckout" + (page.url().includes("productId") ? `&productId=${new URL(page.url()).searchParams.get("productId")}` : ""));

  // A wrong mobile is refused on the page, in plain words.
  await guest.getByLabel("Your name *").fill("Ravi Kumar");
  await guest.getByLabel("Mobile number *").fill("12345");
  await guest.getByRole("button", { name: "Continue without login" }).click();
  await guest.getByRole("alert").filter({ hasText: "Enter a 10-digit mobile number" }).waitFor();

  // Then the checkout carries on with their name and mobile, and a GST bill asks for a login.
  await guest.getByLabel("Mobile number *").fill("+91 98765 43210");
  await guest.getByRole("button", { name: "Continue without login" }).click();
  await page.getByText("Log in for a GST bill").waitFor({ timeout: 8000 });
  assert.equal(await page.getByText("I need a GST bill").count(), 0, "no GST bill tick for a guest");
  const body = await page.locator("body").innerText();
  assert.match(body, /No GST bill\./);
  const nameBox = page.locator('input[value="Ravi Kumar"]');
  if (await nameBox.count()) assert.equal(await nameBox.first().inputValue(), "Ravi Kumar", "the address form has their name");
  await context.close();
});

test("on a phone (375 px): the guest form fits the screen", async () => {
  const { page, context } = await freshPage({ width: 375, height: 812 });
  await scanAndBuy(page);
  await page.getByRole("form", { name: "Order without login" }).waitFor({ timeout: 8000 });
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  assert.ok(width <= 376, `page width ${width}px`);
  await context.close();
});

test("no page threw an error", () => {
  assert.deepEqual(pageErrors, []);
});
