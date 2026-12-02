// End-to-end checks in a real browser (Playwright) of the dashboards, reports and their filters (2 Dec 2026), plus the
// customer, partner and staff front doors. Runs against the static demo build, so nothing live is touched:
//
//   VITE_STATIC_DATA_MODE=true VITE_SUPABASE_URL=http://127.0.0.1:9 VITE_SUPABASE_PUBLISHABLE_KEY=demo npm run build
//   PORT=5331 KEEP_WARM_URL=off SUPABASE_URL=http://127.0.0.1:9 SUPABASE_PUBLISHABLE_KEY=demo node .output/server/index.mjs
//   PLAYWRIGHT_PATH=<node_modules folder holding playwright-core> BASE_URL=http://localhost:5331 \
//     CHROME_PATH="C:/Program Files/Google/Chrome/Application/chrome.exe" node --test tests/e2e/reports.e2e.mjs
//
// Playwright is not a dependency of the site (the Hostinger build stays small), hence PLAYWRIGHT_PATH.
import { test, after, before } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const BASE = process.env.BASE_URL ?? "http://localhost:5331";
const home = process.env.PLAYWRIGHT_PATH;
if (!home) throw new Error("Set PLAYWRIGHT_PATH to a node_modules folder holding playwright-core");
const { chromium } = await import(pathToFileURL(join(home, "playwright-core", "index.mjs")).href);

let browser;
const pageErrors = [];
before(async () => {
  browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" }) });
});
after(async () => { await browser?.close(); });

/** A page signed in to the demo as `role` (the demo keeps the session in localStorage). */
async function pageAs(role) {
  const context = await browser.newContext({ viewport: { width: 1366, height: 900 }, timezoneId: "Asia/Kolkata", locale: "en-IN" });
  const page = await context.newPage();
  page.on("pageerror", (error) => pageErrors.push(`${page.url()}: ${error.message}`));
  await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded" });
  if (role) {
    await page.evaluate((who) => {
      const state = JSON.parse(localStorage.getItem("sbv-state-v2") ?? "{}");
      const users = {
        admin: { id: "A1", name: "Test Admin", email: "admin@test.local", role: "admin" },
        customer: { id: "C1001", name: "Test Customer", email: "customer@test.local", role: "customer" },
      };
      localStorage.setItem("sbv-state-v2", JSON.stringify({ ...state, user: users[who] }));
    }, role);
  }
  return page;
}
const open = async (page, path) => {
  await page.goto(`${BASE}${path}`, { waitUntil: "networkidle" });
  await page.waitForTimeout(400);
};
/** The value shown on a stat card, by its label. */
const card = async (page, label) => {
  const box = page.locator("button, a").filter({ has: page.getByText(label, { exact: true }) }).first();
  return (await box.innerText()).split("\n").map((s) => s.trim()).filter(Boolean);
};
const rupees = (text) => Number(String(text).replace(/[^\d.-]/g, ""));
const period = (page, name) => page.getByRole("button", { name, exact: true }).click();

test("admin dashboard: every period gives an Indian-calendar label, and This Year finds the demo orders", async () => {
  const page = await pageAs("admin");
  await open(page, "/admin/dashboard");
  for (const name of ["Today", "Yesterday", "This Week", "This Month", "Last Month", "This Year", "Financial Year"]) {
    await period(page, name);
    await assert.doesNotReject(page.getByText(new RegExp(`^${name}( \\d{4}-\\d{2})? \\(`), { exact: false }).first().waitFor({ timeout: 4000 }), name);
  }
  await period(page, "This Year");
  const [, placed] = await card(page, "Orders Placed");
  assert.ok(Number(placed) > 0, `orders this year: ${placed}`);
  await page.close();
});

test("admin dashboard: a reversed custom range is refused with a message, not silently empty", async () => {
  const page = await pageAs("admin");
  await open(page, "/admin/dashboard");
  await period(page, "Custom Range");
  await page.getByLabel("Report end date").fill("2026-09-01");
  await page.getByLabel("Report start date").fill("2026-09-30");
  await page.getByRole("alert").filter({ hasText: /before the start date/ }).waitFor({ timeout: 4000 });
  await page.close();
});

