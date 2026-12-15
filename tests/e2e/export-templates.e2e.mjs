// End-to-end checks in a real browser (Playwright) of the client's 14 Dec 2026 request, with Zoho Books' "Edit Export
// Template" open: filters, templates and the file format when an admin exports. Static demo build; nothing live is
// touched. Same set-up as the other e2e files:
//
//   VITE_STATIC_DATA_MODE=true VITE_SUPABASE_URL=http://127.0.0.1:9 VITE_SUPABASE_PUBLISHABLE_KEY=demo npm run build
//   PORT=5331 KEEP_WARM_URL=off SUPABASE_URL=http://127.0.0.1:9 SUPABASE_PUBLISHABLE_KEY=demo node .output/server/index.mjs
//   PLAYWRIGHT_PATH=<node_modules folder holding playwright-core> BASE_URL=http://localhost:5331 \
//     CHROME_PATH="C:/Program Files/Google/Chrome/Application/chrome.exe" node --test tests/e2e/export-templates.e2e.mjs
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
  });
  await page.goto(`${BASE}/admin/orders`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: /Export CSV/ }).first().click();
  const dialog = page.locator("[data-export-dialog]");
  await dialog.waitFor();
  return { page, dialog };
}
const count = async (dialog) => {
  const text = await dialog.locator("[data-export-count]").innerText();
  const m = /([\d,]+) of ([\d,]+) rows · (\d+) columns/.exec(text);
  return { shown: Number(m[1].replace(/,/g, "")), all: Number(m[2].replace(/,/g, "")), columns: Number(m[3]) };
};

test("Export opens the Zoho-style dialog: data from, filter by, template, format, personal information", async () => {
  const { page, dialog } = await adminOrders();
  const text = await dialog.innerText();
  for (const part of ["Export Orders", "Data from", "Specific period", "Filter by", "Add a condition", "Export template", "New Template",
    "Export file format", "CSV (Comma Separated Value)", "XLSX (Microsoft Excel)", "Include sensitive personal information while exporting"]) {
    assert.ok(text.includes(part), part);
  }
  const before = await count(dialog);
  assert.ok(before.all > 0 && before.shown === before.all, JSON.stringify(before));
  assert.equal(before.columns, 19); // 15 Dec 2026: + Stock, Stock set by

  // Filter by: untick one order status; fewer rows.
  const status = dialog.locator('[data-export-choice="Order Status"] button[aria-pressed]').first();
  await status.click();
  assert.equal(await status.getAttribute("aria-pressed"), "false");
  const afterTick = await count(dialog);
  assert.ok(afterTick.shown < before.all, JSON.stringify(afterTick));
  assert.match(await dialog.locator("[data-export-count]").innerText(), /Filters \(1\)/);

  // Specific period with a preset.
  await dialog.getByLabel("Specific period").check();
  await dialog.locator("[data-export-period]").waitFor();
  await dialog.getByRole("button", { name: "This financial year" }).click();
  assert.match(await dialog.getByLabel("Start date").inputValue(), /^\d{4}-04-01$/);

  // A condition: Total above 1.
  await dialog.locator("[data-add-condition]").click();
  const condition = dialog.locator("[data-export-condition]").first();
  await condition.getByLabel("Column", { exact: true }).selectOption("Total (INR)");
  await condition.getByLabel("Condition", { exact: true }).selectOption("gt");
  await condition.getByLabel("Value", { exact: true }).fill("1");

  // Personal details off: Phone and Email leave the file.
  await dialog.locator("[data-export-pii]").uncheck();
  assert.equal((await count(dialog)).columns, 17);
  assert.match(await dialog.innerText(), /Left out \(personal information\): Phone, Email/);

  // Clear filters puts every row back.
  await dialog.getByRole("button", { name: "Clear filters" }).click();
  assert.equal((await count(dialog)).shown, before.all);
  await page.context().close();
});

test("New Template: choose, rename and order fields; Save and Select; the file has exactly those columns", async () => {
  const { page, dialog } = await adminOrders();
  await dialog.locator("[data-new-template]").click();
  const editor = dialog.locator("[data-template-editor]");
  await editor.waitFor();
  assert.match(await dialog.innerText(), /New Export Template[\s\S]*Template Name\*[\s\S]*FIELD NAME IN GRAIN BAZAR[\s\S]*FIELD NAME IN EXPORT FILE/i);
  // Save without a name: refused like Zoho.
  await dialog.locator("[data-template-save]").click();
  await page.getByText("Enter a template name").first().waitFor();

  await editor.getByLabel("Template Name").fill("GST");
  // Keep three fields: remove the rest.
  const rows = editor.locator("[data-template-row]");
  while ((await rows.count()) > 3) await rows.last().getByLabel("Remove field").click();
  // The first three are Order ID, Date, Customer; a field already in the list cannot be picked twice (as in Zoho).
  assert.equal(await rows.nth(0).getByLabel("Field 1").evaluate((select) => [...select.options].find((o) => o.value === "Date").disabled), true);
  await rows.nth(0).getByLabel("Column name 1").fill("Invoice Number");
  await rows.nth(1).getByLabel("Column name 2").fill("Invoice Date");
  await rows.nth(2).getByLabel("Field 3").selectOption("Total (INR)");
  await rows.nth(2).getByLabel("Column name 3").fill("Total");
  // Arrow: Total goes first.
  await rows.nth(2).getByLabel("Move up").click();
  await rows.nth(1).getByLabel("Move up").click();
  await dialog.locator("[data-template-save]").click();

  await dialog.locator("[data-export-template]").waitFor();
  const chosen = await dialog.locator("[data-export-template]").evaluate((select) => select.options[select.selectedIndex].text);
  assert.equal(chosen, "GST (3 fields)");
  assert.equal((await count(dialog)).columns, 3);
  // The template is kept for next time (static demo: this browser).
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("gb-export-templates") ?? "{}"));
  assert.deepEqual(saved.orders[0].fields, [{ source: "Total (INR)", label: "Total" }, { source: "Order ID", label: "Invoice Number" }, { source: "Date", label: "Invoice Date" }]);

  const [download] = await Promise.all([page.waitForEvent("download"), dialog.locator("[data-export-go]").click()]);
  assert.equal(download.suggestedFilename(), "Orders_Export.csv");
  const csv = readFileSync(await download.path(), "utf8").replace(/^\uFEFF/, "");
  assert.equal(csv.split("\r\n")[0], "Total,Invoice Number,Invoice Date");
  await page.context().close();
});

test("XLSX: the same choices make an Excel file", async () => {
  const { page, dialog } = await adminOrders();
  await dialog.getByLabel("XLSX (Microsoft Excel)").check();
  const [download] = await Promise.all([page.waitForEvent("download"), dialog.locator("[data-export-go]").click()]);
  assert.equal(download.suggestedFilename(), "Orders_Export.xlsx");
  const bytes = readFileSync(await download.path());
  assert.equal(bytes.subarray(0, 2).toString(), "PK", "a zip (xlsx) file");
  await page.context().close();
});

test("phone width: the dialog fits without sideways scroll", async () => {
  const { page, dialog } = await adminOrders({ width: 390, height: 844 });
  const box = await dialog.boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width <= 390, JSON.stringify(box));
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  await page.context().close();
});
