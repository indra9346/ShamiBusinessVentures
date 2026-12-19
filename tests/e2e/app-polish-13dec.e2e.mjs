// End-to-end checks in a real browser (Playwright) of the client's 13 Dec 2026 requests, with the database answered by this
// test (nothing live is touched): End chat ("There is no option to end chat"), a simple footer on phones ("Keep the
// footer simple for mobile app screens") and product pictures that fill the top of the card ("use fit image, no white
// spaces/borders"). Same set-up as tests/e2e/chat-box.e2e.mjs:
//
//   VITE_STATIC_DATA_MODE=true VITE_SUPABASE_URL=http://127.0.0.1:9 VITE_SUPABASE_PUBLISHABLE_KEY=demo npm run build
//   PORT=5331 KEEP_WARM_URL=off SUPABASE_URL=http://127.0.0.1:9 SUPABASE_PUBLISHABLE_KEY=demo node .output/server/index.mjs
//   PLAYWRIGHT_PATH=<node_modules folder holding playwright-core> BASE_URL=http://localhost:5331 \
//     CHROME_PATH="C:/Program Files/Google/Chrome/Application/chrome.exe" node --test tests/e2e/app-polish-13dec.e2e.mjs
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
      if (name === "chat_end") {
        const by = body?._thread ? "office" : "user";
        return json({ ended: true, thread_id: body?._thread ?? threads[0]?.id ?? thread({}).id, id: nextId++, created_at: new Date().toISOString(),
          body: by === "office" ? "Chat ended by head office" : "Chat ended by customer", by });
      }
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


test("a customer ends the chat from the pop-up: confirm first, chat_end, the pop-up closes, and the next time it opens fresh", async () => {
  const threads = [thread({ user_unread: 0 })];
  const messages = [msg({}), msg({ id: 2, sender: "office", sender_id: "A1", sender_name: "Office Admin", body: "Yes, 120 bags at Challakere.", created_at: ago(3) })];
  const { page, calls } = await chatPage({ userId: "u-cust", threads, messages, viewport: { width: 390, height: 780 } });
  await page.goto(`${BASE}/`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: /Chat with us/ }).click();
  const dialog = page.getByRole("dialog", { name: "Chat with Grain Bazar" });
  await dialog.getByText("Yes, 120 bags at Challakere.").waitFor();
  // End chat sits in the green title bar, beside the close button, and fits a phone.
  const end = dialog.getByRole("button", { name: "End chat" });
  await end.waitFor();
  const box = await end.boundingBox();
  assert.ok(box && box.y < 120 && box.x + box.width <= 390, `in the title bar: ${JSON.stringify(box)}`);
  // Nothing happens before the confirm; "Keep chatting" backs out.
  await end.click();
  await dialog.getByText("End this chat?").waitFor();
  await dialog.getByRole("button", { name: "Keep chatting" }).click();
  assert.equal(calls.filter((call) => call.name === "chat_end").length, 0);
  await dialog.getByRole("button", { name: "End chat" }).click();
  await dialog.getByRole("alertdialog").getByRole("button", { name: "End chat" }).click();
  await until(() => calls.some((call) => call.name === "chat_end"), "chat_end called");
  assert.deepEqual(calls.find((call) => call.name === "chat_end")?.body, { _thread: null }, "the person's own chat: no id sent");
  await page.getByText("Chat ended", { exact: true }).waitFor();
  await page.getByRole("button", { name: /Chat with us/ }).waitFor();
  assert.equal(await page.getByRole("dialog", { name: "Chat with Grain Bazar" }).count(), 0, "the pop-up closed");
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "no sideways scroll");
  await page.context().close();
});

