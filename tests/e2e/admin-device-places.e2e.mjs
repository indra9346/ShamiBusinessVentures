// End-to-end checks in a real browser (Playwright) of the client's 15 Dec 2026 request: "see and admin portal in this
// page we have to see in which location in which device the all admin accounts are getting accessed with geolocation
// and device name ... who access from where". Static demo build with demo places (the real history and the town
// lookups are in the database, checked by tests/db/admin-device-limit.db-test.mjs). Nothing live is touched:
//
//   VITE_STATIC_DATA_MODE=true VITE_SUPABASE_URL=http://127.0.0.1:9 VITE_SUPABASE_PUBLISHABLE_KEY=demo npm run build
//   PORT=5333 KEEP_WARM_URL=off SUPABASE_URL=http://127.0.0.1:9 SUPABASE_PUBLISHABLE_KEY=demo node .output/server/index.mjs
//   PLAYWRIGHT_PATH=<node_modules folder holding playwright-core> BASE_URL=http://localhost:5333 \
//     CHROME_PATH="C:/Program Files/Google/Chrome/Application/chrome.exe" node --test tests/e2e/admin-device-places.e2e.mjs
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

/** A signed-in demo admin; `ask` turns on the one-time location question, `geo` is what the browser's location gives. */
async function admin({ viewport = { width: 1366, height: 900 }, ask = false, geo = null, refuseLocation = false, language = "en" } = {}) {
  const context = await browser.newContext({ viewport, timezoneId: "Asia/Kolkata", locale: "en-IN", ...(geo ? { geolocation: geo } : {}) });
  if (geo) await context.grantPermissions(["geolocation"], { origin: BASE });
  await context.route(`${SUPABASE}/**`, (route) => route.request().method() === "OPTIONS"
    ? route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" } })
    : route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: "[]" }));
  // No real lookup service is ever called from a test.
  await context.route(/ipapi\.co|freeipapi\.com|nominatim|bigdatacloud/, (route) => route.abort());
  const page = await context.newPage();
  page.on("pageerror", (error) => { if (!/Minified React error #418/.test(error.message)) pageErrors.push(`${page.url()}: ${error.message}`); });
  if (refuseLocation) {
    await page.addInitScript(() => {
      navigator.geolocation.getCurrentPosition = (_ok, fail) => fail?.({ code: 1, message: "User denied Geolocation", PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 });
    });
  }
  if (language !== "en") await page.addInitScript((lang) => localStorage.setItem("sbv-language", lang), language);
  await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded" });
  await page.evaluate((askOn) => {
    const state = JSON.parse(localStorage.getItem("sbv-state-v2") ?? "{}");
    localStorage.setItem("sbv-state-v2", JSON.stringify({ ...state, user: { id: "A1", name: "Office Admin", email: "owner@grainbazar.com", role: "admin" } }));
    for (const key of ["gb-demo-admin-devices", "gb-demo-admin-device-refuse", "gb-demo-admin-device-geo", "gb-demo-admin-device-events", "gb-admin-location", "gb-admin-location-at", "gb-demo-admin-other-login", "gb-demo-email-change"]) localStorage.removeItem(key);
    if (askOn) localStorage.setItem("gb-demo-ask-location", "1"); else localStorage.removeItem("gb-demo-ask-location");
  }, ask);
  return page;
}
const device = (page, title) => page.locator(`[data-place-device]:has([data-place-title]:text-is("${title}"))`).first();

test("My profile: every admin login, its devices with town, address and network, and who signed in from where", async () => {
  const page = await admin();
  await page.goto(`${BASE}/admin/profile`, { waitUntil: "networkidle" });
  const panel = page.locator("[data-admin-places]");
  await panel.locator("[data-place-device]").first().waitFor();
  // Right below "Login and password", before the Security box.
  // Panel titles are shown in capitals, so compare without case.
  const main = (await page.locator("main").innerText()).toLowerCase();
  const [credentials, places, security] = ["Login and password", "Where the admin portal is used", "Never share your password"].map((text) => main.indexOf(text.toLowerCase()));
  assert.ok(credentials >= 0 && credentials < places && places < security, `order ${credentials} ${places} ${security}`);

  const login = panel.locator('[data-place-login="owner@grainbazar.com"]');
  assert.match(await login.innerText(), /Office Admin\s*owner@grainbazar\.com\s*You/);
  assert.equal(await login.locator("[data-place-seats]").innerText(), "No limit · 3 devices used");

  const phone = await device(page, "Owner's phone").innerText();
  assert.match(phone, /Bengaluru, Karnataka, India · internet address 49\.37\.10\.20 · Reliance Jio Infocomm/);
  assert.match(phone, /No exact place: it is shown once someone on that device presses Share/);
  assert.doesNotMatch(phone, /This device/);
  assert.match(await device(page, "Challakere office PC").innerText(), /Challakere, Karnataka, India · internet address 106\.51\.2\.3/);
  const mine = device(page, "Chrome on Windows");
  assert.match(await mine.innerText(), /This device/);
  assert.match(await mine.innerText(), /Open now/);
  assert.match(await mine.innerText(), /Davanagere, Karnataka, India · internet address 103\.21\.58\.4 · BSNL/);
  assert.equal(await mine.locator("[data-share-location]").count(), 1, "only this device offers Share");
  assert.equal(await panel.locator("[data-share-location]").count(), 1);

  // The history: newest first, the refused sign-in in red with its town.
  const history = panel.locator("[data-place-history] li");
  assert.ok((await history.count()) >= 4);
  const refused = panel.locator("[data-place-refused]");
  assert.equal(await refused.count(), 1);
  assert.match(await refused.innerText(), /Refused: all places taken · All 2 places were taken[\s\S]*Safari on iPhone[\s\S]*Mysuru, Karnataka, India[\s\S]*157\.45\.9\.9/);
  const colour = (el) => getComputedStyle(el).backgroundColor;
  assert.notEqual(await refused.evaluate(colour), await panel.locator('[data-place-event="signin"]').first().evaluate(colour), "red line");
  assert.match(await refused.getAttribute("class"), /bg-red-50/);
  assert.match(await panel.innerText(), /Who signed in from where\s*last \d+ · 1 refused/);
  assert.match(await panel.innerText(), /approximate: mobile data often shows another city/);
  await page.context().close();
});

test("Settings › Security shows the same, below the device list", async () => {
  const page = await admin();
  await page.goto(`${BASE}/admin/settings?tab=security`, { waitUntil: "networkidle" });
  await page.locator("[data-admin-places] [data-place-device]").first().waitFor();
  const [list, places] = await Promise.all(["[data-admin-devices]", "[data-admin-places]"].map((sel) => page.locator(sel).boundingBox()));
  assert.ok(list && places && places.y > list.y, "below the device list");
  // 3 of this login, and 1 of the demo's second admin login (15 Dec 2026, to try Sign out all devices).
  assert.equal(await page.locator("[data-admin-places] [data-place-device]").count(), 4);
  await page.context().close();
});

test("This device shares its exact place: map link, accuracy, and a line in the history", async () => {
  const page = await admin({ geo: { latitude: 14.2251, longitude: 76.398, accuracy: 18 } });
  await page.goto(`${BASE}/admin/profile`, { waitUntil: "networkidle" });
  const mine = device(page, "Chrome on Windows");
  await mine.locator("[data-share-location]").click();
  await mine.locator("[data-device-exact]").waitFor();
  assert.match(await mine.locator("[data-device-exact]").innerText(), /Exact place: 14\.2251, 76\.3980 · ±18 m · shared \d+ Dec/);
  assert.equal(await mine.locator("[data-device-map]").getAttribute("href"), "https://www.google.com/maps?q=14.225100,76.398000");
  assert.equal(await mine.locator("[data-device-map]").getAttribute("target"), "_blank");
  assert.equal(await page.locator('[data-place-event="located"]').count(), 1);
  assert.match(await page.locator('[data-place-event="located"]').innerText(), /Shared its exact place · 14\.2251, 76\.3980/);
  assert.match(await page.locator("[data-sonner-toast]").first().innerText(), /This device's place is shared with head office/);
  // The other devices still show only their town.
  assert.equal(await device(page, "Owner's phone").locator("[data-device-exact]").count(), 0);
  await page.context().close();
});

test("The one-time question: Share place, or Not now (never asked again); never shown in the demo unless asked for", async () => {
  // Off in the demo by default, so other screens are unchanged.
  let page = await admin();
  await page.goto(`${BASE}/admin/dashboard`, { waitUntil: "networkidle" });
  await page.locator("main").waitFor();
  await page.waitForTimeout(500);
  assert.equal(await page.locator("[data-location-ask]").count(), 0);
  await page.context().close();

  page = await admin({ ask: true, geo: { latitude: 12.9716, longitude: 77.5946, accuracy: 1500 } });
  await page.goto(`${BASE}/admin/dashboard`, { waitUntil: "networkidle" });
  const ask = page.locator("[data-location-ask]");
  await ask.waitFor();
  assert.match(await ask.innerText(), /Share this device's place with head office\?[\s\S]*only the town of the internet address, which can be wrong/);
  await ask.locator("[data-location-share]").click();
  await ask.waitFor({ state: "detached" });
  await page.goto(`${BASE}/admin/profile`, { waitUntil: "networkidle" });
  const mine = device(page, "Chrome on Windows");
  await mine.locator("[data-device-exact]").waitFor();
  assert.match(await mine.locator("[data-device-exact]").innerText(), /12\.9716, 77\.5946 · ±1\.5 km/);
  await page.goto(`${BASE}/admin/dashboard`, { waitUntil: "networkidle" });
  await page.waitForTimeout(500);
  assert.equal(await page.locator("[data-location-ask]").count(), 0, "answered: not asked again");
  await page.context().close();

  page = await admin({ ask: true });
  await page.goto(`${BASE}/admin/dashboard`, { waitUntil: "networkidle" });
  await page.locator("[data-location-later]").click();
  await page.locator("[data-location-ask]").waitFor({ state: "detached" });
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForTimeout(500);
  assert.equal(await page.locator("[data-location-ask]").count(), 0, "Not now is kept");
  await page.context().close();
});

test("Location refused on the device: told plainly, only the town is shown, Share stays on My profile", async () => {
  const page = await admin({ ask: true, refuseLocation: true });
  await page.goto(`${BASE}/admin/dashboard`, { waitUntil: "networkidle" });
  await page.locator("[data-location-share]").click();
  await page.locator("[data-location-ask]").waitFor({ state: "detached" });
  const toast = await page.locator("[data-sonner-toast]").first().innerText();
  assert.match(toast, /This device's place was not shared/);
  assert.match(toast, /Location is not allowed for grainbazar\.com on this device[\s\S]*Head office sees only the town of the internet address/);
  await page.goto(`${BASE}/admin/profile`, { waitUntil: "networkidle" });
  const mine = device(page, "Chrome on Windows");
  await mine.waitFor();
  assert.equal(await mine.locator("[data-device-exact]").count(), 0);
  assert.equal(await mine.locator("[data-share-location]").count(), 1);
  assert.match(await mine.innerText(), /Davanagere, Karnataka, India/);
  await page.context().close();
});

test("Phone width and Kannada: no sideways scroll, the panel and history in Kannada", async () => {
  const page = await admin({ viewport: { width: 375, height: 812 }, language: "kn" });
  await page.goto(`${BASE}/admin/profile`, { waitUntil: "networkidle" });
  await page.locator("[data-admin-places] [data-place-device]").first().waitFor();
  await page.waitForTimeout(400);
  const widths = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, view: window.innerWidth }));
  assert.ok(widths.doc <= widths.view, `no sideways scroll (${widths.doc} > ${widths.view})`);
  const text = await page.locator("main").innerText();
  assert.match(text, /ಅಡ್ಮಿನ್ ಪೋರ್ಟಲ್ ಎಲ್ಲಿ ಬಳಕೆಯಾಗುತ್ತಿದೆ/);
  assert.match(text, /ಈಗ ತೆರೆದಿದೆ/, "Open now");
  assert.match(text, /ಯಾರು ಎಲ್ಲಿಂದ ಸೈನ್ ಇನ್ ಆದರು/);
  assert.match(text, /ನಿರಾಕರಿಸಲಾಗಿದೆ: ಎಲ್ಲಾ ಸ್ಥಾನಗಳು ತುಂಬಿವೆ/);
  assert.match(text, /· ಇಂಟರ್ನೆಟ್ ವಿಳಾಸ 49\.37\.10\.20/);
  const box = await page.locator("[data-place-refused]").boundingBox();
  assert.ok(box && box.x >= 0 && box.x + box.width <= 375, "the red line fits the phone");
  await page.screenshot({ path: process.env.SHOT_DIR ? join(process.env.SHOT_DIR, "admin-places-phone-kn.png") : undefined, fullPage: false });
  await page.context().close();
});
