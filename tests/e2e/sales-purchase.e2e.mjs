// End-to-end checks in a real browser (Playwright) of Admin › Reports › Sales & purchase side by side and the quick
// period picks (client, 14 Dec 2026: "this both also side by side need to be trackable on any specific day and also
// the fully fledged custom selections ... with respect to the fields side by side ... accurately based on filters").
// Static demo build (the office's lorry book moved to this month: lorries 148, 169, 151, 162 bought and sold, 170 not
// sold); nothing live is touched. Same set-up as report-registers.e2e.mjs:
//   PLAYWRIGHT_PATH=... BASE_URL=http://localhost:5332 CHROME_PATH=... node --test tests/e2e/sales-purchase.e2e.mjs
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

const thisMonth = async (page) => {
  await page.locator('[data-period-preset="this_month"]').click();
  await page.locator("[data-side-by-side]").waitFor();
};
const lines = async (page) => page.locator("[data-side-row]").evaluateAll((rows) => rows.map((r) => r.getAttribute("data-side-row")));

test("opens on today; This month shows every lorry with its purchase next to its sale", async () => {
  const page = await admin("/admin/sales-purchase", "[data-side-filters]");
  assert.equal(await page.locator('[data-period-mode="day"]').getAttribute("aria-pressed"), "true", "opens on a single day");
  assert.equal(await page.locator('[data-period-preset="today"]').getAttribute("aria-pressed"), "true");
  await thisMonth(page);
  assert.equal(await page.locator('[data-period-preset="this_month"]').getAttribute("aria-pressed"), "true");
  assert.deepEqual(await lines(page), ["148", "169", "151", "162", "170"]);
  const table = await page.locator("[data-side-by-side]").innerText();
  // Stock no. first (lorry 151 has no batch: its lorry no.), the payment dates, days late, delay cost, the result, and the profit or loss last.
  assert.match(table, /Serial 151\s+\d{2}\/\d{2}\/\d{4}\s+PO-\d{6}0151\s+JAYESH TRADERS\s+₹19,40,558\.00\s+\d{2}\/\d{2}\/\d{4}\s+INV-\d{6}0151\s+VRISHABH TRADERS\s+₹19,40,558\.00\s+₹0\.00\s+\d{2}\/\d{2}\/\d{4}\s+\d{2}\/\d{2}\/\d{4}\s+\d{2}\/\d{2}\/\d{4}\s+0\s+₹0\.00\s+Rotation \(T\.O\.T\)\s+₹0\.00/);
  // Lorry 148 is the client's note: 5 credit days, paid 4 days late, ₹4,777 ÷ 5 = ₹955.40 a day × 4 = ₹3,821.60.
  assert.match(await page.locator('[data-side-row="148"]').innerText(), /\s4\s+₹3,821\.60\s+Profit\s+₹4,777\.00$/);
  assert.match(await page.locator('[data-side-row="148"]').innerText(), /^HO-\d{6}-01\s/, "lorry 148's stock no. from the Batches page");
  assert.match(await page.locator('[data-side-row="169"]').innerText(), /Profit · money due\s+₹788\.25$/);
  assert.match(table, /170[\s\S]*Not sold yet/);
  // Footer: the last column added up (each lorry), and under it the two columns' totals taken away.
  assert.match(await page.locator("[data-side-total]").innerText(), /^Total \(in period\)[\s\S]*₹74,76,000\.60[\s\S]*₹64,31,514\.00[\s\S]*₹10,343\.00$/);
  assert.match(await page.locator("[data-side-minus]").innerText(), /^SALE TOTAL − PURCHASE TOTAL\s+−₹10,44,486\.60$/i);
  assert.match(await page.locator("[data-side-totals-note]").innerText(), /differ by −₹10,54,829\.60: 1 stock not sold yet \(purchase ₹10,54,829\.60\)/);
  assert.match(await page.locator("[data-side-pnl]").innerText(), /₹10,343\.00[\s\S]*3 profit ₹10,343\.00 · 0 loss ₹0\.00 · 1 T\.O\.T · 1 money due/);
  const cards = await page.locator("main").innerText();
  assert.match(cards, /5 purchase orders/);
  assert.match(cards, /4 invoices/);
  assert.match(cards, /4 bought & sold · 1 not sold yet · 0 sold without PO/);
  await page.context().close();
});

