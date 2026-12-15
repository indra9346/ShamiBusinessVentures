// End-to-end checks in a real browser (Playwright) of the Stock column on Admin › Orders (client, 15 Dec 2026, with the
// Orders list: "Pre-order · arriving by 16 Dec ---- this need like --> available stock and add one more column for every
// corresponding order state -- maintenance control for admin like ready … accurate states"). Static demo build: demo
// orders ORD-10001…, orders waiting for goods kept in the browser (localStorage "gb-demo-waiting-orders"), head office's
// states too ("gb-demo-order-stock"); nothing live is touched. Same set-up as the other e2e files:
//   PLAYWRIGHT_PATH=... BASE_URL=http://localhost:5332 CHROME_PATH=... node --test tests/e2e/order-stock-state.e2e.mjs
import { test, after, before } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const BASE = process.env.BASE_URL ?? "http://localhost:5332";
const SUPABASE = "http://127.0.0.1:9";
const home = process.env.PLAYWRIGHT_PATH;
if (!home) throw new Error("Set PLAYWRIGHT_PATH to a node_modules folder holding playwright-core");
const { chromium } = await import(pathToFileURL(join(home, "playwright-core", "index.mjs")).href);

const ist = (days) => new Date(Date.now() + 5.5 * 3600_000 + days * 86_400_000).toISOString().slice(0, 10);
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const label = (iso) => `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]}`;
const TOMORROW = ist(1);
const YESTERDAY = ist(-1);

let browser;
const pageErrors = [];
before(async () => {
  browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" }) });
});
after(async () => {
  await browser?.close();
  assert.deepEqual(pageErrors, [], "no script errors on any page");
});

