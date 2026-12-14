// End-to-end checks in a real browser (Playwright) of Admin › GST reports (client, 14 Dec 2026, with the CA's GST
// sheet). Static demo build: a small GST copy kept in memory; nothing live is touched. Same set-up as
// tds-challans.e2e.mjs:
//   PLAYWRIGHT_PATH=... BASE_URL=http://localhost:5331 CHROME_PATH=... node --test tests/e2e/gst-reports.e2e.mjs
import { test, after, before } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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

async function adminGst(viewport = { width: 1366, height: 900 }) {
  const context = await browser.newContext({ viewport, timezoneId: "Asia/Kolkata", locale: "en-IN", acceptDownloads: true });
  await context.route(`${SUPABASE}/**`, (route) => route.request().method() === "OPTIONS"
    ? route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" } })
    : route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: "[]" }));
  const page = await context.newPage();
  page.on("pageerror", (error) => { if (!/Minified React error #418/.test(error.message)) pageErrors.push(`${page.url()}: ${error.message}`); });
  await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded" });
  await page.evaluate(() => {
    const state = JSON.parse(localStorage.getItem("sbv-state-v2") ?? "{}");
    localStorage.setItem("sbv-state-v2", JSON.stringify({ ...state, user: { id: "A1", name: "Office Admin", email: "admin@test.local", role: "admin" } }));
  });
  await page.goto(`${BASE}/admin/gst`, { waitUntil: "networkidle" });
  await page.locator("[data-gst-totals]").waitFor();
  return page;
}

test("GST page: register, totals, month/party/HSN, GSTR-1, checks, website ↔ Zoho, CA workbook", async () => {
  const page = await adminGst();
  // Opening the page fetched what changed (demo: the unread invoice is read), so nothing is pending.
  await page.locator("[data-gst-sales]").getByText("INV-0912260169").waitFor();
  await page.waitForFunction(() => !document.querySelector("[data-gst-pending]"));
  const sales = await page.locator("[data-gst-sales]").innerText();
  assert.match(sales, /ALL DAY SUPER MARKET/);
  assert.match(sales, /29ALGPA6891E2ZY/);
  assert.match(sales, /29-Karnataka/);
  assert.match(sales, /27-Maharashtra/);
  assert.match(sales, /₹7,57,500\.00/);
  assert.match(sales, /Return/);
  const totals = await page.locator("[data-gst-totals]").innerText();
  assert.match(totals, /IGST ₹370\.86/);

  await page.locator('[data-gst-tab="months"]').click();
  assert.match(await page.locator("[data-gst-months]").innerText(), /Total/);
  await page.locator('[data-gst-tab="parties"]').click();
  assert.match(await page.locator("[data-gst-parties]").innerText(), /ALL DAY SUPER MARKET[\s\S]*29ALGPA6891E2ZY/);
  await page.locator('[data-gst-tab="hsn"]').click();
  assert.match(await page.locator("[data-gst-hsn]").innerText(), /17011490[\s\S]*QTL/);
  await page.locator('[data-gst-tab="gstr1"]').click();
  assert.match(await page.locator("[data-gst-gstr1]").innerText(), /4A B2B/);
  assert.match(await page.locator("[data-gst-docs]").innerText(), /CLKINV/);
  await page.locator('[data-gst-tab="checks"]').click();
  await page.locator("[data-gst-checks]").waitFor();
  await page.locator('[data-gst-tab="recon"]').click();
  const recon = await page.locator("[data-gst-recon]").innerText();
  assert.match(recon, /CLK-577522-031226-111000/);
  assert.match(recon, /no Zoho invoice yet/);
  assert.doesNotMatch(recon, /CLK-577522-021226-101500/, "matching order and invoice are fine");

  // B2B filter and search.
  await page.getByLabel("Buyers").selectOption("b2b");
  await page.locator('[data-gst-tab="sales"]').click();
  assert.doesNotMatch(await page.locator("[data-gst-sales]").innerText(), /vamshi/);
  await page.getByLabel("Buyers").selectOption("");
  await page.getByLabel("Search invoices").fill("magneto");
  assert.match(await page.locator("[data-gst-sales]").innerText(), /Magneto/);
  await page.getByLabel("Search invoices").fill("");

  const [file] = await Promise.all([page.waitForEvent("download"), page.locator("[data-gst-download]").click()]);
  assert.match(file.suggestedFilename(), /^GST-report-\d{4}-\d{2}-01-to-\d{4}-\d{2}-\d{2}\.xlsx$/);
  const xml = readFileSync(await file.path()).toString("utf8");
  for (const text of ['name="Summary"', 'name="Sales"', 'name="Sum"', 'name="Povt"', 'name="B2B"', 'name="B2C"', 'name="HSN"', 'name="Documents"', 'name="State code"',
    "Party&apos;s GSTIN No.", "Sum of Total Amount", "GST 1", "29-Karnataka", "INV-0912260169", "GSTIN/UIN of Recipient"]) {
    assert.ok(xml.includes(text) || xml.includes(text.replace("&apos;", "'")), text);
  }
  await page.context().close();
});

test("GST page at phone width: no sideways scroll", async () => {
  const page = await adminGst({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  await page.context().close();
});
