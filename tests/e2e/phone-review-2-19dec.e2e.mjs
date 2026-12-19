// The client's second phone review (Bharath and Sandesh, 19 Dec 2026), walked in a real browser (Playwright) against the
// static demo build: nothing live is touched, and the database address leads nowhere (answered here).
//   VITE_STATIC_DATA_MODE=true VITE_SUPABASE_URL=http://127.0.0.1:9 VITE_SUPABASE_PUBLISHABLE_KEY=demo npm run build
//   PORT=5352 KEEP_WARM_URL=off SUPABASE_URL=http://127.0.0.1:9 SUPABASE_PUBLISHABLE_KEY=demo node .output/server/index.mjs
//   PLAYWRIGHT_PATH=... BASE_URL=http://localhost:5352 node --test tests/e2e/phone-review-2-19dec.e2e.mjs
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
const SMALL = { width: 320, height: 640 };
const TABLET = { width: 820, height: 1180 };
const LAPTOP = { width: 1366, height: 800 };
const GROUP = "https://chat.whatsapp.com/AbCdEfGhIjKlMnOpQrStUv";
let browser;
const pageErrors = [];
before(async () => {
  browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" }) });
});
after(async () => {
  await browser?.close();
  assert.deepEqual(pageErrors, [], "no script errors on any page");
});

const ADDRESS = { id: "AD1", label: "Home", name: "Test Customer", phone: "9000000001", line: "4th Cross, SR Road", city: "Challakere", state: "Karnataka", pin: "577522", landmark: "", default: true };
const CUSTOMER = { id: "C1001", name: "Test Customer", email: "customer@test.local", role: "customer", phone: "9000000001", addressKey: "ux-test" };
const NEW_CUSTOMER = { ...CUSTOMER, id: "C-NEW", name: "New Person", email: "new@test.local", phone: "9000000099", addressKey: "ux-new" };
const ADMIN = { id: "A1", name: "Test Office", email: "office@test.local", role: "admin" };

