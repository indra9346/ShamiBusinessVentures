// The low-stock console and stopping one product (client, 15 Dec 2026: "when that voice assistant alerting on
// low-stock this UI need like something attractive and interactive accurately … admin can click stop low-stock alerts
// only on that respective product").
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  STOP_LABELS, STOP_MODES, lowFor, lowStockItems, lowStockSpeech, readSilenceStore, readSpells, rearm, silenceItem, stopEnds, stopHolds,
  stopUntil, type LowSpell, type StockRow,
} from "../src/lib/low-stock-alerts.ts";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const row = (id: string, stock: number, level: number, extra: Partial<StockRow> = {}): StockRow => ({ id, name: id, active: true, stock, level, unit: "bag", ...extra });
// 15 Dec 2026, 6:10 pm in India.
const NOW = Date.parse("2026-12-15T12:40:00.000Z");
const AT = new Date(NOW).toISOString();
const spell = (lowSince: string, outSince: string | null = null): LowSpell => ({ lowSince, outSince, exact: true });

test("three ways to stop one product: until restocked (default), for 1 hour, until 9 AM tomorrow in India", () => {
  assert.deepEqual(STOP_MODES, ["restock", "hour", "tomorrow"]);
  assert.equal(STOP_LABELS.restock, "Until stock is above the level");
  assert.equal(stopUntil("restock", NOW), null, "no end by the clock");
  assert.equal(stopUntil("hour", NOW), "2026-12-15T13:40:00.000Z");
  assert.equal(stopUntil("tomorrow", NOW), "2026-12-16T03:30:00.000Z", "9:00 am IST on 16 Dec");
  // Just after midnight in India (2 am on 15 Dec) "tomorrow" is still the next calendar day.
  assert.equal(stopUntil("tomorrow", Date.parse("2026-12-14T20:30:00.000Z")), "2026-12-16T03:30:00.000Z");
  const store = silenceItem({}, { productId: "A", free: 4, level: 30, spell: spell("2026-12-15T09:00:00.000Z") }, "Sandesh", AT, "hour");
  assert.deepEqual(store["A"], { at: AT, by: "Sandesh", free: 4, level: 30, mode: "hour", until: "2026-12-15T13:40:00.000Z", lowSince: "2026-12-15T09:00:00.000Z" });
});

test("only the stopped product leaves the spoken list; the others keep sounding", () => {
  const rows = [row("Sugar S1", 4, 30), row("Groundnut Oil 5L Can", 0, 30, { unit: "can" }), row("Rice 25kg", 20, 30)];
  const store = silenceItem({}, { productId: "Sugar S1", free: 4, level: 30 }, "Sandesh", AT, "restock");
  const items = lowStockItems(rows, store, new Map(), NOW);
  const sounding = items.filter((i) => !i.silenced);
  assert.deepEqual(sounding.map((i) => i.productId), ["Groundnut Oil 5L Can", "Rice 25kg"]);
  const said = lowStockSpeech(sounding, "en");
  assert.doesNotMatch(said, /Sugar S1/, "the stopped product is not said");
  assert.match(said, /^Low stock alert for 2 products\. Groundnut Oil 5L Can is out of stock\. Rice 25kg, only 20 bags left/);
});