test("an ended chat opens fresh: the note, earlier messages behind a button, no End chat until somebody writes", async () => {
  const threads = [thread({ user_unread: 0, ended_at: ago(1), ended_by: "user", last_message_at: ago(3) })];
  const messages = [
    msg({}),
    msg({ id: 2, sender: "office", sender_id: "A1", sender_name: "Office Admin", body: "Yes, 120 bags at Challakere.", created_at: ago(3) }),
    msg({ id: 3, sender: "system", sender_id: "u-cust", sender_name: "", body: "Chat ended by customer", created_at: ago(1) }),
  ];
  const { page, calls } = await chatPage({ userId: "u-cust", threads, messages });
  await page.goto(`${BASE}/`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: /Chat with us/ }).click();
  const dialog = page.getByRole("dialog", { name: "Chat with Grain Bazar" });
  await dialog.getByText("Chat ended by customer").waitFor();
  await dialog.getByText("This chat has ended. Write below any time to start a new chat.").waitFor();
  assert.equal(await dialog.getByText("Yes, 120 bags at Challakere.").count(), 0, "earlier messages put away");
  assert.equal(await dialog.getByRole("button", { name: "End chat" }).count(), 0, "nothing to end");
  await dialog.getByRole("button", { name: "Show earlier messages (2)" }).click();
  await dialog.getByText("Yes, 120 bags at Challakere.").waitFor();
  await dialog.getByRole("button", { name: "Hide earlier messages" }).click();
  // The note sits in the middle; writing again starts a new chat and brings End chat back.
  const note = dialog.locator("[data-chat-message='system']");
  const [row, pill] = await Promise.all([note.boundingBox(), note.locator("p").boundingBox()]);
  assert.ok(row && pill && Math.abs((pill.x - row.x) - (row.x + row.width - pill.x - pill.width)) < 4, "centred");
  await dialog.getByLabel("Message").fill("I need 5 more bags");
  await dialog.getByLabel("Message").press("Enter");
  await dialog.getByText("I need 5 more bags").waitFor();
  await dialog.getByRole("button", { name: "End chat" }).waitFor();
  assert.ok(calls.some((call) => call.name === "chat_send"));
  await page.context().close();
});

test("the chat pages have End chat too (customer account)", async () => {
  const { page, calls } = await chatPage({ userId: "u-cust", threads: [thread({ user_unread: 0 })], messages: [msg({})] });
  await page.evaluate(() => {
    const state = JSON.parse(localStorage.getItem("sbv-state-v2") ?? "{}");
    localStorage.setItem("sbv-state-v2", JSON.stringify({ ...state, user: { id: "u-cust", name: "Ravi Kumar", email: "u-cust@test.local", role: "customer" } }));
  });
  await page.goto(`${BASE}/account/chat`, { waitUntil: "networkidle" });
  await page.getByText("Is Sona Masoori in stock?").waitFor();
  await page.locator("[data-chat-panel]").getByRole("button", { name: "End chat" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "End chat" }).click();
  await page.locator("[data-chat-message='system']", { hasText: "Chat ended by customer" }).waitFor();
  await page.getByText("This chat has ended. Write below any time to start a new chat.").waitFor();
  assert.ok(calls.some((call) => call.name === "chat_end"));
  await page.context().close();
});

test("head office: Ended tag in the list, and End chat on an open conversation sends its id", async () => {
  const threads = [
    thread({ office_unread: 0, user_unread: 0, last_from: "office" }),
    thread({ id: "33333333-3333-4333-8333-333333333333", user_id: "u-guest", who: "guest", name: "Gopal", last_message: "Thanks", last_from: "user",
      last_message_at: ago(20), ended_at: ago(10), ended_by: "user" }),
  ];
  const messages = [msg({}), msg({ id: 2, sender: "office", sender_id: "A1", sender_name: "Office Admin", body: "Yes, 120 bags at Challakere.", created_at: ago(3) })];
  const { page, calls } = await chatPage({ admin: true, threads, messages });
  await page.goto(`${BASE}/admin/chats`, { waitUntil: "networkidle" });
  const list = page.locator("[data-chat-list]");
  await list.getByText("Ended by them").waitFor();
  assert.equal(await list.getByText("Ended by them").count(), 1, "only the ended chat");
  await list.getByRole("button", { name: /Ravi Kumar/ }).click();
  await page.getByText("Is Sona Masoori in stock?").waitFor();
  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: "End chat" }).click();
  await page.locator("[data-chat-message='system']", { hasText: "Chat ended by head office" }).waitFor();
  assert.deepEqual(calls.find((call) => call.name === "chat_end")?.body, { _thread: "11111111-1111-4111-8111-111111111111" });
  await list.getByText("Ended by you").waitFor();
  await page.context().close();
});

