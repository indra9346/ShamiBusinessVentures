// New-order voice: the same voice and the same timing on every computer (client, 15 Dec 2026: "in my laptop admin
// getting boy voice and starting with delay … my colleague's laptop same admin getting girl voice and … starting prior").
// Real browser (Playwright) against the static demo build. The browser's voice list and speaking are replaced by a
// recorder that behaves like Edge on the boss's laptop (list arrives late, a man's online voice listed first) and like
// Chrome on a colleague's; the chime is the real sound device, timed where it starts.
//   PLAYWRIGHT_PATH=... BASE_URL=http://localhost:5332 CHROME_PATH=... node --test tests/e2e/order-voice.e2e.mjs
import { test, after, before } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const BASE = process.env.BASE_URL ?? "http://localhost:5332";
const SHOTS = process.env.SHOTS;
const home = process.env.PLAYWRIGHT_PATH;
if (!home) throw new Error("Set PLAYWRIGHT_PATH to a node_modules folder holding playwright-core");
const { chromium } = await import(pathToFileURL(join(home, "playwright-core", "index.mjs")).href);

const EDGE = [
  { name: "Microsoft Prabhat Online (Natural) - English (India)", lang: "en-IN", localService: false },
  { name: "Microsoft Neerja Online (Natural) - English (India)", lang: "en-IN", localService: false },
  { name: "Microsoft Ravi - English (India)", lang: "en-IN", localService: true },
  { name: "Microsoft Heera - English (India)", lang: "en-IN", localService: true },
  { name: "Microsoft Mark - English (United States)", lang: "en-US", localService: true },
];
const CHROME = [
  { name: "Google US English", lang: "en-US", localService: false },
  { name: "Microsoft David - English (United States)", lang: "en-US", localService: true },
  { name: "Microsoft Heera - English (India)", lang: "en-IN", localService: true },
  { name: "Microsoft Ravi - English (India)", lang: "en-IN", localService: true },
];

let browser;
const pageErrors = [];
before(async () => {
  browser = await chromium.launch({
    headless: true,
    args: ["--autoplay-policy=no-user-gesture-required"],
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" }),
  });
});
after(async () => {
  await browser?.close();
  assert.deepEqual(pageErrors, [], "no script errors on any page");
});

