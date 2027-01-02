// The client's phone review of 18 Dec 2026 (Bharath's screenshots), walked in a real browser (Playwright) against the static
// demo build: nothing live is touched, and the database address leads nowhere (answered here).
//   VITE_STATIC_DATA_MODE=true VITE_SUPABASE_URL=http://127.0.0.1:9 VITE_SUPABASE_PUBLISHABLE_KEY=demo npm run build
//   PORT=5352 KEEP_WARM_URL=off SUPABASE_URL=http://127.0.0.1:9 SUPABASE_PUBLISHABLE_KEY=demo node .output/server/index.mjs
//   PLAYWRIGHT_PATH=... BASE_URL=http://localhost:5352 node --test tests/e2e/phone-checkout-ux-18dec.e2e.mjs
import { test, after, before } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const BASE = process.env.BASE_URL ?? "http://localhost:5352";
const SUPABASE = process.env.E2E_SUPABASE_URL ?? "http://127.0.0.1:9";
const SHOTS = process.env.SHOTS;
const home = process.env.PLAYWRIGHT_PATH;
if (!home) throw new Error("Set PLAYWRIGHT_PATH to a node_modules folder holding playwright-core");
const { chromium } = await import(pathToFileURL(join(home, "playwright-core", "index.mjs")).href);

const PHONE = { width: 375, height: 740 };
const LAPTOP = { width: 1366, height: 800 };
const PRODUCT = { id: "P001" };
let browser;
const pageErrors = [];
before(async () => {
  browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" }) });
});
after(async () => {
  await browser?.close();
  assert.deepEqual(pageErrors, [], "no script errors on any page");
});

const ADDRESS = { id: "AD1", label: "Home", name: "Test Customer", phone: "9000000001", line: "4th Cross, SR Road, Gandhinagar", city: "Challakere", state: "Karnataka", pin: "577522", landmark: "", default: true };

