// Adding a skipped email on My Profile (client, 24 Dec 2026), in a real browser with Supabase answered here: nothing live is
// touched and no email is sent. Needs the normal (not static demo) build:
//   VITE_STATIC_DATA_MODE=false VITE_SUPABASE_URL=http://127.0.0.1:9 VITE_SUPABASE_PUBLISHABLE_KEY=demo npm run build
//   PORT=5354 KEEP_WARM_URL=off SUPABASE_URL=http://127.0.0.1:9 SUPABASE_PUBLISHABLE_KEY=demo node .output/server/index.mjs
//   PLAYWRIGHT_PATH=... BASE_URL=http://localhost:5354 node --test tests/e2e/add-email-once.e2e.mjs
import { test, after, before } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const BASE = process.env.BASE_URL ?? "http://localhost:5354";
const SUPABASE = "http://127.0.0.1:9";
const { chromium } = await import(pathToFileURL(join(process.env.PLAYWRIGHT_PATH, "playwright-core", "index.mjs")).href);
let browser;
before(async () => { browser = await chromium.launch({ headless: true, channel: "chrome" }); });
after(async () => { await browser?.close(); });

const ID = "22222222-2222-4222-8222-222222222222";
const b64 = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");

/** `server`: what Supabase holds; `calls`: what the page asked it to do. */
async function profilePage({ email = "", taken = [], anonymous = false } = {}) {
  const server = { email, pending: "" };
  const calls = [];
  const context = await browser.newContext({ viewport: { width: 390, height: 780 }, isMobile: true, hasTouch: true, locale: "en-IN" });
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const token = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: ID, role: "authenticated", exp })}.sig`;
  const authUser = () => ({ id: ID, aud: "authenticated", role: "authenticated", email: server.email, phone: "919000000001", is_anonymous: anonymous, app_metadata: {}, user_metadata: {}, created_at: "2026-12-01T00:00:00Z" });
  const session = () => ({ access_token: token, token_type: "bearer", expires_in: 3600, expires_at: exp, refresh_token: "r", user: authUser() });
  await context.route(`${SUPABASE}/**`, (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
    const json = (value, status = 200) => route.fulfill({ status, contentType: "application/json", headers, body: JSON.stringify(value) });
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    if (url.pathname === "/auth/v1/user" && request.method() === "PUT") {
      const body = request.postDataJSON();
      calls.push({ name: "send", email: body.email, back: url.searchParams.get("redirect_to") });
      if (taken.includes(body.email)) return json({ code: 422, error_code: "email_exists", msg: "A user with this email address has already been registered" }, 422);
      server.pending = body.email;
      return json({ ...authUser(), new_email: body.email });
    }
    if (url.pathname === "/auth/v1/user") return json(authUser());
    if (url.pathname === "/auth/v1/verify") {
      const body = request.postDataJSON();
      calls.push({ name: "verify", type: body.type, email: body.email, token: body.token });
      if (body.type !== "email_change" || body.token !== "13572468" || body.email !== server.pending) return json({ code: 403, error_code: "otp_expired", msg: "Token has expired or is invalid" }, 403);
      server.email = server.pending;
      return json(session());
    }
    if (url.pathname.startsWith("/auth/v1/")) return json(session());
    const one = (request.headers()["accept"] ?? "").includes("pgrst.object");
    const rows = url.pathname.endsWith("/profiles") ? [{ id: ID, full_name: "Test", email: server.email, phone: "+919000000001", status: "active" }]
      : url.pathname.endsWith("/user_roles") ? [{ role: "customer", user_id: ID }] : [];
    if (request.method() !== "GET" && request.method() !== "HEAD") calls.push({ name: "write", path: url.pathname, body: request.postData() });
    return json(one ? rows[0] ?? null : rows);
  });
  const page = await context.newPage();
  await page.goto(`${BASE}/about`, { waitUntil: "domcontentloaded" });
  await page.evaluate(({ value, id, email, guest }) => {
    localStorage.setItem("sb-127-auth-token", JSON.stringify(value));
    localStorage.setItem("sbv-state-v2", JSON.stringify({ user: { id, name: "Test", email, role: "customer", phone: "+919000000001", guest } }));
  }, { value: session(), id: ID, email, guest: anonymous });
  await page.goto(`${BASE}/account/profile`, { waitUntil: "domcontentloaded" });
  const main = page.getByRole("main");
  await main.getByText("Personal Information").waitFor();
  return { page, main, server, calls };
}
const shot = async (page, name) => { if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, `${name}.png`) }); };
const ask = async (main, email) => {
  await main.getByRole("button", { name: "Add email" }).click();
  await main.getByLabel("Your email address").fill(email);
  await main.getByRole("button", { name: "Send code" }).click();
};

test("add, wrong code refused, right code saves it, then read-only, also after opening the page again", async () => {
  const { page, main, server, calls } = await profilePage();
  await shot(page, "email-1-start");
  await ask(main, " New.Person@Example.com ");
  const code = main.getByLabel("8-digit verification code");
  await code.waitFor();
  assert.deepEqual(calls.find((call) => call.name === "send"), { name: "send", email: "new.person@example.com", back: `${BASE}/account/profile` });
  await shot(page, "email-2-code");
  await code.fill("11111111");
  await main.getByRole("alert").filter({ hasText: "The verification code could not be confirmed" }).waitFor();
  assert.equal(server.email, "", "a wrong code saves nothing");
  await code.fill("13572468");
  await main.getByText("new.person@example.com", { exact: true }).waitFor();
  await page.getByText("Your email is verified and saved").first().waitFor();
  assert.equal(await main.getByRole("button", { name: "Add email" }).count(), 0);
  assert.equal(await main.locator("input").count(), 0, "read-only");
  await shot(page, "email-3-done");
  assert.equal(calls.filter((call) => call.name === "write" && /profiles|save_profile/.test(call.path)).length, 0, "the page never writes the profile itself");
  await page.reload({ waitUntil: "domcontentloaded" });
  await main.getByText("new.person@example.com", { exact: true }).waitFor();
  assert.equal(await main.getByRole("button", { name: "Add email" }).count(), 0);
  await page.context().close();
});

test("the link in the email instead of the code: noticed when the customer comes back", async () => {
  const { page, main, server } = await profilePage();
  await ask(main, "link@example.com");
  await main.getByLabel("8-digit verification code").waitFor();
  server.email = server.pending;
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await main.getByText("link@example.com", { exact: true }).waitFor();
  assert.equal(await main.locator("input").count(), 0);
  await page.context().close();
});

test("an email of another account is refused with a clear message", async () => {
  const { page, main } = await profilePage({ taken: ["taken@example.com"] });
  await ask(main, "taken@example.com");
  await main.getByRole("alert").filter({ hasText: "This email is already used by another account" }).waitFor();
  assert.equal(await main.getByLabel("Your email address").inputValue(), "taken@example.com", "still there to correct");
  await page.context().close();
});

test("no Add email with an email saved, nor for a guest", async () => {
  const saved = await profilePage({ email: "have@example.com" });
  await saved.main.getByText("have@example.com", { exact: true }).waitFor();
  assert.equal(await saved.main.getByRole("button", { name: "Add email" }).count(), 0);
  await saved.page.context().close();
  const guest = await profilePage({ anonymous: true });
  await guest.main.getByText("Not added").waitFor();
  await guest.page.waitForTimeout(800);
  assert.equal(await guest.main.getByRole("button", { name: "Add email" }).count(), 0);
  await guest.page.context().close();
});
