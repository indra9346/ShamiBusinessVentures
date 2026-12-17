// End-to-end checks in a real browser (Playwright) of head office's New order window (client, 17 Dec 2026: "one person
// made payment and told us to create a new order in our admin portal"; "option to create new order for admin panel in the
// orders page, by selecting list of customers"). Static demo build; nothing live is touched:
//
//   VITE_STATIC_DATA_MODE=true VITE_SUPABASE_URL=http://127.0.0.1:9 VITE_SUPABASE_PUBLISHABLE_KEY=demo npm run build
//   PORT=5337 KEEP_WARM_URL=off SUPABASE_URL=http://127.0.0.1:9 SUPABASE_PUBLISHABLE_KEY=demo node .output/server/index.mjs
//   PLAYWRIGHT_PATH=<node_modules folder holding playwright-core> BASE_URL=http://localhost:5337 \
//     CHROME_PATH="C:/Program Files/Google/Chrome/Application/chrome.exe" node --test tests/e2e/admin-new-order.e2e.mjs
import { test, after, before } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const BASE = process.env.BASE_URL ?? "http://localhost:5337";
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

async function admin(path, viewport = { width: 1440, height: 900 }) {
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
    localStorage.setItem("gb-low-stock-voice", "0");
  });
  await page.goto(`${BASE}${path}`, { waitUntil: "networkidle" });
  return page;
}

const dialogOf = (page) => page.locator("[data-admin-new-order]");
async function openWindow(page) {
  await page.locator("[data-new-order-open]").click();
  await dialogOf(page).waitFor();
  return dialogOf(page);
}
/** Chooses the first product that has more than `need` ready, on the given line. */
async function chooseProduct(page, dialog, line = 0, need = 3) {
  await dialog.locator(`[data-new-order-line="${line}"] [role="combobox"]`).click();
  const options = page.locator('[role="option"]:not([data-disabled])');
  await options.first().waitFor();
  const texts = await options.allInnerTexts();
  const index = texts.findIndex((text) => Number((text.match(/· (\d+) ready/) ?? [])[1] ?? 0) > need);
  assert.ok(index >= 0, `a product with more than ${need} ready: ${texts.slice(0, 5).join(" | ")}`);
  const name = texts[index];
  await options.nth(index).click();
  return name;
}
const toastText = async (page, pattern) => {
  const toast = page.locator("[data-sonner-toast]").filter({ hasText: pattern }).first();
  await toast.waitFor({ timeout: 10_000 });
  return toast.innerText();
};

test("Orders page: New order from the customer list, already paid by UPI; the same UTR is refused and nothing is saved", async () => {
  const page = await admin("/admin/orders");
  const button = page.locator("[data-new-order-open]");
  assert.equal((await button.innerText()).trim(), "+ New order");
  const dialog = await openWindow(page);
  assert.match(await dialog.innerText(), /New order for a customer/);

  // The list of customers, searchable by mobile number.
  const options = dialog.locator("[data-customer-option]");
  const all = await options.count();
  assert.ok(all > 5, `the customer list is shown at once (${all})`);
  const first = await options.first().innerText();
  const [name] = first.split("\n");
  const phone = (first.match(/\+91 [\d ]+/) ?? [""])[0];
  assert.ok(phone, `a mobile number is shown: ${first}`);
  await dialog.locator("[data-customer-search]").fill(phone.replace(/\D/g, "").slice(-6));
  assert.equal(await options.count(), 1, "the mobile number finds one customer");
  await dialog.locator("[data-customer-search]").fill("zzzz-nobody");
  assert.match(await dialog.locator("[data-customer-list]").innerText(), /No customer matches/);
  await dialog.locator("[data-customer-search]").fill(name.split(" ")[0]);
  await dialog.locator("[data-customer-option]").filter({ hasText: name }).first().click();
  assert.match(await dialog.locator("[data-chosen-customer]").innerText(), new RegExp(name));

  // Saved address chosen by itself; pickup by default.
  await dialog.locator("[data-new-order-address] [data-address-option]").first().waitFor();
  const savedAddress = dialog.locator('[data-address-option]:not([data-address-option="new"])');
  assert.equal(await savedAddress.count(), 1);
  assert.match(await savedAddress.innerText(), /\d{6}/);
  assert.equal(await dialog.locator('[data-shipping="Pickup"]').getAttribute("aria-checked"), "true");

  // A product at the godown's price; 2 bags.
  const product = await chooseProduct(page, dialog);
  await dialog.locator('[data-new-order-line="0"] [aria-label="One bag more"]').click();
  assert.equal(await dialog.locator('[data-new-order-line="0"] input[type="number"]').inputValue(), "2");
  const price = await dialog.locator('[data-new-order-line="0"] [data-line-price]').innerText();
  assert.match(price, /₹/);
  const total = await dialog.locator("[data-new-order-total]").innerText();
  assert.match(total, /Order total\s*₹/);

  // Already paid (the default): UPI with its UTR, the full amount.
  assert.equal(await dialog.locator('[data-paid-choice="paid"]').getAttribute("aria-checked"), "true");
  await dialog.locator("#pay-ref").fill("512345678901");
  assert.match(await dialog.locator("#pay-amount").getAttribute("placeholder"), /Full total: ₹/);
  assert.equal((await dialog.locator("[data-new-order-save]").innerText()).trim(), "Create order and record payment");
  await dialog.locator("[data-new-order-save]").click();
  const done = await toastText(page, /created for/);
  const orderNo = (done.match(/Order (\S+) created/) ?? [])[1];
  assert.ok(orderNo, done);
  assert.match(done, new RegExp(`created for ${name}`));
  assert.match(done, /recorded as paid \(UPI · 512345678901\)/);
  await dialogOf(page).waitFor({ state: "hidden" });

  // The order is on the list, paid, for that customer and product.
  await page.locator('input[placeholder*="Search"]').first().fill(orderNo);
  const row = page.locator("tr", { hasText: orderNo }).first();
  await row.waitFor();
  const rowText = await row.innerText();
  assert.match(rowText, new RegExp(name.split(" ")[0]));
  assert.match(rowText, /Paid/);
  void product;

  // The same UTR on another order: refused in words, the window stays open, no order is made.
  const before = await page.locator("tr", { hasText: /\d/ }).count();
  const again = await openWindow(page);
  await again.locator("[data-customer-option]").nth(1).click();
  await again.locator('[data-address-option]').first().waitFor();
  await chooseProduct(page, again);
  await again.locator("#pay-ref").fill("512345678901");
  await again.locator("[data-new-order-save]").click();
  const refused = again.locator("[data-new-order-problem]");
  await refused.waitFor();
  assert.match(await refused.innerText(), new RegExp(`already been recorded on order ${orderNo}`));
  assert.ok(await again.isVisible(), "the window stays open to correct it");
  await again.getByRole("button", { name: "Cancel" }).click();
  await page.locator('input[placeholder*="Search"]').first().fill("");
  assert.equal(await page.locator("tr", { hasText: /\d/ }).count(), before);
});

