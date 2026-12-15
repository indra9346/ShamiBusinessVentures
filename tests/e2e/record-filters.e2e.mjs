// End-to-end checks in a real browser (Playwright) of the client's 15 Dec 2026 request on Orders: "during exporting the
// filters show custom day ranges, but we need to see the records too by filtering … need the best controls and
// advanced". Static demo build; nothing live is touched. Same set-up as the other e2e files:
//
//   VITE_STATIC_DATA_MODE=true VITE_SUPABASE_URL=http://127.0.0.1:9 VITE_SUPABASE_PUBLISHABLE_KEY=demo npm run build
//   PORT=5331 KEEP_WARM_URL=off SUPABASE_URL=http://127.0.0.1:9 SUPABASE_PUBLISHABLE_KEY=demo node .output/server/index.mjs
//   PLAYWRIGHT_PATH=<node_modules folder holding playwright-core> BASE_URL=http://localhost:5331 \
//     CHROME_PATH="C:/Program Files/Google/Chrome/Application/chrome.exe" node --test tests/e2e/record-filters.e2e.mjs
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

async function adminOrders(viewport = { width: 1366, height: 900 }) {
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
    localStorage.removeItem("gb-saved-views");
  });
  await page.goto(`${BASE}/admin/orders`, { waitUntil: "networkidle" });
  await page.locator("[data-orders-advanced]").waitFor();
  return page;
}
const listed = async (page) => Number(/^(\d+) orders? listed/.exec(await page.locator("[data-orders-count]").innerText())[1]);
const exportCount = async (dialog) => {
  const m = /([\d,]+) of ([\d,]+) rows · (\d+) columns/.exec(await dialog.locator("[data-export-count]").innerText());
  return { shown: Number(m[1].replace(/,/g, "")), all: Number(m[2].replace(/,/g, "")), columns: Number(m[3]) };
};

test("Orders list: period, tick boxes and conditions narrow the records on screen; chips remove them; Clear all", async () => {
  const page = await adminOrders();
  const all = await listed(page);
  assert.ok(all >= 4, `demo orders: ${all}`);
  assert.equal(await page.locator("[data-active-filters]").count(), 0, "no chips with nothing set");

  // A period from the date button: the link keeps it, a chip names it.
  await page.locator("[data-period-picker]").click();
  const menu = page.locator("[data-period-menu]");
  await menu.waitFor();
  for (const part of ["All dates", "A day", "A week", "A month", "This month", "Last financial year", "Custom dates"]) {
    assert.ok((await menu.innerText()).includes(part), part);
  }
  await menu.locator('[data-period-preset="this_fy"]').click();
  await page.waitForURL(/from=.*to=/);
  assert.match(await page.locator("[data-period-label]").innerText(), /^This financial year \(1 Apr – \d+ \w+ \d{4}\)$/);
  assert.match(await page.locator('[data-filter-chip="period"]').innerText(), /^Placed: This financial year/);
  const inYear = await listed(page);
  assert.ok(inYear <= all);

  // Custom days far in the past: nothing.
  await page.locator("[data-period-picker]").click();
  await menu.getByLabel("From date").fill("2001-01-01");
  await menu.getByLabel("To date").fill("2001-01-31");
  await menu.locator("[data-period-apply]").click();
  assert.equal(await listed(page), 0);
  assert.match(await page.locator("[data-period-label]").innerText(), /^1 Jan – 31 Jan 2001$/);
  // The chip's × gives every date back.
  await page.locator('[data-filter-chip="period"] button').click();
  assert.equal(await listed(page), all);
  assert.doesNotMatch(page.url(), /from=/);

  // Advanced filters: untick a payment status; several values kept at once.
  await page.locator("[data-more-filters]").click();
  const panel = page.locator("[data-orders-filter-panel]");
  await panel.waitFor();
  const statusGroup = panel.locator('[data-orders-choice="Order Status"]');
  assert.ok(await statusGroup.count(), "Order Status tick boxes");
  const firstStatus = statusGroup.locator("button[aria-pressed]").first();
  const firstCount = Number(/(\d+)$/.exec((await firstStatus.innerText()).trim())[1]);
  await firstStatus.click();
  assert.equal(await listed(page), all - firstCount, "that status left out");
  assert.equal(await page.locator("[data-more-filters]").innerText().then((t) => /Advanced filters\s*1/.test(t)), true, "badge 1");

  // A condition: Total (INR) above a big amount.
  await panel.locator("[data-add-condition]").click();
  const condition = panel.locator("[data-export-condition]").first();
  await condition.getByLabel("Column", { exact: true }).selectOption("Total (INR)");
  await condition.getByLabel("Condition", { exact: true }).selectOption("gt");
  await condition.getByLabel("Value", { exact: true }).fill("99999999");
  assert.equal(await listed(page), 0);
  assert.equal(await page.locator('[data-filter-chip="c:0"]').innerText(), "Total (INR) > 9,99,99,999");
  await condition.getByLabel("Value", { exact: true }).fill("0");
  // Products is one of the conditions' columns (what was bought).
  await condition.getByLabel("Column", { exact: true }).selectOption("Products");
  await condition.getByLabel("Value", { exact: true }).fill("zzz-no-such-product");
  assert.equal(await listed(page), 0);
  await page.locator('[data-filter-chip="c:0"] button').click();
  assert.equal(await listed(page), all - firstCount);

  // Clear all: every order back, no chips.
  await page.locator("[data-clear-filters]").click();
  assert.equal(await listed(page), all);
  assert.equal(await page.locator("[data-active-filters]").count(), 0);
  await page.context().close();
});