test("phones get the short footer; laptops keep the full one", async () => {
  const { page } = await chatPage({ viewport: { width: 375, height: 800 } });
  await page.goto(`${BASE}/`, { waitUntil: "networkidle" });
  const phone = page.locator("[data-footer='phone']");
  await phone.scrollIntoViewIfNeeded();
  assert.ok(await phone.isVisible());
  for (const name of ["About Us", "Contact", "Privacy Policy"]) assert.ok(await phone.getByRole("link", { name }).isVisible(), name);
  assert.ok(await phone.getByRole("link", { name: /Call us/ }).isVisible());
  const footer = page.locator("footer");
  assert.equal(await footer.getByText("Get in touch", { exact: false }).isVisible(), false, "the big contact column is gone on phones");
  assert.equal(await footer.getByText("Categories", { exact: true }).isVisible(), false);
  const height = (await phone.boundingBox())?.height ?? 0;
  assert.ok(height < 420, `short: ${height}px`);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "no sideways scroll");
  await page.setViewportSize({ width: 1280, height: 900 });
  assert.equal(await phone.isVisible(), false);
  assert.ok(await footer.getByText("Get in touch", { exact: false }).isVisible(), "laptops keep the full footer");
  await page.context().close();
});

test("product cards on a phone: the picture fills the top of the card, edge to edge", async () => {
  const { page } = await chatPage({ viewport: { width: 375, height: 800 } });
  await page.goto(`${BASE}/shop`, { waitUntil: "networkidle" });
  const card = page.locator("article").first();
  await card.waitFor();
  const shapes = await page.locator("article").evaluateAll((cards) => cards.slice(0, 4).map((article) => {
    const img = article.querySelector("img");
    const frame = img?.parentElement?.getBoundingClientRect();
    const box = article.getBoundingClientRect();
    const picture = img?.getBoundingClientRect();
    return {
      fit: img ? getComputedStyle(img).objectFit : "", padding: img ? getComputedStyle(img).padding : "",
      wide: frame ? Math.abs(frame.width / frame.height - 1.25) < 0.03 : false, // 5:4 since 18 Dec 2026: shorter cards
      edgeToEdge: picture ? Math.abs(picture.left - box.left) < 2 && Math.abs(picture.right - box.right) < 2 && Math.abs(picture.top - box.top) < 2 : false,
      share: picture ? picture.height / box.height : 0,
    };
  }));
  assert.ok(shapes.length >= 2, "cards on the page");
  for (const shape of shapes) {
    assert.equal(shape.fit, "cover");
    assert.equal(shape.padding, "0px");
    assert.ok(shape.wide && shape.edgeToEdge, JSON.stringify(shape));
    assert.ok(shape.share > 0.38 && shape.share < 0.62, `about the top half of the card: ${shape.share.toFixed(2)}`);
  }
  await page.context().close();
});

test("lean scrollbars: the admin side menu's bar is thin with a light thumb; hidden scrollbars stay hidden; same on a phone", async () => {
  const { page } = await chatPage({ admin: true, viewport: { width: 1280, height: 420 } });
  await page.goto(`${BASE}/admin/chats`, { waitUntil: "networkidle" });
  const nav = page.locator("aside nav, nav").filter({ has: page.getByRole("link", { name: /^Chats/ }) }).first();
  await nav.waitFor();
  const look = await nav.evaluate((el) => ({ width: getComputedStyle(el).scrollbarWidth, color: getComputedStyle(el).scrollbarColor, scrolls: el.scrollHeight > el.clientHeight }));
  assert.equal(look.width, "thin");
  assert.ok(look.scrolls, "the menu is taller than the screen, so the bar shows");
  assert.match(look.color, /^(oklch\(1 0 0 \/ 0\.28\)|rgba\(255, 255, 255, 0\.28\)) (transparent|rgba\(0, 0, 0, 0\))$/, `light thumb on the dark menu: ${look.color}`);
  const pageBar = await page.evaluate(() => getComputedStyle(document.documentElement).scrollbarWidth);
  assert.equal(pageBar, "thin", "the page itself too");
  await page.goto(`${BASE}/`, { waitUntil: "networkidle" });
  const hidden = await page.evaluate(() => [...document.querySelectorAll(".scrollbar-none")].map((el) => getComputedStyle(el).scrollbarWidth));
  assert.ok(hidden.length > 0 && hidden.every((width) => width === "none"), `hidden scrollbars stay hidden: ${hidden}`);
  await page.setViewportSize({ width: 375, height: 760 });
  assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).scrollbarWidth), "thin");
  await page.context().close();
});