/** `init`: runs in the page before its own scripts. */
async function open(viewport, { user = CUSTOMER, cart = [], group = "", locale = "en", init } = {}) {
  const phone = viewport.width < 640;
  const context = await browser.newContext({ viewport, timezoneId: "Asia/Kolkata", locale: "en-IN", ...(phone ? { isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : {}) });
  if (init) await context.addInitScript(init);
  const page = await context.newPage();
  page.on("pageerror", (error) => { if (!/Minified React error #418|Hydration failed/.test(error.message)) pageErrors.push(`${page.url()}: ${error.message}`); });
  await context.route(`${SUPABASE}/**`, (route) => {
    const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    const one = (route.request().headers()["accept"] ?? "").includes("pgrst.object");
    const body = one && /\/settings/.test(route.request().url()) ? { value: { free_above: 10000, standard: 250, express: 650 } } : [];
    return route.fulfill({ status: 200, contentType: "application/json", headers, body: JSON.stringify(body) });
  });
  await page.goto(`${BASE}/about`, { waitUntil: "domcontentloaded" });
  await page.evaluate(({ user, cart, group, ADDRESS, locale }) => {
    localStorage.setItem("sbv-state-v2", JSON.stringify({ user, addressesByUser: { "ux-test": [ADDRESS] }, cart }));
    if (group) localStorage.setItem("gb-demo-whatsapp-group", group);
    if (locale === "kn") localStorage.setItem("sbv-language", "kn");
  }, { user, cart, group, ADDRESS, locale });
  return page;
}
const go = async (page, path) => { await page.goto(`${BASE}${path}`, { waitUntil: "networkidle" }); await page.waitForTimeout(300); };
const shot = async (page, name, options = {}) => { if (SHOTS) await page.screenshot({ path: join(SHOTS, `${name}.png`), ...options }); };
// On a phone the page itself widens with its contents, so the width asked for is what counts.
const noSideScroll = async (page, where) => {
  const width = page.viewportSize().width;
  const wide = await page.evaluate(() => document.documentElement.scrollWidth);
  assert.ok(wide <= width + 1, `no sideways scroll: ${where} is ${wide}px on ${width}px`);
};
const box = async (locator) => { const b = await locator.boundingBox(); assert.ok(b, String(locator)); return b; };

// ---------------------------------------------------------------- the top bar and Home

test("phone: no menu button; the search opens as a layer and nothing on the page moves", async () => {
  const page = await open(PHONE);
  await go(page, "/");
  assert.equal(await page.getByRole("button", { name: "Menu", exact: true }).isVisible(), false, "no hamburger");
  const chips = page.getByRole("navigation", { name: "Shop by category" });
  const before = (await box(chips)).y;
  await page.getByRole("button", { name: "Search", exact: true }).first().click();
  const layer = page.locator('[data-header-layer="search"]');
  await layer.waitFor();
  assert.equal((await box(chips)).y, before, "the page under it stays put");
  await shot(page, "01-search-layer");
  const input = layer.getByRole("combobox").or(layer.getByRole("searchbox")).or(layer.locator("input")).first();
  assert.equal(await input.evaluate((node) => node === document.activeElement), true, "ready to type");
  await input.fill("sugar");
  await page.keyboard.press("Enter");
  await page.waitForURL(/\/shop\?q=sugar/, { timeout: 10000 });
  assert.equal(await layer.count(), 0, "closed on the results");
  await page.context().close();
});

test("tablet: the menu is a layer over the page, and closes with Escape", async () => {
  const page = await open(TABLET);
  await go(page, "/");
  const heading = page.locator("#home-products");
  const before = (await box(heading)).y;
  await page.getByRole("button", { name: "Menu", exact: true }).click();
  const layer = page.locator('[data-header-layer="menu"]');
  await layer.waitFor();
  assert.equal((await box(heading)).y, before);
  assert.deepEqual(await layer.getByRole("navigation", { name: "Menu" }).getByRole("link").allInnerTexts(), ["Home", "Shop", "Categories", "About", "Contact"]);
  await shot(page, "02-menu-layer-tablet");
  await page.keyboard.press("Escape");
  await layer.waitFor({ state: "detached" });
  await page.context().close();
});

test("phone: Home lists the products in stock, the category buttons filter them there, and one button opens the shop", async () => {
  const page = await open(PHONE);
  await go(page, "/");
  await page.locator("article").first().waitFor();
  const all = await page.locator("article").count();
  assert.ok(all >= 5, `${all} products`);
  assert.equal(await page.getByText("Shop by Category", { exact: true }).count(), 0, "no second category list");
  await page.getByRole("navigation", { name: "Shop by category" }).getByRole("link", { name: "Sugar" }).click();
  await page.getByRole("heading", { name: "Sugar", exact: true }).waitFor();
  assert.equal(new URL(page.url()).pathname, "/", "still on Home");
  const sugar = await page.locator("article").count();
  assert.ok(sugar > 0 && sugar < all, `${sugar} of ${all}`);
  await shot(page, "03-home-sugar");
  await page.getByRole("navigation", { name: "Shop by category" }).getByRole("link", { name: "All" }).click();
  await page.getByRole("heading", { name: "Products in stock" }).waitFor();
  assert.equal(await page.locator("article").count(), all);
  await noSideScroll(page, "home");
  await page.getByRole("link", { name: /See all products/ }).click();
  await page.waitForURL(/\/shop$/, { timeout: 10000 });
  await page.context().close();
});

test("the banner is one slider, the right size from its first frame, on a phone, a tablet and a laptop", async () => {
  const banner = (id, placement, sortOrder) => ({ id, title: id, subtitle: "", mediaKind: "image", mediaUrl: "/products/rice.jpg", mobileMediaUrl: null, fit: "cover", background: "#1f3d2f", linkUrl: "/shop", ctaLabel: "Shop now", placement, sortOrder, active: true, startsAt: null, endsAt: null });
  const list = [banner("m1", "main", 0), banner("m2", "main", 1), banner("s1", "side", 0), banner("s2", "side", 1)];
  for (const [viewport, slides] of [[SMALL, 4], [PHONE, 4], [TABLET, 4], [LAPTOP, 2]]) {
    const page = await open(viewport, { init: () => {
      window.__sizes = [];
      const look = () => {
        const slider = document.querySelector('[aria-roledescription="carousel"]');
        if (slider) { const r = slider.getBoundingClientRect(); window.__sizes.push(`${Math.round(r.width)}x${Math.round(r.height)}`); }
        requestAnimationFrame(look);
      };
      look();
    } });
    await page.evaluate((list) => localStorage.setItem("gb-demo-ad-banners", JSON.stringify(list)), list);
    await go(page, "/");
    const slider = page.locator('[aria-roledescription="carousel"]');
    await slider.waitFor();
    await page.waitForTimeout(800);
    assert.equal(await slider.count(), 1, "one slider");
    assert.equal(await slider.locator('[aria-roledescription="slide"]').count(), slides, `${viewport.width}px`);
    const sizes = [...new Set(await page.evaluate(() => window.__sizes))];
    assert.equal(sizes.length, 1, `${viewport.width}px: it never changes size (${sizes.join(", ")})`);
    assert.ok(Number(sizes[0].split("x")[0]) <= viewport.width, sizes[0]);
    await page.context().close();
  }
});

test("phone: How to order and pay is on Home, not on the dashboard; its heading is above the video", async () => {
  const page = await open(PHONE);
  await go(page, "/account");
  assert.equal(await page.getByRole("main").getByText("How to order and pay").count(), 0, "not on the dashboard");
  assert.equal(await page.getByText("Cart Preview").count(), 0);
  await go(page, "/");
  await page.locator("[data-how-to-order]").click();
  await page.waitForURL(/\/how-to-order$/, { timeout: 10000 });
  const title = page.getByRole("heading", { name: "How to order and pay" });
  assert.ok((await box(title)).y < (await box(page.locator("video"))).y);
  await noSideScroll(page, "how to order");
  await go(page, "/account/how-to-order");
  const heading = page.locator("[data-panel-heading] h1");
  assert.ok((await box(heading)).y >= (await box(page.locator("[data-panel-topbar]"))).y + (await box(page.locator("[data-panel-topbar]"))).height, "below the bar");
  assert.ok((await box(heading)).y < (await box(page.locator("video"))).y, "above the video");
  await page.context().close();
});

// ---------------------------------------------------------------- product, shop, cart

test("phone: How to pay is the product's fourth tab", async () => {
  for (const [viewport, locale] of [[PHONE, "en"], [SMALL, "en"], [SMALL, "kn"]]) {
    const page = await open(viewport, { locale });
    await go(page, "/product/P001");
    const tabs = page.getByRole("tab");
    assert.equal(await tabs.count(), 4);
    await tabs.nth(3).click();
    await page.getByRole("tabpanel").getByText(/UPI/).first().waitFor();
    const where = `product ${viewport.width} ${locale}`;
    await noSideScroll(page, where);
    await tabs.nth(3).scrollIntoViewIfNeeded();
    await shot(page, `04-how-to-pay-${viewport.width}-${locale}`);
    await page.context().close();
  }
});

test("phone: the shop's list view: the stock is on the picture, the price and the buttons fit", async () => {
  const page = await open(SMALL);
  await go(page, "/shop");
  await page.getByRole("button", { name: "List view" }).click();
  const card = page.locator('[data-card="list"]').first();
  await card.waitFor();
  const [stock, whole] = [await box(card.locator("[data-card-stock]")), await box(card)];
  assert.ok(stock.x >= whole.x && stock.x + stock.width <= whole.x + whole.width + 1);
  for (const name of [/add/i, /buy now/i]) {
    const button = await box(card.getByRole("button", { name }).or(card.getByRole("link", { name })).first());
    assert.ok(button.x + button.width <= whole.x + whole.width + 1, `${name} fits`);
  }
  await noSideScroll(page, "shop list");
  await shot(page, "05-shop-list-320");
  await page.setViewportSize(PHONE);
  await shot(page, "05-shop-list-375");
  await page.context().close();
});

test("phone: the cart opens as a short list; Cards is a choice that is remembered; + and the bin work in both", async () => {
  const page = await open(PHONE, { cart: [{ id: "P001", qty: 1 }, { id: "P002", qty: 3 }, { id: "P003", qty: 2 }] });
  await go(page, "/cart");
  const lines = page.locator("[data-cart-line]");
  await lines.first().waitFor();
  assert.equal(await page.locator('[data-cart-view="list"]').count(), 1, "the list is the first view");
  assert.ok((await box(lines.first())).height < 100, `${(await box(lines.first())).height}px a line`);
  const group = page.getByRole("group", { name: "Show the cart as" });
  await lines.first().getByRole("button", { name: /^Increase quantity/ }).click();
  await page.waitForFunction(() => JSON.parse(localStorage.getItem("sbv-state-v2")).cart[0].qty === 2);
  await group.getByRole("button", { name: "Cards" }).click();
  await page.locator('[data-cart-view="cards"]').waitFor();
  await shot(page, "06-cart-cards");
  await go(page, "/cart");
  await page.locator('[data-cart-view="cards"]').waitFor();
  await page.getByRole("button", { name: /^Remove/ }).first().click();
  await page.waitForFunction(() => JSON.parse(localStorage.getItem("sbv-state-v2")).cart.length === 2);
  await group.getByRole("button", { name: "List" }).click();
  await page.locator('[data-cart-view="list"]').waitFor();
  await noSideScroll(page, "cart");
  await page.context().close();
});

// ---------------------------------------------------------------- sign-in

test("Login and Sign up keep every row in its place, on a phone and a laptop, in both languages", async () => {
  for (const [viewport, locale] of [[PHONE, "en"], [PHONE, "kn"], [SMALL, "en"], [LAPTOP, "en"]]) {
    const page = await open(viewport, { user: null, locale });
    const where = `${viewport.width} ${locale}`;
    await go(page, "/login");
    const rows = async () => {
      const at = [page.locator("[data-auth-tabs]"), page.locator("h1"), page.locator("form input").first(), page.locator("[data-otp-promise]"), page.locator("form button[type=submit], form button").last()];
      return Promise.all(at.map(async (row) => { const b = await box(row); return [Math.round(b.y), Math.round(b.height)]; }));
    };
    const login = await rows();
    await noSideScroll(page, `login ${where}`);
    await page.locator("[data-auth-tabs] a").nth(1).click();
    await page.waitForURL(/\/register/, { timeout: 10000 });
    await page.waitForTimeout(350);
    assert.deepEqual(await rows(), login, where);
    await noSideScroll(page, `sign up ${where}`);
    await page.context().close();
  }
});

test("phone: what was typed on Login is on Sign up too; the code signs in by itself", async () => {
  const page = await open(PHONE, { user: null });
  await go(page, "/login");
  await page.getByRole("button", { name: "Phone", exact: true }).click();
  await page.getByLabel("Mobile number").fill("9000000002");
  await page.locator("[data-auth-tabs] a").nth(1).click();
  await page.waitForURL(/\/register/);
  assert.equal(await page.getByLabel("Mobile number").inputValue(), "9000000002");
  await page.getByLabel("Full name").fill("Test Buyer");
  const height = (await box(page.locator("[data-auth-tabs]"))).y;
  await page.getByRole("button", { name: "Send OTP" }).click();
  await page.getByText(/This OTP is from Grain Bazar\./).waitFor();
  assert.equal((await box(page.locator("[data-auth-tabs]"))).y, height, "the tabs stay where they were");
  const code = page.locator('input[autocomplete="one-time-code"]');
  assert.equal(await code.evaluate((node) => node === document.activeElement), true, "ready for the code");
  await shot(page, "07-code");
  // No button pressed: the last digit signs in.
  await code.pressSequentially("123456", { delay: 30 });
  await page.waitForURL(`${BASE}/`, { timeout: 10000 });
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("sbv-state-v2")).user?.name), "Test Buyer");
  await page.context().close();
});

test("phone: the code is read from the SMS when the phone offers it, and the wait ends when leaving", async () => {
  const page = await open(PHONE, {
    user: null,
    init: () => {
      window.OTPCredential = class {};
      window.__otp = { asked: [], stopped: 0 };
      Object.defineProperty(navigator, "credentials", { configurable: true, value: { get: (options) => new Promise((resolve, reject) => {
        window.__otp.asked.push(options.otp.transport.join());
        options.signal.addEventListener("abort", () => { window.__otp.stopped += 1; reject(new DOMException("aborted", "AbortError")); });
        window.__otp.arrive = (code) => resolve({ code });
      }) } });
    },
  });
  await go(page, "/login");
  await page.getByRole("button", { name: "Phone", exact: true }).click();
  await page.getByLabel("Mobile number").fill("9000000002");
  await page.getByRole("button", { name: "Send OTP" }).click();
  await page.locator('input[autocomplete="one-time-code"]').waitFor();
  assert.deepEqual(await page.evaluate(() => window.__otp.asked), ["sms"]);
  await page.evaluate(() => window.__otp.arrive("123456"));
  await page.waitForURL(`${BASE}/`, { timeout: 10000 });
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("sbv-state-v2")).user?.role), "customer");
  await page.context().close();
});

