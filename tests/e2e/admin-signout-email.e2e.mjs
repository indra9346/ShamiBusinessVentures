// End-to-end checks in a real browser (Playwright) of the client's 15 Dec 2026 request: "after changing we didn't set
// new password only set new email ... saved then got updated popup ... when try to sign in new password and old email
// only getting access, need more accurately and admin portal can have access to disconnect any device active account
// accurately". Static demo build (the real sign-out and email rules are in the database, checked by
// tests/db/admin-signout-email.db-test.mjs). Nothing live is touched:
//
//   VITE_STATIC_DATA_MODE=true VITE_SUPABASE_URL=http://127.0.0.1:9 VITE_SUPABASE_PUBLISHABLE_KEY=demo npm run build
//   PORT=5333 KEEP_WARM_URL=off SUPABASE_URL=http://127.0.0.1:9 SUPABASE_PUBLISHABLE_KEY=demo node .output/server/index.mjs
//   PLAYWRIGHT_PATH=<node_modules folder holding playwright-core> BASE_URL=http://localhost:5333 \
//     CHROME_PATH="C:/Program Files/Google/Chrome/Application/chrome.exe" node --test tests/e2e/admin-signout-email.e2e.mjs
import { test, after, before } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const BASE = process.env.BASE_URL ?? "http://localhost:5333";
const SUPABASE = "http://127.0.0.1:9";
const home = process.env.PLAYWRIGHT_PATH;
if (!home) throw new Error("Set PLAYWRIGHT_PATH to a node_modules folder holding playwright-core");
const { chromium } = await import(pathToFileURL(join(home, "playwright-core", "index.mjs")).href);
const shot = (name) => (process.env.SHOT_DIR ? join(process.env.SHOT_DIR, name) : undefined);

let browser;
const pageErrors = [];
before(async () => {
  browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" }) });
});
after(async () => {
  await browser?.close();
  assert.deepEqual(pageErrors, [], "no script errors on any page");
});

