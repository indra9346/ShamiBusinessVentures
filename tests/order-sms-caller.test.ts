import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isOwnServer, serverKeys, shownKeys, shownKind } from "../supabase/functions/order-sms/caller.ts";

// 18 Dec 2026, found live: every order SMS since 20 Nov 2026 (84 payment SMS, 26 hand-over SMS) was "Unauthorized",
// because the order-sms function knew only the older server key and the website holds one of the newer ones.
const OLDER = `eyJ${"a".repeat(60)}.made.up`;
const NEWER = "sb_secret_made_up_for_this_test_1";
const SECOND = "sb_secret_made_up_for_this_test_2";
const PUBLIC = "sb_publishable_made_up_for_this_test";
const own = serverKeys(OLDER, JSON.stringify({ default: NEWER, zoho: SECOND }));
const asks = (headers: Record<string, string>) => isOwnServer(shownKeys(new Headers(headers)), own);

test("the website is let in with the older key or any of the newer ones, in either header", () => {
  assert.equal(asks({ authorization: `Bearer ${OLDER}` }), true);
  assert.equal(asks({ authorization: `Bearer ${NEWER}` }), true, "the case that failed live");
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

test("the log says what kind of key was refused, never the key", () => {
  assert.equal(shownKind([]), "no key");
  assert.equal(shownKind([SECOND]), "a secret key");
  assert.equal(shownKind([OLDER, PUBLIC]), "a JWT and the public key");
  for (const key of [OLDER, NEWER, PUBLIC, "hello"]) assert.ok(!shownKind([key]).includes(key));
});

test("the function checks the caller before anything else", () => {
  const fn = readFileSync(new URL("../supabase/functions/order-sms/index.ts", import.meta.url), "utf8");
  const check = fn.indexOf("if (!isOwnServer(");
  assert.ok(check > 0);
  for (const later of ['request.method === "GET"', "FAST2SMS_API_KEY\")", "await request.json()", "await fetch("]) assert.ok(fn.indexOf(later) > check, later);
});