test("any specific day: totals by day, then click the day of lorry 151", async () => {
  const page = await admin("/admin/sales-purchase", "[data-side-filters]");
  await thisMonth(page);
  await page.locator('[data-show-by="day"]').click();
  const compare = await page.locator("[data-side-compare]").innerText();
  assert.match(compare, /Total\s+5\s+₹74,76,000\.60\s+4\s+₹64,31,514\.00/);
  await page.locator('[data-compare-row$="-11"]').click();
  assert.equal(await page.locator('[data-period-mode="day"]').getAttribute("aria-pressed"), "true");
  assert.match(await page.locator("[data-period-label]").innerText(), /11\/\d{2}\/\d{4} to 11\/\d{2}\/\d{4}/);
  assert.deepEqual(await lines(page), ["151"]);
  assert.equal(await page.locator('[data-side-row="151"]').getAttribute("data-counted"), "Both");
  assert.match(await page.locator("[data-side-total]").innerText(), /₹19,40,558\.00[\s\S]*₹0\.00/);
  await page.context().close();
});

test("filters apply to both sides: vendor, lines not sold, payment, search, clear", async () => {
  const page = await admin("/admin/sales-purchase", "[data-side-filters]");
  await thisMonth(page);
  await page.locator('[data-side-filter="vendor"]').selectOption({ label: "SANDEEP TRADERS" });
  assert.deepEqual(await lines(page), ["148", "170"]);
  await page.locator('[data-side-filter="match"]').selectOption("bought");
  assert.deepEqual(await lines(page), ["170"]);
  assert.match(await page.locator("[data-side-reset]").innerText(), /Clear 2 filters/);
  await page.locator("[data-side-reset]").click();
  assert.deepEqual(await lines(page), ["148", "169", "151", "162", "170"]);
  await page.locator('[data-side-filter="search"]').fill("0169");
  assert.deepEqual(await lines(page), ["169"]);
  await page.locator("[data-side-reset]").click();
  await page.locator('[data-side-filter="min"]').fill("15,00,000");
  assert.deepEqual(await lines(page), ["148", "151", "162"]);
  await page.context().close();
});

test("fields chosen for each side make the file", async () => {
  const page = await admin("/admin/sales-purchase", "[data-side-filters]");
  await thisMonth(page);
  await page.locator("[data-side-fields-open]").click();
  await page.locator('[data-side-field="p_tds"]').check();
  await page.locator('[data-side-field="s_receipts"]').check();
  await page.locator('[data-side-field="p_qty"]').check();
  await page.locator('[data-side-field="s_balance"]').uncheck();
  assert.match(await page.locator("[data-side-fields-open]").innerText(), /Fields \(19\)/);
  // Download opens the export dialog (day/week/month, totals, template) like every admin export.
  await page.locator("[data-download-register]").click();
  const dialog = page.locator("[data-export-dialog]");
  await dialog.waitFor();
  const [file] = await Promise.all([page.waitForEvent("download"), dialog.locator("[data-export-go]").click()]);
  assert.match(file.suggestedFilename(), /^sales-purchase-\d{4}-\d{2}-01-to-\d{4}-\d{2}-\d{2}\.csv$/);
  const rows = (await csvOf(file)).filter(Boolean);
  const head = cells(rows[0]);
  assert.deepEqual(head, ["Stock no.", "PO date", "PO no.", "Vendor", "Quantity", "TDS withheld", "Purchase with GST", "Invoice date", "Invoice no.", "Customer",
    "Sale with GST", "Payments received", "Start (paid to vendor)", "Due date (invoice)", "End (payment received)", "Days late", "Delay cost (profit a day × days late)",
    "Result", "Profit / loss (sale − purchase)", "In the totals"]);
  const r151 = cells(rows.find((l) => /PO-\d{6}0151/.test(l)));
  assert.equal(r151[head.indexOf("Purchase with GST")], "1940558");
  assert.equal(r151[head.indexOf("Profit / loss (sale − purchase)")], "0");
  assert.equal(r151[head.indexOf("Result")], "Rotation (T.O.T)");
  assert.equal(r151.at(-1), "Both");
  assert.equal(r151[0], "Serial 151", "no batch: the serial no. goes in the file too");
  const r148 = cells(rows.find((l) => /PO-\d{6}0148/.test(l)));
  assert.equal(r148[head.indexOf("Delay cost (profit a day × days late)")], "3821.6");
  assert.equal(cells(rows.find((l) => /PO-\d{6}0170/.test(l))).at(-1), "Purchase");
  // Without a saved template the page opens with the usual fields again (templates keep choices; see the next test).
  await page.reload({ waitUntil: "networkidle" });
  assert.match(await page.locator("[data-side-fields-open]").innerText(), /Fields \(17\)/);
  await page.context().close();
});

