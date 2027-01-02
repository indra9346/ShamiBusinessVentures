/*
 * Zoho calls per hour (31 Dec 2026: Zoho Inventory's Free plan allows 1,000 a day). The hourly check's own functions are
 * taken from the server file and run against a pretend Zoho and database, so these tests count real calls.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import * as core from "../src/lib/zoho-sync-core.ts";
import { zohoTracksBatches } from "../src/lib/batches.ts";

const source = readFileSync(new URL("../src/lib/zoho-commerce.functions.ts", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const LIMIT = "The API call for this organization has exceeded the maximum call rate limit of 1,000";
const OLD = "2026-12-01T10:00:00+0530";
const NEW = "2026-12-31T10:00:00+0530";

/** The text of a top-level function, up to its closing brace at the start of a line. */
function fn(name: string) {
  const start = source.search(new RegExp(`^async function ${name}\\(`, "m"));
  assert.ok(start >= 0, name);
  return source.slice(start, source.indexOf("\n}\n", start) + 3);
}
/** Runs server functions with everything they use passed in. */
function load(names: string[], scope: Record<string, unknown>) {
  const code = stripTypeScriptTypes(`let zohoDailyLimitHit = false;\n${names.map(fn).join("\n")}`);
  const all: Record<string, unknown> = {
    ...core, zohoTracksBatches, str: (v: unknown) => (v == null ? "" : String(v)), errorText: (c: unknown) => (c instanceof Error ? c.message : String(c)),
    runPool: async (rows: unknown[], _n: number, work: (row: unknown) => Promise<void>) => { for (const row of rows) await work(row); }, ...scope,
  };
  return new Function(...Object.keys(all), `${code}\nreturn { ${names.join(", ")}, hit: () => { zohoDailyLimitHit = true; } };`)(...Object.values(all)) as Record<string, (...a: unknown[]) => Promise<never>>;
}
/** A database that answers reads per table and notes the writes and function calls. */
function fakeDb(tables: Record<string, unknown[]>) {
  const rpc: [string, Record<string, unknown>][] = [];
  const db = {
    rpc: async (name: string, args: Record<string, unknown>) => { rpc.push([name, args]); return { data: null, error: null }; },
    from: (table: string) => {
      let one = false;
      const query: Record<string, unknown> = new Proxy({}, {
        get: (_t, key) => key === "then"
          ? (ok: (v: unknown) => unknown) => Promise.resolve({ data: one ? tables[table]?.[0] ?? null : tables[table] ?? [], error: null }).then(ok)
          : (..._a: unknown[]) => { if (key === "maybeSingle") one = true; return query; },
      });
      return query;
    },
  };
  return { db, rpc };
}
const item = (n: number, more: Record<string, unknown> = {}) => ({
  item_id: `z${n}`, item_type: "inventory", last_modified_time: OLD,
  locations: [{ location_id: "L1", location_available_stock: n, location_stock_on_hand: n }, { location_id: "L2", location_available_stock: 0, location_stock_on_hand: 0 }], ...more,
});

test("the rules: what changed is opened, plus a few longest unopened; a blank stock is not zero", () => {
  assert.equal(core.zohoListChanged(NEW, OLD), true);
  assert.equal(core.zohoListChanged(OLD, OLD), false);
  assert.equal(core.zohoListChanged(OLD, new Date(OLD).toISOString()), false);
  assert.equal(core.zohoListChanged(OLD, null), true);
  assert.equal(core.zohoListChanged(undefined, OLD), false);
  assert.deepEqual(core.pickFullReads([1, 2, 3, 4, 5], (n) => n >= 4, 20, 2), [4, 5, 1, 2]);
  assert.deepEqual(core.pickFullReads([1, 2, 3, 4, 5], () => true, 2, 1), [1, 2, 3]);
  assert.equal(core.bulkItemHasStock(item(1)), true);
  assert.equal(core.bulkItemHasStock({ ...item(1), locations: [{ location_id: "L1", location_available_stock: "", location_stock_on_hand: "" }] }), false);
  assert.equal(core.bulkItemHasStock({ item_id: "z1" }), false);
  assert.equal(core.bulkItemHasStock(undefined), false);
});

