// End-to-end checks in a real browser (Playwright) of the channel partner's daily stock count (7 Dec 2026, owner:
// "Channel partner need option to update physical stock every day"), with the database answered by this test (nothing
// live is touched). Same set-up as tests/e2e/online-signatures.e2e.mjs:
//
//   VITE_STATIC_DATA_MODE=true VITE_SUPABASE_URL=http://127.0.0.1:9 VITE_SUPABASE_PUBLISHABLE_KEY=demo npm run build
//   PORT=5331 KEEP_WARM_URL=off SUPABASE_URL=http://127.0.0.1:9 SUPABASE_PUBLISHABLE_KEY=demo node .output/server/index.mjs
//   PLAYWRIGHT_PATH=<node_modules folder holding playwright-core> BASE_URL=http://localhost:5331 \
//     CHROME_PATH="C:/Program Files/Google/Chrome/Application/chrome.exe" node --test tests/e2e/partner-stock-count.e2e.mjs
import { test, after, before } from "node:test";
import assert from "node:assert/strict";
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

const b64 = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
/** Midnight today in India, as the page should ask for it. */
const indiaMidnight = () => {
  const ist = new Date(Date.now() + 330 * 60_000);
  return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()) - 330 * 60_000).toISOString();
};

const PRODUCTS = [
  { id: "ZI-rice", vendor_id: "v-house", payload: { name: "Sona Masoori Rice", category: "Rice", sku: "RICE-25", weight: "25 kg" } },
  { id: "ZI-oil", vendor_id: "v-house", payload: { name: "Sunflower Oil", category: "Oil", sku: "OIL-1", weight: "1 L" } },
  { id: "ZI-sugar", vendor_id: "v-house", payload: { name: "Sugar S1", category: "Sugar", sku: "SUG-50", weight: "50 kg" } },
  // Zoho's hidden copy of an item: never on the count list, never in the total.
  { id: "zoho-3579709000000834001", vendor_id: "zoho:3579709000000834001", payload: { name: "Sugar S1", category: "Sugar" } },
];
const count = (over) => ({
  id: "c1", branch_id: "BR-CLK", product_id: "ZI-rice", product_name: "Sona Masoori Rice", counted: 38, zoho_physical_before: 40, zoho_delta: -2,
  site_before: 40, site_after: 38, reason: "daily_count", note: "", flagged: false, zoho_adjustment_id: "", counted_by: "u-partner",
  counted_by_name: "Ramesh Partner (channel partner)", employee_id: null, created_at: new Date(Date.now() - 5 * 60_000).toISOString(), ...over,
});
// Today's count of rice, and yesterday's of oil (yesterday's is in the recent list, but oil is still to count today).
// 9 Dec 2026: each shows the difference from Zoho and whether head office checked it (oil's was).
const COUNTS = [count({}), count({ id: "c0", product_id: "ZI-oil", product_name: "Sunflower Oil", counted: 12, zoho_physical_before: 12, created_at: new Date(Date.parse(indiaMidnight()) - 3600_000).toISOString(),
  checked_at: new Date().toISOString(), checked_by_name: "Office Admin", seen_at: new Date().toISOString(), seen_by_name: "Office Admin" }),
  // 14 Dec 2026 ticks: yesterday's rice count head office has seen but not checked yet.
  count({ id: "c00", counted: 39, zoho_physical_before: 39, created_at: new Date(Date.parse(indiaMidnight()) - 2 * 3600_000).toISOString(),
    seen_at: new Date().toISOString(), seen_by_name: "Office Admin" })];

