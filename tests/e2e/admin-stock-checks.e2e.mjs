// End-to-end checks in a real browser (Playwright) of Admin > Stock Counts as a check list (9 Dec 2026, owner: "it is
// not for inventory changes, it is to match godown stock and tally stock, and give an option to mark checked in the
// admin panel"), with the database answered by this test (nothing live is touched). Same set-up as
// tests/e2e/partner-stock-count.e2e.mjs:
//
//   VITE_STATIC_DATA_MODE=true VITE_SUPABASE_URL=http://127.0.0.1:9 VITE_SUPABASE_PUBLISHABLE_KEY=demo npm run build
//   PORT=5331 KEEP_WARM_URL=off SUPABASE_URL=http://127.0.0.1:9 SUPABASE_PUBLISHABLE_KEY=demo node .output/server/index.mjs
//   PLAYWRIGHT_PATH=<node_modules folder holding playwright-core> BASE_URL=http://localhost:5331 \
//     CHROME_PATH="C:/Program Files/Google/Chrome/Application/chrome.exe" node --test tests/e2e/admin-stock-checks.e2e.mjs
import { test, after, before } from "node:test";
import assert from "node:assert/strict";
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

const ago = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const row = (over) => ({
  id: id(1), kind: "check", branch_id: "BR-CLK", product_id: "ZI-sugar", product_name: "Sugar S1", counted: 53, zoho_physical_before: 112, zoho_sellable: 53,
  zoho_delta: 0, site_before: 53, site_after: 53, reason: "daily_count", note: "", flagged: false, zoho_adjustment_id: "", zoho_adjustment_deleted: false,
  counted_by: "u-partner", counted_by_name: "Vamshi (channel partner)", employee_id: null, created_at: ago(30),
  sold_waiting: 59, sold_not_counted: 59, sold_orders: [], checked_at: null, checked_by: null, checked_by_name: "", check_note: "", seen_at: null, seen_by_name: "", ...over,
});
// The new way, matching Zoho once the sold bags are added; the old way of 8 Dec (Zoho was changed, the adjustment since
// deleted by head office), short by 59; and a rice count head office already checked.
const fresh = () => [
  row({}),
  row({ id: id(2), kind: "adjustment", zoho_delta: -59, site_after: 0, flagged: true, zoho_adjustment_id: "ADJ-1", zoho_adjustment_deleted: true,
    sold_waiting: 0, sold_not_counted: 0, created_at: ago(24 * 60) }),
  row({ id: id(3), product_id: "ZI-rice", product_name: "Sona Masoori Rice", counted: 40, zoho_physical_before: 40, zoho_sellable: 40, sold_waiting: 0,
    sold_not_counted: 0, checked_at: ago(10), checked_by: "A1", checked_by_name: "Office Admin", seen_at: ago(60), seen_by_name: "Office Admin", created_at: ago(120) }),
];

/** Admin > Stock Counts with the table answered from `rows`; `calls` records every admin_check_stock_counts call, `seenCalls`
 * every admin_seen_stock_counts call (14 Dec 2026 ticks). */
async function adminPage({ viewport = { width: 1366, height: 900 }, start = "/admin/stock-counts" } = {}) {
  const context = await browser.newContext({ viewport, timezoneId: "Asia/Kolkata", locale: "en-IN" });
  const page = await context.newPage();
  page.on("pageerror", (error) => pageErrors.push(`${page.url()}: ${error.message}`));
  const rows = fresh();
  const calls = [];
  const seenCalls = [];
  await context.route(`${SUPABASE}/**`, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const json = (value, status = 200) => route.fulfill({ status, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(value) });
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" } });
    if (url.pathname === "/rest/v1/rpc/admin_check_stock_counts") {
      const body = request.postDataJSON();
      calls.push(body);
      let changed = 0;
      for (const target of rows.filter((entry) => body._ids.includes(entry.id))) {
        if (Boolean(target.checked_at) === body._checked) continue;
        Object.assign(target, body._checked
          ? { checked_at: new Date().toISOString(), checked_by: "A1", checked_by_name: "Office Admin" }
          : { checked_at: null, checked_by: null, checked_by_name: "", check_note: "" });
        changed += 1;
      }
      return json(changed);
    }
    if (url.pathname === "/rest/v1/rpc/admin_seen_stock_counts") {
      const body = request.postDataJSON();
      seenCalls.push(body);
      let changed = 0;
      for (const target of rows.filter((entry) => body._ids.includes(entry.id) && !entry.seen_at)) {
        Object.assign(target, { seen_at: new Date().toISOString(), seen_by_name: "Office Admin" });
        changed += 1;
      }
      return json(changed);
    }
    if (url.pathname.startsWith("/rest/v1/rpc/")) return json(null);
    if (url.pathname.startsWith("/rest/v1/")) {
      const table = url.pathname.slice("/rest/v1/".length);
      let result = [];
      if (table === "stock_counts") {
        // The admin menu asks only for counts not seen yet, of the new kind.
        result = rows.filter((entry) => (url.searchParams.get("seen_at") !== "is.null" || !entry.seen_at)
          && (url.searchParams.get("kind") !== "eq.check" || entry.kind === "check")).map((entry) => ({ ...entry }));
      } else if (table === "batches") {
        result = [{ batch_code: "CLK-121226-01", product_id: "ZI-sugar", branch_id: "BR-CLK", created_at: ago(3 * 24 * 60), purchase_date: null, depleted_at: null }];
      }
      else if (table === "branches") result = [{ id: "BR-CLK", name: "Challakere Godown", vendor_id: null, active: true }];
      if (request.method() === "HEAD") {
        return route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*", "content-range": `*/${result.length}`, "access-control-expose-headers": "content-range" } });
      }
      const accept = request.headers()["accept"] ?? "";
      return json(accept.includes("pgrst.object") ? result[0] ?? null : result);
    }
    return json({});
  });
  await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded" });
  await page.evaluate(() => {
    const state = JSON.parse(localStorage.getItem("sbv-state-v2") ?? "{}");
    localStorage.setItem("sbv-state-v2", JSON.stringify({ ...state, user: { id: "A1", name: "Office Admin", email: "admin@test.local", role: "admin" } }));
  });
  await page.goto(`${BASE}${start}`, { waitUntil: "networkidle" });
  if (start === "/admin/stock-counts") await page.locator("[data-stock-count]").first().waitFor();
  return { page, calls, seenCalls, rows };
}