/** A computer whose browser lists `voices` `lateMs` after the page opens; each utterance "speaks" for 400 ms. */
async function computer(voices, lateMs) {
  const context = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  await context.route("http://127.0.0.1:9/**", (route) => route.fulfill({
    status: route.request().method() === "OPTIONS" ? 204 : 200, contentType: "application/json",
    headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" }, body: "[]",
  }));
  await context.addInitScript(([voices, lateMs]) => {
    const log = (window.__voiceLog = { chimes: [], said: [] });
    let list = [];
    const listeners = new Set();
    const synth = {
      paused: false, speaking: false, pending: false,
      getVoices: () => list,
      addEventListener: (type, fn) => { if (type === "voiceschanged") listeners.add(fn); },
      removeEventListener: (type, fn) => { if (type === "voiceschanged") listeners.delete(fn); },
      speak(u) {
        log.said.push({ at: performance.now(), voice: u.voice?.name ?? null, lang: u.lang, text: u.text });
        setTimeout(() => u.onend?.(new Event("end")), 400);
      },
      cancel() {}, pause() {}, resume() {},
    };
    Object.defineProperty(window, "speechSynthesis", { value: synth, configurable: true });
    window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; this.voice = null; this.lang = ""; this.rate = 1; } };
    setTimeout(() => { list = voices; for (const fn of listeners) fn(new Event("voiceschanged")); }, lateMs);
    const start = OscillatorNode.prototype.start;
    OscillatorNode.prototype.start = function (when) {
      const ctx = this.context;
      log.chimes.push(performance.now() + Math.max(0, (when ?? 0) - ctx.currentTime) * 1000);
      return start.call(this, when);
    };
  }, [voices, lateMs]);
  const page = await context.newPage();
  page.on("pageerror", (error) => { if (!/Minified React error #418/.test(error.message)) pageErrors.push(`${page.url()}: ${error.message}`); });
  await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded" });
  await page.evaluate(() => {
    // Low-stock alerts (15 Dec) also speak when an admin page opens; this file measures the order alert alone.
    localStorage.setItem("gb-low-stock-voice", "0");
    const state = JSON.parse(localStorage.getItem("sbv-state-v2") ?? "{}");
    localStorage.setItem("sbv-state-v2", JSON.stringify({ ...state, user: { id: "A1", name: "Office Admin", email: "admin@test.local", role: "admin" } }));
  });
  return { context, page };
}

async function openVoiceSettings(page) {
  await page.goto(`${BASE}/admin/settings`, { waitUntil: "networkidle" });
  await page.getByRole("tab", { name: "Order alerts" }).click();
  await page.locator("[data-this-computer-voice]").waitFor();
}

/** Plays the sample and returns the voice used and the time from the chime to the first words. */
async function playSample(page) {
  await page.evaluate(() => { window.__voiceLog.chimes = []; window.__voiceLog.said = []; });
  await page.locator("[data-voice-kind]").locator("..").getByRole("button", { name: "Play" }).first().click();
  await page.waitForFunction(() => window.__voiceLog.said.length > 0, null, { timeout: 5000 });
  return page.evaluate(() => ({ voice: window.__voiceLog.said[0].voice, lang: window.__voiceLog.said[0].lang, gap: window.__voiceLog.said[0].at - window.__voiceLog.chimes[0], chimes: window.__voiceLog.chimes.length }));
}

test("the boss's Edge and a colleague's Chrome say it with the same woman's voice, 0.75 s after the chime starts", async () => {
  const results = [];
  for (const [label, voices, late] of [["edge", EDGE, 900], ["chrome", CHROME, 300]]) {
    const { context, page } = await computer(voices, late);
    await openVoiceSettings(page);
    await page.waitForFunction(() => document.querySelector("[data-voice-in-use]")?.textContent?.includes("Microsoft"));
    assert.match(await page.locator("[data-voice-in-use]").innerText(), /^Microsoft Heera - English \(India\) · woman · on this computer$/, label);
    const played = await playSample(page);
    results.push({ label, ...played });
    if (SHOTS && label === "edge") await page.locator("[data-voice-kind]").screenshot({ path: join(SHOTS, "order-voice-settings.png") });
    await context.close();
  }
  for (const r of results) {
    assert.equal(r.voice, "Microsoft Heera - English (India)", r.label);
    assert.equal(r.lang, "en-IN");
    assert.equal(r.chimes, 2, "two chime notes");
    // CHIME_MS 550 + AFTER_CHIME_MS 200 from the first note; a little more for the timer.
    assert.ok(r.gap >= 730 && r.gap < 1000, `${r.label}: words ${Math.round(r.gap)} ms after the chime`);
  }
  assert.ok(Math.abs(results[0].gap - results[1].gap) < 150, `same timing: ${results.map((r) => Math.round(r.gap)).join(" vs ")} ms`);
});

test("speaking before the voice list arrives still uses the office's voice, not the browser's default", async () => {
  const { context, page } = await computer(EDGE, 1500);
  await page.goto(`${BASE}/admin/settings`, { waitUntil: "domcontentloaded" });
  await page.getByRole("tab", { name: "Order alerts" }).click();
  await page.locator("[data-this-computer-voice]").waitFor();
  const played = await playSample(page);
  assert.equal(played.voice, "Microsoft Heera - English (India)");
  await context.close();
});

test("man's voice for the office; this computer's own voice; two alerts never talk over each other", async () => {
  const { context, page } = await computer(EDGE, 200);
  await openVoiceSettings(page);
  await page.getByRole("button", { name: "Man's voice", exact: true }).click();
  await page.waitForFunction(() => document.querySelector("[data-voice-in-use]")?.textContent?.includes("Ravi"));
  assert.equal((await playSample(page)).voice, "Microsoft Ravi - English (India)");

  // This computer only: a chosen voice wins, and stays after a reload.
  await page.getByLabel("This computer's voice").selectOption({ label: "Microsoft Prabhat Online (Natural) - English (India) · man · online, may start late" });
  assert.equal((await playSample(page)).voice, "Microsoft Prabhat Online (Natural) - English (India)");
  await openVoiceSettings(page);
  assert.equal(await page.getByLabel("This computer's voice").inputValue(), "Microsoft Prabhat Online (Natural) - English (India)");
  await page.getByLabel("This computer's voice").selectOption("");

  // Two Plays at once: the second chime waits for the first words to end (400 ms in this recorder).
  await page.evaluate(() => { window.__voiceLog.chimes = []; window.__voiceLog.said = []; });
  const play = page.locator("[data-voice-kind]").locator("..").getByRole("button", { name: "Play" }).first();
  await play.click();
  await play.click();
  await page.waitForFunction(() => window.__voiceLog.said.length >= 2, null, { timeout: 8000 });
  const log = await page.evaluate(() => window.__voiceLog);
  assert.equal(log.chimes.length, 4);
  assert.ok(log.chimes[2] >= log.said[0].at + 400 - 5, "second chime after the first words ended");
  assert.ok(log.said[1].at - log.chimes[2] >= 730, "second words after the second chime");
  await context.close();
});

// Client, 22 Dec 2026: orders of 10:09 were spoken at 16:15, when the hourly Zoho check touched them. The real admin panel
// component against a stand-in server whose clock the test sets.
const ist = (clock) => new Date(`2026-12-22T${clock}+05:30`).toISOString();
async function adminPanel(server, { refuse = false } = {}) {
  const { context, page } = await computer(CHROME, 100);
  await page.route(/\/components\/panel\/OrderAlerts\.tsx/, async (route) => {
    const reply = await route.fetch();
    await route.fulfill({ response: reply, body: (await reply.text()).replaceAll("if (STATIC_DATA_MODE) return;", "") });
  });
  await context.route("**/rest/v1/rpc/admin_order_alerts**", (route) => {
    const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    server.asked = (server.asked ?? 0) + 1;
    const since = route.request().postDataJSON()._since;
    const from = since ? Date.parse(since) : Date.parse(server.now) - 12 * 3600_000;
    const orders = server.orders.filter((o) => Date.parse(o.placed_at) >= from && Date.parse(o.placed_at) <= Date.parse(server.now));
    return route.fulfill({ status: 200, contentType: "application/json", headers, body: JSON.stringify({ now: server.now, orders }) });
  });
  await context.addInitScript((refuse) => {
    if (!refuse) return;
    let clicked = false;
    window.addEventListener("pointerdown", () => { clicked = true; }, true);
    const speak = window.speechSynthesis.speak;
    window.speechSynthesis.speak = (u) => {
      if (clicked) return speak(u);
      setTimeout(() => u.onerror?.(Object.assign(new Event("error"), { error: "not-allowed" })), 10);
    };
  }, refuse);
  await page.goto(`${BASE}/admin`, { waitUntil: "domcontentloaded" });
  const until = async (fn) => { for (let i = 0; i < 100 && !fn(); i++) await page.waitForTimeout(100); assert.ok(fn(), "the panel asked the server"); };
  await until(() => server.asked >= 1);
  const said = () => page.evaluate(() => window.__voiceLog.said.map((s) => s.text));
  /** The server's clock moves on and the panel looks again. */
  const later = async (clock) => {
    server.now = ist(clock);
    const before = server.asked;
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await until(() => server.asked > before);
    await page.waitForTimeout(2600);
  };
  return { context, page, said, later };
}
const placedOrder = (n, clock) => ({
  id: `o-${n}`, order_no: `TEST-221226-${n}`, order_status: "Accepted", total: 1300, branch_id: null, created_at: ist("10:02:37"), placed_at: ist(clock),
  customer_name: "Test Customer", items: [{ product_id: "P1", product_name: "Test Rice", qty: 1 }],
});

test("22 Dec: both orders are said once at 10:09 and nothing is said at 16:15", async () => {
  const server = { now: ist("10:09:30"), orders: [placedOrder("100654", "10:09:36"), placedOrder("100237", "10:09:45")] };
  const { context, said, later } = await adminPanel(server);
  assert.deepEqual(await said(), []);
  await later("10:09:50");
  assert.equal((await said()).length, 2);
  await later("16:15:24");
  await later("16:19:00");
  assert.equal((await said()).length, 2, "an old order is never spoken again");
  await context.close();
});

test("22 Dec: a computer that was off in the morning shows the two orders with their time and does not speak them", async () => {
  const server = { now: ist("16:15:24"), orders: [placedOrder("100654", "10:09:36"), placedOrder("100237", "10:09:45")] };
  const { context, page, said, later } = await adminPanel(server);
  await page.getByText("2 orders came while this computer was away").waitFor();
  assert.equal(await page.getByText(/10:09 am · TEST-221226-100654/i).count(), 1);
  if (SHOTS) await page.screenshot({ path: join(SHOTS, "order-missed.png") });
  server.orders.push(placedOrder("162000", "16:20:00"));
  await later("16:20:05");
  const words = await said();
  assert.equal(words.length, 1, "only the new order");
  await context.close();
});

test("22 Dec: a page nobody has clicked asks for a click, then says the order", async () => {
  const server = { now: ist("11:00:05"), orders: [placedOrder("110000", "11:00:00")] };
  const { context, page, said } = await adminPanel(server, { refuse: true });
  await page.getByText("Click anywhere to hear the new order").waitFor();
  assert.deepEqual(await said(), []);
  if (SHOTS) await page.screenshot({ path: join(SHOTS, "order-click.png") });
  await page.mouse.click(700, 500);
  await page.waitForFunction(() => window.__voiceLog.said.length === 1, null, { timeout: 5000 });
  await context.close();
});
