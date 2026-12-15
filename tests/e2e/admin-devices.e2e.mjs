// End-to-end checks in a real browser (Playwright) of the client's 15 Dec 2026 request: "in how many devices this admin
// portal can be accessible also need to be set accurately by admin ... so in that many devices this portal can be
// accessible and operatable". Static demo build (the demo keeps a pretend device list in the browser; the real rules
// are in the database and checked by tests/db/admin-device-limit.db-test.mjs). Nothing live is touched:
//
//   VITE_STATIC_DATA_MODE=true VITE_SUPABASE_URL=http://127.0.0.1:9 VITE_SUPABASE_PUBLISHABLE_KEY=demo npm run build
//   PORT=5333 KEEP_WARM_URL=off SUPABASE_URL=http://127.0.0.1:9 SUPABASE_PUBLISHABLE_KEY=demo node .output/server/index.mjs
//   PLAYWRIGHT_PATH=<node_modules folder holding playwright-core> BASE_URL=http://localhost:5333 \
//     CHROME_PATH="C:/Program Files/Google/Chrome/Application/chrome.exe" node --test tests/e2e/admin-devices.e2e.mjs
import { test, after, before } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const BASE = process.env.BASE_URL ?? "http://localhost:5333";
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

async function admin({ refuse = "", viewport = { width: 1366, height: 900 } } = {}) {
  const context = await browser.newContext({ viewport, timezoneId: "Asia/Kolkata", locale: "en-IN" });
  await context.route(`${SUPABASE}/**`, (route) => route.request().method() === "OPTIONS"
    ? route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" } })
    : route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: "[]" }));
  const page = await context.newPage();
  page.on("pageerror", (error) => { if (!/Minified React error #418/.test(error.message)) pageErrors.push(`${page.url()}: ${error.message}`); });
  page.on("dialog", (dialog) => void dialog.accept());
  await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded" });
  await page.evaluate((refused) => {
    const state = JSON.parse(localStorage.getItem("sbv-state-v2") ?? "{}");
    localStorage.setItem("sbv-state-v2", JSON.stringify({ ...state, user: { id: "A1", name: "Office Admin", email: "owner@grainbazar.com", role: "admin" } }));
    localStorage.removeItem("gb-demo-admin-devices");
    if (refused) localStorage.setItem("gb-demo-admin-device-refuse", refused); else localStorage.removeItem("gb-demo-admin-device-refuse");
  }, refuse);
  return page;
}
const titles = async (page, state) => page.locator(`[data-admin-device][data-device-state="${state}"] [data-device-title]`).allInnerTexts();
const summary = (page) => page.locator("[data-device-summary]").innerText();

test("Settings › Security: this device and the others listed; rename, remove, limit, allow again, forget", async () => {
  const page = await admin();
  await page.goto(`${BASE}/admin/settings?tab=security`, { waitUntil: "networkidle" });
  const panel = page.locator("[data-admin-devices]");
  await panel.waitFor();
  await page.locator("[data-admin-device]").first().waitFor();
  assert.deepEqual(await titles(page, "allowed"), ["Owner's phone", "Challakere office PC", "Chrome on Windows"]);
  assert.match(await panel.locator('[data-admin-device]:has-text("This device")').innerText(), /Chrome on Windows/);
  assert.equal(await summary(page), "No limit · 3 devices used");
  // This device cannot remove itself (no button); the others can.
  assert.equal(await page.locator('[data-admin-device]:has-text("This device") [data-device-remove]').count(), 0);

  // Name a device.
  await page.locator('[data-admin-device]:has-text("Challakere office PC") [data-device-rename]').click();
  await page.locator("[data-device-name-input]").fill("  Head office   PC ");
  await page.locator('[data-admin-device] button:has-text("Save")').click();
  await page.locator('[data-device-title]:has-text("Head office PC")').waitFor();

  // A limit below the devices in use is refused, with what to do.
  await page.locator("[data-device-limit-input]").fill("2");
  await page.locator("[data-device-limit-save]").click();
  await page.getByText("This login is on 3 devices").waitFor();
  assert.equal(await summary(page), "No limit · 3 devices used", "nothing saved");

  // Remove the phone: it moves to Removed; then the limit of 2 fits.
  await page.locator('[data-admin-device]:has-text("Owner\'s phone") [data-device-remove]').click();
  await page.locator('[data-device-state="removed"]:has-text("Owner\'s phone")').waitFor();
  assert.match(await page.locator('[data-device-state="removed"]').innerText(), /Removed by Office Admin/);
  await page.locator("[data-device-limit-save]").click();
  await page.waitForFunction(() => document.querySelector("[data-device-summary]")?.textContent === "2 of 2 devices in use");

  // Both places taken: the phone cannot be allowed back; it can be forgotten.
  await page.locator('[data-device-state="removed"] [data-device-allow]').click();
  await page.getByText("All 2 places are taken").waitFor();
  await page.locator('[data-device-state="removed"] [data-device-forget]').click();
  await page.waitForFunction(() => !document.querySelector('[data-device-state="removed"]'));
  assert.deepEqual(await titles(page, "allowed"), ["Head office PC", "Chrome on Windows"]);
  // My profile links here.
  await page.goto(`${BASE}/admin/profile`, { waitUntil: "networkidle" });
  await page.locator("[data-profile-devices]").click();
  await page.locator("[data-admin-devices]").waitFor();
  assert.match(page.url(), /\/admin\/settings\?tab=security$/);
  await page.context().close();
});

test("A device not on the list is sent to the login: it sees why, and takes the place of the device unused longest with an email code", async () => {
  const page = await admin({ refuse: "limit" });
  await page.goto(`${BASE}/admin/dashboard`, { waitUntil: "networkidle" });
  await page.waitForURL(/\/admin\/login$/);
  const refused = page.locator('[data-device-refused="limit"]');
  await refused.waitFor();
  assert.match(await refused.innerText(), /This device is not on the admin portal's list/);
  assert.match(await refused.innerText(), /can be used on 2 devices, and all are already taken/);
  // The office PC was used 3 days ago, the phone yesterday: the office PC is picked first.
  assert.equal(await page.locator('[data-device-choice="demo-office"] input').isChecked(), true);
  assert.equal(await page.locator('[data-device-choice="demo-phone"] input').isChecked(), false);
  assert.equal(await page.locator("form input[type=password]").count(), 0, "no sign-in form while refused");
  await page.locator('[data-device-choice="demo-phone"]').click();
  await page.locator("[data-device-send-code]").click();
  assert.match(await page.locator("[data-device-send-code], [data-device-code]").first().evaluate((el) => el.closest("div, form")?.textContent ?? ""), /o\*+@grainbazar\.com/);
  await page.locator("[data-device-code]").fill("1111 2222");
  await page.locator("[data-device-use]").click();
  await page.locator("[data-device-problem]").waitFor();
  assert.match(await page.locator("[data-device-problem]").innerText(), /not right/);
  await page.locator("[data-device-code]").fill("12345678");
  assert.match(await page.locator("[data-device-use]").innerText(), /Use this device instead of Owner's phone/);
  await page.locator("[data-device-use]").click();
  await page.waitForURL(/\/admin\/dashboard$/);
  await page.goto(`${BASE}/admin/settings?tab=security`, { waitUntil: "networkidle" });
  await page.locator('[data-device-state="removed"]').waitFor();
  assert.match(await page.locator('[data-device-state="removed"]').innerText(), /Owner's phone[\s\S]*Swapped for Chrome on Windows with a code sent to the login email/);
  assert.deepEqual(await titles(page, "allowed"), ["Challakere office PC", "Chrome on Windows"]);
  await page.context().close();
});

test("Signing in on a removed device shows who removed it; Back to sign in returns to the form", async () => {
  const page = await admin({ refuse: "removed" });
  await page.evaluate(() => {
    const state = JSON.parse(localStorage.getItem("sbv-state-v2") ?? "{}");
    localStorage.setItem("sbv-state-v2", JSON.stringify({ ...state, user: null }));
  });
  await page.goto(`${BASE}/admin/login`, { waitUntil: "networkidle" });
  await page.locator('input[name="admin_login_identifier"]').fill("owner@grainbazar.com");
  await page.locator('input[name="admin_login_secret"]').fill("demo-only");
  await page.locator('button[type="submit"]').click();
  const refused = page.locator('[data-device-refused="removed"]');
  await refused.waitFor();
  assert.match(await refused.innerText(), /This device was removed from the admin portal/);
  assert.match(await refused.innerText(), /Removed by Office Admin on /);
  assert.match(page.url(), /\/admin\/login$/, "not let into the panel");
  await page.locator("[data-device-back]").click();
  await page.locator('input[name="admin_login_identifier"]').waitFor();
  await page.context().close();
});

test("Phone width: the device list and the refused screen fit without sideways scrolling", async () => {
  const page = await admin({ viewport: { width: 375, height: 812 } });
  await page.goto(`${BASE}/admin/settings?tab=security`, { waitUntil: "networkidle" });
  await page.locator("[data-admin-device]").first().waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "settings fits");
  await page.evaluate(() => localStorage.setItem("gb-demo-admin-device-refuse", "limit"));
  await page.goto(`${BASE}/admin/dashboard`, { waitUntil: "networkidle" });
  await page.locator("[data-device-refused]").waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "refused screen fits");
  await page.context().close();
});

test("A password or email change finished just before the page loads again is still announced on My profile", async () => {
  const page = await admin();
  await page.evaluate(() => sessionStorage.setItem("gb-admin-note-after-reload", JSON.stringify({ title: "Password changed", description: "Use the new password from now on." })));
  await page.goto(`${BASE}/admin/profile`, { waitUntil: "networkidle" });
  await page.locator("[data-sonner-toast]:has-text('Password changed')").waitFor();
  assert.equal(await page.evaluate(() => sessionStorage.getItem("gb-admin-note-after-reload")), null, "shown once");
  await page.reload({ waitUntil: "networkidle" });
  await page.locator("[data-profile-devices]").waitFor();
  assert.equal(await page.locator("[data-sonner-toast]:has-text('Password changed')").count(), 0, "not again");
  await page.context().close();
});
