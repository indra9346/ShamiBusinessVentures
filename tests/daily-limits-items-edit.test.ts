import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isZohoCopy, limitItemOptions, limitOnZohoCopy } from "../src/lib/daily-limit-rules.ts";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");

// As in the live catalogue on 7 Dec 2026: every shop item has Zoho's hidden copy with the same name.
const products = [
  { id: "ZI-3579709000000834002", name: "Sugar S1", vendorId: "VENDOR-001", sku: "SBV-GN-00834002" },
  { id: "zoho-3579709000000834001", name: "Sugar S1", vendorId: "zoho:60066526172", sku: "SBV-GN-00834002" },
  { id: "ZI-1", name: "Groundnut Oil 5L Can", vendorId: "VENDOR-001", sku: "GO-5" },
  { id: "zoho-1", name: "Groundnut Oil 5L Can", vendorId: "zoho:60066526172", sku: "GO-5" },
  { id: "ZI-2", name: "Grade A Raw Rice 25kg", vendorId: "VENDOR-001", sku: "RR-25", productCode: "RR/A/25" },
  { id: "ZI-3", name: "Grade A Raw Rice 25kg", vendorId: "VENDOR-002", sku: "RR-25B" },
  { id: "ZI-1", name: "Groundnut Oil 5L Can", vendorId: "VENDOR-001", sku: "GO-5" },
];

test("each shop item once in the limit picker, never Zoho's copy (owner: \"item showing 2 times\")", () => {
  const options = limitItemOptions(products);
  assert.deepEqual(options.map((option) => option.id).sort(), ["ZI-1", "ZI-2", "ZI-3", "ZI-3579709000000834002"], "4 shop items, each once");
  assert.deepEqual(options.map((option) => option.label), [...options.map((option) => option.label)].sort((a, b) => a.localeCompare(b)), "by name");
  assert.ok(options.every((option) => !option.id.startsWith("zoho-")), "no Zoho copies");
  assert.equal(new Set(options.map((option) => option.label)).size, options.length, "no label twice");
  // Two real items with one name: their code tells them apart.
  assert.deepEqual(options.filter((option) => option.label.startsWith("Grade A Raw Rice")).map((option) => option.label),
    ["Grade A Raw Rice 25kg · RR/A/25", "Grade A Raw Rice 25kg · RR-25B"].sort((a, b) => a.localeCompare(b)));
  assert.equal(options.find((option) => option.id === "ZI-3579709000000834002")?.label, "Sugar S1");
});

test("a limit set on Zoho's copy is flagged (it never applies)", () => {
  assert.equal(isZohoCopy({ vendorId: "zoho:60066526172" }), true);
  assert.equal(isZohoCopy({ vendorId: "VENDOR-001" }), false);
  assert.equal(limitOnZohoCopy({ productId: "zoho-3579709000000834001" }, products), true, "the live Sugar S1 limit #1");
  assert.equal(limitOnZohoCopy({ productId: "ZI-3579709000000834002" }, products), false, "the live Sugar S1 limit #2");
  assert.equal(limitOnZohoCopy({ productId: null }, products), false, "all items");
  assert.equal(limitOnZohoCopy({ productId: "zoho-999" }, []), true, "a copy no longer in the catalogue");
});

test("Edit changes a limit in place; the database refuses Zoho copies (source checks)", () => {
  const panel = read("src/components/customers/DailyLimitsPanel.tsx");
  assert.match(panel, /const options = useMemo\(\(\) => limitItemOptions\(products\), \[products\]\);/);
  assert.match(panel, /onClick=\{\(\) => startEdit\(limit\)\}/, "an Edit button per limit");
  assert.match(panel, /await updateDailyLimit\(\{ id: editing\.id, maxOrders, maxQty, note \}\);/);
  assert.match(panel, /To change the item or the customers, remove this limit and make a new one\./);
  assert.match(panel, /window\.confirm\(`Remove the limit on/, "removing asks first");
  const sql = read("supabase/migrations/20261207190000_daily_limit_shop_items_and_edit.sql");
  assert.match(sql, /coalesce\(p\.vendor_id, ''\) LIKE 'zoho:%'/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.admin_update_daily_limit\(_id bigint, _max_orders integer, _max_qty numeric, _note text DEFAULT ''\)/);
});

test("Kannada for the new lines", async () => {
  const { kn } = await import("../src/lib/i18n-kn.ts");
  for (const word of ["Edit limit", "Limit changed", "Could not change the limit",
    "Set on Zoho's copy of this item, which customers never buy: this limit has no effect. Remove it."]) {
    assert.ok(kn[word], word);
  }
});