test("dashboard card → order list: the same orders, the same total", async () => {
  const page = await pageAs("admin");
  await open(page, "/admin/dashboard");
  await period(page, "This Year");
  const [, placed] = await card(page, "Orders Placed");
  const [, sales] = await card(page, "Sales (Order Value)");
  // Orders Placed opens the list for the same range: its cards and its list say the same count.
  await page.locator("a, button").filter({ has: page.getByText("Orders Placed", { exact: true }) }).first().click();
  await page.waitForURL(/\/admin\/orders\?/);
  await page.waitForTimeout(500);
  const [, total] = await card(page, "Total Orders");
  assert.equal(total, placed, "the Orders page cards follow the range");
  const listed = await page.getByText(/ orders? listed · /).first().innerText();
  assert.equal(Number(listed.match(/^(\d+)/)[1]), Number(placed), listed);
  // Sales opens the list without cancelled orders: its total line is the card's value.
  await page.goBack({ waitUntil: "networkidle" });
  await period(page, "This Year");
  await page.locator("a, button").filter({ has: page.getByText("Sales (Order Value)", { exact: true }) }).first().click();
  await page.waitForURL(/status=not-cancelled/);
  await page.waitForTimeout(500);
  const line = await page.getByText(/ orders? listed · /).first().innerText();
  const listTotal = rupees(line.split("·")[1]);
  assert.equal(Math.round(listTotal * 100), Math.round(rupees(sales) * 100), `${line} vs ${sales}`);
  await page.close();
});

test("reports: the trend runs oldest to newest with every month, and product sales are biggest first", async () => {
  const page = await pageAs("admin");
  await open(page, "/admin/reports");
  await period(page, "This Year");
  await page.waitForTimeout(800);
  // SVG text has no innerText: read the first chart's own axis.
  const ticks = await page.locator(".recharts-xAxis").first().locator("text").allTextContents();
  const first = ticks;
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const order = first.map((tick) => months.findIndex((m) => tick.startsWith(m))).filter((i) => i >= 0);
  assert.ok(order.length >= 3, `month ticks: ${ticks}`);
  assert.deepEqual(order, [...order].sort((a, b) => a - b), `the x axis runs forwards: ${first}`);
  // Product Sales: biggest sales first.
  const panel = page.locator("section, div").filter({ has: page.getByText("Product Sales (what each line sold for)", { exact: true }) }).last();
  const cells = await panel.locator("tbody tr td:last-child").allInnerTexts();
  const values = cells.map(rupees).filter((v) => Number.isFinite(v));
  assert.ok(values.length > 1 && values[0] > 0, `products listed with their sales: ${cells.slice(0, 3)}`);
  // The category share has slices whenever there were sales.
  assert.ok(!(await page.getByText("No sales in this period.").count()), "category share is not empty");
  assert.deepEqual(values, [...values].sort((a, b) => b - a));
  await page.close();
});

test("godown report: quick periods include last month and the financial year", async () => {
  const page = await pageAs("admin");
  await open(page, "/admin/godown-report");
  for (const name of ["Today", "Yesterday", "Last 7 days", "This month", "Last month", "This year", "Financial year"])
    await page.getByRole("button", { name, exact: true }).waitFor({ timeout: 4000 });
  await page.getByRole("button", { name: "This year", exact: true }).click();
  await page.getByText(/Godown Report · .* · /).first().waitFor();
  const choices = await page.locator("label").filter({ hasText: /^Godown/ }).locator("select").first().locator("option").allTextContents();
  assert.ok(choices.includes("All godowns") && !choices.includes("No godown (direct)"), `the empty "No godown" choice is gone: ${choices}`);
  await page.close();
});

test("business report: in the admin menu, opens with the period filter and location, status and customer filters", async () => {
  const page = await pageAs("admin");
  await open(page, "/admin/dashboard");
  const link = page.getByRole("link", { name: "Business Report" }).first();
  // The side menu keeps groups folded: open Reports first, as a person would.
  if (!(await link.isVisible().catch(() => false))) await page.getByRole("button", { name: /^Reports$/i }).first().click();
  await link.click();
  await page.waitForURL(/\/admin\/business-report/);
  await page.getByRole("button", { name: "Financial Year", exact: true }).waitFor({ timeout: 6000 });
  for (const label of [/^Location/, /^Status/, /^Customer or invoice/]) await page.locator("label").filter({ hasText: label }).first().waitFor();
  const statuses = await page.locator("label").filter({ hasText: /^Status/ }).locator("select option").allTextContents();
  assert.deepEqual(statuses, ["All invoices", "Paid in full", "With balance due", "Overdue"]);
  await page.getByText(/reads Zoho Books on the live site only/).waitFor();
  await page.close();
});