test("Saved views: save the filters under a name, clear, pick the view, the same records come back", async () => {
  const page = await adminOrders();
  const all = await listed(page);
  await page.locator("[data-more-filters]").click();
  const status = page.locator('[data-orders-choice="Order Status"] button[aria-pressed]').first();
  await status.dblclick(); // only this one
  const only = await listed(page);
  assert.ok(only > 0 && only < all, `${only} of ${all}`);

  await page.locator("[data-saved-views]").click();
  const menu = page.locator("[data-saved-views-menu]");
  await menu.waitFor();
  await menu.getByLabel("View name").fill("One status only");
  await menu.locator("[data-save-view]").click();
  await page.getByText('View "One status only" saved').first().waitFor();
  await page.keyboard.press("Escape");
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("gb-saved-views") ?? "{}"));
  assert.equal(stored.orders[0].name, "One status only");
  assert.equal(Object.keys(stored.orders[0].filter.values).length, 1);

  await page.locator("[data-clear-filters]").click();
  assert.equal(await listed(page), all);
  await page.locator("[data-saved-views]").click();
  await page.locator('[data-saved-view="One status only"]').click();
  assert.equal(await listed(page), only);
  await page.context().close();
});

test("Export from a filtered list: the dialog shows the list's filters and the records; sort, leave one out, the file follows", async () => {
  const page = await adminOrders();
  const all = await listed(page);
  await page.locator("[data-more-filters]").click();
  await page.locator('[data-orders-choice="Order Status"] button[aria-pressed]').first().click();
  const shown = await listed(page);
  assert.ok(shown >= 2, `${shown} orders to export`);

  await page.getByRole("button", { name: /Export CSV/ }).first().click();
  const dialog = page.locator("[data-export-dialog]");
  await dialog.waitFor();
  assert.match(await dialog.locator("[data-export-note]").innerText(), new RegExp(`From the list: ${shown} of ${all} orders, as the list shows them: Order Status: `));
  const before = await exportCount(dialog);
  assert.deepEqual([before.shown, before.all, before.columns], [shown, shown, 19]);

  // The records are on screen at once: one row per order, with the totals under them.
  const records = dialog.locator('[data-export-preview] tbody tr');
  assert.equal(await records.count(), Math.min(shown, 25));
  assert.match(await dialog.locator("[data-export-sums]").innerText(), /Total of \d+/);

  // Sort by Total, highest first.
  await dialog.locator('[data-export-sort="Total (INR)"]').click();
  assert.match(await dialog.locator("[data-export-sorted]").innerText(), /Sorted by Total \(INR\) ↓/);
  const totalAt = await dialog.locator("[data-export-preview] thead th").evaluateAll((ths) => ths.findIndex((th) => /^TOTAL \(INR\)/i.test(th.innerText.trim())));
  const totals = await records.evaluateAll((trs, at) => trs.map((tr) => Number(tr.children[at].innerText.replace(/[^\d.]/g, ""))), totalAt);
  assert.deepEqual(totals, [...totals].sort((a, b) => b - a), "highest first");

  // Leave the first one out by hand.
  const firstOrder = await records.first().locator("td").nth(1).innerText();
  await records.first().locator('input[type="checkbox"]').uncheck();
  assert.match(await dialog.locator("[data-export-left]").innerText(), /1 left out by hand/);
  assert.equal((await exportCount(dialog)).shown, shown - 1);

  const [download] = await Promise.all([page.waitForEvent("download"), dialog.locator("[data-export-go]").click()]);
  const lines = readFileSync(await download.path(), "utf8").replace(/^\uFEFF/, "").split("\r\n").filter(Boolean);
  assert.equal(lines.length, shown, "header + the rows kept");
  assert.ok(!lines.some((line) => line.startsWith(`${firstOrder},`)), "the order left out is not in the file");
  const fileTotals = lines.slice(1).map((line) => Number(line.split(",").at(-2)));
  assert.deepEqual(fileTotals, [...fileTotals].sort((a, b) => b - a), "the file is in the order chosen");
  await page.context().close();
});

test("phone width: the period menu, filter panel and chips fit without sideways scroll", async () => {
  const page = await adminOrders({ width: 375, height: 812 });
  await page.locator("[data-more-filters]").click();
  await page.locator("[data-orders-filter-panel]").waitFor();
  await page.locator('[data-orders-choice="Order Status"] button[aria-pressed]').first().click();
  await page.locator("[data-period-picker]").click();
  await page.locator('[data-period-preset="this_month"]').click();
  await page.locator("[data-active-filters]").waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), true, "no sideways scroll");
  await page.locator("[data-period-picker]").click();
  const box = await page.locator("[data-period-menu]").boundingBox();
  assert.ok(box && box.x >= 0 && box.x + box.width <= 376, JSON.stringify(box));
  await page.context().close();
});
