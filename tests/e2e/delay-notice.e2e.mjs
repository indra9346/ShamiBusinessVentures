// End-to-end check in a real browser (Playwright) of the delay link (client, 14 Dec 2026: a link for the customer on a
// lorry paid late, sent on WhatsApp, never expiring, with the date and product in it, and trackable). Static demo
// build: lorry 148 is the client's note (5 credit days, paid 4 days late, ₹4,777 ÷ 5 × 4 = ₹3,821.60); the link is kept
// in this browser (localStorage) and nothing live is touched. WhatsApp is never opened: wa.me is caught here.
//   PLAYWRIGHT_PATH=... BASE_URL=http://localhost:5332 CHROME_PATH=... node --test tests/e2e/delay-notice.e2e.mjs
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

const setUser = (page, user) => page.evaluate((u) => {
  const state = JSON.parse(localStorage.getItem("sbv-state-v2") ?? "{}");
  localStorage.setItem("sbv-state-v2", JSON.stringify({ ...state, user: u }));
}, user);
const ADMIN = { id: "A1", name: "Office Admin", email: "admin@test.local", role: "admin" };

async function context(viewport = { width: 1366, height: 900 }) {
  const ctx = await browser.newContext({ viewport, timezoneId: "Asia/Kolkata", locale: "en-IN" });
  await ctx.route(`${SUPABASE}/**`, (route) => route.request().method() === "OPTIONS"
    ? route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" } })
    : route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: "[]" }));
  const whatsapp = [];
  await ctx.route("https://wa.me/**", (route) => { whatsapp.push(route.request().url()); return route.fulfill({ status: 200, contentType: "text/html", body: "<p>WhatsApp</p>" }); });
  ctx.on("page", (p) => p.on("pageerror", (error) => { if (!/Minified React error #418/.test(error.message)) pageErrors.push(`${p.url()}: ${error.message}`); }));
  return { ctx, whatsapp };
}

test("make the link on lorry 148, send it on WhatsApp, the customer opens it (counted), stop and start it", async () => {
  const { ctx, whatsapp } = await context();
  const page = await ctx.newPage();
  await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded" });
  await setUser(page, ADMIN);
  await page.goto(`${BASE}/admin/stock-ledger`, { waitUntil: "networkidle" });
  await page.locator('[data-lorry-row$="0148"]').click();
  const panel = page.locator('[data-ledger-page$="0148"] [data-delay-admin]');
  await panel.waitFor();
  assert.equal(await panel.getAttribute("data-delay-admin"), "none");
  assert.equal(await page.locator('[data-ledger-page$="0151"] [data-delay-admin]').count(), 0, "only lorries paid late get a link");
  await panel.locator("[data-delay-note-input]").fill("Please pay within the credit days.");
  await panel.locator("[data-delay-make]").click();
  await page.waitForFunction(() => document.querySelector("[data-delay-admin]")?.getAttribute("data-delay-admin") === "on");
  const url = await panel.locator("[data-delay-url]").innerText();
  assert.match(url, new RegExp(`^${BASE}/delay/\\d{2}-[a-z]{3}-\\d{4}-sugar-inv\\d{10}-[a-z2-9]{8}$`), "date, product, invoice in the address");
  assert.match(await panel.locator("[data-delay-stats]").innerText(), /sent 0 times · opened 0 times/);

  // Send on WhatsApp: the message and the link for the customer's number (Zoho mobile 90000 00003).
  await panel.locator("[data-delay-send]").click();
  await page.waitForFunction(() => /sent 1 time\b/.test(document.querySelector("[data-delay-stats]")?.textContent ?? ""));
  assert.equal(whatsapp.length, 1);
  const sent = new URL(whatsapp[0]);
  assert.equal(sent.pathname, "/919000000003");
  const text = sent.searchParams.get("text");
  assert.match(text, /^Dear VRISHABH TRADERS,\nPayment delay on invoice INV-\d{10} \(Sugar · 350\) dated \d{2}\/\d{2}\/\d{4}\.\nDue \d{2}\/\d{2}\/\d{4}, paid in full \d{2}\/\d{2}\/\d{4}: 4 days late \(credit 5 days\)\.\nOur loss from the delay: ₹3,821\.60 \(₹955\.40 a day × 4 days\)\.\nDetails: /);
  assert.ok(text.includes(url));

  // Head office opening its own link is not counted.
  const own = await ctx.newPage();
  await own.goto(url, { waitUntil: "networkidle" });
  await own.locator("[data-delay-loss]").waitFor();
  await own.close();

  // The customer (not signed in) opens it: the page, counted once.
  await setUser(page, null);
  const customer = await ctx.newPage();
  await customer.goto(url, { waitUntil: "networkidle" });
  const body = await customer.locator("main").innerText();
  assert.match(body, /PAYMENT DELAY NOTICE\s+VRISHABH TRADERS/i);
  assert.match(await customer.locator("[data-delay-loss]").innerText(), /Paid 4 days late[\s\S]*₹3,821\.60[\s\S]*Earning on this stock ₹955\.40 a day × 4 days late = ₹3,821\.60/i);
  assert.match(await customer.locator("[data-delay-taken]").innerText(), /^9 days taken − 5 credit days = 4 days late\.$/);
  assert.match(body, /Please pay within the credit days\./);
  assert.match(body, /₹18,91,890\.00/);
  for (const secret of ["SANDEEP", "PO-", "₹18,87,113", "Paid to vendor", "Purchase"]) assert.equal(body.includes(secret), false, `never on the customer's page: ${secret}`);
  assert.match(await customer.title(), /^Payment delay · Sugar · \d{2} [A-Z][a-z]{2} \d{4} \| Grain Bazar$/);
  await customer.setViewportSize({ width: 390, height: 844 });
  assert.equal(await customer.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, "fits a phone");
  assert.equal(await customer.locator('meta[name="robots"]').getAttribute("content"), "noindex, nofollow");
  await customer.reload({ waitUntil: "networkidle" });
  await customer.locator("[data-delay-loss]").waitFor();

  await setUser(page, ADMIN);
  await page.reload({ waitUntil: "networkidle" });
  await page.locator('[data-lorry-row$="0148"]').click();
  await page.waitForFunction(() => /opened 1 time\b/.test(document.querySelector("[data-delay-stats]")?.textContent ?? ""), null, { timeout: 10000 });
  await page.locator("[data-delay-opens-show]").click();
  assert.match(await page.locator("[data-delay-opens]").innerText(), /\d{2}\/\d{2}\/\d{4} \d{2}:\d{2} · (Windows|Other) · Chrome/);

  // Stop: the page says it was withdrawn; start again: it shows again at the same address.
  await page.locator("[data-delay-toggle]").click();
  await page.waitForFunction(() => document.querySelector("[data-delay-admin]")?.getAttribute("data-delay-admin") === "stopped");
  await customer.reload({ waitUntil: "networkidle" });
  await customer.locator('[data-delay-message="stopped"]').waitFor();
  assert.equal(await page.locator("[data-delay-send]").isDisabled(), true);
  await page.locator("[data-delay-toggle]").click();
  await page.waitForFunction(() => document.querySelector("[data-delay-admin]")?.getAttribute("data-delay-admin") === "on");
  assert.equal(await page.locator("[data-delay-url]").innerText(), url, "same address");
  await customer.reload({ waitUntil: "networkidle" });
  await customer.locator("[data-delay-loss]").waitFor();

  // Leave out the working: only the loss is shown after Update page.
  await page.locator("[data-delay-working-choice]").uncheck();
  await page.locator("[data-delay-update]").click();
  await page.waitForTimeout(300);
  await customer.reload({ waitUntil: "networkidle" });
  await customer.locator("[data-delay-loss]").waitFor();
  assert.equal(await customer.locator("[data-delay-working]").count(), 0);
  assert.match(await customer.locator("[data-delay-amount]").innerText(), /₹3,821\.60/);
  await ctx.close();
});

test("a wrong address says so; the page fits a phone", async () => {
  const { ctx } = await context({ width: 390, height: 844 });
  const page = await ctx.newPage();
  await page.goto(`${BASE}/delay/01-dec-2026-sugar-inv0000000000-zzzzzzzz`, { waitUntil: "networkidle" });
  await page.locator('[data-delay-message="missing"]').waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  await ctx.close();
});