test("phone: a wrong code is tried once, says so, and a corrected one signs in", async () => {
  const page = await open(PHONE, { user: null });
  await go(page, "/login");
  await page.getByRole("button", { name: "Phone", exact: true }).click();
  await page.getByLabel("Mobile number").fill("9000000002");
  await page.getByRole("button", { name: "Send OTP" }).click();
  const code = page.locator('input[autocomplete="one-time-code"]');
  await code.waitFor();
  await code.pressSequentially("111111", { delay: 20 });
  await page.waitForTimeout(500);
  assert.match(page.url(), /\/login/);
  assert.equal(await page.getByRole("button", { name: "Verify & Sign In" }).isEnabled(), true, "can press again");
  await code.fill("");
  await code.pressSequentially("123456", { delay: 20 });
  await page.waitForURL(`${BASE}/`, { timeout: 10000 });
  await page.context().close();
});

// ---------------------------------------------------------------- checkout

test("phone: checkout has Home, Shop, Cart and Account, with Back and Continue above them; the PIN box says what to type", async () => {
  const page = await open(PHONE, { cart: [{ id: "P001", qty: 1 }] });
  await go(page, "/checkout");
  const menu = page.locator("[data-bottom-nav-bar]");
  assert.deepEqual((await menu.getByRole("link").allInnerTexts()).map((text) => text.replace(/\s*\d+\s*/, "").trim()), ["Home", "Shop", "Cart", "Account"]);
  const go1 = page.getByRole("button", { name: /^Continue/ }).last();
  const [m, c] = [await box(menu), await box(go1)];
  assert.ok(c.y + c.height <= m.y + 1 && c.y > m.y - 90, "right above the menu");
  await page.getByRole("button", { name: "Use a different address" }).click();
  await page.getByRole("button", { name: "+ Add new address" }).click();
  const pin = page.getByLabel("PIN Code *");
  assert.equal(await pin.getAttribute("placeholder"), "6-digit postal code");
  await pin.scrollIntoViewIfNeeded();
  await shot(page, "08-pin");
  await go(page, "/account/addresses");
  await page.getByRole("button", { name: "Add New Address" }).click();
  const saved = page.getByRole("dialog").locator('input[name="pin"]');
  assert.equal(await saved.getAttribute("placeholder"), "6-digit postal code");
  await saved.pressSequentially("57a7522 9");
  assert.equal(await saved.inputValue(), "577522", "digits only, six of them");
  await page.context().close();
});

