// End-to-end checks in a real browser (Playwright) of the chat with head office (7 Dec 2026, owner: "Chat Box option in
// app") and the WhatsApp invoice settings, with the database answered by this test (nothing live is touched). Same set-up
// as tests/e2e/partner-stock-count.e2e.mjs:
//
//   VITE_STATIC_DATA_MODE=true VITE_SUPABASE_URL=http://127.0.0.1:9 VITE_SUPABASE_PUBLISHABLE_KEY=demo npm run build
//   PORT=5331 KEEP_WARM_URL=off SUPABASE_URL=http://127.0.0.1:9 SUPABASE_PUBLISHABLE_KEY=demo node .output/server/index.mjs
//   PLAYWRIGHT_PATH=<node_modules folder holding playwright-core> BASE_URL=http://localhost:5331 \
//     CHROME_PATH="C:/Program Files/Google/Chrome/Application/chrome.exe" node --test tests/e2e/chat-box.e2e.mjs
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

const b64 = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
/** Waits up to 5 s for something the page does in the background. */
const until = async (check, what) => {
  for (let i = 0; i < 50; i += 1) { if (check()) return; await new Promise((resolve) => setTimeout(resolve, 100)); }
  assert.fail(what);
};
/** Which side each message bubble sits on in its row: "right" or "left". */
const bubbleSides = (scope) => scope.locator("[data-chat-message]").evaluateAll((rows) => rows.map((row) => {
  const outer = row.getBoundingClientRect();
  const bubble = row.firstElementChild.getBoundingClientRect();
  return [row.getAttribute("data-chat-message"), outer.right - bubble.right < 2 ? "right" : bubble.left - outer.left < 2 ? "left" : "middle"];
}));
const ago = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();
const thread = (over) => ({
  id: "11111111-1111-4111-8111-111111111111", user_id: "u-cust", who: "customer", name: "Ravi Kumar", phone: "9845012345", branch_id: null,
  last_message: "Yes, 120 bags at Challakere.", last_from: "office", last_message_at: ago(3), user_unread: 1, office_unread: 0, created_at: ago(60), ...over,
});
const msg = (over) => ({ id: 1, thread_id: thread({}).id, sender: "user", sender_id: "u-cust", sender_name: "Ravi Kumar", body: "Is Sona Masoori in stock?", created_at: ago(10), ...over });

/**
 * A page with the database answered here. `threads` and `messages` are what the tables hold; `calls` records every
 * function call (rpc) with its arguments.
 */
async function chatPage({ userId = null, admin = false, threads = [], messages = [], partner = null, staff = null, viewport = { width: 1280, height: 900 } } = {}) {
  const context = await browser.newContext({ viewport, timezoneId: "Asia/Kolkata", locale: "en-IN" });
  const page = await context.newPage();
  page.on("pageerror", (error) => pageErrors.push(`${page.url()}: ${error.message}`));
  const calls = [];
  let nextId = 100;
  await context.route(`${SUPABASE}/**`, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const json = (value, status = 200) => route.fulfill({ status, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(value) });
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" } });
    if (url.pathname.startsWith("/rest/v1/rpc/")) {
      const name = url.pathname.slice("/rest/v1/rpc/".length);
      const body = request.postDataJSON?.() ?? null;
      calls.push({ name, body });
      if (name === "chat_send") {
        const id = nextId++;
        return json({ thread_id: threads[0]?.id ?? thread({}).id, id, created_at: new Date().toISOString() });
      }
      if (name === "chat_office_reply") return json({ id: nextId++, created_at: new Date().toISOString() });
      return json(null);
    }
    if (url.pathname.startsWith("/rest/v1/")) {
      const table = url.pathname.slice("/rest/v1/".length);
      let rows = [];
      if (table === "chat_threads") {
        rows = threads;
        const user = url.searchParams.get("user_id");
        if (user) rows = rows.filter((row) => `eq.${row.user_id}` === user);
        if (url.searchParams.get("office_unread") === "gt.0") rows = rows.filter((row) => row.office_unread > 0);
      } else if (table === "chat_messages") {
        const of = url.searchParams.get("thread_id");
        rows = messages.filter((row) => `eq.${row.thread_id}` === of).sort((a, b) => b.id - a.id);
      } else if (table === "channel_partners" && partner) rows = [partner];
      else if (table === "staff_employees" && staff) rows = [staff];
      else if (table === "branches") rows = [{ id: "BR-CLK", name: "Challakere Godown" }];
      if (request.method() === "HEAD") {
        return route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*", "content-range": `*/${rows.length}`, "access-control-expose-headers": "content-range" } });
      }
      const accept = request.headers()["accept"] ?? "";
      return json(accept.includes("pgrst.object") ? rows[0] ?? null : rows);
    }
    return json({});
  });
  await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded" });
  await page.evaluate(({ userId, token, admin }) => {
    if (userId) {
      localStorage.setItem("sb-127-auth-token", JSON.stringify({
        access_token: token, token_type: "bearer", expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: "test-refresh",
        user: { id: userId, aud: "authenticated", role: "authenticated", email: `${userId}@test.local`, app_metadata: {}, user_metadata: {}, created_at: "2026-11-01T00:00:00Z" },
      }));
    }
    if (admin) {
      const state = JSON.parse(localStorage.getItem("sbv-state-v2") ?? "{}");
      localStorage.setItem("sbv-state-v2", JSON.stringify({ ...state, user: { id: "A1", name: "Office Admin", email: "admin@test.local", role: "admin" } }));
    }
  }, { userId, admin, token: userId ? `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: userId, role: "authenticated", exp: Math.floor(Date.now() / 1000) + 3600 })}.sig` : "" });
  return { page, calls };
}