/** A partner's page with the database answered here; `gteAsked` collects the "from" time of today's-count queries. */
async function partnerPage({ viewport = { width: 1280, height: 900 } } = {}) {
  const context = await browser.newContext({ viewport, timezoneId: "Asia/Kolkata", locale: "en-IN" });
  const page = await context.newPage();
  page.on("pageerror", (error) => pageErrors.push(`${page.url()}: ${error.message}`));
  const gteAsked = [];
  const serverCalls = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().startsWith(BASE)) serverCalls.push({ url: request.url(), body: request.postData() ?? "" });
  });
  await context.route(`${SUPABASE}/**`, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const json = (value, status = 200) => route.fulfill({ status, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(value) });
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" } });
    if (url.pathname.startsWith("/rest/v1/rpc/")) return json(null);
    if (url.pathname.startsWith("/rest/v1/")) {
      const table = url.pathname.slice("/rest/v1/".length);
      let rows = [];
      if (table === "channel_partners") rows = [{ id: "p1", name: "Ramesh Partner", branch_id: "BR-CLK", status: "active", signature_path: null }];
      else if (table === "branches") rows = [{ name: "Challakere Godown" }];
      else if (table === "catalog_products") rows = PRODUCTS;
      else if (table === "branch_stock") rows = [{ product_id: "ZI-rice", stock: 38 }, { product_id: "ZI-oil", stock: 12 }, { product_id: "ZI-sugar", stock: 7 }];
      else if (table === "stock_counts") {
        assert.equal(url.searchParams.get("branch_id"), "eq.BR-CLK", "only the partner's own godown");
        const gte = url.searchParams.get("created_at");
        if (gte) {
          gteAsked.push(gte.replace(/^gte\./, ""));
          rows = COUNTS.filter((row) => row.created_at >= gte.replace(/^gte\./, ""));
        } else rows = COUNTS;
      }
      if (request.method() === "HEAD") {
        return route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*", "content-range": `*/${rows.length}`, "access-control-expose-headers": "content-range" } });
      }
      const accept = request.headers()["accept"] ?? "";
      return json(accept.includes("pgrst.object") ? rows[0] ?? null : rows);
    }
    return json({});
  });
  await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded" });
  await page.evaluate(({ userId, token }) => {
    localStorage.setItem("sb-127-auth-token", JSON.stringify({
      access_token: token, token_type: "bearer", expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: "test-refresh",
      user: { id: userId, aud: "authenticated", role: "authenticated", email: "partner@test.local", app_metadata: {}, user_metadata: {}, created_at: "2026-11-01T00:00:00Z" },
    }));
  }, { userId: "u-partner", token: `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: "u-partner", role: "authenticated", exp: Math.floor(Date.now() / 1000) + 3600 })}.sig` });
  return { page, gteAsked, serverCalls };
}