const line = (page, n) => page.locator(`[data-stock-count="${id(n)}"]`);

test("each count shows Zoho's stock, the count and the difference; old counts say they changed Zoho", async () => {
  const { page } = await adminPage();
  await page.getByText("Godown stock counts by staff and channel partners, to match with Zoho and mark checked").locator("visible=true").first().waitFor();
  // The cards: 3 counts, 2 not checked, 1 different from Zoho.
  const card = async (label) => (await page.getByRole("button", { name: new RegExp(`^${label}`, "i") }).innerText()).replace(/\s+/g, " ");
  assert.match(await card("Stock counts ·"), / 3$/);
  assert.match(await card("Not checked"), / 2 /);
  assert.match(await card("Differences from Zoho"), / 1 /);
  // The new way: 53 counted + 59 sold, not counted = 112 = Zoho.
  assert.equal(await line(page, 1).locator("[data-difference]").innerText(), "Matches Zoho");
  assert.match(await line(page, 1).innerText(), /\+ 59 sold, waiting for pickup \(not counted\)/);
  assert.equal(await line(page, 1).locator("[data-old-way]").count(), 0);
  // The old way of 8 Dec: short by 59, flagged, and its Zoho adjustment deleted.
  assert.equal(await line(page, 2).locator("[data-difference]").innerText(), "Short by 59");
  assert.equal(await line(page, 2).locator("[data-old-way]").innerText(), "Old way: changed Zoho · adjustment deleted in Zoho");
  assert.match(await line(page, 2).innerText(), /Big difference/);
  // Checked by head office: who and when, with Undo; no tick box.
  assert.match(await line(page, 3).locator("[data-checked]").innerText(), /Checked[\s\S]*Office Admin/);
  assert.equal(await line(page, 3).getByRole("checkbox").count(), 0);
  if (process.env.SHOT_DIR) await page.screenshot({ path: join(process.env.SHOT_DIR, "admin-stock-checks.png"), fullPage: true });
  await page.context().close();
});

test("Mark checked one count, tick the rest and mark them together, and undo", async () => {
  const { page, calls } = await adminPage();
  await line(page, 1).getByRole("button", { name: "Mark checked" }).click();
  await line(page, 1).locator('[data-checked="yes"]').waitFor();
  assert.deepEqual(calls[0], { _ids: [id(1)], _checked: true, _note: "" });
  assert.match(await line(page, 1).locator("[data-checked]").innerText(), /Checked[\s\S]*Office Admin/);

  // One left to check: tick all, mark the ticked ones.
  const bar = page.locator("[data-check-bar]");
  await bar.getByText("Tick all not checked (1)").waitFor();
  const markTicked = bar.getByRole("button", { name: "Mark ticked checked (0)" });
  assert.equal(await markTicked.isDisabled(), true, "nothing ticked yet");
  await bar.getByRole("checkbox", { name: "Tick all not checked" }).check();
  await bar.getByRole("button", { name: "Mark ticked checked (1)" }).click();
  await line(page, 2).locator('[data-checked="yes"]').waitFor();
  assert.deepEqual(calls[1], { _ids: [id(2)], _checked: true, _note: "" });
  assert.equal(await page.locator("[data-check-bar]").count(), 0, "nothing left to check");

  // Undo a mistake.
  await line(page, 3).getByRole("button", { name: "Undo" }).click();
  await line(page, 3).locator('[data-checked="no"]').waitFor();
  assert.deepEqual(calls[2], { _ids: [id(3)], _checked: false, _note: "" });
  await page.context().close();
});