test("customers and products: one list, then only what changed", async () => {
  const calls: string[] = [];
  const contactLinks = Array.from({ length: 57 }, (_, n) => ({ user_id: `u${n}`, contact_type: "customer", zoho_contact_id: `c${n}`, last_zoho_modified_at: OLD }));
  const itemLinks = Array.from({ length: 18 }, (_, n) => ({ product_id: `p${n}`, zoho_item_id: `z${n}`, last_zoho_modified_at: OLD }));
  const { db } = fakeDb({ zoho_contact_links: contactLinks, zoho_item_links: itemLinks });
  const applied: string[] = [];
  const run = load(["pollZohoContactChanges", "pollZohoCatalogChanges"], {
    keptZohoContactNumbers: async () => null, zohoContactNumberOf: () => undefined,
    applyZohoItemChange: async (_db: unknown, link: { product_id: string }) => { applied.push(link.product_id); return "applied"; },
    inventoryRequest: async (_r: unknown, _o: unknown, _t: unknown, resource: string) => {
      calls.push(resource);
      if (resource === "contacts") return { contacts: contactLinks.map((link) => ({ contact_id: link.zoho_contact_id, last_modified_time: OLD })) };
      return resource.startsWith("contacts/") ? { contact: { last_modified_time: OLD } } : { item: item(1) };
    },
  });
  await run["pollZohoContactChanges"]!(db, "in", "org", "t", 20);
  assert.deepEqual(calls, ["contacts", "contacts/c0", "contacts/c1"]);
  calls.length = 0;
  await run["pollZohoCatalogChanges"]!(db, "in", "org", "t", itemLinks.map((_, n) => ({ item_id: `z${n}`, last_modified_time: n === 7 ? NEW : OLD })), 20);
  assert.deepEqual(calls, ["items/z7", "items/z0"]);
  assert.deepEqual(applied, ["p7", "p0"]);
});

function stockRun(over: { bulk?: (ids: string[]) => unknown; stockRows?: unknown[]; track?: number } = {}) {
  const calls: string[] = [];
  const links = Array.from({ length: 18 }, (_, n) => ({ product_id: `p${n}`, zoho_item_id: `z${n}`, track_batches: n === over.track }));
  const { db, rpc } = fakeDb({
    branches: [{ id: "B1", zoho_location_id: "L1" }, { id: "B2", zoho_location_id: "L2" }], zoho_item_links: links,
    catalog_products: links.map((link) => ({ id: link.product_id, vendor_id: "v", payload: {} })), branch_stock: over.stockRows ?? [], orders: [], batch_transfers: [],
  });
  const run = load(["syncZohoGodownStock", "zohoItemsInBulk"], {
    reconcileTransfersOnTheWay: async () => ({ summary: {}, holdAll: false, holdBack: new Set() }), isZohoStockMaster: async () => true,
    zohoStockMasterSetting: async () => ({ since: OLD }), pendingOrderQty: () => new Map([["B1", new Map([["p5", 2]])]]),
    preorderWatches: async () => new Map(), preorderSnapshot: async () => ({}), zohoPermissionHint: () => "",
    syncZohoBatches: async () => ({ errors: [] }), todayInIndia: () => "2026-12-31",
    inventoryRequest: async (_r: unknown, _o: unknown, _t: unknown, resource: string, _m: string, _b: unknown, query: { item_ids?: string }) => {
      calls.push(resource);
      if (resource === "itemdetails") {
        const ids = query.item_ids!.split(",");
        return over.bulk ? over.bulk(ids) : { items: ids.map((id) => item(Number(id.slice(1)))) };
      }
      return { item: item(Number(resource.split("/z")[1])) };
    },
  });
  return { calls, rpc, go: () => run["syncZohoGodownStock"]!(db, "in", "org", "t") };
}
const stockOf = (rpc: [string, Record<string, unknown>][]) => rpc.filter(([name]) => name === "apply_zoho_branch_stock")
  .map(([, args]) => `${String(args["_branch_id"])} ${String(args["_product_id"])} ${String(args["_stock"])}`).sort();