test("customer: the shop lists products, a product page opens with its price, the cart opens", async () => {
  const page = await pageAs(null);
  await open(page, "/shop");
  const productLink = page.locator('a[href^="/product/"]').first();
  await productLink.waitFor({ timeout: 8000 });
  const href = await productLink.getAttribute("href");
  await open(page, href);
  await page.getByText(/₹\s?[\d,]+/).first().waitFor({ timeout: 8000 });
  await open(page, "/cart");
  assert.match(await page.locator("body").innerText(), /cart/i);
  await page.close();
});

test("partner and staff: their sign-in pages open", async () => {
  const page = await pageAs(null);
  await open(page, "/partner/login");
  assert.match(await page.locator("body").innerText(), /partner/i);
  await open(page, "/staff/login");
  assert.match(await page.locator("body").innerText(), /staff|employee|mobile/i);
  await page.close();
});

test("staff: a new employee can request access from the staff login page", async () => {
  const page = await pageAs(null);
  await open(page, "/staff/login");
  await page.getByRole("button", { name: "New staff? Request access" }).click();
  const form = page.getByRole("form", { name: "Request staff access" });
  await form.waitFor();
  await form.locator('input[name="request_name"]').fill("Test Worker");
  await form.locator('input[name="request_mobile"]').fill("9876543210");
  const godowns = await form.locator('select[name="request_godown"] option').allTextContents();
  assert.ok(godowns.length >= 2, `godowns to choose from: ${godowns}`);
  await form.locator('select[name="request_godown"]').selectOption({ index: 1 });
  await form.locator('input[name="request_job"]').fill("Loader");
  await form.getByRole("button", { name: "Send request" }).click();
  await page.getByRole("status").filter({ hasText: "Request sent" }).waitFor({ timeout: 6000 });
  await page.close();
});

test("phone width (375 px): the changed pages never scroll sideways", async () => {
  const context = await browser.newContext({ viewport: { width: 375, height: 812 }, timezoneId: "Asia/Kolkata", locale: "en-IN", isMobile: true, hasTouch: true });
  const page = await context.newPage();
  page.on("pageerror", (error) => pageErrors.push(`${page.url()}: ${error.message}`));
  await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded" });
  await page.evaluate(() => localStorage.setItem("sbv-state-v2", JSON.stringify({ user: { id: "A1", name: "Test Admin", email: "admin@test.local", role: "admin" } })));
  const wide = [];
  for (const path of ["/admin/dashboard", "/admin/reports", "/admin/business-report", "/admin/godown-report", "/admin/orders", "/staff/login"]) {
    await page.goto(`${BASE}${path}`, { waitUntil: "networkidle" });
    await page.waitForTimeout(600);
    const width = await page.evaluate(() => document.documentElement.scrollWidth);
    if (width > 376) wide.push(`${path}: ${width}px`);
  }
  await context.close();
  assert.deepEqual(wide, [], "no page is wider than the phone");
});