/** A signed-in customer (or `user: null`) with one Challakere address. `store` adds to the demo's saved data. */
async function open(viewport, { user = true, cart = [], store = {}, delivery, locale = "en" } = {}) {
  const phone = viewport.width < 640;
  const context = await browser.newContext({ viewport, timezoneId: "Asia/Kolkata", locale: "en-IN", ...(phone ? { isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : {}) });
  const page = await context.newPage();
  page.on("pageerror", (error) => { if (!/Minified React error #418|Hydration failed/.test(error.message)) pageErrors.push(`${page.url()}: ${error.message}`); });
  await context.route(`${SUPABASE}/**`, (route) => {
    const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    const body = /\/settings/.test(route.request().url()) ? { value: { free_above: 10000, standard: 250, express: 650 } } : [];
    return route.fulfill({ status: 200, contentType: "application/json", headers, body: JSON.stringify(body) });
  });
  await page.goto(`${BASE}/about`, { waitUntil: "domcontentloaded" });
  await page.evaluate(({ user, cart, store, delivery, ADDRESS, locale }) => {
    localStorage.setItem("sbv-state-v2", JSON.stringify({
      user: user ? { id: "C1001", name: "Test Customer", email: "customer@test.local", role: "customer", phone: "9000000001", addressKey: "ux-test" } : null,
      addressesByUser: { "ux-test": [ADDRESS] },
      cart, ...store,
    }));
    localStorage.setItem("gb-demo-upi-settings", JSON.stringify({ enabled: true, vpa: "grainbazar@ybl", payeeName: "Shami Business Ventures", payWindowMinutes: 60, extraMinutes: 0 }));
    if (delivery) localStorage.setItem("gb-demo-delivery", JSON.stringify(delivery));
    if (locale === "kn") localStorage.setItem("sbv-language", "kn");
  }, { user, cart, store, delivery: delivery ?? null, ADDRESS, locale });
  return page;
}
const go = async (page, path) => { await page.goto(`${BASE}${path}`, { waitUntil: "networkidle" }); await page.waitForTimeout(300); };
const shot = async (page, name, options = {}) => { if (SHOTS) await page.screenshot({ path: join(SHOTS, `${name}.png`), ...options }); };
const noSideScroll = async (page, where) => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `no sideways scroll: ${where}`);
const steps = async (page) => (await page.locator("[data-checkout-steps] > li").allInnerTexts()).map((text) => text.replace(/\s+/g, " ").trim());
const next = (page) => page.getByRole("button", { name: /^(Continue|Pay)/ }).last().click();
const heading = (page, name) => page.getByRole("heading", { name, exact: true }).waitFor({ timeout: 10000 });
const cartQty = (page, id = PRODUCT.id) => page.evaluate((id) => JSON.parse(localStorage.getItem("sbv-state-v2")).cart.find((line) => line.id === id)?.qty ?? 0, id);

// ---------------------------------------------------------------- shop and product page

test("phone: short product cards with a picture carousel and slim filters", async () => {
  const page = await open(PHONE, { user: false });
  await go(page, "/shop");
  await page.locator("article").first().waitFor();
  // The demo's products have one picture each: the first gets three.
  await page.evaluate((id) => {
    const state = JSON.parse(localStorage.getItem("sbv-state-v2"));
    state.products = state.products.map((product) => product.id === id ? { ...product, images: ["/products/rice.jpg", "/products/oil.jpg"] } : product);
    addEventListener("pagehide", () => localStorage.setItem("sbv-state-v2", JSON.stringify(state)));
  }, PRODUCT.id);
  await go(page, "/shop");
  const box = await page.locator("article").first().boundingBox();
  assert.ok(box && box.height < 340, `card ${box?.height}px, was 419`);
  // More than one picture: the arrow moves on and does not open the product.
  const many = page.locator("[data-card-pictures]").filter({ has: page.getByRole("button", { name: "Next picture" }) }).first();
  {
    const track = many.locator('[aria-roledescription="carousel"]');
    const before = await track.evaluate((node) => node.scrollLeft);
    await many.getByRole("button", { name: "Next picture" }).click();
    await page.waitForTimeout(700);
    assert.ok(await track.evaluate((node) => node.scrollLeft) > before, "the next picture");
    assert.match(page.url(), /\/shop$/, "still on the shop");
  }
  await noSideScroll(page, "shop");
  await shot(page, "01-shop-phone");
  await go(page, "/categories/sugar");
  const first = await page.locator("article").first().boundingBox();
  assert.ok(first && first.y < 420, `first product at ${first?.y}px on the category page`);
  await noSideScroll(page, "category");
  await shot(page, "02-category-phone");
  await page.context().close();
});

test("phone: Buy Now is on the first screen; the chosen tab is dark; no payment text under Pickup", async () => {
  const page = await open(PHONE, { user: false });
  await go(page, `/product/${PRODUCT.id}`);
  const buy = page.getByRole("link", { name: /buy now/i }).first();
  const box = await buy.boundingBox();
  // The demo's yellow notice (about 80 px) is not on the live site.
  assert.ok(box && box.y + box.height <= PHONE.height - 56, `Buy Now ends at ${box && box.y + box.height}px of ${PHONE.height}`);
  await shot(page, "03-product-phone");
  const pickup = page.getByRole("tab", { name: "Pickup" });
  await pickup.click();
  const colour = (tab) => tab.evaluate((node) => getComputedStyle(node).backgroundColor);
  assert.notEqual(await colour(pickup), await colour(page.getByRole("tab", { name: "Description" })), "the chosen tab stands out");
  const panel = await page.getByRole("tabpanel").innerText();
  assert.doesNotMatch(panel, /UPI|NEFT|UTR|payment/i, "no payment instructions under Pickup");
  assert.match(panel, /Challakere/);
  await noSideScroll(page, "product");
  await page.context().close();
});

test("phone: each tap on Add to Cart adds one; at the limit only the limit is said", async () => {
  const page = await open(PHONE, { user: false });
  await go(page, `/product/${PRODUCT.id}`);
  const add = page.getByRole("button", { name: "Add to Cart" }).first();
  const quantity = page.getByRole("spinbutton").or(page.getByLabel("Product quantity")).first();
  await add.click();
  await page.waitForTimeout(150);
  await add.click();
  await page.waitForTimeout(150);
  await add.click();
  // Saved to the device a moment after the tap.
  await page.waitForFunction((id) => JSON.parse(localStorage.getItem("sbv-state-v2")).cart.find((line) => line.id === id)?.qty === 3, PRODUCT.id, { timeout: 5000 });
  assert.equal(await quantity.inputValue(), "3", "the quantity box follows the cart");
  const limit = Number((await page.getByText(/Maximum \d+ per order/).first().innerText()).match(/Maximum (\d+)/)[1]);
  for (let n = 3; n < limit; n += 1) await add.click();
  await page.waitForFunction(([id, limit]) => JSON.parse(localStorage.getItem("sbv-state-v2")).cart.find((line) => line.id === id)?.qty === limit, [PRODUCT.id, limit]);
  await page.getByText("Added to cart").waitFor();
  // One tap more, while the last "Added to cart" is still up: only the limit is left on screen.
  await add.click();
  await page.getByRole("alert").getByText(`Your cart already has ${limit}.`).waitFor();
  assert.equal(await page.getByText("Added to cart").count(), 0, "no success message at the limit");
  assert.equal(await cartQty(page), limit);
  // One less, one more: now only the success.
  await page.getByRole("button", { name: "Decrease quantity" }).first().click();
  await add.click();
  await page.getByText("Added to cart").waitFor();
  assert.equal(await page.getByRole("alert").count(), 0, "the old limit message is gone");
  assert.equal(await quantity.inputValue(), String(limit));
  await page.context().close();
});

test("phone: Undo in the cart brings the line back, also after Clear cart", async () => {
  const page = await open(PHONE, { user: false, cart: [{ id: "P001", qty: 4 }, { id: "P002", qty: 2 }] });
  await go(page, "/cart");
  await page.getByRole("button", { name: /^Remove/ }).first().click();
  await page.waitForTimeout(250);
  assert.equal(await cartQty(page), 0);
  await page.getByRole("button", { name: "Undo" }).first().click();
  await page.waitForTimeout(250);
  assert.equal(await cartQty(page), 4, "the same quantity");
  await page.getByRole("button", { name: "Clear cart" }).click();
  const yes = page.getByRole("alertdialog").getByRole("button", { name: /clear/i });
  if (await yes.count()) await yes.click();
  await page.waitForTimeout(250);
  await page.getByRole("button", { name: "Undo" }).first().click();
  await page.waitForTimeout(250);
  assert.deepEqual([await cartQty(page), await cartQty(page, "P002")], [4, 2]);
  await page.context().close();
});

// ---------------------------------------------------------------- checkout

async function toCheckout(page) {
  await go(page, `/product/${PRODUCT.id}`);
  await page.getByRole("link", { name: /buy now/i }).first().click();
  await page.waitForURL(/\/checkout/, { timeout: 10000 });
  await heading(page, "Address & pickup");
}

for (const [name, viewport] of [["phone", PHONE], ["laptop", LAPTOP]]) {
  test(`${name}: address and pickup, review, payment, pay page, UTR sent`, async () => {
    const page = await open(viewport);
    await toCheckout(page);
    assert.deepEqual((await steps(page)).map((text) => text.replace(/^\d /, "")), ["Address & pickup", "Review", "Payment"]);
    assert.equal(await page.locator("[data-pickup-card]").count(), 1, "one pickup card, not two");
    await noSideScroll(page, "address");
    await shot(page, `04-address-${name}`);

    await next(page);
    await heading(page, "Order Review");
    const card = page.locator("[data-pickup-card]");
    assert.match(await card.innerText(), /Challakere[\s\S]*8310084308/, "the pickup has its own box");
    assert.equal(await page.locator("[data-pay-option]").count(), 0, "payment comes after the review");
    await noSideScroll(page, "review");
    await shot(page, `05-review-${name}`, { fullPage: name === "phone" });

    await next(page);
    await heading(page, "Payment");
    const upi = page.locator('[data-pay-option="UPI"]');
    await upi.waitFor();
    assert.ok(await upi.locator("svg").count() >= 3, "the UPI apps' marks");
    const words = (await page.locator('[role="radiogroup"][aria-label="Payment method"]').innerText()).split(/\s+/).length;
    assert.ok(words < 60, `${words} words on the payment step`);
    await noSideScroll(page, "payment");
    await shot(page, `06-payment-${name}`);

    await next(page);
    const pay = page.locator("[data-upi-id-pay]");
    await pay.waitFor({ timeout: 10000 });
    const utr = page.getByLabel(/Enter the 12-digit UPI Ref No/);
    const [payBox, utrBox] = await Promise.all([pay.boundingBox(), utr.boundingBox()]);
    assert.ok(payBox && utrBox && payBox.y < utrBox.y, "the UPI ID first, then the UTR");
    const body = await page.locator("main").innerText();
    assert.doesNotMatch(body, /SR Road, Gandhinagar/, "no address on the pay page");
    await noSideScroll(page, "pay page");
    await shot(page, `07-pay-${name}`, { fullPage: name === "phone" });
    await page.getByRole("button", { name: "How to pay?" }).click();
    await page.getByRole("dialog").getByText("How to pay by UPI").waitFor();
    await shot(page, `08-how-to-pay-${name}`);
    await page.keyboard.press("Escape");

    await utr.fill("612345678901");
    await page.getByRole("button", { name: "Send UTR" }).click();
    await page.getByRole("button", { name: "Yes, send it" }).click();
    await page.getByRole("status").getByText("Your order has been placed").first().waitFor({ timeout: 10000 });
    await page.getByRole("link", { name: "View Orders" }).waitFor();
    await shot(page, `09-utr-sent-${name}`);
    await page.context().close();
  });
}

test("phone: after Cancel there is no UTR box; Reorder starts again; My Orders says it was cancelled", async () => {
  const page = await open(PHONE);
  await toCheckout(page);
  await next(page); await heading(page, "Order Review");
  await next(page); await page.locator('[data-pay-option="UPI"]').waitFor();
  await next(page); await page.locator("[data-upi-id-pay]").waitFor({ timeout: 10000 });
  await page.getByRole("button", { name: "Cancel this order" }).click();
  await page.getByRole("button", { name: "Yes, cancel it" }).click();
  const cancelled = page.locator("[data-cancelled-order]");
  await cancelled.waitFor({ timeout: 10000 });
  assert.equal(await page.locator('input[id^="utr-"]').count(), 0, "no UTR box");
  assert.equal(await page.locator("[data-upi-id-pay]").count(), 0);
  await shot(page, "10-cancelled-phone");
  await go(page, "/account/orders");
  await page.getByText("You cancelled this order").first().waitFor({ timeout: 10000 });
  assert.equal(await page.getByLabel("UTR", { exact: true }).count(), 0, "no UTR box in My Orders");
  await noSideScroll(page, "my orders");
  await page.getByRole("button", { name: /Reorder/ }).first().click();
  await page.waitForURL(/\/(cart|checkout)/, { timeout: 10000 });
  await page.context().close();
});

test("small phones, English and Kannada: the step names do not run into each other", async () => {
  for (const width of [320, 360, 375]) for (const locale of ["en", "kn"]) {
    const page = await open({ width, height: 640 }, { locale });
    await go(page, `/product/${PRODUCT.id}`);
    await page.locator('a[href^="/checkout"]').first().click();
    await page.locator("[data-pickup-card]").waitFor();
    await page.waitForTimeout(500);
    const found = await page.locator("[data-checkout-steps]").evaluate((list) => {
      const boxes = [...list.querySelectorAll("button, li > span")].map((node) => node.getBoundingClientRect()).sort((a, b) => a.left - b.left);
      return { gaps: boxes.slice(1).map((box, i) => Math.round(box.left - boxes[i].right)), end: Math.round(boxes.at(-1).right), lines: Math.round(list.getBoundingClientRect().height) };
    });
    assert.ok(found.gaps.every((gap) => gap >= 0) && found.end <= width, `${width}px ${locale}: ${JSON.stringify(found)}`);
    await noSideScroll(page, `checkout at ${width}px, ${locale}`);
    await page.context().close();
  }
});

test("laptop: pickup or home delivery as two choices; the fee reaches the total and the review", async () => {
  const page = await open(LAPTOP, { delivery: { fee: 250, freeAbove: 100000000 } });
  await go(page, `/product/${PRODUCT.id}`);
  await page.getByRole("link", { name: /buy now/i }).first().click();
  await heading(page, "Address & delivery");
  await page.locator('[data-ship-option="Delivery"]').click();
  assert.equal(await page.locator("[data-pickup-card]").count(), 0);
  await next(page);
  await heading(page, "Order Review");
  assert.match(await page.locator("main").innerText(), /Home delivery[\s\S]*₹250/i);
  await page.context().close();
});

// ---------------------------------------------------------------- login, chat, bottom menu

test("phone: Login | Sign up tabs, Email | Phone, what the OTP is for and who sent it", async () => {
  const page = await open(PHONE, { user: false });
  await go(page, "/login?next=%2Fcheckout");
  const tabs = page.locator("[data-auth-tabs] a");
  assert.deepEqual(await tabs.allInnerTexts(), ["Login", "Sign up"]);
  const [a, b] = await Promise.all([tabs.nth(0).boundingBox(), tabs.nth(1).boundingBox()]);
  assert.ok(a && b && Math.abs(a.y - b.y) < 2 && a.y < 320, "side by side at the top");
  assert.equal(await page.getByText(/(Email|Phone) OTP/).count(), 0);
  await page.getByText("We will send an OTP to this email to log you in.").waitFor();
  await shot(page, "11-login-phone");
  await tabs.nth(1).click();
  await heading(page, "Create Account");
  assert.match(page.url(), /next=%2Fcheckout/, "checkout is remembered");
  await page.getByRole("button", { name: "Phone", exact: true }).click();
  await page.getByText("We will send an OTP by SMS to this number to verify it.").waitFor();
  await page.getByLabel("Full name").fill("Test Buyer");
  await page.getByLabel("Mobile number").fill("9000000002");
  await page.getByRole("button", { name: "Send OTP" }).click();
  await page.getByText(/This OTP is from Grain Bazar\./).waitFor();
  await shot(page, "12-signup-otp-phone");
  // 19 Dec 2026: the last digit signs in by itself.
  await page.locator("input").last().fill("123456");
  await page.waitForURL(/\/(checkout|cart|account)/, { timeout: 10000 });
  await page.context().close();
});

test("phone: the chat minimises to a bar, keeps what was typed, and X closes it", async () => {
  const page = await open(PHONE, { user: false });
  await go(page, "/shop");
  await page.getByRole("button", { name: /Chat with us/ }).click();
  const dialog = page.getByRole("dialog", { name: "Chat with Grain Bazar" });
  await dialog.getByLabel("Your name").fill("Ravi");
  await shot(page, "13-chat-open-phone");
  await dialog.getByRole("button", { name: "Minimise chat" }).click();
  const bar = page.locator("[data-chat-minimised]");
  await bar.waitFor();
  assert.equal(await dialog.count(), 0, "the window is put away");
  await shot(page, "14-chat-minimised-phone");
  await page.locator("[data-bottom-nav-bar]").getByRole("link", { name: "Home" }).click();
  await page.waitForURL(`${BASE}/`);
  await bar.waitFor();
  await bar.getByRole("button", { name: "Open the chat" }).click();
  await dialog.waitFor();
  await dialog.getByRole("button", { name: "Close chat" }).click();
  await page.getByRole("button", { name: /Chat with us/ }).waitFor();
  assert.equal(await bar.count(), 0);
  await page.context().close();
});

test("the bottom menu is on phones only, checkout included, and covers nothing", async () => {
  const page = await open(PHONE, { cart: [{ id: "P001", qty: 2 }] });
  await go(page, "/shop");
  const menu = page.locator("[data-bottom-nav-bar]");
  assert.deepEqual((await menu.getByRole("link").allInnerTexts()).map((text) => text.replace(/\s*\d+\s*/, "").trim()), ["Home", "Shop", "Cart", "Account"]);
  const bar = page.getByRole("region", { name: "Your cart" });
  const chat = page.getByRole("button", { name: /Chat with us/ });
  const [m, k] = await Promise.all([menu.boundingBox(), chat.boundingBox()]);
  assert.ok(m && k && Math.abs(m.y + m.height - PHONE.height) < 2, "at the bottom of the screen");
  assert.equal(await bar.count(), 0, "no cart bar on phones (client, 24 Dec 2026)");
  assert.ok(k.y + k.height <= m.y + 1, "the chat button sits above the menu");
  await shot(page, "15-bottom-menu-phone");
  for (const [label, path] of [["Cart", "/cart"], ["Account", "/account"], ["Home", "/"], ["Shop", "/shop"]]) {
    await menu.getByRole("link", { name: label }).click();
    await page.waitForURL(`${BASE}${path}`, { timeout: 10000 });
    await menu.locator('a[aria-current="page"]').filter({ hasText: label }).waitFor();
    assert.equal(await menu.locator('[aria-current="page"]').count(), 1, path);
    await noSideScroll(page, path);
  }
  await go(page, "/checkout");
  // Client, 19 Dec 2026: the same four buttons at checkout.
  await menu.locator('a[aria-current="page"]').filter({ hasText: "Cart" }).waitFor();
  await page.context().close();
  const laptop = await open(LAPTOP);
  await go(laptop, "/shop");
  assert.equal(await laptop.locator("[data-bottom-nav-bar]").isVisible(), false, "not on a laptop");
  await shot(laptop, "16-shop-laptop");
  await go(laptop, `/product/${PRODUCT.id}`);
  await shot(laptop, "17-product-laptop");
  await laptop.context().close();
});