test("the filters: not checked, checked, differences only", async () => {
  const { page } = await adminPage();
  const shown = () => page.locator("[data-stock-count]").evaluateAll((rows) => rows.map((entry) => entry.getAttribute("data-stock-count")));
  await page.getByRole("combobox", { name: "Checked" }).selectOption("unchecked");
  assert.deepEqual(await shown(), [id(1), id(2)]);
  await page.getByRole("combobox", { name: "Checked" }).selectOption("checked");
  assert.deepEqual(await shown(), [id(3)]);
  await page.getByRole("combobox", { name: "Checked" }).selectOption("all");
  await page.getByLabel("Differences only").check();
  assert.deepEqual(await shown(), [id(2)]);
  await page.context().close();
});

test("on a phone the page fits the screen (the table scrolls on its own)", async () => {
  const { page } = await adminPage({ viewport: { width: 375, height: 812 } });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.ok(overflow <= 0, `no sideways scroll (${overflow}px)`);
  await page.context().close();
});

test("ticks like WhatsApp: head office hears of a new count, opening Stock Counts marks it seen (✓✓), Mark checked turns it blue", async () => {
  // Elsewhere in the admin panel: the menu shows 1 new count (the old way's count does not ring), and a count arriving
  // later pops up.
  const { page, seenCalls, rows } = await adminPage({ start: "/admin" });
  // The Inventory group is closed on the dashboard: the number shows on it.
  const group = page.getByRole("button", { name: /^Inventory/ }).first();
  await group.locator("[aria-label='1 unread']").waitFor({ timeout: 15_000 });
  rows.push(row({ id: id(4), product_id: "ZI-rice", product_name: "Sona Masoori Rice", counted: 41, zoho_physical_before: 40, sold_waiting: 0, sold_not_counted: 0, created_at: ago(1) }));
  await page.evaluate(() => window.dispatchEvent(new Event("gb-stock-counts-seen")));
  await page.getByText("New stock count: Sona Masoori Rice · 41").waitFor({ timeout: 15_000 });
  await page.getByText("Challakere Godown · Vamshi (channel partner)").first().waitFor();
  await group.locator("[aria-label='2 unread']").waitFor();
  // Open the group: the number moves onto Stock Counts.
  await group.click();
  const menuItem = page.getByRole("link", { name: /^Stock Counts/ }).first();
  await menuItem.locator("[aria-label='2 unread']").waitFor();
  assert.equal(seenCalls.length, 0, "nothing is marked seen until Stock Counts is open");

  // Stock Counts: new counts are marked New and show one grey tick, then are marked seen after a moment.
  await menuItem.click();
  await page.waitForURL(/\/admin\/stock-counts$/);
  await line(page, 1).waitFor();
  assert.equal(await line(page, 3).locator("[data-count-tick]").getAttribute("data-count-tick"), "checked");
  await page.waitForFunction(() => document.querySelectorAll("[data-new]").length === 0, null, { timeout: 15_000 });
  assert.equal(seenCalls.length, 1, "one call for the counts on screen");
  assert.deepEqual([...seenCalls[0]._ids].sort(), [id(1), id(2), id(4)]);
  for (const n of [1, 2, 4]) {
    assert.equal(await line(page, n).locator("[data-count-tick]").getAttribute("data-count-tick"), "seen");
    assert.match(await line(page, n).locator("[data-checked]").innerText(), /Seen by head office · Office Admin/);
  }
  await page.waitForFunction(() => !document.querySelector("[aria-label$=' unread']"), null, { timeout: 15_000 });
  // The stock no. of each count: the sugar batch at Challakere then; rice has none.
  assert.equal(await line(page, 1).locator("[data-count-stock-no]").innerText(), "Stock no. CLK-121226-01");
  assert.equal(await line(page, 4).locator("[data-count-stock-no]").count(), 0);
  assert.match(await page.locator("[data-tick-legend]").innerText(), /Sent · not seen by head office yet[\s\S]*Seen by head office[\s\S]*Checked by head office/);

  // Mark checked: blue double tick.
  await line(page, 1).getByRole("button", { name: "Mark checked" }).click();
  await line(page, 1).locator('[data-checked="yes"]').waitFor();
  const tick = line(page, 1).locator("[data-count-tick]");
  assert.equal(await tick.getAttribute("data-count-tick"), "checked");
  assert.match(await tick.getAttribute("class"), /text-sky-600/);
  assert.equal(seenCalls.length, 1, "seen once only");
  if (process.env.SHOT_DIR) await page.screenshot({ path: join(process.env.SHOT_DIR, "admin-stock-ticks.png"), fullPage: false });
  await page.context().close();
});
