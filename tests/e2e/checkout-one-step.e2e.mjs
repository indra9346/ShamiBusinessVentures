// Checkout in one step less (client, 15 Dec 2026, with phone screenshots of the Address and Delivery steps): "Merge both
// in single step showing Free or Delivery in 1st step itself … reduce 1 step, make this accurately attractively".
// Real browser (Playwright) against the static demo build: nothing live is touched. The demo godown is pickup only, as
// Challakere is; localStorage "gb-demo-delivery" makes it deliver too, to try the choice.
//   PLAYWRIGHT_PATH=... BASE_URL=http://localhost:5332 CHROME_PATH=... node --test tests/e2e/checkout-one-step.e2e.mjs
import { test, after, before } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const BASE = process.env.BASE_URL ?? "http://localhost:5332";
const home = process.env.PLAYWRIGHT_PATH;
if (!home) throw new Error("Set PLAYWRIGHT_PATH to a node_modules folder holding playwright-core");
const { chromium } = await import(pathToFileURL(join(home, "playwright-core", "index.mjs")).href);
const SHOTS = process.env.SHOTS;

let browser;
const pageErrors = [];
before(async () => {
  browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" }) });
});
after(async () => {
  await browser?.close();
  assert.deepEqual(pageErrors, [], "no script errors on any page");
});


