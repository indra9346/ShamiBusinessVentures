// The admin order page for an order the list does not hold (15 Dec 2026: the pop-up opened
// /admin/orders/CLK-577522-151226-115158, a checkout still waiting for payment, and showed "Order Not Found").
// Same set-up as tests/e2e/admin-stock-checks.e2e.mjs (static build, database answered here).
import { test, after, before } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const BASE = process.env.BASE_URL ?? "http://localhost:5331";
const SUPABASE = "http://127.0.0.1:9";
const { chromium } = await import(pathToFileURL(join(process.env.PLAYWRIGHT_PATH, "playwright-core", "index.mjs")).href);
let browser;
const pageErrors = [];
before(async () => { browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" }) }); });
after(async () => { await browser?.close(); assert.deepEqual(pageErrors, []); });

const HELD = { order_no: "CLK-577522-151226-115158", order_status: "Awaiting Payment", payment_status: "Pending", total: 48654, customer_name: "Test Buyer",
  customer_phone: "", created_at: "2026-12-15T06:21:58Z", payment_hold_until: "2026-12-15T07:21:58Z", payment_method: "UPI" };

async function open(orderNo, row) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: "Asia/Kolkata" });
  const page = await context.newPage();
  page.on("pageerror", (e) => pageErrors.push(e.message));
  await context.route(`${SUPABASE}/**`, (route) => {
    const r = route.request(); const url = new URL(r.url());
    const h = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
    if (r.method() === "OPTIONS") return route.fulfill({ status: 204, headers: h });
    let body = [];
    if (url.pathname === "/rest/v1/orders" && url.searchParams.get("order_no") === `eq.${orderNo}`) body = row ? [row] : [];
    const one = (r.headers()["accept"] ?? "").includes("pgrst.object");
    return route.fulfill({ status: 200, contentType: "application/json", headers: h, body: JSON.stringify(one ? body[0] ?? null : body) });
  });
  await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded" });
  await page.evaluate(() => localStorage.setItem("sbv-state-v2", JSON.stringify({ user: { id: "A1", name: "Office Admin", email: "admin@test.local", role: "admin" } })));
  await page.goto(`${BASE}/admin/orders/${orderNo}`, { waitUntil: "networkidle" });
  return page;
}

test("a checkout waiting for payment opens with its details and the payments page, not 'not found'", async () => {
  const page = await open(HELD.order_no, HELD);
  const box = page.locator('[data-held-order="waiting"]');
  await box.waitFor({ timeout: 15000 });
  const text = await box.innerText();
  assert.match(text, /Waiting for payment/);
  assert.match(text, /Test Buyer/);
  assert.match(text, /48,654/);
  assert.equal(await page.getByText("was not found").count(), 0);
  assert.equal(await page.locator("[data-held-payments-link]").getAttribute("href"), "/admin/upi-payments");
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  await page.context().close();
});

test("an expired checkout says it never became an order", async () => {
  const page = await open("CLK-1-151226-000001", { ...HELD, order_no: "CLK-1-151226-000001", order_status: "Payment Expired" });
  await page.locator('[data-held-order="expired"]').waitFor({ timeout: 15000 });
  await page.context().close();
});

test("a number nobody has is still not found", async () => {
  const page = await open("CLK-0-000000-000000", null);
  await page.getByText('Order id "CLK-0-000000-000000" was not found.').waitFor({ timeout: 15000 });
  await page.context().close();
});
