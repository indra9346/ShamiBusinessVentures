import { test } from "node:test";
import assert from "node:assert/strict";
import {
  checkStockCount, isBigChange, stockCountDifference, stockCountProblem, stockCountReasonLabel, stockDifferenceText, zohoLocationStock,
} from "../src/lib/stock-counts.ts";

// The shape of GET items/{id} from the live Zoho organisation (31 Oct 2026), trimmed.
const CLK = "3579709000000848001", HBL = "3579709000003110061";
const item = (clk: Record<string, number>) => ({
  locations: [
    { location_id: "3579709000000032248", location_name: "Head Office", location_stock_on_hand: 0, location_available_stock: 0, location_actual_available_stock: 0 },
    { location_id: CLK, location_name: "CLK Shami Business Ventures", ...clk },
    { location_id: HBL, location_name: "Hubli", location_stock_on_hand: 0, location_available_stock: 0, location_actual_available_stock: 0 },
  ],
});

test("Zoho stock at a godown: physical (shipments/receives) and accounting (invoices/bills)", () => {
  assert.deepEqual(zohoLocationStock(item({ location_stock_on_hand: 100, location_available_stock: 100, location_actual_available_stock: 100 }), CLK), { physical: 100, accounting: 100 });
  // A package shipped but not yet invoiced: physical is lower than accounting.
  assert.deepEqual(zohoLocationStock(item({ location_stock_on_hand: 100, location_available_stock: 100, location_actual_available_stock: 90 }), CLK), { physical: 90, accounting: 100 });
  // Older payloads without the split fall back to stock on hand.
  assert.deepEqual(zohoLocationStock(item({ location_stock_on_hand: 40 }), CLK), { physical: 40, accounting: 40 });
  assert.equal(zohoLocationStock(item({ location_stock_on_hand: 40 }), "nope"), null);
  assert.equal(zohoLocationStock({}, CLK), null);
});

test("a count is a check: the difference from Zoho's physical stock, nothing to change (9 Dec 2026)", () => {
  // 100 cartons in Zoho, 95 on the floor: short by 5.
  assert.deepEqual(checkStockCount({ counted: 95, physical: 100 }), { found: 95, difference: -5, flagged: false });
  // Shipped-not-invoiced: compared with physical (the floor), not accounting.
  assert.deepEqual(checkStockCount({ counted: 90, physical: 90 }), { found: 90, difference: 0, flagged: false });
  // More on the floor than Zoho has.
  assert.deepEqual(checkStockCount({ counted: 12, physical: 0 }), { found: 12, difference: 12, flagged: true });
  // Sold bags waiting for pickup the counter left out are still on the floor for Zoho: 53 counted + 59 sold = 112.
  assert.deepEqual(checkStockCount({ counted: 53, physical: 112, soldNotCounted: 59 }), { found: 112, difference: 0, flagged: false });
  assert.deepEqual(checkStockCount({ counted: 53, physical: 112 }), { found: 53, difference: -59, flagged: true });
  assert.equal(checkStockCount({ counted: 5, physical: 5, soldNotCounted: -3 }).found, 5, "never takes off");
});

test("a saved count's difference and how it reads", () => {
  assert.equal(stockCountDifference({ counted: 95, zoho_physical_before: 100 }), -5);
  assert.equal(stockCountDifference({ counted: "53", sold_not_counted: "59", zoho_physical_before: "112" }), 0);
  assert.equal(stockCountDifference({ counted: 60, sold_not_counted: null, zoho_physical_before: 51 }), 9);
  assert.equal(stockDifferenceText(0), "Matches Zoho");
  assert.equal(stockDifferenceText(-5), "Short by 5");
  assert.equal(stockDifferenceText(9), "9 more than Zoho");
});

test("big changes: more than 20% away from Zoho's physical stock", () => {
  assert.equal(isBigChange(100, 85), false);
  assert.equal(isBigChange(100, 80), false);
  assert.equal(isBigChange(100, 79), true);
  assert.equal(isBigChange(100, 121), true);
  assert.equal(isBigChange(0, 10), true);
  assert.equal(isBigChange(0, 0), false);
});

test("counts are whole packs", () => {
  assert.equal(stockCountProblem(95), null);
  assert.equal(stockCountProblem(0), null);
  assert.equal(stockCountProblem(Number.NaN), "Enter the counted quantity");
  assert.equal(stockCountProblem(9.5), "Enter whole bags / packs");
  assert.equal(stockCountProblem(-1), "The count can't be negative");
  assert.equal(stockCountProblem(2_000_000), "That count is too large");
});

test("reasons read in plain words", () => {
  assert.equal(stockCountReasonLabel("damaged"), "Damaged / spoiled");
});