test("a visitor without login: the chat button opens log in or chat without login, and checks the name and mobile", async () => {
  const { page } = await chatPage();
  await page.goto(`${BASE}/`, { waitUntil: "networkidle" });
  const button = page.getByRole("button", { name: "Chat with us" });
  await button.waitFor();
  const box = await button.boundingBox();
  assert.ok(box && box.x < 40, `the button sits at the left: ${JSON.stringify(box)}`);
  await button.click();
  const dialog = page.getByRole("dialog", { name: "Chat with Grain Bazar" });
  await dialog.waitFor();
  assert.equal(await dialog.getByRole("link", { name: "Log in to chat" }).getAttribute("href"), "/login");
  await dialog.getByRole("button", { name: "Start chat" }).click();
  await dialog.getByText("Enter your name").waitFor();
  await dialog.getByLabel("Your name").fill("Gopal");
  await dialog.getByLabel("Mobile number").fill("12345");
  await dialog.getByRole("button", { name: "Start chat" }).click();
  await dialog.getByText("Enter a 10-digit mobile number").waitFor();
  await page.keyboard.press("Escape");
  await button.waitFor();
  await page.context().close();
});

test("a signed-in customer: head office's answer shows on the button, opens read, and a new message goes to chat_send", async () => {
  const threads = [thread({})];
  const messages = [msg({}), msg({ id: 2, sender: "office", sender_id: "A1", sender_name: "Office Admin", body: "Yes, 120 bags at Challakere.", created_at: ago(3) })];
  const { page, calls } = await chatPage({ userId: "u-cust", threads, messages });
  await page.goto(`${BASE}/`, { waitUntil: "networkidle" });
  const button = page.getByRole("button", { name: "Chat with us: 1 new" });
  await button.waitFor();
  await button.click();
  const dialog = page.getByRole("dialog", { name: "Chat with Grain Bazar" });
  await dialog.getByText("Yes, 120 bags at Challakere.").waitFor();
  await dialog.getByText("Head office · Office Admin").waitFor();
  // The customer's own message on the right, head office's on the left.
  assert.deepEqual(await bubbleSides(dialog), [["user", "right"], ["office", "left"]]);
  // Their own words are never machine-translated.
  assert.equal(await dialog.getByText("Is Sona Masoori in stock?").getAttribute("data-no-translate"), "");
  await until(() => calls.some((call) => call.name === "chat_mark_read" && call.body?._thread === threads[0].id), "opened: marked read");

  const box = dialog.getByLabel("Message");
  await box.fill("  Can you keep 10 bags for me?  ");
  await box.press("Enter");
  await dialog.getByText("Can you keep 10 bags for me?").waitFor();
  const sent = calls.find((call) => call.name === "chat_send");
  assert.deepEqual(sent?.body, { _body: "Can you keep 10 bags for me?", _name: null, _phone: null }, "trimmed; who is writing comes from the database");
  // The message shows a moment before the box empties.
  for (let i = 0; i < 40 && (await box.inputValue()) !== ""; i += 1) await page.waitForTimeout(50);
  assert.equal(await box.inputValue(), "", "the box empties after sending");
  // Shift+Enter is a new line, not a send.
  await box.fill("line one");
  await box.press("Shift+Enter");
  assert.equal(calls.filter((call) => call.name === "chat_send").length, 1);
  await page.context().close();
});