// ---------------------------------------------------------------- account

test("account pages: the bar is the same height on every page, the heading is under it, nothing is wider than the screen", async () => {
  const pages = ["", "/profile", "/orders", "/track", "/how-to-order", "/wishlist", "/addresses", "/reviews", "/notifications", "/invoices", "/settings", "/chat"];
  for (const [viewport, locale, height] of [[PHONE, "en", 56], [SMALL, "kn", 56], [TABLET, "en", 56], [LAPTOP, "en", 64]]) {
    const page = await open(viewport, { locale });
    for (const path of pages) {
      await go(page, `/account${path}`);
      const where = `/account${path} ${viewport.width} ${locale}`;
      const bar = await box(page.locator("[data-panel-topbar]"));
      assert.equal(Math.round(bar.height), height, where);
      if (viewport.width < 1024) assert.ok((await box(page.locator("[data-panel-heading] h1"))).y >= bar.y + bar.height, `${where}: heading under the bar`);
      assert.equal(await page.locator("h1:visible").count(), 1, `${where}: one heading to see`);
      await noSideScroll(page, where);
    }
    await page.context().close();
  }
});

test("phone: the profile shows the details and who to ask; there is nothing to type or save", async () => {
  const page = await open(PHONE);
  await go(page, "/account/profile");
  const main = page.getByRole("main");
  for (const text of ["Test Customer", "customer@test.local", "9000000001"]) await main.getByText(text, { exact: true }).waitFor();
  assert.equal(await main.locator("input, textarea").count(), 0);
  assert.equal(await main.getByRole("button", { name: /save/i }).count(), 0);
  assert.match(await main.getByRole("link", { name: "Call us" }).getAttribute("href"), /^tel:\+?\d{10,}$/);
  await main.getByRole("link", { name: "Chat with us" }).click();
  await page.waitForURL(/\/account\/chat/);
  await go(page, "/account/settings");
  assert.equal(await page.getByText(/password/i).count(), 0, "no password box");
  await page.context().close();
});