test("panel headings show in full on admin pages at laptop, tablet and phone widths (\"ALL ORD…\")", async () => {
  const { page } = await chatPage({ admin: true, viewport: { width: 1024, height: 800 } });
  const cut = async () => page.locator("[data-panel-header] h2, h1").evaluateAll((items) => items
    .filter((el) => el.getClientRects().length > 0)
    .map((el) => ({ text: el.textContent?.trim() ?? "", ellipsis: getComputedStyle(el).textOverflow === "ellipsis", clipped: el.scrollWidth > el.clientWidth + 1 }))
    .filter((item) => item.ellipsis || item.clipped));
  let checked = 0;
  for (const width of [1024, 820, 375]) {
    await page.setViewportSize({ width, height: 800 });
    for (const path of ["/admin/orders", "/admin/payments", "/admin/customers", "/admin/chats"]) {
      await page.goto(`${BASE}${path}`, { waitUntil: "networkidle" });
      // In the bar, or on phones on the page under it (19 Dec 2026).
      await page.locator("h1:visible").first().waitFor();
      assert.deepEqual(await cut(), [], `${path} at ${width}px`);
      checked += 1;
    }
  }
  await page.setViewportSize({ width: 1024, height: 800 });
  await page.goto(`${BASE}/admin/orders`, { waitUntil: "networkidle" });
  const heading = page.locator("[data-panel-header] h2", { hasText: /^All Orders$/i }).first();
  await heading.waitFor();
  assert.equal(await heading.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), true, "All Orders shows in full");
  assert.ok(checked === 12);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "no sideways scroll");
  await page.context().close();
});

test("orders: search and filters first, the whole hint shows, buttons in the heading; fits a phone", async () => {
  const { page } = await chatPage({ admin: true, viewport: { width: 1280, height: 900 } });
  await page.goto(`${BASE}/admin/orders`, { waitUntil: "networkidle" });
  const panel = page.locator("#all-orders");
  const toolbar = page.locator("[data-orders-toolbar]");
  await toolbar.waitFor();
  // First thing in the list, before the orders.
  assert.equal(await page.evaluate(() => document.querySelector("#all-orders")?.firstElementChild?.matches("[data-orders-toolbar]")), true);
  const search = toolbar.getByRole("searchbox", { name: "Search orders" });
  const fits = () => search.evaluate((input) => {
    const probe = document.createElement("span");
    probe.style.cssText = `position:absolute;visibility:hidden;white-space:nowrap;font:${getComputedStyle(input).font}`;
    probe.textContent = input.placeholder;
    document.body.append(probe);
    const room = input.clientWidth - parseFloat(getComputedStyle(input).paddingLeft) - parseFloat(getComputedStyle(input).paddingRight);
    const need = probe.getBoundingClientRect().width;
    probe.remove();
    return need <= room;
  });
  assert.equal(await fits(), true, "the search hint shows in full on a laptop");
  const [box, list] = await Promise.all([search.boundingBox(), panel.boundingBox()]);
  // 15 Dec 2026 (client: "make the search bar bit small … all filters fit in one line"): compact, the whole hint still shows.
  assert.ok(box && list && box.width >= 200 && box.width <= 273, `compact search: ${box?.width} of ${list?.width}`);
  for (const name of ["Order status", "Payment method", "Sort orders"]) assert.ok(await toolbar.getByRole("combobox", { name }).isVisible(), name);
  const header = page.locator("section", { has: page.locator("#all-orders") }).locator("[data-panel-header]");
  for (const name of [/^\+ New order$/, /Sync from Zoho/, /Instant Zoho updates/, /Export CSV/]) assert.ok(await header.getByRole("button", { name }).isVisible(), String(name));
  // Typing searches at once.
  await search.fill("zzzz-no-such-order");
  await page.waitForTimeout(300);
  await page.setViewportSize({ width: 1024, height: 900 });
  await search.fill("");
  assert.equal(await fits(), true, "the search hint shows in full on a small laptop (search on its own row)");
  await page.setViewportSize({ width: 375, height: 800 });
  await search.fill("");
  assert.equal(await fits(), true, "the search hint shows in full on a phone too");
  const phone = await search.boundingBox();
  assert.ok(phone && phone.width > 280, `full width on a phone: ${phone?.width}`);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "no sideways scroll");
  await page.context().close();
});
