// Admin › Customers › Daily order limits (7 Dec 2026, owner: "item showing 2 times"), in a real browser (Playwright)
// against the static demo build; nothing live is touched. Build and serve the demo as in tests/e2e/reports.e2e.mjs, then:
//
//   PLAYWRIGHT_PATH=<node_modules folder holding playwright-core> BASE_URL=http://localhost:5331 \
//     CHROME_PATH="C:/Program Files/Google/Chrome/Application/chrome.exe" node --test tests/e2e/daily-limits.e2e.mjs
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

test("the limit picker lists each item once, never Zoho's copy", async () => {
  const context = await browser.newContext({ viewport: { width: 1366, height: 900 }, timezoneId: "Asia/Kolkata", locale: "en-IN" });
  const page = await context.newPage();
  page.on("pageerror", (error) => pageErrors.push(`${page.url()}: ${error.message}`));
  await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded" });
  await page.evaluate(() => {
    const state = JSON.parse(localStorage.getItem("sbv-state-v2") ?? "{}");
    localStorage.setItem("sbv-state-v2", JSON.stringify({ ...state, user: { id: "A1", name: "Test Admin", email: "admin@test.local", role: "admin" } }));
  });
  await page.goto(`${BASE}/admin/customers`, { waitUntil: "networkidle" });
  const form = page.getByRole("form", { name: "New daily limit" });
  await form.waitFor({ timeout: 15000 });
  const options = await form.locator("#daily-limit-item option").evaluateAll((nodes) => nodes.map((node) => ({ value: node.value, label: node.textContent?.trim() ?? "" })));
  assert.ok(options.length > 1, "items are listed");
  assert.equal(options[0].label, "All items together (orders a day)");
  const labels = options.map((option) => option.label);
  assert.equal(new Set(labels).size, labels.length, `an item listed twice: ${labels.filter((label, at) => labels.indexOf(label) !== at).join(", ")}`);
  assert.ok(options.every((option) => !option.value.startsWith("zoho")), "no Zoho copies");
  // Choosing an item lets units a day be set; all items does not.
  assert.equal(await form.getByLabel(/Units a day/).isDisabled(), true);
  await form.locator("#daily-limit-item").selectOption({ index: 1 });
  assert.equal(await form.getByLabel(/Units a day/).isDisabled(), false);
  await context.close();
});

test("no page threw an error", () => {
  assert.deepEqual(pageErrors, []);
});