async function adminPage() {
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, timezoneId: "Asia/Kolkata", locale: "en-IN" });
  await context.route(`${SUPABASE}/**`, (route) => route.request().method() === "OPTIONS"
    ? route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" } })
    : route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: "[]" }));
  const page = await context.newPage();
  page.on("pageerror", (error) => { if (!/Minified React error #418/.test(error.message)) pageErrors.push(`${page.url()}: ${error.message}`); });
  await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded" });
  await page.evaluate(({ tomorrow, yesterday }) => {
    localStorage.setItem("sbv-state-v2", JSON.stringify({ user: { id: "A1", name: "Office Admin", email: "admin@test.local", role: "admin" } }));
    // ORD-10005 Accepted and ORD-10006 Placed wait for a lot due tomorrow; ORD-10008 Payment Confirmed for one due yesterday;
    // ORD-10009 is cancelled (nothing to keep even though a lot is listed).
    localStorage.setItem("gb-demo-waiting-orders", JSON.stringify({ "ORD-10005": tomorrow, "ORD-10006": tomorrow, "ORD-10008": yesterday, "ORD-10009": tomorrow }));
    localStorage.removeItem("gb-demo-order-stock");
    localStorage.removeItem("gb-demo-order-stock-log");
  }, { tomorrow: TOMORROW, yesterday: YESTERDAY });
  await page.goto(`${BASE}/admin/orders`, { waitUntil: "networkidle" });
  await page.getByLabel("Search orders").fill("ORD-1000");
  await page.locator('[data-stock-cell="ORD-10009"]').waitFor();
  return page;
}

const chip = (page, orderNo) => page.locator(`[data-stock-cell="${orderNo}"] [data-order-stock]`);
async function choose(page, trigger, option) {
  await page.locator(trigger).click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

test("Stock column: Auto states from the lots, and the old Pre-order tag is no longer under the order no.", async () => {
  const page = await adminPage();
  const headers = await page.locator("thead th").allInnerTexts();
  const at = headers.map((h) => h.trim().toLowerCase());
  assert.equal(at[at.indexOf("order status") + 1], "stock", "Stock comes right after Order Status");
  assert.equal((await chip(page, "ORD-10005").innerText()).trim(), `Pre-order · arriving by ${label(TOMORROW)}`);
  assert.equal(await chip(page, "ORD-10005").getAttribute("data-order-stock"), "preorder");
  assert.equal((await chip(page, "ORD-10008").innerText()).trim(), `Pre-order · late (due ${label(YESTERDAY)})`);
  assert.equal((await chip(page, "ORD-10004").innerText()).trim(), "Available stock");
  assert.equal((await chip(page, "ORD-10001").innerText()).trim(), "Handed over");
  assert.equal((await chip(page, "ORD-10009").innerText()).trim(), "—");
  assert.equal(await page.locator("[data-stock-manual]").count(), 0, "nothing set by head office yet");
  const idCell = await page.locator('tbody tr:has([data-stock-cell="ORD-10005"]) td').first().innerText();
  assert.doesNotMatch(idCell, /Pre-order/, "the tag moved into the Stock column");
  await page.context().close();
});

test("head office sets one order to Available stock; the Waiting for goods filter follows; set the listed orders after a yes", async () => {
  const page = await adminPage();
  await choose(page, '[data-stock-select="ORD-10005"]', "Available stock");
  await page.locator('[data-stock-cell="ORD-10005"] [data-stock-manual]').waitFor();
  assert.match(await chip(page, "ORD-10005").innerText(), /^Available stock\s*Set$/i);
  assert.match(await chip(page, "ORD-10005").getAttribute("title"), /^In the godown, ready to hand over\. Set by Office Admin on \d{2}\/\d{2}\/\d{4}/);
  await page.getByText("ORD-10005: Available stock").waitFor();

  // Waiting for goods: ORD-10005 is not waiting any more.
  await choose(page, '[aria-label="Order status"]', "Waiting for goods");
  await page.waitForFunction(() => !document.querySelector('[data-stock-cell="ORD-10005"]'));
  const waiting = await page.locator("[data-stock-cell]").evaluateAll((cells) => cells.map((c) => c.getAttribute("data-stock-cell")).sort());
  assert.deepEqual(waiting, ["ORD-10006", "ORD-10008"]);

  // Every order listed, after a yes.
  const bulk = page.locator("[data-stock-bulk]");
  assert.match(await bulk.innerText(), /Stock state of the 2 orders listed/);
  await choose(page, "[data-stock-bulk-select]", "Arrived · bill pending");
  await page.locator("[data-stock-bulk-apply]").click();
  assert.match(await page.locator("[data-stock-bulk-confirm]").innerText(), /Set 2 orders to Arrived · bill pending\?/);
  await page.locator("[data-stock-bulk-yes]").click();
  await page.getByText("2 orders set to Arrived · bill pending").waitFor();
  await page.waitForFunction(() => document.querySelectorAll("[data-stock-cell]").length === 0);

  // The Stock filter finds them.
  await choose(page, '[aria-label="Order status"]', "All Status");
  await choose(page, "[data-stock-filter]", "Arrived · bill pending");
  await page.waitForFunction(() => document.querySelectorAll("[data-stock-cell]").length === 2);
  for (const text of await page.locator("[data-stock-cell] [data-order-stock]").allInnerTexts()) assert.match(text, /^Arrived · bill pending\s*Set$/i);
  await choose(page, "[data-stock-filter]", "Set by head office");
  await page.waitForFunction(() => document.querySelectorAll("[data-stock-cell]").length === 3);

  // Back to Auto: the lot's date again.
  await choose(page, "[data-stock-filter]", "All stock states");
  await choose(page, '[data-stock-select="ORD-10005"]', "Auto");
  await page.waitForFunction(() => document.querySelector('[data-stock-cell="ORD-10005"] [data-order-stock]')?.getAttribute("data-order-stock") === "preorder");
  assert.equal(await page.locator('[data-stock-cell="ORD-10005"] [data-stock-manual]').count(), 0);
  await page.context().close();
});

test("the order's page: set Pre-order with a date and a note, history kept", async () => {
  const page = await adminPage();
  await choose(page, '[data-stock-select="ORD-10006"]', "Arrived · bill pending");
  await page.locator('[data-stock-cell="ORD-10006"] [data-stock-manual]').waitFor();
  await page.goto(`${BASE}/admin/orders/ORD-10006`, { waitUntil: "networkidle" });
  const panel = page.locator("[data-order-stock-panel]");
  await panel.waitFor();
  assert.match(await panel.locator("[data-order-stock]").innerText(), /^Arrived · bill pending\s*Set$/i);
  await choose(page, "[data-stock-panel-select]", "Pre-order");
  await page.locator("[data-stock-panel-date]").fill("2026-12-20");
  await page.locator("[data-stock-panel-note]").fill("Second lorry from Lakshmi Narayana Traders");
  await page.locator("[data-stock-panel-save]").click();
  await page.waitForFunction(() => /arriving by 20 Dec/.test(document.querySelector("[data-order-stock-panel] [data-order-stock]")?.textContent ?? ""));
  const log = await page.locator("[data-stock-log]").innerText();
  assert.match(log, /Pre-order\s*· 20 Dec\s*· Office Admin · \d{2}\/\d{2}\/\d{4}[\s\S]*Second lorry from Lakshmi Narayana Traders[\s\S]*Arrived · bill pending\s*· Office Admin/);
  // The list shows the same.
  await page.goto(`${BASE}/admin/orders`, { waitUntil: "networkidle" });
  await page.getByLabel("Search orders").fill("ORD-10006");
  await page.locator('[data-stock-cell="ORD-10006"]').waitFor();
  assert.match(await chip(page, "ORD-10006").innerText(), /^Pre-order · arriving by 20 Dec\s*Set$/i);
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  await page.context().close();
});