test("two lists next to each other; phone width has no sideways scroll", async () => {
  const page = await admin("/admin/sales-purchase", "[data-side-filters]");
  await thisMonth(page);
  await page.locator('[data-side-layout="lists"]').click();
  assert.match(await page.locator('[data-side-list="purchase"]').innerText(), /Purchases \(5\)/);
  const sales = await page.locator('[data-side-list="sale"]').innerText();
  assert.match(sales, /Sales \(4\)/);
  // The lorry's own fields stay in the lists (client, 14 Dec 2026: "ok with representation now but lost those data columns").
  assert.match(sales, /DAYS LATE[\s\S]*DELAY COST \(PROFIT A DAY × DAYS LATE\)[\s\S]*RESULT[\s\S]*PROFIT \/ LOSS \(SALE − PURCHASE\)/i);
  assert.match(await page.locator('[data-side-list-row="148"]').last().innerText(), /\s4\s+₹3,821\.60\s+Profit\s+₹4,777\.00$/);
  assert.match(await page.locator('[data-side-list="purchase"]').innerText(), /HO-\d{6}-01[\s\S]*Serial 151/);
  assert.match(await page.locator('[data-side-list-total="sale"]').innerText(), /₹64,31,514\.00[\s\S]*₹10,343\.00$/);
  assert.match(await page.locator('[data-side-list="sale"] [data-side-minus]').innerText(), /SALE TOTAL − PURCHASE TOTAL\s+−₹10,44,486\.60$/i);
  assert.match(await page.locator("[data-side-lists-minus]").innerText(),
    /SALE TOTAL − PURCHASE TOTAL\s+₹64,31,514\.00 − ₹74,76,000\.60 =\s+−₹10,44,486\.60[\s\S]*Profit \/ loss of the stocks\s+₹10,343\.00[\s\S]*Delay cost\s+₹3,821\.60/i);
  assert.match(await page.locator("[data-side-totals-note]").innerText(), /1 stock not sold yet/);
  await page.context().close();
  const phone = await admin("/admin/sales-purchase", "[data-side-filters]", { width: 390, height: 844 });
  await thisMonth(phone);
  assert.equal(await phone.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  await phone.context().close();
});

test("quick picks on the other reports: Last month, Yesterday, This financial year", async () => {
  const page = await admin("/admin/sales-register", "[data-sales-register]");
  await page.locator('[data-period-preset="last_month"]').click();
  assert.equal(await page.locator('[data-period-mode="month"]').getAttribute("aria-pressed"), "true");
  assert.equal(await page.locator('[data-period-preset="last_month"]').getAttribute("aria-pressed"), "true");
  assert.match(await page.locator("[data-period-label]").innerText(), /01\/\d{2}\/\d{4} to \d{2}\/\d{2}\/\d{4}/);
  await page.locator('[data-period-preset="yesterday"]').click();
  assert.equal(await page.locator('[data-period-mode="day"]').getAttribute("aria-pressed"), "true");
  await page.locator('[data-period-preset="this_fy"]').click();
  assert.match(await page.locator("[data-period-label]").innerText(), /01\/04\/\d{4} to 31\/03\/\d{4}/);
  await page.locator('[data-period-preset="last_7"]').click();
  assert.equal(await page.locator('[data-period-mode="custom"]').getAttribute("aria-pressed"), "true");
  await page.context().close();
});

test("templates: save with my own name, open with it by default, use, rename, stop default, delete", async () => {
  const page = await admin("/admin/sales-purchase", "[data-side-templates]");
  const pill = (name) => page.locator(`[data-side-template="${name}"]`);
  // The built-in set is the default until a template is made one.
  assert.equal(await pill("Usual fields").getAttribute("aria-pressed"), "true");
  assert.equal(await pill("Usual fields").getAttribute("data-default"), "");
  await thisMonth(page);
  await page.locator('[data-side-filter="vendor"]').selectOption({ label: "JAYESH TRADERS" });
  await page.locator("[data-side-fields-open]").click();
  await page.locator('[data-side-field="p_tds"]').check();
  await page.locator('[data-side-field="s_receipts"]').check();
  // Straight from the field chooser.
  await page.locator("[data-side-fields-save-template]").click();
  await page.locator("[data-side-template-name]").fill("Daily lorry check");
  await page.locator("[data-side-template-default]").check();
  await page.locator("[data-side-template-save]").click();
  await pill("Daily lorry check").waitFor();
  assert.equal(await pill("Daily lorry check").getAttribute("aria-pressed"), "true");
  assert.equal(await pill("Daily lorry check").getAttribute("data-default"), "");
  assert.equal(await pill("Usual fields").getAttribute("data-default"), null);
  // The same name again (any case) is refused.
  await page.locator("[data-side-template-new]").click();
  await page.locator("[data-side-template-name]").fill("daily LORRY check");
  await page.locator("[data-side-template-save]").click();
  assert.match(await page.locator("[data-side-template-problem]").innerText(), /already saved/);
  await page.locator("[data-side-template-form]").getByRole("button", { name: "Cancel" }).click();

  // Next time the page opens with it: fields, filter and "This month".
  await page.reload({ waitUntil: "networkidle" });
  await page.locator("[data-side-by-side]").waitFor();
  assert.equal(await pill("Daily lorry check").getAttribute("aria-pressed"), "true");
  assert.match(await page.locator("[data-side-fields-open]").innerText(), /Fields \(19\)/);
  assert.equal(await page.locator('[data-period-preset="this_month"]').getAttribute("aria-pressed"), "true");
  assert.deepEqual(await lines(page), ["169", "151", "162"]);

  // Change something: no longer the template; one click brings it back.
  await page.locator("[data-side-reset]").click();
  assert.equal(await pill("Daily lorry check").getAttribute("aria-pressed"), "false");
  await pill("Daily lorry check").click();
  assert.deepEqual(await lines(page), ["169", "151", "162"]);
  assert.equal(await pill("Daily lorry check").getAttribute("aria-pressed"), "true");

  // Manage: rename, stop it being the default, delete (asks first).
  await page.locator("[data-side-template-manage]").click();
  const row = page.locator('[data-side-template-row="Daily lorry check"]');
  await row.locator("[data-side-template-rename]").click();
  await page.locator("[data-side-template-rename-input]").fill("Jayesh lorries");
  await page.locator("[data-side-template-rename-save]").click();
  await pill("Jayesh lorries").waitFor();
  const renamed = page.locator('[data-side-template-row="Jayesh lorries"]');
  assert.match(await renamed.innerText(), /Default[\s\S]*19 fields · one line per stock · This month · 1 filter · saved .* by Office Admin/);
  await renamed.locator("[data-side-template-make-default]").click();
  await page.waitForFunction(() => document.querySelector('[data-side-template="Usual fields"]')?.hasAttribute("data-default"));
  await page.reload({ waitUntil: "networkidle" });
  await page.locator("[data-side-templates]").waitFor();
  assert.match(await page.locator("[data-side-fields-open]").innerText(), /Fields \(17\)/, "opens with the usual fields again");
  await page.locator("[data-side-template-manage]").click();
  await page.locator('[data-side-template-row="Jayesh lorries"] [data-side-template-delete]').click();
  await page.locator('[data-side-template-row="Jayesh lorries"] [data-side-template-delete-yes]').click();
  await page.waitForFunction(() => !document.querySelector('[data-side-template="Jayesh lorries"]'));
  assert.equal(await page.locator("[data-side-template-manage]").count(), 0, "nothing left to manage");
  await page.context().close();
});

test("profit and loss criteria: T.O.T, money due, profit card", async () => {
  const page = await admin("/admin/sales-purchase", "[data-side-filters]");
  await thisMonth(page);
  await page.locator('[data-side-filter="result"]').selectOption("tot");
  assert.deepEqual(await lines(page), ["151"]);
  await page.locator('[data-side-filter="result"]').selectOption("due");
  assert.deepEqual(await lines(page), ["169"]);
  await page.locator("[data-side-reset]").click();
  await page.locator("[data-side-pnl] [role=button], [data-side-pnl] button").first().click();
  assert.equal(await page.locator('[data-side-filter="result"]').inputValue(), "profit");
  assert.deepEqual(await lines(page), ["148", "169", "162"]);
  await page.context().close();
});

test("link PO ↔ invoice: take a link off, the match is suggested, tap two cards, drag a dot, Automatic", async () => {
  const page = await admin("/admin/sales-purchase", "[data-side-filters]");
  await thisMonth(page);
  await page.locator('[data-side-layout="link"]').click();
  await page.locator("[data-link-board]").waitFor();
  const arrows = () => page.locator("[data-link-arrow]").evaluateAll((a) => a.map((x) => `${x.getAttribute("data-link-arrow").replace(/-\d{6}/g, "-")}:${x.getAttribute("data-link-kind")}`));
  await page.waitForFunction(() => document.querySelectorAll("[data-link-arrow]").length === 4);
  assert.deepEqual(await arrows(), ["PO-0148>INV-0148:number", "PO-0169>INV-0169:number", "PO-0151>INV-0151:number", "PO-0162>INV-0162:number"]);
  const pair = await page.locator('[data-link-arrow*="0151>"]').getAttribute("data-link-arrow");
  const [po, inv] = pair.split(">");
  // × takes it off: kept off by hand, and the same match comes back as a suggestion.
  await page.locator(`[data-link-remove="${pair}"]`).click();
  await page.waitForFunction(() => document.querySelector('[data-link-arrow*="0151>"]')?.getAttribute("data-link-kind") === "suggested");
  assert.match((await page.locator("[data-link-count]").allInnerTexts()).join(" "), /3 linked.*2 POs without a sale.*1 invoice without a PO/);
  // Tap a PO: what would match it turns amber.
  await page.locator(`[data-link-card="po:${po}"]`).click();
  assert.equal(await page.locator(`[data-link-card="inv:${inv}"]`).getAttribute("data-link-state"), "maybe");
  await page.locator("[data-link-cancel]").click();
  // Tap PO 170, then the invoice: linked by hand (the invoice moves to 170).
  const po170 = (await page.locator('[data-link-card^="po:"]').evaluateAll((c) => c.map((x) => x.getAttribute("data-link-card")))).find((k) => k.endsWith("0170")).slice(3);
  await page.locator(`[data-link-card="po:${po170}"]`).click();
  await page.locator(`[data-link-card="inv:${inv}"]`).click();
  await page.waitForFunction((p) => document.querySelector(`[data-link-arrow="${p}"]`)?.getAttribute("data-link-kind") === "by hand", `${po170}>${inv}`);
  // Drag the invoice's dot back onto PO 151.
  const dot = await page.locator(`[data-link-card="inv:${inv}"] [data-link-handle]`).boundingBox();
  const target = await page.locator(`[data-link-card="po:${po}"]`).boundingBox();
  await page.mouse.move(dot.x + dot.width / 2, dot.y + dot.height / 2);
  await page.mouse.down();
  await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 10 });
  await page.mouse.up();
  await page.waitForFunction((p) => document.querySelector(`[data-link-arrow="${p}"]`)?.getAttribute("data-link-kind") === "by hand", pair);
  assert.deepEqual(JSON.parse(await page.evaluate(() => localStorage.getItem("gb-lorry-links"))), { [po]: [inv] });
  // Automatic: back to matching by number.
  for (const n of [po, po170]) if (await page.locator(`[data-link-reset="${n}"]`).count()) await page.locator(`[data-link-reset="${n}"]`).click();
  await page.waitForFunction((p) => document.querySelector(`[data-link-arrow="${p}"]`)?.getAttribute("data-link-kind") === "number", pair);
  assert.deepEqual(JSON.parse(await page.evaluate(() => localStorage.getItem("gb-lorry-links"))), {});
  await page.context().close();
  const phone = await admin("/admin/sales-purchase", "[data-side-filters]", { width: 390, height: 844 });
  await thisMonth(phone);
  await phone.locator('[data-side-layout="link"]').click();
  await phone.locator("[data-link-board]").waitFor();
  assert.equal(await phone.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, "link view fits a phone");
  await phone.context().close();
});

