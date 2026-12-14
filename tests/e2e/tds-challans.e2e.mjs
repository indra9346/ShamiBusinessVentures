// End-to-end checks in a real browser (Playwright) of Admin › TDS & Challans (client, 14 Dec 2026, with the CA's
// Form 26Q "TDS-challans" sheet). Static demo build (records kept in this browser); nothing live is touched. Same
// set-up as the other e2e files (see export-templates.e2e.mjs):
//   PLAYWRIGHT_PATH=... BASE_URL=http://localhost:5331 CHROME_PATH=... node --test tests/e2e/tds-challans.e2e.mjs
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

async function adminTds(viewport = { width: 1366, height: 900 }) {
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
    localStorage.removeItem("gb-demo-tds");
  });
  await page.goto(`${BASE}/admin/tds`, { waitUntil: "networkidle" });
  await page.locator("[data-tds-quarter]").waitFor();
  return page;
}
/** The texts inside a downloaded xlsx (stored without compression, so the XML is readable as it is). */
const xlsxText = (path) => readFileSync(path).toString("utf8");

test("full flow: company TAN, deductee, deduction, challan, Form 26Q file, deductee-wise report", async () => {
  const page = await adminTds();
  for (const tab of ["Overview", "Deductions", "Challans", "Reports", "Deductees", "Company & TAN"]) assert.ok(await page.getByRole("tab", { name: tab }).isVisible(), tab);

  // Company & TAN: a wrong TAN is refused, then saved.
  await page.locator('[data-tds-tab="company"]').click();
  await page.getByLabel("Company name").fill("Shami Business Ventures Private Limited");
  await page.getByLabel("TAN", { exact: true }).fill("blrs1234");
  await page.locator("[data-save-company]").click();
  await page.getByText("TAN has 4 letters, 5 numbers, 1 letter").first().waitFor();
  await page.getByLabel("TAN", { exact: true }).fill("blrs12345a");
  assert.equal(await page.getByLabel("TAN", { exact: true }).inputValue(), "BLRS12345A", "upper case");
  await page.locator("[data-save-company]").click();
  await page.getByText("Company details saved").first().waitFor();

  // Deductee: PAN fills the deductee code (company → 13, as the CA's sheet).
  await page.locator('[data-tds-tab="deductees"]').click();
  await page.locator("[data-new-deductee]").click();
  await page.getByLabel("Deductee name").fill("Paysquare Consultancy");
  await page.getByLabel("PAN", { exact: true }).fill("aaccp2486q");
  assert.equal(await page.getByLabel("Deductee code").inputValue(), "13");
  await page.locator("[data-save-deductee]").click();
  await page.locator("[data-tds-deductees]").getByText("Paysquare Consultancy").waitFor();

  // Deduction: section → suggested rate → TDS worked out.
  const today = await page.evaluate(() => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10));
  await page.locator('[data-tds-tab="deductions"]').click();
  await page.locator("[data-new-deduction]").click();
  await page.getByLabel("Deductee", { exact: true }).selectOption({ label: "Paysquare Consultancy (AACCP2486Q)" });
  await page.getByLabel("Section").selectOption("393(1)-6(iii).D(b)");
  assert.equal(await page.getByLabel("Rate", { exact: true }).inputValue(), "10");
  await page.getByLabel("Amount paid").fill("9000");
  assert.equal(await page.getByLabel("TDS amount").inputValue(), "900");
  await page.locator("[data-save-deduction]").click();
  await page.locator("[data-tds-deductions]").getByText("Paysquare Consultancy").waitFor();
  assert.match(await page.locator("[data-tds-deductions]").innerText(), /Not paid · due/);

  // Overview: the challan to pay; record it from there.
  await page.locator('[data-tds-tab="overview"]').click();
  assert.match(await page.locator("[data-tds-to-pay]").innerText(), /393\(1\)-6\(iii\)\.D\(b\)[\s\S]*₹900/);
  await page.locator('[data-pay-section="393(1)-6(iii).D(b)"]').click();
  assert.equal(await page.locator("[data-challan-deductions] input[type=checkbox]").first().isChecked(), true, "ticked already");
  await page.getByLabel("BSR code").fill("636001");
  await page.getByLabel("Challan serial number").fill("1333");
  await page.locator("[data-save-challan]").click();
  await page.getByText("BSR code has 7 digits").first().waitFor();
  await page.getByLabel("BSR code").fill("6360014");
  await page.getByLabel("Challan serial number").fill("01333");
  await page.getByLabel("Date deposited").fill(today);
  await page.locator("[data-save-challan]").click();
  await page.getByText("Every deduction is paid by a challan.").waitFor();
  assert.match(await page.locator("[data-26q-checks]").innerText(), /Ready for the CA/);

  // Form 26Q file: the CA's tabs and values.
  const [file] = await Promise.all([page.waitForEvent("download"), page.locator("[data-download-26q]").click()]);
  assert.match(file.suggestedFilename(), /^TDS-26Q-Q\d-\d{4}-\d{2}-BLRS12345A\.xlsx$/);
  const xml = xlsxText(await file.path());
  for (const text of ['name="Challan"', 'name="Annexure"', "SHAMI BUSINESS VENTURES PRIVATE LIMITED", "BLRS12345A", "393(1)-6(iii).D(b)", "01333", "AACCP2486Q",
    "Transfer Voucher/ Challan Serial No.", "Deductee/Party Reference No"]) assert.ok(xml.includes(text), text);
  assert.match(xml, /1 {2}\(6360014, \d{2}-[A-Z][a-z]{2}-\d{4}, 01333\)/, "challan detail as in the CA's sheet");

  // Reports: deductee-wise on screen and as Excel.
  await page.locator('[data-tds-tab="reports"]').click();
  await page.locator("[data-tds-report]").getByText("Paysquare Consultancy").waitFor();
  await page.locator("[data-report-group]").first().click();
  assert.match(await page.locator("[data-tds-report]").innerText(), /6360014 · \d{2}-[A-Z][a-z]{2}-\d{4} · 01333/);
  const [report] = await Promise.all([page.waitForEvent("download"), page.locator("[data-download-report]").click()]);
  assert.match(report.suggestedFilename(), /^TDS-report-deductee-wise-Q\d-\d{4}-\d{2}\.xlsx$/);
  const rxml = xlsxText(await report.path());
  for (const text of ['name="Summary"', 'name="Annexure"', 'name="Challan"', "Total · Paysquare Consultancy", "Grand total"]) assert.ok(rxml.includes(text), text);
  for (const kind of ["Section-wise", "Challan-wise", "Month-wise"]) {
    await page.getByRole("button", { name: kind }).click();
    assert.equal(await page.locator("[data-report-group]").count(), 1, kind);
  }

  // A paid deduction cannot be removed; removing the challan needs a reason and frees it again.
  await page.locator('[data-tds-tab="challans"]').click();
  await page.getByLabel("Remove challan").click();
  assert.equal(await page.locator("[data-confirm-remove]").isDisabled(), true, "reason needed");
  await page.getByLabel("Reason for removing").fill("Wrong serial");
  await page.locator("[data-confirm-remove]").click();
  await page.getByText("Challan removed").first().waitFor();
  await page.locator('[data-tds-tab="overview"]').click();
  assert.match(await page.locator("[data-tds-to-pay]").innerText(), /₹900/);
  await page.context().close();
});