test("the customer's account has Chat with us in the menu and a full page", async () => {
  const { page } = await chatPage({ userId: "u-cust", threads: [thread({ user_unread: 0 })], messages: [msg({})] });
  await page.evaluate(() => {
    const state = JSON.parse(localStorage.getItem("sbv-state-v2") ?? "{}");
    localStorage.setItem("sbv-state-v2", JSON.stringify({ ...state, user: { id: "u-cust", name: "Ravi Kumar", email: "u-cust@test.local", role: "customer" } }));
  });
  await page.goto(`${BASE}/account/chat`, { waitUntil: "networkidle" });
  await page.getByText(/Ask about prices, stock, your order or a payment/).waitFor();
  await page.getByText("Is Sona Masoori in stock?").waitFor();
  assert.ok(await page.getByRole("link", { name: "Chat with us" }).first().isVisible());
  await page.context().close();
});

test("head office: waiting chats first with a count on the menu, search, open marks read, and the answer goes to chat_office_reply", async () => {
  const threads = [
    thread({ id: "22222222-2222-4222-8222-222222222222", user_id: "u-partner", who: "partner", name: "Ramesh", phone: "9900011111", branch_id: "BR-CLK", last_message: "Lorry reached", last_from: "office", office_unread: 0, last_message_at: ago(1) }),
    thread({ office_unread: 2, user_unread: 0, last_from: "user", last_message: "Hello?", last_message_at: ago(30) }),
    thread({ id: "33333333-3333-4333-8333-333333333333", user_id: "u-guest", who: "guest", name: "Gopal", phone: "+919876543210", last_message: "Can I order without login?", last_from: "user", office_unread: 1, last_message_at: ago(5) }),
  ];
  const messages = [msg({ body: "Is Sona Masoori in stock?" }), msg({ id: 2, body: "Hello?", created_at: ago(30) })];
  const { page, calls } = await chatPage({ admin: true, threads, messages });
  await page.goto(`${BASE}/admin/chats`, { waitUntil: "networkidle" });
  const list = page.locator("[data-chat-list]");
  await list.waitFor();
  const names = await list.locator("li").evaluateAll((items) => items.map((item) => item.querySelector("span span span")?.textContent));
  assert.deepEqual(names, ["Gopal", "Ravi Kumar", "Ramesh"], "waiting first (newest first), then the rest");
  await list.getByText("Guest (no login)").waitFor();
  await list.getByText("Channel partner").waitFor();
  await list.getByText("Challakere Godown").waitFor();
  await list.getByText("You:").waitFor();
  // The menu shows how many wait.
  const menu = page.getByRole("link", { name: /^Chats/ }).first();
  assert.equal(await menu.getAttribute("href"), "/admin/chats");
  assert.match(await menu.innerText(), /Chats\s*2/);

  await page.getByRole("button", { name: /Waiting for answer \(2\)/ }).click();
  assert.equal(await list.locator("li").count(), 2);
  await page.getByRole("button", { name: /^All/ }).click();
  await page.getByLabel("Search chats").fill("98450");
  assert.equal(await list.locator("li").count(), 1);

  await list.getByRole("button", { name: /Ravi Kumar/ }).click();
  await page.waitForURL(/\/admin\/chats\?thread=11111111-1111-4111-8111-111111111111$/);
  await page.getByText("Is Sona Masoori in stock?").waitFor();
  await page.getByRole("link", { name: "9845012345" }).waitFor();
  await until(() => calls.some((call) => call.name === "chat_mark_read" && call.body?._thread === "11111111-1111-4111-8111-111111111111"), "opened: head office's count goes");
  const box = page.getByLabel("Message");
  await box.fill("Yes, 120 bags at Challakere.");
  await page.getByRole("button", { name: "Send" }).click();
  const answer = page.locator("[data-chat-message='office']", { hasText: "Yes, 120 bags at Challakere." });
  await answer.waitFor();
  const sides = await bubbleSides(page.locator("main"));
  assert.deepEqual(sides.at(-1), ["office", "right"], "head office's own answer on the right");
  assert.deepEqual(sides[0], ["user", "left"], "the customer's message on the left");
  assert.deepEqual(calls.find((call) => call.name === "chat_office_reply")?.body, { _thread: "11111111-1111-4111-8111-111111111111", _body: "Yes, 120 bags at Challakere." });
  await page.context().close();
});