test("records per page at the bottom right (Zoho style): pick, type any number, kept for next time", async () => {
  const page = await admin("/admin/sales-purchase", "[data-side-filters]");
  await page.evaluate(() => localStorage.setItem("gb-page-size:side-by-side", "2"));
  await page.reload({ waitUntil: "networkidle" });
  await thisMonth(page);
  assert.deepEqual(await lines(page), ["148", "169"]);
  const pager = page.locator("[data-pager]");
  assert.match(await pager.innerText(), /Page 1 of 3 · 5 records[\s\S]*2 per page[\s\S]*1 – 2 of 5/);
  await pager.getByRole("button", { name: "Next" }).click();
  assert.deepEqual(await lines(page), ["151", "162"]);
  assert.match(await page.locator("[data-pager-range]").innerText(), /3 – 4 of 5/);
  // The totals are the whole period's, every page.
  assert.match(await page.locator("[data-side-total]").innerText(), /^Total \(in period, all pages\)[\s\S]*₹74,76,000\.60/);
  await page.locator("[data-page-size]").click();
  const menu = page.locator("[data-page-size-menu]");
  assert.deepEqual(await menu.locator("[data-page-size-option]").evaluateAll((o) => o.map((x) => x.textContent)), ["2 per page", "10 per page", "25 per page", "50 per page", "100 per page", "200 per page"]);
  await menu.locator("[data-page-size-input]").fill("3");
  await menu.locator("[data-page-size-input]").press("Enter");
  assert.deepEqual(await lines(page), ["148", "169", "151"]);
  assert.match(await page.locator("[data-pager-range]").innerText(), /1 – 3 of 5/);
  assert.equal(await page.evaluate(() => localStorage.getItem("gb-page-size:side-by-side")), "3");
  await page.locator("[data-page-size]").click();
  await page.locator('[data-page-size-option="25"]').click();
  assert.deepEqual(await lines(page), ["148", "169", "151", "162", "170"]);
  assert.equal(await page.locator("[data-pager]").count(), 0, "everything fits: no pager");
  await page.context().close();
});