/** A signed-in demo admin. `refuse` makes the next device check answer that ("signed-out" here). */
async function admin({ viewport = { width: 1366, height: 900 }, language = "en", refuse = "" } = {}) {
  const context = await browser.newContext({ viewport, timezoneId: "Asia/Kolkata", locale: "en-IN" });
  await context.route(`${SUPABASE}/**`, (route) => route.request().method() === "OPTIONS"
    ? route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" } })
    : route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: "[]" }));
  await context.route(/ipapi\.co|freeipapi\.com|nominatim|bigdatacloud/, (route) => route.abort());
  const page = await context.newPage();
  page.on("pageerror", (error) => { if (!/Minified React error #418/.test(error.message)) pageErrors.push(`${page.url()}: ${error.message}`); });
  if (language !== "en") await page.addInitScript((lang) => localStorage.setItem("sbv-language", lang), language);
  await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded" });
  await page.evaluate((refuseAs) => {
    const state = JSON.parse(localStorage.getItem("sbv-state-v2") ?? "{}");
    localStorage.setItem("sbv-state-v2", JSON.stringify({ ...state, user: { id: "A1", name: "Office Admin", email: "owner@grainbazar.com", role: "admin" } }));
    for (const key of ["gb-demo-admin-devices", "gb-demo-admin-device-refuse", "gb-demo-admin-device-geo", "gb-demo-admin-device-events",
      "gb-admin-location", "gb-admin-location-at", "gb-demo-admin-other-login", "gb-demo-email-change"]) localStorage.removeItem(key);
    if (refuseAs) localStorage.setItem("gb-demo-admin-device-refuse", refuseAs);
  }, refuse);
  return page;
}
const device = (page, title) => page.locator(`[data-place-device]:has([data-place-title]:text-is("${title}"))`).first();
const lastToast = async (page) => page.locator("[data-sonner-toast]").first().innerText();

test("Sign out now: only signed-in devices other than this one; the box names the login, device and town; it shows who did it", async () => {
  const page = await admin();
  await page.goto(`${BASE}/admin/profile`, { waitUntil: "networkidle" });
  await device(page, "Owner's phone").waitFor();
  assert.equal(await device(page, "Owner's phone").locator("[data-signout-device]").count(), 1, "signed in elsewhere");
  assert.equal(await device(page, "Chrome on Windows").locator("[data-signout-device]").count(), 0, "this device uses Log out");
  assert.equal(await device(page, "Challakere office PC").locator("[data-signout-device]").count(), 0, "already signed out");

  // Cancel changes nothing.
  await device(page, "Owner's phone").locator("[data-signout-device]").click();
  const box = page.locator("[data-signout-dialog]");
  await box.waitFor();
  assert.match(await box.innerText(), /Sign out Owner's phone\?/);
  assert.match(await box.innerText(), /Office Admin \(owner@grainbazar\.com\) is signed out on Owner's phone \(Bengaluru, Karnataka, India\) at once: it loses admin rights now/);
  assert.match(await box.innerText(), /The device stays allowed[\s\S]*use Remove\./);
  await box.getByRole("button", { name: "Cancel" }).click();
  await box.waitFor({ state: "detached" });
  assert.match(await device(page, "Owner's phone").innerText(), /Signed in|Open now/);

  await device(page, "Owner's phone").locator("[data-signout-device]").click();
  await box.locator("[data-signout-confirm]").click();
  await box.waitFor({ state: "detached" });
  assert.match(await lastToast(page), /Owner's phone is signed out[\s\S]*1 sign-in ended/);
  const phone = device(page, "Owner's phone");
  await phone.locator("[data-device-signed-out]").waitFor();
  assert.match(await phone.locator("[data-device-signed-out]").innerText(), /^Signed out by Office Admin at \d+ Dec, \d+:\d\d [ap]m$/);
  assert.match(await phone.innerText(), /Signed out/);
  assert.equal(await phone.locator("[data-signout-device]").count(), 0);
  assert.doesNotMatch(await phone.innerText(), /Removed/, "still allowed");
  const line = page.locator('[data-place-event="signed-out"]').first();
  assert.match(await line.innerText(), /Signed out · Signed out by Office Admin[\s\S]*Owner's phone · owner@grainbazar\.com/);
  // Nothing else of this login is signed in now: no "Sign out all other devices".
  assert.equal(await page.locator('[data-signout-login="owner@grainbazar.com"]').count(), 0);
  await page.screenshot({ path: shot("signout-profile.png"), fullPage: false });
  await page.context().close();
});

test("Sign out all: every other device of your own login, and every device of another admin login", async () => {
  const page = await admin();
  await page.goto(`${BASE}/admin/profile`, { waitUntil: "networkidle" });
  const mine = page.locator('[data-signout-login="owner@grainbazar.com"]');
  await mine.waitFor();
  assert.equal(await mine.innerText(), "Sign out all other devices");
  const other = page.locator('[data-signout-login="accounts@grainbazar.com"]');
  assert.equal(await other.innerText(), "Sign out all devices");

  await other.click();
  const box = page.locator("[data-signout-dialog]");
  await box.waitFor();
  assert.match(await box.innerText(), /Sign out Accounts desk \(accounts@grainbazar\.com\) on every device\?/);
  assert.match(await box.innerText(), /is signed out at once on every device \(1 open sign-in\)\. It can sign in again with the password/);
  await page.screenshot({ path: shot("signout-dialog-login.png"), fullPage: false });
  await box.locator("[data-signout-confirm]").click();
  await box.waitFor({ state: "detached" });
  assert.match(await lastToast(page), /accounts@grainbazar\.com\) is signed out on every device[\s\S]*1 sign-in ended/);
  await other.waitFor({ state: "detached" });
  assert.match(await device(page, "Accounts desk PC").locator("[data-device-signed-out]").innerText(), /Signed out by Office Admin/);

  await mine.click();
  await box.waitFor();
  assert.match(await box.innerText(), /Sign out all your other devices\?[\s\S]*every device except this one \(1 open sign-in\)/);
  await box.locator("[data-signout-confirm]").click();
  await box.waitFor({ state: "detached" });
  assert.match(await lastToast(page), /Your other devices are signed out/);
  await mine.waitFor({ state: "detached" });
  assert.match(await device(page, "Chrome on Windows").innerText(), /This device[\s\S]*Open now/, "this device stays signed in");
  assert.equal(await page.locator('[data-place-event="signed-out"]').count(), 2);
  await page.context().close();
});

test("Settings › Security: Sign out now on the device list, with the town in the box", async () => {
  const page = await admin();
  await page.goto(`${BASE}/admin/settings?tab=security`, { waitUntil: "networkidle" });
  const row = page.locator('[data-admin-devices] [data-admin-device="demo-phone"]');
  await row.waitFor();
  assert.match(await row.innerText(), /from Bengaluru, Karnataka, India · 49\.37\.10\.20/);
  assert.equal(await page.locator("[data-admin-devices] [data-signout-device]").count(), 1, "only the phone: this device and the signed-out PC have none");
  await row.locator("[data-signout-device]").click();
  const box = page.locator("[data-signout-dialog]");
  await box.waitFor();
  assert.match(await box.innerText(), /owner@grainbazar\.com is signed out on Owner's phone \(Bengaluru, Karnataka, India\) at once/);
  await box.locator("[data-signout-confirm]").click();
  await row.locator("[data-device-signed-out]").waitFor();
  assert.match(await row.innerText(), /Signed out by Office Admin at/);
  assert.equal(await row.locator("[data-device-remove]").count(), 1, "still on the list, can still be removed");
  await page.context().close();
});

test("The signed-out browser goes to the admin login, is told who signed it out, and can sign in again", async () => {
  const page = await admin({ refuse: "signed-out" });
  await page.goto(`${BASE}/admin/dashboard`, { waitUntil: "networkidle" });
  await page.waitForURL(/\/admin\/login/);
  const refused = page.locator('[data-device-refused="signed-out"]');
  await refused.waitFor();
  assert.match(await refused.innerText(), /This device was signed out of the admin portal\s*Signed out by Office Admin at \d+ Dec 2026, \d+:\d\d [ap]m\. This device is still allowed/);
  assert.match(await page.locator("body").innerText(), /This device's sign-in has ended\./);
  assert.equal(await page.locator("[data-device-send-code]").count(), 0, "no device swap: it is still allowed");
  assert.equal(await page.locator("[data-device-choice]").count(), 0);
  await page.screenshot({ path: shot("signout-login.png"), fullPage: false });
  await page.evaluate(() => localStorage.removeItem("gb-demo-admin-device-refuse"));
  await page.locator("[data-device-sign-in-again]").click();
  await refused.waitFor({ state: "detached" });
  await page.locator('input[type="password"]').first().waitFor();
  await page.context().close();
});

test("Login email: the change waits for the new address's link, says so, finishes with the password, or is cancelled", async () => {
  const page = await admin();
  await page.goto(`${BASE}/admin/profile`, { waitUntil: "networkidle" });
  const card = page.locator("[data-email-change]");
  await card.waitFor();
  assert.equal(await card.locator("[data-email-waiting]").count(), 0);
  assert.equal(await card.locator("[data-email-now]").innerText(), "Now: owner@grainbazar.com");
  // The browser lets "office@grainbazar" through; the page does not (no ".com").
  await card.locator("[data-email-new]").fill("office@grainbazar");
  await card.locator("[data-email-password]").fill("Secret123");
  await card.locator("[data-email-send]").click();
  assert.equal(await card.locator("[data-email-problem]").innerText(), "Enter the new email address");

  await card.locator("[data-email-new]").fill(" New.Office@GrainBazar.com ");
  await card.locator("[data-email-send]").click();
  const waiting = card.locator('[data-email-waiting="link"]');
  await waiting.waitFor();
  assert.match(await lastToast(page), /Link sent to new\.office@grainbazar\.com/);
  assert.match(await waiting.innerText(), /Waiting for the link sent to new\.office@grainbazar\.com/);
  assert.match(await waiting.innerText(), /Until then the login email stays owner@grainbazar\.com: sign in with it\. The link sent to owner@grainbazar\.com is not needed\./);
  assert.match(await waiting.innerText(), /Asked \d+ Dec, \d+:\d\d [ap]m/);
  assert.equal(await card.locator("[data-email-password]").inputValue(), "", "the password is not kept");
  assert.match(await card.innerText(), /Or change to another address instead/);
  await page.screenshot({ path: shot("email-waiting.png"), fullPage: false });

  // The link is opened (in the demo, by the preview button): the password finishes it.
  await card.locator("[data-email-demo-open]").click();
  const confirmed = card.locator('[data-email-waiting="confirmed"]');
  await confirmed.waitFor();
  assert.match(await confirmed.innerText(), /new\.office@grainbazar\.com is confirmed\s*Enter your current password and press Finish/);
  assert.equal(await card.locator("[data-email-finish]").isDisabled(), true, "no password yet");
  await card.locator("[data-email-finish-password]").fill("Secret123");
  await card.locator("[data-email-finish]").click();
  await confirmed.waitFor({ state: "detached" });
  assert.match(await lastToast(page), /Login email changed[\s\S]*Sign in with new\.office@grainbazar\.com from now on\. owner@grainbazar\.com no longer signs in\./);

  // Another change, cancelled.
  await card.locator("[data-email-new]").fill("third@grainbazar.com");
  await card.locator("[data-email-password]").fill("Secret123");
  await card.locator("[data-email-send]").click();
  await waiting.waitFor();
  page.once("dialog", (dialog) => {
    assert.match(dialog.message(), /Cancel the change to third@grainbazar\.com\? The login email stays owner@grainbazar\.com/);
    void dialog.accept();
  });
  await card.locator("[data-email-cancel]").click();
  await waiting.waitFor({ state: "detached" });
  assert.match(await lastToast(page), /Email change cancelled[\s\S]*The login email stays owner@grainbazar\.com\./);
  await page.context().close();
});

test("Back from an expired email link: said plainly, and the address bar is tidied", async () => {
  const page = await admin();
  await page.goto(`${BASE}/admin/profile#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired`, { waitUntil: "networkidle" });
  const problem = page.locator("[data-email-problem]");
  await problem.waitFor();
  assert.equal(await problem.innerText(), "That email link has expired or was already used. Start the change again below.");
  assert.equal(new URL(page.url()).hash, "");
  await page.context().close();
});

test("Phone width and Kannada: the sign-out box and the waiting email change fit, in Kannada", async () => {
  const page = await admin({ viewport: { width: 375, height: 812 }, language: "kn" });
  await page.evaluate(() => localStorage.setItem("gb-demo-email-change", JSON.stringify({ pending_email: "new.office@grainbazar.com", pending_since: new Date().toISOString(), new_confirmed: false })));
  await page.goto(`${BASE}/admin/profile`, { waitUntil: "networkidle" });
  await page.locator('[data-email-waiting="link"]').waitFor();
  await device(page, "Owner's phone").waitFor();
  await page.waitForTimeout(400);
  const wide = () => page.evaluate(() => ({ doc: document.documentElement.scrollWidth, view: window.innerWidth }));
  let widths = await wide();
  assert.ok(widths.doc <= widths.view, `no sideways scroll (${widths.doc} > ${widths.view})`);
  const text = await page.locator("main").innerText();
  assert.match(text, /new\.office@grainbazar\.com ಗೆ ಕಳುಹಿಸಿದ ಲಿಂಕ್‌ಗಾಗಿ ಕಾಯಲಾಗುತ್ತಿದೆ/);
  assert.match(text, /ಈಗಲೇ ಸೈನ್ ಔಟ್ ಮಾಡಿ/, "Sign out now");
  assert.match(text, /ಉಳಿದ ಎಲ್ಲಾ ಸಾಧನಗಳಿಂದ ಸೈನ್ ಔಟ್ ಮಾಡಿ/, "Sign out all other devices");
  assert.match(text, /ಹೊಸ ವಿಳಾಸಕ್ಕೆ ಲಿಂಕ್ ಕಳುಹಿಸಿ/);
  await page.locator('[data-email-waiting="link"]').scrollIntoViewIfNeeded();
  await page.screenshot({ path: shot("email-waiting-phone-kn.png"), fullPage: false });

  await device(page, "Owner's phone").locator("[data-signout-device]").click();
  const box = page.locator("[data-signout-dialog]");
  await box.waitFor();
  await page.waitForTimeout(300);
  const rect = await box.boundingBox();
  assert.ok(rect && rect.x >= 0 && rect.x + rect.width <= 375, `the box fits the phone (${rect?.x} + ${rect?.width})`);
  assert.match(await box.innerText(), /ಅನ್ನು ಸೈನ್ ಔಟ್ ಮಾಡುವುದೇ\?/);
  assert.match(await box.innerText(), /ತಕ್ಷಣ ಸೈನ್ ಔಟ್ ಆಗುತ್ತದೆ/);
  widths = await wide();
  assert.ok(widths.doc <= widths.view, "no sideways scroll with the box open");
  await page.screenshot({ path: shot("signout-dialog-phone-kn.png"), fullPage: false });
  await page.context().close();
});