test("a timed stop ends by itself; any stop ends when restocked or when the product goes low again later", () => {
  const rows = [row("A", 4, 30), row("B", 10, 30)];
  const hour = silenceItem({}, { productId: "A", free: 4, level: 30 }, "X", AT, "hour");
  assert.equal(stopHolds(hour["A"], NOW + 59 * 60_000), true);
  assert.equal(stopHolds(hour["A"], NOW + 60 * 60_000), false);
  // After the hour it sounds again, and the stop is cleared.
  assert.equal(lowStockItems(rows, hour, new Map(), NOW + 61 * 60_000).find((i) => i.productId === "A")!.silenced, null);
  assert.deepEqual(rearm(hour, rows, NOW + 61 * 60_000).dropped, ["A"]);
  assert.deepEqual(rearm(hour, rows, NOW + 30 * 60_000).dropped, [], "still within the hour");
  // Restocked within the hour: cleared too, so the next fall alerts at once.
  assert.deepEqual(rearm(hour, [row("A", 31, 30), row("B", 10, 30)], NOW + 5 * 60_000).dropped, ["A"]);
  // Until 9 AM tomorrow: holds overnight, ends at 9.
  const night = silenceItem({}, { productId: "B", free: 10, level: 30 }, "X", AT, "tomorrow");
  assert.equal(stopHolds(night["B"], Date.parse("2026-12-16T03:29:00.000Z")), true);
  assert.equal(stopHolds(night["B"], Date.parse("2026-12-16T03:30:00.000Z")), false);
  // Until restocked, tied to its low spell: a new spell (restocked and low again while nobody looked) alerts again.
  const spells = new Map([["A", spell("2026-12-15T09:00:00.000Z")]]);
  const restock = silenceItem({}, { productId: "A", free: 4, level: 30, spell: spells.get("A") }, "X", AT, "restock");
  assert.deepEqual(rearm(restock, rows, NOW + 86_400_000, spells).dropped, [], "same spell, a day later: still stopped");
  assert.deepEqual(rearm(restock, rows, NOW, new Map([["A", spell("2026-12-15T13:00:00.000Z")]])).dropped, ["A"], "a new spell");
  // Stops saved before spells were known stay until restocked.
  const old = readSilenceStore({ A: { at: AT, by: "X", free: 4, level: 30 } });
  assert.deepEqual(rearm(old, rows, NOW, new Map([["A", spell("2026-12-15T13:00:00.000Z")]])).dropped, []);
});

test("saved stops are checked when read: an unknown or endless timed stop counts as until restocked", () => {
  const store = readSilenceStore({
    A: { at: AT, by: "X", free: 1, level: 30, mode: "hour", until: "2026-12-15T13:40:00.000Z", lowSince: "2026-12-15T09:00:00.000Z" },
    B: { at: AT, by: "X", free: 1, level: 30, mode: "hour", until: "soon" },
    C: { at: AT, by: "X", free: 1, level: 30, mode: "forever", until: "2026-12-15T13:40:00.000Z" },
  });
  assert.equal(store["A"]!.mode, "hour");
  assert.equal(store["A"]!.lowSince, "2026-12-15T09:00:00.000Z");
  assert.deepEqual([store["B"]!.mode, store["B"]!.until, store["C"]!.mode, store["C"]!.until], ["restock", null, "restock", null]);
});

test("in words: when a stop ends, and how long a product has been low", () => {
  const stop = (mode: "restock" | "hour" | "tomorrow") => silenceItem({}, { productId: "A", free: 4, level: 30 }, "X", AT, mode)["A"]!;
  assert.equal(stopEnds(stop("restock"), "bag", NOW), "Until stock is above 30 bags");
  assert.equal(stopEnds(stop("hour"), "bag", NOW), "Until 7:10 pm");
  assert.equal(stopEnds(stop("tomorrow"), "bag", NOW), "Until 9:00 am tomorrow");
  assert.equal(stopEnds(stop("tomorrow"), "bag", Date.parse("2026-12-16T02:30:00.000Z")), "Until 9:00 am", "seen the next morning");
  const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();
  assert.deepEqual([0, 45, 120, 135, 1440, 1680, 3000].map((m) => lowFor(ago(m), NOW)),
    ["under a minute", "45 min", "2 h", "2 h 15 min", "1 day", "1 day 4 h", "2 days 2 h"]);
  const spells = readSpells([
    { product_id: "A", low_since: "2026-12-15T09:00:00Z", out_since: null, since_exact: true },
    { product_id: "B", low_since: "2026-12-15T09:00:00Z", out_since: "2026-12-15T11:00:00Z", since_exact: false },
    { product_id: "C", low_since: null, out_since: null, since_exact: true },
    { product_id: "D", low_since: "not a time", out_since: null, since_exact: true },
  ]);
  assert.deepEqual([...spells.keys()], ["A", "B"]);
  assert.deepEqual(spells.get("B"), { lowSince: "2026-12-15T09:00:00Z", outSince: "2026-12-15T11:00:00Z", exact: false });
  const items = lowStockItems([row("A", 3, 30), row("B", 0, 30)], {}, new Map(), NOW, spells);
  assert.equal(items.find((i) => i.productId === "A")!.spell?.lowSince, "2026-12-15T09:00:00Z");
});