test("partner payouts become deductions (PAN asked once), never twice", async () => {
  const page = await adminTds();
  await page.locator('[data-tds-tab="deductions"]').click();
  await page.locator("[data-import-payouts]").click();
  await page.getByLabel("Payout PPO-000041").check();
  await page.locator("[data-import-go]").click();
  await page.getByText("PAN looks wrong", { exact: false }).or(page.getByText("Enter the PAN", { exact: false })).first().waitFor();
  await page.getByLabel("Partner PAN").fill("ABCPR1234K");
  await page.locator("[data-import-go]").click();
  await page.getByText("1 payout added as deductions").first().waitFor();
  const table = await page.locator("[data-tds-deductions]").innerText().catch(() => "");
  // The payout is from 30 Nov 2026: Q3. Look there.
  if (!/Ramesh/.test(table)) {
    await page.locator("#tds-fy").selectOption("2026");
    await page.getByRole("button", { name: "Q3 (Oct–Dec)" }).click();
  }
  const text = await page.locator("[data-tds-deductions]").innerText();
  assert.match(text, /Ramesh \(Challakere partner\)/);
  assert.match(text, /PPO-000041/);
  assert.match(text, /₹38,500/);
  assert.match(text, /₹770/, "2% commission (393(1)-1(ii))");
  await page.locator("[data-import-payouts]").click();
  assert.equal(await page.getByLabel("Payout PPO-000041").count(), 0, "not offered again");
  await page.context().close();
});

test("phone width: no sideways scroll", async () => {
  const page = await adminTds({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  await page.context().close();
});