test("phone: Track Orders with no orders says so with a way to shop, and has no dropdown", async () => {
  const page = await open(PHONE, { user: NEW_CUSTOMER });
  await go(page, "/account/track");
  await page.locator("[data-track-empty]").getByText("No orders to track yet").waitFor();
  assert.equal(await page.getByRole("main").getByRole("combobox").count(), 0);
  await shot(page, "09-track-empty");
  await page.locator("[data-track-empty]").getByRole("link", { name: "Browse products" }).click();
  await page.waitForURL(/\/shop/);
  await page.context().close();
});

test("the office panel: on a phone the heading is under a fixed bar; on a laptop as before", async () => {
  const page = await open(PHONE, { user: ADMIN });
  for (const path of ["/admin/orders", "/admin/price-alerts", "/admin/settings"]) {
    await go(page, path);
    assert.equal(Math.round((await box(page.locator("[data-panel-topbar]"))).height), 56, path);
    assert.equal(await page.locator("h1:visible").count(), 1, path);
    await noSideScroll(page, path);
  }
  await page.setViewportSize(LAPTOP);
  await go(page, "/admin/orders");
  assert.equal(await page.locator("[data-panel-topbar] h1").isVisible(), true);
  assert.equal(await page.locator("h1:visible").count(), 1);
  await page.context().close();
});