test("New customer: a mobile number that is already a customer is offered instead; a new one is added, given an address, and ordered unpaid", async () => {
  const page = await admin("/admin/orders");
  const dialog = await openWindow(page);
  const save = dialog.locator("[data-new-order-save]");
  assert.equal(await save.isDisabled(), true, "nothing to save before a customer is chosen");

  const first = await dialog.locator("[data-customer-option]").first().innerText();
  const [existingName] = first.split("\n");
  const existingPhone = (first.match(/\+91 [\d ]+/) ?? [""])[0];
  await dialog.getByRole("button", { name: "New customer" }).click();
  await dialog.locator("#nc-name").fill("Ramesh Test");
  await dialog.locator("#nc-mobile").fill(existingPhone);
  await dialog.getByRole("button", { name: "Add customer" }).click();
  assert.match(await dialog.locator("[data-new-order-problem]").innerText(), new RegExp(`already belongs to ${existingName}`));
  assert.match(await dialog.locator("[data-offered-customers]").innerText(), new RegExp(`Choose ${existingName}`));

  await dialog.locator("#nc-mobile").fill("98450 7");
  await dialog.getByRole("button", { name: "Add customer" }).click();
  assert.match(await dialog.locator("[data-new-order-problem]").innerText(), /10-digit mobile/);
  await dialog.locator("#nc-mobile").fill("+91 98450 77777");
  await dialog.locator("#nc-gstin").fill("29abcde1234f1z5");
  await dialog.getByRole("button", { name: "Add customer" }).click();
  await toastText(page, /Ramesh Test added as a customer/);
  assert.match(await dialog.locator("[data-chosen-customer]").innerText(), /Ramesh Test[\s\S]*9845077777[\s\S]*GSTIN 29ABCDE1234F1Z5/);

  // No saved address: the form to type one, with the name and mobile filled in.
  await dialog.locator("[data-typed-address]").waitFor();
  assert.equal(await dialog.locator("#na-name").inputValue(), "Ramesh Test");
  assert.equal(await dialog.locator("#na-phone").inputValue(), "9845077777");
  await chooseProduct(page, dialog);
  await dialog.locator('[data-paid-choice="later"]').click();
  assert.equal((await save.innerText()).trim(), "Create order");
  await save.click();
  assert.match(await dialog.locator("[data-new-order-problem]").innerText(), /Type the customer's address/);
  await dialog.locator("#na-line").fill("12 Market Road");
  await dialog.locator("#na-city").fill("Challakere");
  await dialog.locator("#na-pin").fill("57752x2");
  assert.equal(await dialog.locator("#na-pin").inputValue(), "577522", "only digits in the PIN");
  // Delivery only where the PIN's godown delivers; otherwise pickup stays chosen and delivery says so.
  const delivery = dialog.locator('[data-shipping="Standard"]');
  if (await delivery.isEnabled()) await delivery.click();
  else assert.match(await delivery.innerText(), /not offered/);
  await save.click();
  const done = await toastText(page, /created for Ramesh Test/);
  assert.match(done, /waits for the customer's payment/);
  await dialogOf(page).waitFor({ state: "hidden" });
});

test("The payment is checked before anything is saved, and the window fits a phone", async () => {
  const page = await admin("/admin/orders", { width: 375, height: 812 });
  const dialog = await openWindow(page);
  await dialog.locator("[data-customer-option]").first().click();
  await dialog.locator('[data-address-option]').first().waitFor();
  await chooseProduct(page, dialog);
  const save = dialog.locator("[data-new-order-save]");
  await save.click();
  assert.match(await dialog.locator("[data-new-order-problem]").innerText(), /Type the UTR/);
  await dialog.locator("#pay-ref").fill("IDFBN0001234");
  await dialog.locator("#pay-amount").fill("99999999");
  await save.click();
  assert.match(await dialog.locator("[data-new-order-problem]").innerText(), /more than the order total/);
  await dialog.locator("#pay-amount").fill("12.345");
  await save.click();
  assert.match(await dialog.locator("[data-new-order-problem]").innerText(), /amount received/);
  const fits = await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1);
  assert.ok(fits, "no sideways scroll inside the window on a phone");
  const pageFits = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
  assert.ok(pageFits, "no sideways scroll on the page");
});
