// End-to-end checks in a real browser (Playwright) of Admin › Payments & Matching › Zoho bank feed matched by UTR (owner,
// 15 Dec 2026: "need automatic match should happen based on UTR"). Static demo build: the demo state of the IDFC-CLK
// bank lines; nothing live is touched. Same set-up as gst-reports.e2e.mjs:
//   PLAYWRIGHT_PATH=... BASE_URL=http://localhost:5332 CHROME_PATH=... node --test tests/e2e/bank-feed-match.e2e.mjs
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

async function adminPayments(viewport = { width: 1366, height: 900 }) {
  const context = await browser.newContext({ viewport, timezoneId: "Asia/Kolkata", locale: "en-IN" });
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
  await page.goto(`${BASE}/admin/payments`, { waitUntil: "networkidle" });
  await page.locator("#bank-feed-match").waitFor();
  return page;
}

test("bank feed panel: matched by UTR, pre-order advances on their way, reasons for lines left, Match now, on/off", async () => {
  const page = await adminPayments();
  await page.getByText("Zoho bank feed matched by UTR").waitFor();
  // The ₹21,624 · …897 line the owner pointed at is matched to the payment with the same reference.
  const matched = page.locator("[data-bank-feed-matched]");
  const done = matched.locator('[data-bank-feed-line="matched"]');
  assert.equal(await done.count(), 1);
  const doneText = await done.innerText();
  assert.match(doneText, /₹21,624\.00/);
  assert.match(doneText, /663540855897/);
  assert.match(doneText, /CLK-577522-141226-120242/);
  // Pre-order payments: being recorded in Zoho as advances, matched next run.
  const account = page.locator("[data-bank-feed-account]");
  assert.match(await account.innerText(), /IDFC-CLK-60000000900/);
  const recording = account.locator('[data-bank-feed-line="recording"]');
  assert.equal(await recording.count(), 2);
  assert.match(await recording.first().innerText(), /HDFCH01475559684[\s\S]*Recording in Zoho/);
  // Lines left for a person say why.
  const left = account.locator('[data-bank-feed-line="skipped"]');
  assert.equal(await left.count(), 2);
  assert.match(await left.nth(0).innerText(), /No website payment has this UTR/);
  assert.match(await left.nth(1).innerText(), /different amount/);
  // The rules are explained.
  const words = await page.locator("#bank-feed-match").innerText();
  assert.match(words, /same UTR and the same amount/);
  assert.match(words, /Pre-order payments are recorded in Zoho Books at once, as the customer's advance/);
  // Match now runs and says so.
  await page.locator("[data-bank-feed-run]").click();
  await page.getByText("Checked: nothing new to match").waitFor();
  assert.match(await page.locator("[data-bank-feed-last]").innerText(), /Last checked .*Admin \(Match now\)/);
  // Automatic on by default; can be switched off and on.
  const auto = page.locator("[data-bank-feed-auto]");
  assert.equal(await auto.getAttribute("data-bank-feed-auto"), "on");
  await auto.click();
  await page.getByText("Automatic matching is off").waitFor();
  assert.equal(await auto.getAttribute("data-bank-feed-auto"), "off");
  assert.equal((await auto.innerText()).trim(), "Automatic: Off");
  await auto.click();
  await page.waitForFunction(() => document.querySelector("[data-bank-feed-auto]")?.getAttribute("data-bank-feed-auto") === "on");
  await page.context().close();
});

test("bank feed panel on a phone: no sideways scroll of the page", async () => {
  const page = await adminPayments({ width: 375, height: 812 });
  await page.locator("[data-bank-feed-matched]").scrollIntoViewIfNeeded();
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(wide <= 1, `page is ${wide}px wider than the phone`);
  await page.context().close();
});
