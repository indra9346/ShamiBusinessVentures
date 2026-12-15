// Stock count ticks, like WhatsApp (client, 14 Dec 2026: "after marked by admin it should become double tick like in
// WhatsApp … as viewed"): ✓ sent, ✓✓ seen by head office, blue ✓✓ checked; the admin hears of each new count; each count
// shows its stock no.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { COUNT_TICK_TEXT, countTick, stockNumbersAt, type CountBatch } from "../src/lib/stock-counts.ts";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("ticks: sent until head office opens it, seen once opened, checked (blue) once marked", () => {
  assert.equal(countTick({}), "sent");
  assert.equal(countTick({ seen_at: null, checked_at: null }), "sent");
  assert.equal(countTick({ seen_at: "2026-12-14T10:00:00Z" }), "seen");
  assert.equal(countTick({ seen_at: "2026-12-14T10:00:00Z", checked_at: "2026-12-14T11:00:00Z" }), "checked");
  // Checked is the last word even if "seen" was never written (counts checked before 14 Dec 2026).
  assert.equal(countTick({ seen_at: null, checked_at: "2026-12-09T11:00:00Z" }), "checked");
  assert.deepEqual(Object.keys(COUNT_TICK_TEXT), ["sent", "seen", "checked"]);
});

test("stock no. of a count: that product's batches at that godown made by then and not used up", () => {
  const batches: CountBatch[] = [
    { code: "CLK-121226-01", productId: "ZI-sugar", branchId: "BR-CLK", createdAt: "2026-12-12T05:00:00Z", depletedAt: null },
    { code: "CLK-121226-02", productId: "ZI-sugar", branchId: "BR-CLK", createdAt: "2026-12-13T05:00:00Z", depletedAt: null },
    { code: "CLK-011226-01", productId: "ZI-sugar", branchId: "BR-CLK", createdAt: "2026-12-01T05:00:00Z", depletedAt: "2026-12-10T05:00:00Z" },
    { code: "HBL-121226-01", productId: "ZI-sugar", branchId: "BR-HBL", createdAt: "2026-12-12T05:00:00Z", depletedAt: null },
    { code: "CLK-121226-03", productId: "ZI-rice", branchId: "BR-CLK", createdAt: "2026-12-12T05:00:00Z", depletedAt: null },
    { code: "", productId: "ZI-sugar", branchId: "BR-CLK", createdAt: "2026-12-12T05:00:00Z", depletedAt: null },
  ];
  const at = (created_at: string) => stockNumbersAt(batches, { product_id: "ZI-sugar", branch_id: "BR-CLK", created_at });
  assert.deepEqual(at("2026-12-14T06:00:00Z"), ["CLK-121226-01", "CLK-121226-02"]);
  assert.deepEqual(at("2026-12-12T06:00:00Z"), ["CLK-121226-01"], "the second batch came later");
  assert.deepEqual(at("2026-12-05T06:00:00Z"), ["CLK-011226-01"], "the old batch, before it was used up");
  assert.deepEqual(at("2026-11-01T06:00:00Z"), []);
});

test("migration: seen columns + an admin-only function, nothing else changes", () => {
  const sql = read("supabase/migrations/20261214220000_stock_count_ticks.sql");
  const code = sql.split("\n").filter((line) => !line.trim().startsWith("--")).join("\n");
  assert.match(code, /^BEGIN;[\s\S]*COMMIT;\s*$/m);
  assert.match(code, /ADD COLUMN IF NOT EXISTS seen_at timestamptz/);
  assert.match(code, /ADD COLUMN IF NOT EXISTS seen_by_name text NOT NULL DEFAULT ''/);
  // Only counts head office already checked are marked seen; nothing is deleted, no stock or Zoho table is touched.
  assert.match(code, /UPDATE public\.stock_counts SET seen_at = checked_at, seen_by_name = checked_by_name WHERE seen_at IS NULL AND checked_at IS NOT NULL;/);
  assert.equal((code.match(/\bUPDATE\b/g) ?? []).length, 2, "the backfill and the function's own update");
  assert.doesNotMatch(code, /\bDELETE\b|\bDROP\b|branch_stock|catalog_products|batches|zoho_/i);
  // Admins only; the first time seen stays; anon cannot call it.
  assert.match(code, /has_role\(auth\.uid\(\), 'admin'\)/);
  assert.match(code, /SET seen_at = now\(\), seen_by_name = who WHERE id = ANY \(_ids\) AND seen_at IS NULL/);
  assert.match(code, /REVOKE ALL ON FUNCTION public\.admin_seen_stock_counts\(uuid\[\]\) FROM PUBLIC, anon;/);
  assert.match(code, /GRANT EXECUTE ON FUNCTION public\.admin_seen_stock_counts\(uuid\[\]\) TO authenticated;/);
  assert.match(code, /SECURITY DEFINER SET search_path TO 'public'/);
});

test("the admin marks counts seen only on Stock Counts, hears of new ones on the menu, and the counter sees the ticks", () => {
  const log = read("src/components/stock/StockCountLog.tsx");
  assert.match(log, /canCheck \? paged\.rows\.filter\(\(row\) => !row\.seen_at\)/, "only head office (canCheck) marks seen, only counts on screen");
  assert.match(log, /supabase\.rpc\("admin_seen_stock_counts"/);
  assert.match(log, /window\.dispatchEvent\(new Event\(STOCK_COUNTS_SEEN_EVENT\)\)/, "the menu count drops at once");
  assert.match(log, /data-count-stock-no/);
  const layout = read("src/components/panel/PanelLayout.tsx");
  assert.match(layout, /useNewStockCounts\(tone === "admin" && verifiedRole/);
  assert.match(layout, /to === "\/admin\/stock-counts" \? newStockCounts/);
  assert.match(layout, /if \(window\.location\.pathname\.startsWith\("\/admin\/stock-counts"\)\) return;/);
  const hook = read("src/hooks/use-stock-count-alerts.ts");
  assert.match(hook, /\.is\("seen_at", null\)\.eq\("kind", "check"\)/, "old counts that changed Zoho do not ring");
  const counter = read("src/components/attendance/StaffStockCount.tsx");
  assert.match(counter, /<CountTicks row=\{count\} label/);
  assert.match(counter, /setInterval\(\(\) => void load\(\), 60_000\)/);
  assert.doesNotMatch(counter, /admin_seen_stock_counts/, "a counter never marks their own count seen");
});
