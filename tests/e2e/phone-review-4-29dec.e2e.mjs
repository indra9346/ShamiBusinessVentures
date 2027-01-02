// The phone review of 29 Dec 2026 (Bharath and Sandesh), walked in a real browser against the static demo build. Nothing
// live is touched; the database address leads nowhere (answered here). Same build and server as phone-review-2-19dec.e2e.mjs:
//   PLAYWRIGHT_PATH=... BASE_URL=http://localhost:5352 node --test tests/e2e/phone-review-4-29dec.e2e.mjs
import { test, after, before } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const BASE = process.env.BASE_URL ?? "http://localhost:5352";
const SUPABASE = "http://127.0.0.1:9";
const home = process.env.PLAYWRIGHT_PATH;
if (!home) throw new Error("Set PLAYWRIGHT_PATH to a node_modules folder holding playwright-core");
const { chromium } = await import(pathToFileURL(join(home, "playwright-core", "index.mjs")).href);

const PHONE = { width: 360, height: 740 };
const LAPTOP = { width: 1366, height: 800 };
const DEMO_TODAY = new Date(`${new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 7)}-14T12:00:00+05:30`);
let browser;
const pageErrors = [];
before(async () => { browser = await chromium.launch({ headless: true, channel: "chrome" }); });
after(async () => { await browser?.close(); assert.deepEqual(pageErrors, [], "no script errors on any page"); });

const CUSTOMER = { id: "C1001", name: "Test Customer", email: "customer@test.local", role: "customer", phone: "+919000000001", addressKey: "ux-test" };
const ADMIN = { id: "A1", name: "Test Office", email: "office@test.local", role: "admin" };