test("the console: picture, godowns, gauge, how long, a Stop with choices per product, a Stopped list, Inventory link", () => {
  const panel = read("src/components/panel/LowStockAlerts.tsx");
  for (const bit of [
    "createPortal", "data-low-stock-console", 'data-low-stock-tab={key}', "data-low-stock-godowns", "data-low-stock-gauge", "data-low-stock-since",
    "data-low-stock-stop-more", "data-low-stock-stop-mode={mode}", "data-low-stock-resume", "data-low-stock-stop-ends", "STOP_MODES.map",
    'to="/admin/inventory" search={{ q: item.name }}', "useBranches()", "from(\"low_stock_watch\")", "gb-sound-bar", "data-low-stock-speaking",
    "window.speechSynthesis.cancel()", 'if (local.get(VOICE_KEY) !== "0") say(list, window.matchMedia("(min-width: 640px)").matches);',
    'if (pop) setOpen((was) => { if (!was) { setMode("compact"); setKept(false); } return true; });', "data-low-stock-expand",
    'document.addEventListener("pointerdown", away, true);', "window.setTimeout(() => setOpen(false), 20_000)",
  ]) assert.ok(panel.includes(bit), bit);
  assert.match(read("src/styles.css"), /@keyframes gb-sound-bar/);
  assert.match(read("src/routes/admin.inventory.tsx"), /q: search\["q"\]\.trim\(\)\.slice\(0, 120\)/);
  assert.match(read("src/routes/admin.inventory.tsx"), /useState\(\(\) => routeSearch\.q \?\? ""\)/);
});

test("migration: when each product went low, kept by the database, admins read only, never blocks a save", () => {
  const sql = read("supabase/migrations/20261215220000_low_stock_since.sql");
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.low_stock_watch \(\n  product_id text PRIMARY KEY REFERENCES public\.catalog_products\(id\) ON DELETE CASCADE,/);
  assert.match(sql, /ALTER TABLE public\.low_stock_watch ENABLE ROW LEVEL SECURITY;/);
  assert.match(sql, /FOR SELECT TO authenticated\n  USING \(public\.has_role\(auth\.uid\(\), 'admin'::public\.app_role\)\);/);
  assert.match(sql, /REVOKE ALL ON public\.low_stock_watch FROM PUBLIC, anon, authenticated;\nGRANT SELECT ON public\.low_stock_watch TO authenticated;/);
  assert.doesNotMatch(sql, /FOR (INSERT|UPDATE|DELETE|ALL)/, "only the trigger writes");
  assert.match(sql, /SECURITY DEFINER\nSET search_path = public/);
  assert.match(sql, /IF level_now > 0 AND free_now <= level_now THEN/, "the same rule as the alerts: at or below a level above 0");
  assert.match(sql, /COALESCE\(NULLIF\(NEW\.payload->>'minimumStock', ''\)::numeric, 30\)/, "no level saved = 30");
  assert.match(sql, /EXCEPTION WHEN others THEN\n  -- Keeping this note must never stop a product or its stock from being saved\.\n  RAISE WARNING/);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.track_low_stock_since\(\) FROM PUBLIC, anon, authenticated;/);
  assert.match(sql, /AFTER INSERT OR UPDATE OF payload ON public\.catalog_products\nFOR EACH ROW EXECUTE FUNCTION public\.track_low_stock_since\(\);/);
  assert.match(sql, /ON CONFLICT \(product_id\) DO NOTHING;\s*$/, "products already low are dated once, nothing overwritten");
  // The earlier migration is not touched.
  assert.match(read("supabase/migrations/20261215170000_low_stock_at_level.sql"), /new_reorder > 0 AND new_stock <= new_reorder/);
});