test("godown stock: one call for all 18 products gives the same stock as opening each one", async () => {
  const bulk = stockRun();
  await bulk.go();
  assert.deepEqual(bulk.calls, ["itemdetails"]);
  const single = stockRun({ bulk: () => { throw new Error("not allowed"); } });
  await single.go();
  assert.equal(single.calls.length, 19, "falls back to opening each product");
  assert.equal(stockOf(bulk.rpc).length, 36);
  assert.deepEqual(stockOf(bulk.rpc), stockOf(single.rpc));
  assert.ok(stockOf(bulk.rpc).includes("B1 p5 3"), "2 bags of a website order Zoho does not hold yet are taken off");
});

test("godown stock: blank numbers, batches and waiting edits are read on their own; the daily limit stops it", async () => {
  const blank = stockRun({ track: 3, bulk: (ids) => ({ items: ids.map((id) => id === "z9" ? { ...item(9), locations: [{ location_id: "L1", location_available_stock: "" }] } : item(Number(id.slice(1)))) }) });
  await blank.go();
  assert.deepEqual(blank.calls, ["itemdetails", "items/z3", "items/z9"]);
  assert.ok(stockOf(blank.rpc).includes("B1 p9 9"), "a blank never becomes zero stock");
  const waiting = stockRun({ stockRows: [{ branch_id: "B1", product_id: "p4", stock: 4, zoho_pending: true, updated_at: OLD }] });
  await waiting.go();
  assert.ok(waiting.calls.includes("items/z4"));
  const limited = stockRun({ bulk: () => { throw new Error(LIMIT); } });
  await assert.rejects(limited.go(), /maximum call rate limit/);
  assert.deepEqual(limited.calls, ["itemdetails"]);
  assert.deepEqual(limited.rpc, []);
});

test("a daily-limit refusal is sent once; a busy minute is still sent again", async () => {
  const send = (message: string) => {
    let sent = 0;
    return { count: () => sent, send: async () => { sent += 1; return new Response(JSON.stringify({ code: 45, message }), { status: 429 }); } };
  };
  const { fetchWithZohoRetry } = load(["fetchWithZohoRetry"], { shouldRetryZohoCall: core.shouldRetryZohoCall, zohoRetryDelayMs: () => 0, zohoLogLine: () => "" });
  const daily = send(LIMIT);
  const answer = await fetchWithZohoRetry!(daily.send, "items", "GET") as Response;
  assert.equal(daily.count(), 1);
  assert.match(await answer.text(), /maximum call rate limit/, "the answer can still be read");
  const busy = send("Too many requests in a minute");
  await fetchWithZohoRetry!(busy.send, "items", "GET");
  assert.equal(busy.count(), 3);
});

test("the queue: the daily limit puts an entry back in line without using up a try, and stops the hourly check", () => {
  const run = source.slice(source.indexOf("async function processZohoSyncOutboxRun("), source.indexOf("const datePart ="));
  assert.match(run, /if \(zohoDailyLimitHit\) return waitForZohoLimit\(/);
  assert.match(run, /!\(cause instanceof NeedsReviewError\) && isZohoDailyLimitError\(errorMessage\)\) return waitForZohoLimit\(errorMessage\)/);
  assert.match(run, /rpc\("defer_zoho_sync_job"/);
  assert.ok(run.indexOf("skipped (daily limit)") < run.indexOf("lastInboundPollAt: new Date()"), "the hourly check is not marked done when it was skipped");
});