/** A signed-in customer with one saved address in Challakere, at checkout with Buy now on the first product. */
async function checkout(viewport, delivery) {
  const context = await browser.newContext({ viewport, timezoneId: "Asia/Kolkata", locale: "en-IN" });
  const page = await context.newPage();
  page.on("pageerror", (error) => { if (!/Minified React error #418/.test(error.message)) pageErrors.push(`${page.url()}: ${error.message}`); });
  await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded" });
  await page.evaluate((delivery) => {
    localStorage.setItem("sbv-state-v2", JSON.stringify({
      user: { id: "C1001", name: "Test Customer", email: "customer@test.local", role: "customer", phone: "9000000001", addressKey: "one-step-test" },
      addressesByUser: { "one-step-test": [{ id: "AD1", label: "Home", name: "Test Customer", phone: "9000000001", line: "4th Cross, SR Road, Gandhinagar", city: "Challakere", state: "Karnataka", pin: "577522", landmark: "", default: true }] },
      cart: [],
    }));
    if (delivery) localStorage.setItem("gb-demo-delivery", JSON.stringify(delivery));
    else localStorage.removeItem("gb-demo-delivery");
  }, delivery ?? null);
  await page.goto(`${BASE}/shop`, { waitUntil: "networkidle" });
  const productLink = page.locator('a[href^="/product/"]').first();
  await productLink.waitFor({ timeout: 8000 });
  await page.goto(`${BASE}${await productLink.getAttribute("href")}`, { waitUntil: "networkidle" });
  await page.getByRole("link", { name: /buy now/i }).first().click();
  await page.waitForURL(/\/checkout/, { timeout: 8000 });
  await page.getByRole("heading", { name: "Address & delivery" }).waitFor({ timeout: 8000 });
  await page.locator("[data-delivery-choice]").waitFor();
  return page;
}

/** The checkout summary's Total, in rupees. */
const totalOf = (page) => page.evaluate(() => {
  const rows = [...document.querySelectorAll("div")].filter((d) => d.children.length === 2 && /^Total\s*₹[\d,.]+$/.test(d.textContent?.trim() ?? ""));
  return rows.length ? Number(rows[rows.length - 1].textContent.replace(/[^\d.]/g, "")) : NaN;
});

test("phone: one step for address and pickup (Free), 4 steps in all; Continue goes to Payment, Back returns", async () => {
  const page = await checkout({ width: 375, height: 812 });
  const steps = (await page.locator("ol > li").allInnerTexts()).map((t) => t.replace(/\s+/g, " ").trim());
  assert.deepEqual(steps, ["1 Address & delivery", "2 Payment", "3 Review", "4 Pay"]);

  const choice = page.locator("[data-delivery-choice]");
  assert.equal(await choice.locator("[data-ship-option]").count(), 1, "Challakere: pickup only");
  const pickup = choice.locator('[data-ship-option="Pickup"]');
  assert.equal(await pickup.getAttribute("aria-checked"), "true");
  assert.equal((await pickup.locator("[data-ship-price]").innerText()).trim().toUpperCase(), "FREE");
  assert.match(await pickup.innerText(), /Pickup from our godown[\s\S]*Collect your order in person at Challakere\. Home delivery is coming soon\./);
  assert.match(await choice.innerText(), /Pick up your order from\s*Grain Bazar Challakere Godown\s*Pavagada Road/i, "where to collect, on the same step");
  const card = await page.locator("[data-checkout-card], div.shadow-card").first().innerText();
  assert.match(card, /4th Cross, SR Road, Gandhinagar[\s\S]*Pickup from our godown[\s\S]*I need a GST bill/, "address, then pickup, then the GST bill");
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "no sideways scroll");
  if (SHOTS) await page.screenshot({ path: join(SHOTS, "checkout-one-step-phone.png"), fullPage: true });

  await page.getByRole("button", { name: /^Continue/ }).click();
  await page.getByRole("heading", { name: "Payment", exact: true }).waitFor({ timeout: 8000 });
  assert.equal(await page.locator("[data-delivery-choice]").count(), 0);
  await page.getByRole("button", { name: "Back" }).click();
  await page.getByRole("heading", { name: "Address & delivery" }).waitFor();
  await page.locator('[data-ship-option="Pickup"][aria-checked="true"]').waitFor();
  await page.context().close();
});

test("laptop: pickup Free or home delivery with its fee side by side; choosing delivery changes the total and the Review", async () => {
  const page = await checkout({ width: 1366, height: 900 }, { fee: 250, freeAbove: 100000000 });
  const choice = page.locator("[data-delivery-choice]");
  assert.match(await choice.locator("p").first().innerText(), /pickup or home delivery/i);
  const pickup = choice.locator('[data-ship-option="Pickup"]');
  const delivery = choice.locator('[data-ship-option="Delivery"]');
  assert.equal((await pickup.locator("[data-ship-price]").innerText()).trim().toUpperCase(), "FREE");
  assert.equal((await delivery.locator("[data-ship-price]").innerText()).trim(), "₹250");
  assert.match(await delivery.innerText(), /Home delivery[\s\S]*To 4th Cross, SR Road, Gandhinagar · free above ₹10,00,00,000/);
  const [a, b] = await Promise.all([pickup.boundingBox(), delivery.boundingBox()]);
  assert.ok(a && b && Math.abs(a.y - b.y) < 2, "side by side on a laptop");

  const totalBefore = await totalOf(page);
  assert.ok(totalBefore > 0, `total ${totalBefore}`);
  await delivery.click();
  assert.equal(await delivery.getAttribute("aria-checked"), "true");
  assert.equal(await pickup.getAttribute("aria-checked"), "false");
  assert.doesNotMatch(await choice.innerText(), /Pick up your order from/i, "no pickup godown card for home delivery");
  await page.waitForTimeout(300);
  assert.equal(Math.round((await totalOf(page)) - totalBefore), 250, "the delivery fee is added to the total");
  if (SHOTS) await page.screenshot({ path: join(SHOTS, "checkout-one-step-laptop.png") });

  await page.getByRole("button", { name: /^Continue/ }).click();
  await page.getByRole("heading", { name: "Payment", exact: true }).waitFor({ timeout: 8000 });
  await page.getByRole("button", { name: /^Continue/ }).click();
  await page.getByRole("heading", { name: "Order Review" }).waitFor({ timeout: 8000 });
  assert.match(await page.locator("body").innerText(), /Home delivery: ₹250/);
  await page.context().close();
});

test("home delivery free above the godown's amount shows Free on the choice", async () => {
  const page = await checkout({ width: 1366, height: 900 }, { fee: 250, freeAbove: 1 });
  const delivery = page.locator('[data-ship-option="Delivery"]');
  assert.equal((await delivery.locator("[data-ship-price]").innerText()).trim().toUpperCase(), "FREE");
  await page.context().close();
});
