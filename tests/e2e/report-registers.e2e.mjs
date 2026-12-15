// End-to-end checks in a real browser (Playwright) of Admin › Reports › Sales register, Purchase register and Stock
// ledger (the Lorry ledger until 15 Dec 2026), and the export dialog's day/week/month periods and totals (client, 14 Dec 2026, with the office's lorry
// book). Static demo build: a small copy shaped like the book (lorry 151 sold at cost and paid in two bank credits with
// ₹1,940 TDS, lorry 169 with TDS still unpaid, lorry 170 not sold); nothing live is touched. Same set-up as
// gst-reports.e2e.mjs:
//   PLAYWRIGHT_PATH=... BASE_URL=http://localhost:5332 CHROME_PATH=... node --test tests/e2e/report-registers.e2e.mjs
import { test, after, before } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const BASE = process.env.BASE_URL ?? "http://localhost:5332";
const DEMO_TODAY = new Date(`${new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 7)}-14T12:00:00+05:30`);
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

async function admin(path, ready, viewport = { width: 1366, height: 900 }) {
  const context = await browser.newContext({ viewport, timezoneId: "Asia/Kolkata", locale: "en-IN", acceptDownloads: true });
  // The demo book sits on fixed days of this month (lorry 169 is due on the 14th): the browser's clock is held at the
  // 14th, so the late days and delay costs are the same on any day the tests run.
  await context.clock.setFixedTime(DEMO_TODAY);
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
  await page.goto(`${BASE}${path}`, { waitUntil: "networkidle" });
  await page.locator(ready).first().waitFor();
  return page;
}
const csvOf = async (download) => readFileSync(await download.path(), "utf8").replace(/^﻿/, "").split("\r\n");
/** A CSV line's cells (quoted cells may hold commas). */
const cells = (line) => [...line.matchAll(/("([^"]|"")*"|[^,]*)(,|$)/g)].map((m) => m[1].replace(/^"|"$/g, "").replace(/""/g, '"')).slice(0, -1);

test("stock ledger: the name everywhere, and the old lorry-ledger address still opens it (client, 15 Dec 2026)", async () => {
  const page = await admin("/admin/lorry-ledger", "[data-lorry-ledger]");
  assert.match(new URL(page.url()).pathname, /^\/admin\/stock-ledger\/?$/, "the old address moves to the new one");
  assert.equal(await page.title(), "Stock ledger | Shami Admin");
  assert.equal((await page.locator("h1").first().innerText()).trim(), "Stock ledger");
  assert.match(await page.locator("main").innerText(), /Stock ledger \(5\)/i, "the table's heading");
  const menu = page.locator('nav a[href="/admin/stock-ledger"]');
  assert.ok(await menu.count() >= 1, "the menu links to the new address");
  assert.equal(await page.locator('nav a[href="/admin/lorry-ledger"]').count(), 0, "no menu link to the old address");
  const body = await page.locator("main").innerText();
  assert.doesNotMatch(body, /Lorry ledger|Total lorries|lorries with profit|\bLorries\b/i, "no lorry wording left on the page");
  assert.match(body, /\bSTOCKS\s+5\s/i, "the count card says Stocks");
  await page.context().close();
});

test("stock ledger: the book's count, serial 151 as a ledger page, the file with dates, times and numbers", async () => {
  const page = await admin("/admin/stock-ledger", "[data-lorry-ledger]");
  const count = await page.locator("[data-lorry-count]").innerText();
  assert.match(count, /Total stocks 5 − 1 rotation \(T\.O\.T\) = 3 stocks with profit/);
  assert.match(count, /1 not sold yet/);
  const table = await page.locator("[data-lorry-ledger]").innerText();
  assert.match(table, /Rotation \(T\.O\.T\)/);
  assert.match(table, /No sale invoice/);
  assert.match(table, /₹788\.25/, "lorry 169: ₹7,95,376 − (₹7,93,831 + ₹756.75)");

  // Open lorry 151: purchase and PM payment on the left, sale, TDS and the two bank credits on the right.
  await page.locator('[data-lorry-row$="0151"]').click();
  const ledger = await page.locator('[data-ledger-page$="0151"]').innerText();
  assert.match(ledger, /JAYESH TRADERS/);
  assert.match(ledger, /PM-211 · \d{2}\/\d{2}\/\d{4} · ₹19,40,558\.00 · Cash/);
  assert.match(ledger, /SO-\d{6}00151/);
  assert.match(ledger, /₹19,02,654\.00/);
  assert.match(ledger, /₹35,964\.00 · Bank Transfer · Ref INDBR2\d+ · TDS ₹1,940\.00/);
  assert.match(await page.locator('[data-ledger-page$="0151"] [data-ledger-check]').innerText(), /₹19,40,558\.00 − TDS ₹1,940\.00 = ₹19,38,618\.00 · received ₹19,38,618\.00 ✓/);
  assert.match(ledger, /Start date\s*\d{2}\/\d{2}\/\d{4}[\s\S]*Due date[\s\S]*End date[\s\S]*Days late\s*0/i);
  assert.match(ledger, /Rotation \(T\.O\.T\)\s*₹0\.00/i);

  // The file goes through the export dialog: one row per lorry, amounts as numbers, India times.
  await page.locator("[data-download-register]").click();
  const dialog = page.locator("[data-export-dialog]");
  await dialog.waitFor();
  const [file] = await Promise.all([page.waitForEvent("download"), dialog.locator("[data-export-go]").click()]);
  assert.match(file.suggestedFilename(), /^stock-ledger-\d{4}-\d{2}-01-to-\d{4}-\d{2}-\d{2}\.csv$/);
  const lines = await csvOf(file);
  const head = cells(lines[0]);
  assert.deepEqual(head.slice(0, 5), ["Stock no.", "Serial no.", "PO no.", "PO date (start)", "PO created (IST)"]);
  const row = cells(lines.find((l) => cells(l)[1] === "151"));
  const at = (h) => row[head.indexOf(h)];
  assert.match(at("PO created (IST)"), /^\d{4}-\d{2}-11 10:15$/);
  assert.equal(at("Purchase with GST (paid + TDS)"), "1940558");
  assert.equal(at("TDS by customer"), "1940");
  assert.equal(at("Received"), "1938618");
  assert.equal(at("Result"), "Rotation (T.O.T)");
  assert.match(at("Payments received"), /^PR-\d+ · \d{2}\/\d{2}\/\d{4} · ₹19,02,654\.00/);
  await page.context().close();
});

test("lorry ledger: stock column, lorry 148 = the client's delay note, days worked out on top, late-only card, live search list", async () => {
  const page = await admin("/admin/stock-ledger", "[data-lorry-ledger]");
  // Stock no. from the Batches page (148), else the lorry no. (151); the delay cost column.
  const r148 = await page.locator('[data-lorry-row$="0148"]').innerText();
  assert.match(r148, /^\s*HO-\d{6}-01\s+PO-\d{6}0148 · INV-\d{6}0148/);
  assert.match(r148, /\s4\s+₹3,821\.60\s+₹4,777\.00\s/, "4 days late, ₹955.40 a day × 4 = ₹3,821.60, profit ₹4,777");
  assert.match(await page.locator('[data-lorry-row$="0151"]').innerText(), /^\s*Serial 151\s/);
  assert.match(await page.locator("[data-delay-cost-total]").innerText(), /₹3,821\.60/);
  // Open 148: the dates and days on top with their working, then the delay in words.
  await page.locator('[data-lorry-row$="0148"]').click();
  const strip = await page.locator('[data-ledger-page$="0148"] [data-days-strip]').innerText();
  assert.match(strip, /Credit days\s+5\s+(\d{2})\/(\d{2}) → \d{2}\/\2/i);
  assert.match(strip, /Days taken\s+9\s+\d{2}\/\d{2} → \d{2}\/\d{2}/i);
  assert.match(strip, /Days late\s+4\s+9 − 5/i);
  assert.match(strip, /Profit a day\s+₹955\.40\s+₹4,777\.00 ÷ 5 days/i);
  assert.match(strip, /Delay cost\s+₹3,821\.60\s+₹955\.40 × 4 days/i);
  assert.equal(await page.locator('[data-ledger-page$="0148"] [data-delay-note]').innerText(),
    "Paid 4 days late. Profit ₹4,777.00 ÷ 5 credit days = ₹955.40 a day × 4 days late = ₹3,821.60 the same money could still have earned (delay cost).");
  // Values bold and next to their labels (the list is only as wide as it needs, not across the card).
  const fit = await page.locator('[data-ledger-page$="0148"] section').filter({ has: page.locator("dl") }).first().evaluate((section) => {
    const dl = section.querySelector("dl");
    const dd = dl.querySelector("dd");
    return { list: dl.getBoundingClientRect().width, card: section.getBoundingClientRect().width, weight: Number(getComputedStyle(dd).fontWeight) };
  });
  assert.ok(fit.list < fit.card * 0.85, `list ${fit.list}px in a ${fit.card}px card`);
  assert.ok(fit.weight >= 600);
  // The Delay cost card shows only the lorries paid late.
  await page.getByText("Delay cost (profit missed)").click();
  await page.locator("[data-late-only]").waitFor();
  assert.equal(await page.locator("[data-lorry-row]").count(), 1);
  await page.locator("[data-late-only] button").click();
  assert.equal(await page.locator("[data-lorry-row]").count(), 5);
  // Search: the list opens as you type, words marked, ↓ Enter opens the lorry.
  await page.locator("[data-lorry-search] input").fill("sandeep");
  await page.locator("[data-lorry-search-list]").waitFor();
  assert.match(await page.locator("[data-lorry-search-count]").innerText(), /^2 stocks found/);
  assert.equal(await page.locator("[data-lorry-search-option]").count(), 2);
  assert.ok(await page.locator("[data-lorry-search-list] [data-search-mark]").count() >= 2, "the words are marked");
  assert.equal(await page.locator("[data-lorry-row]").count(), 2, "the table narrows as you type");
  await page.locator("[data-lorry-search] input").press("ArrowDown");
  await page.locator("[data-lorry-search] input").press("ArrowUp");
  await page.locator("[data-lorry-search] input").press("Enter");
  assert.match(await page.locator("[data-lorry-search] input").inputValue(), /^HO-\d{6}-01$/);
  assert.equal(await page.locator("[data-lorry-row]").count(), 1);
  await page.locator('[data-ledger-page$="0148"]').waitFor();
  assert.equal(await page.locator("[data-lorry-search-list]").count(), 0, "the list closes once picked");
  await page.context().close();
});

test("export dialog: a week with ◀ ▶, totals by week with a Total row", async () => {
  const page = await admin("/admin/stock-ledger", "[data-lorry-ledger]");
  await page.locator("[data-download-register]").click();
  const dialog = page.locator("[data-export-dialog]");
  await dialog.getByText("Specific period").click();
  await dialog.locator('[data-export-step-kind="week"]').click();
  const first = await dialog.locator("[data-export-step-label]").innerText();
  await dialog.locator("[data-export-step-prev]").click();
  const before = await dialog.locator("[data-export-step-label]").innerText();
  assert.notEqual(first, before, "◀ moves back a week");
  await dialog.locator("[data-export-step-next]").click();
  assert.equal(await dialog.locator("[data-export-step-label]").innerText(), first);
  // Back to every row, totals by week, plus a Total row.
  await dialog.getByText(/^All \d+ rows$/).click();
  await dialog.getByText("Totals by week").click();
  await dialog.locator("[data-export-total-row]").check();
  assert.match(await dialog.locator("[data-export-count]").innerText(), /\d+ weeks? from 5 of 5 rows/);
  const [file] = await Promise.all([page.waitForEvent("download"), dialog.locator("[data-export-go]").click()]);
  assert.match(file.suggestedFilename(), /-by-week\.csv$/);
  const lines = (await csvOf(file)).filter(Boolean);
  const head = cells(lines[0]);
  assert.deepEqual(head.slice(0, 4), ["Week", "From", "To", "Rows"]);
  assert.ok(head.includes("Profit") && !head.includes("Running profit") && !head.includes("Rate"), "amounts add up, rates and running totals do not");
  const total = cells(lines.at(-1));
  assert.equal(total[0], "Total (" + (lines.length - 2) + " rows)");
  assert.equal(total[head.indexOf("Rows")], "5");
  await page.context().close();
});

test("sales register: invoice with sales order, TDS and made-at time; totals by day; period picker steps", async () => {
  const page = await admin("/admin/sales-register", "[data-sales-register]");
  const table = await page.locator("[data-sales-register]").innerText();
  assert.match(table, /INV-\d{6}0151[\s\S]*SO-\d{6}00151/);
  assert.match(table, /TDS ₹1,940\.00/);
  assert.match(table, /made 22:52/);
  await page.locator('[data-show-by="day"]').click();
  const totals = await page.locator("[data-totals-table]").innerText();
  assert.match(totals, /Total/);
  const label = await page.locator("[data-period-label]").innerText();
  await page.locator('[data-period-mode="week"]').click();
  await page.locator("[data-period-prev]").click();
  assert.notEqual(await page.locator("[data-period-label]").innerText(), label);
  await page.context().close();
});

test("purchase register: payments made, TDS; every report under Reports in the menu", async () => {
  const page = await admin("/admin/purchase-register", "[data-purchase-register]");
  const table = await page.locator("[data-purchase-register]").innerText();
  assert.match(table, /PM-211 · \d{2}\/\d{2}\/\d{4} · ₹19,40,558\.00 · Cash/);
  assert.match(table, /₹1,713\.25/);
  for (const href of ["/admin/sales-register", "/admin/purchase-register", "/admin/stock-ledger", "/admin/gst", "/admin/tds", "/admin/partner-report"]) {
    assert.equal(await page.locator(`nav a[href="${href}"]`).count() > 0, true, `${href} in the menu`);
  }
  await page.context().close();
});

test("lorry ledger at phone width: no sideways scroll, also with a lorry open and the search list open", async () => {
  const page = await admin("/admin/stock-ledger", "[data-lorry-ledger]", { width: 390, height: 844 });
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  assert.equal(await fits(), true);
  await page.locator('[data-lorry-row$="0148"]').click();
  await page.locator('[data-ledger-page$="0148"] [data-days-strip]').waitFor();
  assert.equal(await fits(), true, "days strip and cards fit");
  await page.locator("[data-lorry-search] input").fill("sugar");
  await page.locator("[data-lorry-search-list]").waitFor();
  assert.equal(await fits(), true, "search list fits");
  await page.context().close();
});
