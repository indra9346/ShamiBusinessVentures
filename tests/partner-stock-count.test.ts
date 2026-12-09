import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dailyCountStatus, indiaDayStartIso } from "../src/lib/stock-counts.ts";
import { loadKannada, translateText } from "../src/lib/i18n-core.ts";

// 7 Dec 2026, owner: "Channel partner need option to update physical stock every day".
await loadKannada();
const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");

test("today starts at midnight in India, whatever the server clock's zone", () => {
  // 3:30 pm in India on 7 Dec: today began at 6 Dec 18:30 UTC.
  assert.equal(indiaDayStartIso(Date.parse("2026-12-07T10:00:00Z")), "2026-12-06T18:30:00.000Z");
  // 1:30 am in India on 8 Dec (still 7 Dec in UTC): today is already 8 Dec.
  assert.equal(indiaDayStartIso(Date.parse("2026-12-07T20:00:00Z")), "2026-12-07T18:30:00.000Z");
  // Exactly midnight in India, and one millisecond before it.
  assert.equal(indiaDayStartIso(Date.parse("2026-12-07T18:30:00Z")), "2026-12-07T18:30:00.000Z");
  assert.equal(indiaDayStartIso(Date.parse("2026-12-07T18:29:59.999Z")), "2026-12-06T18:30:00.000Z");
});

test("today's count: each item counted once or more is done; other items and godowns' leftovers don't count", () => {
  const counts = [
    { product_id: "ZI-rice", created_at: "2026-12-07T04:00:00Z", counted: 40 },
    { product_id: "ZI-rice", created_at: "2026-12-07T09:00:00Z", counted: 38 },
    { product_id: "ZI-oil", created_at: "2026-12-07T05:00:00Z", counted: 12 },
    { product_id: "ZI-gone", created_at: "2026-12-07T05:00:00Z", counted: 1 },
  ];
  const status = dailyCountStatus(["ZI-rice", "ZI-oil", "ZI-sugar"], counts);
  assert.equal(status.done, 2);
  assert.equal(status.total, 3);
  assert.equal(status.left, 1);
  // The latest count of the day is the one shown, in any order.
  assert.equal(status.latest.get("ZI-rice")?.counted, 38);
  assert.equal(dailyCountStatus(["ZI-rice"], [...counts].reverse()).latest.get("ZI-rice")?.counted, 38);
  assert.equal(status.latest.has("ZI-sugar"), false);
  // Nothing counted yet, and no items at all.
  assert.deepEqual({ ...dailyCountStatus(["ZI-rice"], []), latest: undefined }, { latest: undefined, done: 0, total: 1, left: 1 });
  assert.equal(dailyCountStatus([], counts).left, 0);
});

test("the server lets an active channel partner count their own godown only", () => {
  const source = read("src/lib/zoho-commerce.functions.ts");
  const handler = source.slice(source.indexOf("export const submitStockCount"), source.indexOf("/** Admin → Godowns: Zoho sales price lists"));
  // Who may count is decided by stockCounterOf (8 Dec 2026: shared with the list of orders waiting for pickup).
  const counter = source.slice(source.indexOf("async function stockCounterOf"), source.indexOf("type WaitingOrderRow"));
  assert.ok(handler.includes("const employee = await stockCounterOf(db, context.userId);"));
  assert.ok(counter.includes(`db.from("channel_partners").select("id,name,branch_id,status").eq("user_id", userId)`));
  assert.ok(counter.includes(`partner?.status === "active"`), "only an active partner");
  assert.ok(counter.includes("(channel partner)"), "the count says who counted");
  assert.ok(handler.includes(`eq("id", employee.branch_id)`), "the godown is the partner's own, never one sent by the browser");
  assert.ok(!/branchId|branch_id:\s*z\./.test(handler.slice(0, handler.indexOf(".handler("))), "the request carries no godown");
  assert.ok(handler.includes("employee_id: employee.id"), "no employee id for a partner (null)");
  assert.ok(handler.includes("Only active godown employees and channel partners can count stock"));
  // An inactive staff record does not block an active partner.
  assert.ok(counter.indexOf(`staff?.status === "active"`) < counter.indexOf(`partner?.status === "active"`));
});

test("the partner app has Count stock: menu, page and home card", () => {
  assert.match(read("src/lib/panel-nav.ts"), /\{ label: "Count stock", to: "\/partner\/stock-count", icon: ClipboardCheck \}/);
  assert.ok(existsSync(new URL("../src/routes/partner.stock-count.tsx", import.meta.url)));
  const page = read("src/routes/partner.stock-count.tsx");
  assert.ok(page.includes(`createFileRoute("/partner/stock-count")`));
  assert.ok(page.includes("<StaffStockCount branchId={me.branchId}"), "counts the partner's own godown");
  assert.ok(page.includes(`"noindex"`));
  assert.ok(read("src/routeTree.gen.ts").includes("'/partner/stock-count'"));
  const home = read("src/routes/partner.index.tsx");
  assert.ok(home.includes(`<StockCountCard branchId={me.branchId} />`));
  assert.ok(home.includes(`to="/partner/stock-count"`));
  assert.ok(home.includes(`startsWith("zoho:")`), "Zoho's hidden copies of items are not counted");
  const list = read("src/components/attendance/StaffStockCount.tsx");
  assert.ok(list.includes(`.gte("created_at", indiaDayStartIso())`), "today's counts are read from midnight in India");
  assert.ok(list.includes("Not counted today ("));
});

test("the daily count reads in Kannada", () => {
  const latin = /[A-Za-z]/;
  for (const text of [
    "Count stock", "Today's stock count", "Counted today: 3 of 30 items", "Not counted today (27)", "Not counted today",
    "All items counted today", "Counted today 9:30 am · 38 · Ravi (channel partner)", "All 30 items counted today",
    "3 of 30 items counted today", "Only active godown employees and channel partners can count stock",
  ]) {
    const out = translateText(text, "kn");
    assert.notEqual(out, text, `no Kannada for "${text}"`);
    if (!/Ravi|am/.test(text)) assert.ok(!latin.test(out), `${text} → ${out}`);
  }
  const intro = translateText("Count the packs on the floor at Chikkaballapur every day and enter the number for each item. Head office matches your count with Zoho's stock and marks it checked. Your count does not change stock in Zoho or on the website.", "kn");
  assert.ok(intro.includes("Chikkaballapur") && !latin.test(intro.replace(/Chikkaballapur|Zoho/g, "")), intro);
});