test("the partner home shows today's count and opens Count stock from the card and the menu", async () => {
  const { page, gteAsked } = await partnerPage();
  await page.goto(`${BASE}/partner`, { waitUntil: "networkidle" });
  const card = page.getByRole("link", { name: /Today's stock count/ });
  await card.getByText("1 of 3 items counted today").waitFor();
  assert.ok(gteAsked.length > 0 && gteAsked.every((iso) => iso === indiaMidnight()), `today starts at midnight in India: ${gteAsked}`);
  const menu = page.getByRole("link", { name: "Count stock" }).first();
  assert.equal(await menu.getAttribute("href"), "/partner/stock-count");
  await card.click();
  await page.waitForURL(/\/partner\/stock-count$/);
  await page.getByRole("status", { name: "Today's count" }).waitFor();
  await page.context().close();
});

test("the count page lists what is done and what is left today, and saves a count for the partner's godown", async () => {
  const { page, serverCalls } = await partnerPage();
  await page.goto(`${BASE}/partner/stock-count`, { waitUntil: "networkidle" });
  await page.getByText(/Count the packs on the floor at Challakere Godown every day/).waitFor();
  const today = page.getByRole("status", { name: "Today's count" });
  await today.getByText("Counted today: 1 of 3 items").waitFor();
  // Zoho's hidden copy is not on the list: one Sugar S1 only.
  assert.equal(await page.getByText("Sugar S1", { exact: true }).count(), 1);
  // Rice: counted today, with time, number and who; oil (counted yesterday) and sugar: not yet.
  const rice = page.locator("li", { has: page.getByText("Sona Masoori Rice", { exact: true }) }).first();
  assert.match(await rice.innerText(), /Counted today \d{1,2}:\d{2} [ap]m · 38 · Ramesh Partner \(channel partner\)/);
  const oil = page.locator("li", { has: page.getByText("Sunflower Oil", { exact: true }) }).first();
  assert.match(await oil.innerText(), /Not counted today/);
  // The recent counts: Zoho's number, the count, the difference, and head office's check.
  const recent = page.locator("[data-recent-count]");
  await recent.first().waitFor();
  const recentText = await recent.allInnerTexts();
  assert.ok(recentText.some((text) => /Sona Masoori Rice[\s\S]*Zoho 40 · counted 38[\s\S]*Short by 2[\s\S]*Sent · not seen by head office yet/.test(text)), recentText.join(" | "));
  // Ticks like WhatsApp (14 Dec 2026): ✓ sent, ✓✓ seen, blue ✓✓ checked, with who and when.
  const ticks = await recent.locator("[data-count-tick]").evaluateAll((all) => all.map((entry) => entry.getAttribute("data-count-tick")));
  assert.deepEqual(ticks, ["sent", "checked", "seen"]);
  assert.match(await recent.nth(2).innerText(), /Seen by head office · Office Admin/);
  assert.equal(await rice.locator("[data-count-tick]").getAttribute("data-count-tick"), "sent", "today's count line shows its tick too");
  assert.ok(recentText.some((text) => /Sunflower Oil[\s\S]*Zoho 12 · counted 12[\s\S]*Matches Zoho[\s\S]*Checked by head office/.test(text)), recentText.join(" | "));

  // Only what is left.
  const left = today.getByRole("button", { name: "Not counted today (2)" });
  await left.click();
  assert.equal(await left.getAttribute("aria-pressed"), "true");
  // Rice leaves the item list (it stays in "Recent stock counts" below, which is history).
  const rows = page.locator("li", { has: page.getByRole("button", { name: "Enter count" }) });
  await page.waitForFunction(() => document.querySelectorAll("button").length > 0 && [...document.querySelectorAll("button")].filter((b) => b.textContent === "Enter count").length === 2);
  const shown = await rows.allInnerTexts();
  assert.equal(shown.length, 2);
  assert.ok(shown.every((text) => !text.includes("Sona Masoori Rice")), shown.join(" | "));
  assert.ok(shown.some((text) => text.includes("Sunflower Oil")) && shown.some((text) => text.includes("Sugar S1")));

  // A count goes to the server function with the item and number only (the godown is the partner's own on the server).
  await oil.getByRole("button", { name: "Enter count" }).click();
  await oil.getByRole("textbox").first().fill("11");
  const before = serverCalls.length;
  await oil.getByRole("button", { name: "Save count" }).click();
  await page.getByText("Count was not saved").or(page.getByText("Count saved", { exact: true })).first().waitFor({ timeout: 15_000 });
  const call = serverCalls.slice(before).find((entry) => entry.body.includes("ZI-oil"));
  assert.ok(call, `server function called: ${JSON.stringify(serverCalls.slice(before)).slice(0, 300)}`);
  assert.ok(call.body.includes("11") && !call.body.includes("BR-CLK"), "item and count, no godown from the browser");
  await page.context().close();
});

test("on a phone the count page fits the screen", async () => {
  const { page } = await partnerPage({ viewport: { width: 375, height: 812 } });
  await page.goto(`${BASE}/partner/stock-count`, { waitUntil: "networkidle" });
  await page.getByRole("status", { name: "Today's count" }).waitFor();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.ok(overflow <= 0, `no sideways scroll (${overflow}px)`);
  await page.context().close();
});

// 8 Dec 2026 (owner: Challakere counted 53 bags of Sugar S1 and the website went to 0, "Currently out of stock"): Zoho
// still had 59 sold bags at the godown, waiting for pickup. The count lists those orders and asks, for each, whether
// its bags are in the count. The server functions are answered here with made-up orders (nothing live is touched).
test("the count asks about sold bags waiting for pickup and sends each answer", async () => {
  const { page, serverCalls } = await partnerPage();
  const ORDERS = [
    { orderId: "00000000-0000-4000-8000-000000000001", orderNo: "GB-TEST-1", customer: "Test Customer A", bags: 40, paid: true, placedAt: new Date(Date.now() - 86_400_000).toISOString(), handedOverAt: null },
    { orderId: "00000000-0000-4000-8000-000000000002", orderNo: "GB-TEST-2", customer: "Test Customer B", bags: 19, paid: false, placedAt: new Date(Date.now() - 3_600_000).toISOString(), handedOverAt: null },
  ];
  await page.route(`${BASE}/_serverFn/**`, async (route) => {
    const body = route.request().postData() ?? "";
    const reply = (result) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ result, context: {} }) });
    if (body.includes("reason")) {
      return reply({ id: "00000000-0000-4000-8000-0000000000c1", productName: "Sugar S1", counted: 53, zohoStock: 112, found: 112, difference: 0, flagged: false, soldWaiting: 59, soldNotCounted: 59 });
    }
    if (body.includes("ZI-sugar")) return reply({ byProduct: {}, orders: ORDERS });
    return reply({ byProduct: { "ZI-sugar": { bags: 59, orders: 2 } }, orders: [] });
  });
  await page.goto(`${BASE}/partner/stock-count`, { waitUntil: "networkidle" });
  const sugar = page.locator('[data-count-item="ZI-sugar"]');
  await sugar.locator("[data-sold-waiting]").getByText("Sold, waiting for pickup: 59").waitFor();
  assert.match(await sugar.innerText(), /7\s*on website/);
  assert.equal(await page.locator('[data-count-item="ZI-oil"] [data-sold-waiting]').count(), 0, "only items with sold bags waiting");

  await sugar.getByRole("button", { name: "Enter count" }).click();
  await sugar.getByRole("textbox").first().fill("53");
  const orders = sugar.locator("[data-sold-orders]");
  await orders.getByText("Sold, waiting for pickup: 59").waitFor();
  const first = orders.locator('[data-sold-order="GB-TEST-1"]');
  const second = orders.locator('[data-sold-order="GB-TEST-2"]');
  assert.match(await first.innerText(), /GB-TEST-1[\s\S]*Quantity: 40[\s\S]*Test Customer A[\s\S]*Paid/);
  assert.match(await second.innerText(), /Quantity: 19[\s\S]*Not paid yet/);
  const save = sugar.getByRole("button", { name: "Save count" });
  assert.equal(await save.isDisabled(), true, "every order must be answered first");

  // The 8 Dec case: none of the sold bags were counted. Each order can be answered on its own or all together.
  await first.getByRole("button", { name: "Counted them" }).click();
  assert.equal(await first.getByRole("button", { name: "Counted them" }).getAttribute("aria-pressed"), "true");
  assert.equal(await save.isDisabled(), true, "one order still unanswered");
  await orders.getByRole("button", { name: "All counted" }).click();
  await orders.getByRole("button", { name: "None counted" }).click();
  assert.equal(await first.getByRole("button", { name: "Not counted" }).getAttribute("aria-pressed"), "true");
  assert.equal(await save.isDisabled(), false);
  // 9 Dec 2026: no preview of a stock change, the count changes nothing.
  assert.equal(await sugar.locator("[data-count-preview]").count(), 0);
  if (process.env.SHOT_DIR) await page.screenshot({ path: join(process.env.SHOT_DIR, "count-sold-waiting.png"), fullPage: true });

  const before = serverCalls.length;
  await save.click();
  const result = sugar.locator("[data-count-result]");
  await result.getByText("Count saved for head office").waitFor();
  await result.getByText("Zoho stock at your godown: 112").waitFor();
  await result.getByText("Your count: 53 + 59 sold, waiting for pickup (not counted) = 112").waitFor();
  assert.equal(await result.locator("[data-count-difference]").innerText(), "Matches Zoho");
  await result.getByText("Stock in Zoho and on the website did not change.").waitFor();
  const call = serverCalls.slice(before).find((entry) => entry.body.includes("reason"));
  assert.ok(call, "the count went to the server");
  assert.ok(call.body.includes("ZI-sugar") && call.body.includes("53") && !call.body.includes("BR-CLK"));
  assert.ok(ORDERS.every((order) => call.body.includes(order.orderId)), "an answer for every order");
  if (process.env.SHOT_DIR) await page.screenshot({ path: join(process.env.SHOT_DIR, "count-sold-saved.png"), fullPage: true });
  await page.context().close();
});
