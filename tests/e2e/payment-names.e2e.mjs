// End-to-end checks in a real browser (Playwright) of the owner's 15 Dec 2026 request on UPI & Bank Payments: "after
// matching automatically the names are not getting … need the names also accurately". Static demo build (the demo bank
// feed holds lines shaped like the live IDFC Challakere ones); nothing live is touched:
//
//   VITE_STATIC_DATA_MODE=true VITE_SUPABASE_URL=http://127.0.0.1:9 VITE_SUPABASE_PUBLISHABLE_KEY=demo npm run build
//   PORT=5334 KEEP_WARM_URL=off SUPABASE_URL=http://127.0.0.1:9 SUPABASE_PUBLISHABLE_KEY=demo node .output/server/index.mjs
//   PLAYWRIGHT_PATH=<node_modules folder holding playwright-core> BASE_URL=http://localhost:5334 \
//     CHROME_PATH="C:/Program Files/Google/Chrome/Application/chrome.exe" node --test tests/e2e/payment-names.e2e.mjs
import { test, after, before } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const BASE = process.env.BASE_URL ?? "http://localhost:5334";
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

// A payment checked and paid (its bank line matched: N J Vam paid for Vamshi), one waiting for its check whose money is
// already in the bank from another name (RAGHAVEN for Raghu Guptha), and one waiting whose money is not in the bank feed.
const SUBMISSIONS = [
  { orderNo: "CLK-577522-141226-120242", amount: 21624, utr: "663540855897", customer: "Vamshi Krishna NJ", submittedAt: "2026-12-14T06:30:00.000Z", status: "confirmed", reviewedAt: "2026-12-14T07:00:00.000Z", note: "Checked against bank statement", reviewedById: "A1", reviewedBy: "Office Admin" },
  { orderNo: "CLK-577522-121226-193426", amount: 5406, utr: "730109637918", customer: "Raghu Guptha", submittedAt: "2026-12-14T08:30:00.000Z", status: "submitted" },
  { orderNo: "CLK-577522-151226-090909", amount: 1200, utr: "444455556666", customer: "Ramesh", submittedAt: "2026-12-15T03:30:00.000Z", status: "submitted" },
];

async function admin(path, viewport = { width: 1440, height: 900 }) {
  const context = await browser.newContext({ viewport, timezoneId: "Asia/Kolkata", locale: "en-IN" });
  await context.route(`${SUPABASE}/**`, (route) => route.request().method() === "OPTIONS"
    ? route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" } })
    : route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: "[]" }));
  const page = await context.newPage();
  page.on("pageerror", (error) => { if (!/Minified React error #418/.test(error.message)) pageErrors.push(`${page.url()}: ${error.message}`); });
  await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded" });
  await page.evaluate((submissions) => {
    const state = JSON.parse(localStorage.getItem("sbv-state-v2") ?? "{}");
    localStorage.setItem("sbv-state-v2", JSON.stringify({ ...state, user: { id: "A1", name: "Office Admin", email: "admin@test.local", role: "admin" } }));
    localStorage.setItem("gb-demo-upi-submissions", JSON.stringify(submissions));
  }, SUBMISSIONS);
  await page.goto(`${BASE}${path}`, { waitUntil: "networkidle" });
  return page;
}

test("Payments & Matching: every bank feed line shows the customer and who paid, with the name check", async () => {
  const page = await admin("/admin/payments");
  await page.locator("#bank-feed-match").waitFor();
  const matched = page.locator('[data-bank-feed-matched] [data-bank-feed-line="matched"]');
  assert.match(await matched.locator("[data-line-customer]").innerText(), /Vamshi Krishna NJ/);
  assert.match(await matched.locator("[data-line-payer]").innerText(), /N J Vam\s*Same as customer/);
  const lines = page.locator("[data-bank-feed-account] [data-bank-feed-line]");
  const texts = await lines.evaluateAll((rows) => rows.map((row) => row.textContent));
  assert.match(texts[0], /MR Commercials[\s\S]*M R COMMERCIALS[\s\S]*Same as customer/, "a firm paying from its own account");
  assert.match(texts[1], /Raghu Guptha[\s\S]*RAGHAVEN[\s\S]*Different name · check/);
  assert.match(texts[2], /No name in the bank line/);
  assert.match(texts[3], /Sairam Traders[\s\S]*SAVITHA[\s\S]*Different name · check/, "the business name shows under the customer");
  // The different-name badge says why on hover.
  assert.match(await lines.nth(1).locator('[data-payer="different"] [title]').last().getAttribute("title"), /The bank says RAGHAVEN paid; the order is in the name of Raghu Guptha/);
  await page.context().close();
});

test("UPI & Bank Payments: checked payments show the customer and the bank's payer; waiting ones show money already in the bank", async () => {
  const page = await admin("/admin/upi-payments");
  const checked = page.locator('[data-checked-row="CLK-577522-141226-120242"]');
  await checked.waitFor();
  assert.match(await checked.locator("[data-checked-customer]").innerText(), /Vamshi Krishna NJ/);
  await page.waitForFunction(() => /N J Vam/.test(document.querySelector('[data-checked-row="CLK-577522-141226-120242"] [data-checked-payer]')?.textContent ?? ""));
  assert.match(await checked.locator("[data-checked-payer]").innerText(), /N J Vam\s*Same as customer/);
  // Headings people see (the tick box and Delete columns have screen-reader names only).
  const heads = await page.locator("#checked-payments thead th").evaluateAll((cells) => cells.filter((cell) => !cell.querySelector(".sr-only")).map((cell) => cell.textContent.trim().toUpperCase()));
  assert.deepEqual(heads, ["CHECKED", "ORDER", "CUSTOMER", "AMOUNT", "UTR", "PAID BY (BANK)", "APPROVED BY", "RESULT"]);
  // Waiting for the office: this UTR and amount are already in the bank, from another name.
  const waitingRaghu = page.locator("tr", { has: page.locator("text=CLK-577522-121226-193426") }).filter({ has: page.locator("[data-waiting-bank]") });
  const bank = await waitingRaghu.locator("[data-waiting-bank]").innerText();
  assert.match(bank, /Arrived 14 Dec/);
  assert.match(bank, /RAGHAVEN\s*Different name · check/);
  const waitingRamesh = page.locator("tr", { has: page.locator("text=CLK-577522-151226-090909") }).filter({ has: page.locator("[data-waiting-bank]") });
  assert.equal((await waitingRamesh.locator("[data-waiting-bank]").innerText()).trim(), "Not seen yet");
  await page.context().close();
});

test("Phone width: the payment lists scroll inside their boxes, not the page", async () => {
  for (const path of ["/admin/upi-payments", "/admin/payments"]) {
    const page = await admin(path, { width: 375, height: 812 });
    await page.waitForTimeout(500);
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(wide <= 1, `${path} is ${wide}px wider than the phone`);
    await page.context().close();
  }
});
