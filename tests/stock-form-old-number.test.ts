/* A stock number left in an open form never overwrites orders taken meanwhile (2 Jan 2027). Runs the store's own updateProduct. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";

const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const store = read("lib/store.tsx");
const start = store.indexOf("      updateProduct: async (");
const body = store.slice(start, store.indexOf("\n      },\n", start)).replace("      updateProduct: async (", "const updateProduct = async (") + "\n};";
const helperAt = store.indexOf("function stockMovedSinceOpened(");
const helper = store.slice(helperAt, store.indexOf("\n}\n", helperAt) + 3);

/** The page already shows 936 (two 18-bag orders came in); so does the database, unless told otherwise. */
function page({ live = 936, role = "admin", branch = "BR-CLK" } = {}) {
  const sets: number[] = [];
  const saved: Record<string, unknown>[] = [];
  const errors: string[] = [];
  const query = (table: string) => {
    const q = {
      select: () => q,
      eq: () => q,
      maybeSingle: async () => ({ data: { payload: { stock: live } }, error: null }),
      then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: table === "branch_stock" ? [{ branch_id: "BR-CLK", stock: live }, { branch_id: "BR-HBL", stock: 7 }] : [], error: null }).then(ok),
    };
    return q;
  };
  const scope: Record<string, unknown> = {
    user: { role }, products: [{ id: "S1", stock: live, vendorId: "VENDOR-001", status: "approved", price: 2750 }], STATIC_DATA_MODE: false, adminBranchId: branch,
    branchState: { branches: [{ id: "BR-CLK", active: true }] }, setProducts: () => undefined, pushProductsToZohoInBackground: () => undefined, today: () => "",
    saveProduct: async (p: Record<string, unknown>) => { saved.push(p); return true; },
    toast: { error: (m: string) => errors.push(m), info: () => undefined },
    supabase: { from: query, rpc: async (_n: string, a: { _stock: number }) => { sets.push(a._stock); return { data: a._stock, error: null }; } },
  };
  const update = new Function(...Object.keys(scope), stripTypeScriptTypes(`${helper}\n${body}`) + "\nreturn updateProduct;")(...Object.values(scope)) as
    (id: string, patch: Record<string, unknown>, opened?: number) => Promise<boolean>;
  return { sets, saved, errors, update };
}

test("the live case: form opened at 972, orders took 36, price saved: the stock stays 936", async () => {
  const p = page();
  assert.equal(await p.update("S1", { price: 2760, stock: 972 }, 972), true);
  assert.deepEqual(p.sets, [], "no stock is written");
  assert.equal(p.saved[0]!["stock"], 936);
  assert.equal(p.saved[0]!["price"], 2760);
});

test("a new number typed over stock that has moved is refused, and nothing is saved", async () => {
  for (const patch of [{ stock: 980 }, { stock: 980, price: 2760 }]) {
    const p = page();
    assert.equal(await p.update("S1", patch, 972), false);
    assert.deepEqual([p.sets, p.saved.length, p.errors.length], [[], 0, 1]);
  }
  const seller = page({ role: "vendor" });
  assert.equal(await seller.update("S1", { stock: 980 }, 972), false);
  assert.deepEqual(seller.sets, []);
});

test("a new number typed over the current stock is saved as before", async () => {
  const p = page();
  assert.equal(await p.update("S1", { stock: 900 }, 936), true);
  assert.deepEqual(p.sets, [900]);
  const all = page({ branch: "all" });
  assert.equal(await all.update("S1", { stock: 900 }, 943), true, "all godowns: compared with the total");
  const seller = page({ role: "vendor" });
  assert.equal(await seller.update("S1", { stock: 900 }, 936), true);
  assert.deepEqual(seller.sets, [900]);
});

test("every form that saves stock says what it showed when it was opened", () => {
  for (const file of ["admin.products.tsx", "admin.products.$id.tsx", "admin.inventory.tsx", "vendor.products.tsx", "vendor.inventory.tsx"]) {
    const text = read(`routes/${file}`);
    const calls = text.match(/updateProduct\([\w.]+, \{ stock: .*/g) ?? [];
    assert.ok(calls.length > 0, file);
    for (const call of calls) assert.match(call, /\}, (openedStock|\w+\.stock)\)/, `${file}: ${call}`);
  }
  assert.match(read("routes/admin.products.tsx"), /\}, editing\.stock\);/);
  assert.match(read("routes/vendor.products.tsx"), /safeVendorPatch, editing\.stock\)/);
});
