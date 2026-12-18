import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { claimsServerRole, isOwnServer, serverKeys, shownKeys, shownKind, supabaseAcceptsServerKey } from "../supabase/functions/order-sms/caller.ts";

// 18 Dec 2026, found live: every order SMS since 20 Nov 2026 (84 payment SMS, 26 hand-over SMS) was "Unauthorized",
// because the website's server key is valid but not the same text as the function's own copy of it.
const OLDER = `eyJ${"a".repeat(60)}.made.up`;
const NEWER = "sb_secret_made_up_for_this_test_1";
const SECOND = "sb_secret_made_up_for_this_test_2";
const PUBLIC = "sb_publishable_made_up_for_this_test";
const own = serverKeys(OLDER, JSON.stringify({ default: NEWER, zoho: SECOND }));
const asks = (headers: Record<string, string>) => isOwnServer(shownKeys(new Headers(headers)), own);

test("a server key the function has is let in, in either header", () => {
  assert.equal(asks({ authorization: `Bearer ${OLDER}` }), true);
  assert.equal(asks({ authorization: `Bearer ${NEWER}` }), true);
  assert.equal(asks({ authorization: `bearer ${SECOND}` }), true);
  assert.equal(asks({ apikey: NEWER }), true);
  assert.equal(asks({ authorization: "Bearer a-token-supabase-put-there", apikey: NEWER }), true);
});

test("nobody else is let in", () => {
  assert.equal(asks({}), false);
  assert.equal(asks({ authorization: "Bearer " }), false);
  assert.equal(asks({ authorization: `Bearer ${PUBLIC}`, apikey: PUBLIC }), false, "the public key is in every browser");
  assert.equal(asks({ authorization: `Bearer ${NEWER.slice(0, -1)}` }), false, "part of a key");
  assert.equal(asks({ authorization: `Bearer ${NEWER}x` }), false, "a key and more");
  assert.equal(asks({ authorization: `Bearer ${NEWER}${NEWER}` }), false, "a key twice");
  assert.equal(asks({ authorization: "Bearer default" }), false, "a key's name is not a key");
});

test("empty or broken settings let nobody in", () => {
  assert.deepEqual(serverKeys(undefined, undefined), []);
  assert.deepEqual(serverKeys("", "not json"), []);
  assert.deepEqual(serverKeys("  ", JSON.stringify({ default: "", other: null, third: "short" })), []);
  assert.deepEqual(serverKeys(OLDER, "{broken"), [OLDER], "the older key still works");
  assert.equal(isOwnServer(shownKeys(new Headers({ authorization: "Bearer null" })), serverKeys(undefined, "null")), false);
  assert.equal(isOwnServer([""], []), false);
});

const jwt = (claims: object) => `${btoa('{"alg":"HS256","typ":"JWT"}')}.${btoa(JSON.stringify(claims)).replace(/=+$/, "")}.bWFkZS11cC1zaWduYXR1cmU`;
const SITE = jwt({ iss: "supabase", role: "service_role", iat: 1, exp: 2107007527 });
/** A pretend Supabase Auth that gives one answer and writes down what it was asked. */
const supabase = (status: number, body: unknown) => {
  const asked: { url: string; headers: Record<string, string> }[] = [];
  const ask = (async (url: string, init: RequestInit) => { asked.push({ url, headers: init.headers as Record<string, string> }); return Response.json(body, { status }); }) as unknown as typeof fetch;
  return { asked, ask };
};

test("the case that failed live: a valid server key that is not the function's own copy is checked with Supabase", async () => {
  assert.equal(isOwnServer([SITE], own), false);
  const yes = supabase(404, { code: 404, error_code: "user_not_found", msg: "User not found" });
  assert.equal(await supabaseAcceptsServerKey("https://x.supabase.co/", SITE, yes.ask), true);
  assert.deepEqual(yes.asked, [{ url: "https://x.supabase.co/auth/v1/admin/users/00000000-0000-0000-0000-000000000000", headers: { apikey: SITE, authorization: `Bearer ${SITE}` } }]);
});

test("a forged key, or any answer but that one, is a no", async () => {
  for (const [status, body] of [[401, { message: "Invalid API key" }], [403, { error_code: "bad_jwt" }], [403, { error_code: "not_admin" }], [404, { message: "no Route matched" }], [404, null], [200, {}], [429, {}], [500, { error_code: "user_not_found" }]] as const) {
    assert.equal(await supabaseAcceptsServerKey("https://x.supabase.co", SITE, supabase(status, body).ask), false, `${status} ${JSON.stringify(body)}`);
  }
  const down = (() => Promise.reject(new Error("unreachable"))) as unknown as typeof fetch;
  assert.equal(await supabaseAcceptsServerKey("https://x.supabase.co", SITE, down), false);
  assert.equal(await supabaseAcceptsServerKey(undefined, SITE, down), false);
});

test("keys that don't even claim to be a server key are refused without asking Supabase", async () => {
  for (const key of ["", "made-up", "a.b.c", NEWER, PUBLIC, jwt({ role: "anon" }), jwt({ role: "authenticated", app_metadata: { role: "service_role" } }), `${SITE}.x`, jwt({ role: "service_role", pad: "x".repeat(3000) })]) {
    const any = supabase(404, { error_code: "user_not_found" });
    assert.equal(claimsServerRole(key), false);
    assert.equal(await supabaseAcceptsServerKey("https://x.supabase.co", key, any.ask), false);
    assert.equal(any.asked.length, 0);
  }
});

test("the log says what kind of key was refused, never the key", () => {
  assert.equal(shownKind([]), "no key");
  assert.equal(shownKind([SECOND]), "a secret key");
  assert.equal(shownKind([OLDER, PUBLIC]), "a JWT and the public key");
  for (const key of [OLDER, NEWER, PUBLIC, "hello"]) assert.ok(!shownKind([key]).includes(key));
});

test("the function checks the caller before anything else", () => {
  const fn = readFileSync(new URL("../supabase/functions/order-sms/index.ts", import.meta.url), "utf8");
  const check = fn.indexOf("if (!known && !(await supabaseAcceptsServerKey(");
  assert.ok(check > 0);
  for (const later of ['request.method === "GET"', "FAST2SMS_API_KEY\")", "await request.json()", "await fetch("]) assert.ok(fn.indexOf(later) > check, later);
});