test("a channel partner: Chat with head office in the menu with a count, a home card, and the chat page", async () => {
  const threads = [thread({ user_id: "u-partner", who: "partner", name: "Ramesh", branch_id: "BR-CLK", user_unread: 1 })];
  const messages = [msg({ sender_id: "u-partner", sender_name: "Ramesh", body: "Need 50 bags sugar" }), msg({ id: 2, sender: "office", sender_name: "Office Admin", body: "Sending tomorrow." })];
  const partner = { id: "p1", name: "Ramesh", branch_id: "BR-CLK", status: "active", signature_path: null };
  const { page } = await chatPage({ userId: "u-partner", threads, messages, partner });
  await page.goto(`${BASE}/partner`, { waitUntil: "networkidle" });
  const card = page.getByTestId("chat-home-card");
  await card.getByText("Head office has answered you. Open the chat.").waitFor();
  const menu = page.getByRole("link", { name: /^Chat with head office/ }).first();
  assert.equal(await menu.getAttribute("href"), "/partner/chat");
  assert.match(await menu.innerText(), /Chat with head office\s*1/);
  await card.click();
  await page.waitForURL(/\/partner\/chat$/);
  await page.getByText(/Write to head office about Challakere Godown/).waitFor();
  await page.getByText("Sending tomorrow.").waitFor();
  await page.context().close();
});

test("godown staff: the chat page behind the staff sign-in", async () => {
  const staff = { name: "Suresh", branch_id: "BR-CLK", status: "active" };
  const { page } = await chatPage({ userId: "u-staff", threads: [], messages: [], staff });
  await page.goto(`${BASE}/staff/chat`, { waitUntil: "networkidle" });
  await page.getByText("Suresh · Challakere Godown").waitFor();
  await page.getByText("No messages yet. Write to us here: head office answers in this chat.").waitFor();
  await page.getByLabel("Message").waitFor();
  assert.equal(await page.getByRole("link", { name: "Back to the staff home" }).getAttribute("href"), "/staff");
  await page.context().close();
});

test("on a phone the chat fits the screen, with no sideways scrolling", async () => {
  const { page } = await chatPage({ userId: "u-cust", threads: [thread({})], messages: [msg({})], viewport: { width: 375, height: 740 } });
  await page.goto(`${BASE}/`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: /Chat with us/ }).click();
  const dialog = page.getByRole("dialog", { name: "Chat with Grain Bazar" });
  await dialog.getByText("Is Sona Masoori in stock?").waitFor();
  const box = await dialog.boundingBox();
  assert.ok(box && box.x >= 0 && box.x + box.width <= 375, `inside the screen: ${JSON.stringify(box)}`);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "no sideways scroll");
  await page.context().close();
});

test("admin settings: the WhatsApp invoice panel says what works today and keeps automatic sending off without keys", async () => {
  const { page } = await chatPage({ admin: true });
  await page.goto(`${BASE}/admin/settings`, { waitUntil: "networkidle" });
  await page.getByRole("tab", { name: /messages/i }).click();
  await page.getByText("Invoice on WhatsApp after payment").waitFor();
  await page.getByText("Works today: one tap").waitFor();
  await page.getByText("Automatic sending is not set up yet").waitFor();
  const auto = page.locator("label", { hasText: "Send the invoice automatically when the payment is confirmed" }).getByRole("switch");
  assert.equal(await auto.isDisabled(), true, "can't switch on without the keys");
  await page.getByText(/Hello \{\{1\}\}, we have received your payment of \{\{2\}\}/).waitFor();
  await page.context().close();
});