async function open(viewport, path, { user = null, state = {}, local = {}, clock = false } = {}) {
  const phone = viewport.width < 640;
  const context = await browser.newContext({ viewport, timezoneId: "Asia/Kolkata", locale: "en-IN", ...(phone ? { isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : {}) });
  if (clock) await context.clock.setFixedTime(DEMO_TODAY);
  const page = await context.newPage();
  page.on("pageerror", (error) => { if (!/Minified React error #418|Hydration failed/.test(error.message)) pageErrors.push(`${page.url()}: ${error.message}`); });
  await context.route(`${SUPABASE}/**`, (route) => {
    const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    return route.fulfill({ status: 200, contentType: "application/json", headers, body: "[]" });
  });
  await page.goto(`${BASE}/privacy`, { waitUntil: "domcontentloaded" });
  await page.evaluate(({ user, state, local }) => {
    localStorage.setItem("sbv-state-v2", JSON.stringify({ user, ...state }));
    for (const [key, value] of Object.entries(local)) localStorage.setItem(key, value);
  }, { user, state, local });
  await page.goto(`${BASE}${path}`, { waitUntil: "networkidle" });
  await page.waitForTimeout(300);
  return page;
}
const shot = async (page, name, options = {}) => { if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, `${name}.png`), ...options }); };
const noSideScroll = async (page, where) => {
  const wide = await page.evaluate(() => document.documentElement.scrollWidth);
  assert.ok(wide <= page.viewportSize().width + 1, `${where} is ${wide}px wide`);
};
const offerInstall = (page) => page.evaluate(() => {
  const event = new Event("beforeinstallprompt", { cancelable: true });
  event.prompt = () => { window.__asked = true; return Promise.resolve(); };
  window.dispatchEvent(event);
});

test("the install offer: a small window over a dimmed page; Close is remembered, Install asks the phone", async () => {
  const page = await open(PHONE, "/shop");
  await offerInstall(page);
  const dialog = page.locator("[data-install-offer]");
  await dialog.waitFor();
  await page.waitForTimeout(300);
  await shot(page, "1-install");
  const box = await dialog.boundingBox();
  assert.ok(box.width <= 330 && box.height < 360, JSON.stringify(box));
  await dialog.getByRole("button", { name: "Close" }).first().click();
  await dialog.waitFor({ state: "detached" });
  await page.reload({ waitUntil: "networkidle" });
  await offerInstall(page);
  await page.waitForTimeout(2200);
  assert.equal(await dialog.count(), 0, "not asked again");
  await page.evaluate(() => localStorage.removeItem("gb-install-offer-closed"));
  await offerInstall(page);
  await dialog.waitFor();
  await dialog.getByRole("button", { name: "Install" }).click();
  assert.equal(await page.evaluate(() => window.__asked), true);
  await page.context().close();
});

test("the top bar: no cart on a phone (the Cart tab has it), still there on a laptop", async () => {
  const phone = await open(PHONE, "/shop");
  assert.equal(await phone.locator("header").getByRole("link", { name: /Shopping cart/ }).isVisible(), false);
  assert.equal(await phone.locator("[data-bottom-nav-bar]").getByRole("link", { name: /Cart/ }).isVisible(), true);
  await phone.context().close();
  const laptop = await open(LAPTOP, "/shop");
  assert.equal(await laptop.locator("header").getByRole("link", { name: /Shopping cart/ }).isVisible(), true);
  await laptop.context().close();
});

test("price updates: filled from the account, saved once, then a tick and an edit form", async () => {
  const page = await open(PHONE, "/product/P001", { user: CUSTOMER });
  const button = page.locator("[data-price-alerts]");
  assert.equal(await button.getAttribute("data-price-alerts"), "off");
  await button.click();
  assert.equal(await page.getByLabel("Your name").inputValue(), "Test Customer");
  assert.equal(await page.getByLabel("Mobile number (WhatsApp)").inputValue(), "9000000001");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Send me price updates" }).click();
  await page.getByRole("button", { name: "Done" }).click();
  await page.locator('[data-price-alerts="on"]').waitFor();
  await page.waitForTimeout(300);
  await shot(page, "2-price-tick");
  await button.click();
  const form = page.locator('[data-price-alerts-form="edit"]');
  await form.waitFor();
  await page.waitForTimeout(300);
  await shot(page, "3-price-edit");
  await page.getByLabel("Mobile number (WhatsApp)").fill("9000000002");
  await page.getByRole("button", { name: "Save changes" }).click();
  await page.getByText("Saved. Your price updates now come to this number.").waitFor();
  await page.getByRole("button", { name: "Done" }).click();
  await page.reload({ waitUntil: "networkidle" });
  await page.locator('[data-price-alerts="on"]').click();
  assert.equal(await page.getByLabel("Mobile number (WhatsApp)").inputValue(), "9000000002");
  await page.getByRole("button", { name: "Stop price updates" }).click();
  await page.locator('[data-price-alerts="off"]').waitFor();
  await page.context().close();
});

test("price updates without an account: this phone remembers", async () => {
  const page = await open(PHONE, "/product/P001");
  await page.locator("[data-price-alerts]").click();
  await page.getByLabel("Your name").fill("Walk In");
  await page.getByLabel("Mobile number (WhatsApp)").fill("9000000077");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Send me price updates" }).click();
  await page.getByRole("button", { name: "Done" }).click();
  await page.locator('[data-price-alerts="on"]').click();
  await page.locator('[data-price-alerts-form="edit"]').waitFor();
  assert.equal(await page.getByLabel("Your name").inputValue(), "Walk In");
  await page.context().close();
});

const order = (id, status, payment, amount) => ({
  id, date: "2026-12-20", customer: CUSTOMER.name, customerId: CUSTOMER.email, email: CUSTOMER.email, phone: CUSTOMER.phone,
  items: [{ product: { id: "P001", name: "Sona Masoori Rice 25 kg", image: "", price: amount, tags: [] }, qty: 2, vendor: "V", vendorId: "V01" }],
  subtotal: amount, discount: 0, tax: 0, shipping: 0, amount, payment, method: "UPI", txn: "", status, address: "", city: "Challakere", state: "Karnataka", pin: "577522", delivery: "",
});

test("my account on a phone: spend is the invoices only; Recent Orders slides sideways with a thin bar", async () => {
  const orders = [order("GB-1", "Delivered", "Paid", 1000), order("GB-2", "Cancelled", "Pending", 5000), order("GB-3", "Placed", "Pending", 700)];
  const page = await open(PHONE, "/account", { user: CUSTOMER, state: { orders } });
  const spend = page.getByRole("link", { name: /Total Spend/ });
  assert.match(await spend.innerText(), /₹1,000/);
  const bar = page.locator("[data-thin-scroll]").first();
  await bar.scrollIntoViewIfNeeded();
  await shot(page, "4-account");
  const table = page.locator("table").first();
  assert.match(await table.innerText(), /₹5,000/);
  const thumb = () => bar.locator("div div").evaluate((node) => parseFloat(node.style.left));
  assert.equal(await thumb(), 0);
  await table.evaluate((node) => { node.parentElement.scrollLeft = 9999; });
  await page.waitForTimeout(200);
  assert.ok(await thumb() > 20);
  await noSideScroll(page, "account");
  await page.context().close();
});

test("Sales & purchase on a phone: short filters, nothing over the edge, whole amounts", async () => {
  const page = await open(PHONE, "/admin/sales-purchase", { user: ADMIN, clock: true });
  await page.locator('[data-period-preset="this_month"]').click();
  await page.locator("[data-side-by-side]").waitFor();
  await shot(page, "5-sales-top");
  assert.equal(await page.getByLabel("Vendor", { exact: true }).isVisible(), false, "filters are closed");
  assert.equal(await page.locator('[data-side-filter="search"]').isVisible(), true, "the search stays");
  await noSideScroll(page, "sales and purchase");
  const sync = await page.locator("[data-register-sync] p").boundingBox();
  assert.ok(sync.width > 250, `sync text ${sync.width}px`);
  await page.locator("[data-side-filters-open]").click();
  await shot(page, "6-sales-filters");
  const over = await page.locator("[data-side-filters] > *").evaluateAll((nodes) => nodes.filter((n) => n.getBoundingClientRect().right > window.innerWidth - 16).length);
  assert.equal(over, 0, "every filter inside the card");
  await page.getByLabel("Vendor", { exact: true }).selectOption({ index: 1 });
  await page.locator("[data-side-filters-open]").click();
  assert.match(await page.locator("[data-side-filters-open]").innerText(), /Filters \(1\)/);
  await page.locator("[data-side-reset]").click();
  await page.locator('[data-side-layout="lists"]').click();
  const list = page.locator('[data-side-list="sale"]');
  await list.scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  await shot(page, "7-sales-lists");
  const pinned = await list.locator("tfoot td").first().boundingBox();
  assert.ok(pinned.width < 150, `the stock number column is ${pinned.width}px`);
  const lines = await page.locator("main p.tabular-nums.font-bold").evaluateAll((nodes) => nodes.filter((n) => /^−?₹[\d,.]+$/.test(n.textContent.trim()) && n.getClientRects().length && n.offsetHeight > 30).map((n) => n.textContent));
  assert.deepEqual(lines, [], "no amount breaks over two lines");
  await page.context().close();
});

test("Admin › Customers shows how many have the app", async () => {
  const page = await open(PHONE, "/admin/customers", { user: ADMIN });
  const card = page.getByRole("button", { name: /App installs/ });
  await card.getByText("2 signed-in customers").waitFor();
  assert.match(await card.innerText(), /3\s+2 signed-in customers/);
  await card.click();
  const panel = page.locator("#app-installs");
  await panel.scrollIntoViewIfNeeded();
  await page.waitForTimeout(600);
  await shot(page, "8-installs");
  assert.match(await panel.innerText(), /Android/);
  await noSideScroll(page, "customers");
  await page.context().close();
});