/** A staff member signed in on a phone that is not the godown's device, with sample data answered in the browser. */
async function staffPage(viewport) {
  const context = await browser.newContext({ viewport, timezoneId: "Asia/Kolkata", locale: "en-IN" });
  const page = await context.newPage();
  page.on("pageerror", (error) => pageErrors.push(`${page.url()}: ${error.message}`));
  const now = new Date(Date.now() + 330 * 60_000);
  const month = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
  const firstDay = `${month}-01`;
  const todayKey = now.toISOString().slice(0, 10);
  const employee = { id: "e1", user_id: "u1", branch_id: "BR-HBL", name: "Test Worker", phone: "9000000003", designation: "Loader", status: "active",
    joined_on: `${month}-01`, created_by: null, created_at: "2026-11-01T00:00:00Z", updated_at: "2026-11-01T00:00:00Z", login_email: "9000000003@staff.test", is_incharge: false, incharge_set_at: null, incharge_set_by: "" };
  // A late check-in on the 1st (when today is later than the 1st).
  const days = firstDay < todayKey ? [{ id: "d1", employee_id: "e1", branch_id: "BR-HBL", work_date: firstDay, check_in_at: `${firstDay}T04:12:00Z`, check_out_at: `${firstDay}T13:00:00Z`,
    late_minutes: 12, early_leave_minutes: 0, status: "present", created_at: `${firstDay}T04:12:00Z`, updated_at: `${firstDay}T13:00:00Z` }] : [];
  await page.route("http://127.0.0.1:9/**", async (route) => {
    const url = new URL(route.request().url());
    const single = (route.request().headers()["accept"] ?? "").includes("vnd.pgrst.object");
    const body = (value) => route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(value) });
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" } });
    if (url.pathname.startsWith("/auth/v1/user")) return body({ id: "u1", aud: "authenticated", role: "authenticated", email: employee.login_email });
    if (url.pathname.endsWith("/staff_employees")) return body(single ? employee : [employee]);
    if (url.pathname.endsWith("/branches")) return body(single ? { name: "Grain Bazar Hubli Godown", latitude: null, longitude: null } : [{ id: "BR-HBL", name: "Grain Bazar Hubli Godown" }]);
    if (url.pathname.endsWith("/attendance_days")) return body(days);
    return body(single ? null : []);
  });
  await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded" });
  await page.evaluate(() => {
    const session = { access_token: "test-token", refresh_token: "test-refresh", token_type: "bearer", expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600,
      user: { id: "u1", aud: "authenticated", role: "authenticated", email: "9000000003@staff.test" } };
    localStorage.setItem("sb-127-auth-token", JSON.stringify(session));
    localStorage.removeItem("gb-godown-device");
  });
  await page.goto(`${BASE}/staff`, { waitUntil: "networkidle" });
  return { page, context, firstDay, todayKey };
}

test("staff home: clear status, a reason when this phone can't mark attendance, the month as a calendar", async () => {
  const { page, context, firstDay, todayKey } = await staffPage({ width: 1366, height: 900 });
  await page.getByText("Test Worker").first().waitFor({ timeout: 10000 });
  // The full godown name, not cut off.
  const header = await page.locator("header").innerText();
  assert.match(header, /Grain Bazar Hubli Godown · Loader/);
  // Today: one status line, the button off with its reason right under it, no red banner on top.
  const today = page.getByRole("region", { name: "Today" });
  await today.getByRole("status").filter({ hasText: "Not marked yet" }).waitFor();
  assert.equal(await today.getByRole("button", { name: "Mark attendance" }).isDisabled(), true);
  await today.getByText("Attendance is marked on the godown's phone").waitFor();
  assert.equal(await today.getByRole("link", { name: "Register it here" }).getAttribute("href"), "/staff/device");
  assert.equal(await page.getByText("Use your godown's attendance device").count(), 0, "the old red banner is gone");
  // The month: a calendar with every day; the 1st shows Late when there is one.
  const month = page.getByRole("region", { name: "This month" });
  const cells = month.locator("button[aria-label]").filter({ hasText: /^\d{1,2}/ });
  assert.ok((await cells.count()) >= 28, "every day of the month");
  if (firstDay < todayKey) {
    const first = month.getByRole("button", { name: /: Late$/ }).first();
    await first.waitFor();
    await first.click();
    await month.getByText(/Late · in 9:42 am · out 6:30 pm/).waitFor();
  }
  // Big screen: attendance and godown work side by side.
  const columns = await page.evaluate(() => getComputedStyle(document.querySelector("main .grid")).gridTemplateColumns.split(" ").length);
  assert.equal(columns, 2);
  await context.close();
});

test("staff home on a phone (375 px): one column, nothing wider than the screen", async () => {
  const { page, context } = await staffPage({ width: 375, height: 812 });
  await page.getByText("Test Worker").first().waitFor({ timeout: 10000 });
  await page.getByRole("region", { name: "Today" }).waitFor();
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  assert.ok(width <= 376, `page width ${width}px`);
  const columns = await page.evaluate(() => getComputedStyle(document.querySelector("main .grid")).gridTemplateColumns.split(" ").length);
  assert.equal(columns, 1);
  await context.close();
});

test("no page threw an error", () => {
  assert.deepEqual(pageErrors, []);
});