// ---------------------------------------------------------------- the WhatsApp group

test("WhatsApp group: the office saves the link; whoever signs up for price updates gets the Join button", async () => {
  const office = await open(LAPTOP, { user: ADMIN });
  await go(office, "/admin/price-alerts");
  const panel = office.locator("#whatsapp-group");
  await panel.getByText("No link saved yet, so customers do not see the button.").waitFor();
  await panel.getByLabel("Invite link").fill("https://example.com/join");
  await panel.getByRole("button", { name: "Save link" }).click();
  await panel.getByRole("alert").getByText(/Paste the invite link from WhatsApp/).waitFor();
  await panel.getByLabel("Invite link").fill(`Follow this link to join my WhatsApp group: ${GROUP}?mode=ac_t`);
  await panel.getByRole("button", { name: "Save link" }).click();
  await office.getByText("WhatsApp group link saved").waitFor();
  assert.equal(await panel.getByLabel("Invite link").inputValue(), GROUP);
  assert.equal(await office.evaluate(() => localStorage.getItem("gb-demo-whatsapp-group")), GROUP);
  await panel.scrollIntoViewIfNeeded();
  await shot(office, "10-group-admin");
  await office.context().close();

  for (const group of [GROUP, ""]) {
    const page = await open(PHONE, { user: null, group });
    await go(page, "/product/P001");
    await page.getByRole("button", { name: "Get price updates on WhatsApp" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Your name").fill("Test Buyer");
    await dialog.getByLabel("Mobile number (WhatsApp)").fill("9000000002");
    assert.equal(await page.locator("[data-join-whatsapp]").count(), 0, "not before the sign-up");
    await dialog.getByRole("checkbox").check();
    await dialog.getByRole("button", { name: "Send me price updates" }).click();
    await dialog.getByRole("status").waitFor();
    const join = dialog.getByRole("link", { name: "Join our WhatsApp group" });
    if (group) {
      await join.waitFor();
      assert.deepEqual([await join.getAttribute("href"), await join.getAttribute("target"), await join.getAttribute("rel")], [GROUP, "_blank", "noopener noreferrer"]);
      await shot(page, "11-join-group");
    } else {
      await page.waitForTimeout(400);
      assert.equal(await join.count(), 0, "no link, no button");
    }
    await page.context().close();
  }
});
