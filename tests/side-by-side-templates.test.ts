import { test } from "node:test";
import assert from "node:assert/strict";
import {
  EMPTY_SIDE_STORE, MAX_SIDE_TEMPLATES, NO_SIDE_FILTERS, deleteSideTemplate, periodOfScreen, readSideTemplates, renameSideTemplate, saveSideTemplate,
  setDefaultSideTemplate, templateIsOn, templateNameProblem, templateSummary, type SideView,
} from "../src/lib/side-by-side-templates.ts";

// Client, 14 Dec 2026: "admin can select few options ... and make those as a default and kept active ... name it to
// Template ... with his comfort custom names so he can easily use those templates instead of every time selecting".
const NOW = "2026-12-14T12:00:00.000Z";
const view = (over: Partial<SideView> = {}): SideView => ({
  fields: ["lorry", "p_number", "p_tds", "s_number", "s_receipts", "difference"], layout: "pairs", filters: { ...NO_SIDE_FILTERS }, showBy: "", period: { preset: "today" },
  ...over,
});
const ok = <T,>(r: T | { problem: string }): T => {
  if (r && typeof r === "object" && "problem" in r) assert.fail(r.problem);
  return r as T;
};

test("save a template with its own name, make it the default, use it again", () => {
  const first = ok(saveSideTemplate(EMPTY_SIDE_STORE, { name: "  Daily   lorry check ", keepsView: true, makeDefault: true, view: view({ filters: { ...NO_SIDE_FILTERS, vendor: "v-jayesh" }, showBy: "day" }), by: "Office Admin" }, NOW, "t1"));
  const t = first.store.templates[0]!;
  assert.equal(first.id, "t1");
  assert.equal(t.name, "Daily lorry check");
  assert.equal(first.store.defaultId, "t1");
  // Fields kept in the page's fixed order (left side, right side, then the result), whatever order they were ticked.
  assert.deepEqual(t.fields, ["lorry", "p_number", "p_tds", "s_number", "s_receipts", "difference"]);
  assert.deepEqual(t.period, { preset: "today" });
  assert.equal(t.filters.vendor, "v-jayesh");
  assert.equal(templateSummary(t), "6 fields · one line per stock · Today · 1 filter · totals by day");
  // The screen matches it until something is changed.
  assert.equal(templateIsOn(t, view({ fields: ["difference", "s_receipts", "s_number", "p_tds", "p_number", "lorry"], filters: { ...NO_SIDE_FILTERS, vendor: "v-jayesh" }, showBy: "day" })), true);
  assert.equal(templateIsOn(t, view({ filters: { ...NO_SIDE_FILTERS, vendor: "v-jayesh" }, showBy: "week" })), false);
  assert.equal(templateIsOn(t, view({ filters: { ...NO_SIDE_FILTERS, vendor: "v-jayesh" }, showBy: "day", fields: ["lorry"] })), false);
});

test("fields only: filters, period and totals are not kept, so any filter still matches", () => {
  const { store } = ok(saveSideTemplate(EMPTY_SIDE_STORE, { name: "GST check", keepsView: false, makeDefault: false, view: view({ filters: { ...NO_SIDE_FILTERS, pay: "unpaid" }, showBy: "month" }), by: "A" }, NOW, "g1"));
  const t = store.templates[0]!;
  assert.deepEqual([t.filters, t.showBy, t.period, store.defaultId], [NO_SIDE_FILTERS, "", null, ""]);
  assert.equal(templateIsOn(t, view({ filters: { ...NO_SIDE_FILTERS, search: "151" }, period: { mode: "week" } })), true);
  assert.equal(templateSummary(t), "6 fields · one line per stock");
});

test("names: required, no two alike (any case), not the built-in name; rename and update keep the id", () => {
  const { store } = ok(saveSideTemplate(EMPTY_SIDE_STORE, { name: "Month end", keepsView: false, makeDefault: false, view: view(), by: "A" }, NOW, "m1"));
  assert.equal(templateNameProblem(store, "   "), "Give the template a name");
  assert.equal(templateNameProblem(store, "month END"), 'A template called "month END" is already saved');
  assert.equal(templateNameProblem(store, "Usual fields"), "That name is the built-in set; choose another");
  assert.equal(templateNameProblem(store, "Month end", "m1"), "", "its own name is fine when updating it");
  assert.deepEqual(saveSideTemplate(store, { name: "MONTH END", keepsView: false, makeDefault: false, view: view(), by: "A" }, NOW, "m2"), { problem: 'A template called "MONTH END" is already saved' });
  const renamed = ok(renameSideTemplate(store, "m1", "Month end (CA)", NOW));
  assert.equal(renamed.templates[0]!.name, "Month end (CA)");
  const updated = ok(saveSideTemplate(renamed, { id: "m1", name: "Month end (CA)", keepsView: true, makeDefault: false, view: view({ layout: "lists", period: { preset: "last_month" } }), by: "B" }, NOW, "ignored"));
  assert.equal(updated.id, "m1");
  assert.equal(updated.store.templates.length, 1);
  assert.equal(updated.store.templates[0]!.layout, "lists");
  assert.equal(templateSummary(updated.store.templates[0]!), "6 fields · two lists · Last month");
});

test("default: one at a time; deleting the default goes back to the usual fields", () => {
  let store = ok(saveSideTemplate(EMPTY_SIDE_STORE, { name: "A", keepsView: false, makeDefault: true, view: view(), by: "x" }, NOW, "a")).store;
  store = ok(saveSideTemplate(store, { name: "B", keepsView: false, makeDefault: true, view: view(), by: "x" }, NOW, "b")).store;
  assert.equal(store.defaultId, "b");
  store = setDefaultSideTemplate(store, "a");
  assert.equal(store.defaultId, "a");
  assert.equal(setDefaultSideTemplate(store, "nope").defaultId, "");
  store = deleteSideTemplate(store, "a");
  assert.deepEqual([store.templates.map((t) => t.name), store.defaultId], [["B"], ""]);
  assert.equal(deleteSideTemplate(store, "zzz").templates.length, 1);
});

test("the saved setting is cleaned: unknown fields, bad periods, duplicates, a default that is gone, at most 30", () => {
  const raw = {
    defaultId: "gone",
    templates: [
      { id: "1", name: "Good", fields: ["lorry", "not_a_field", "s_with"], layout: "lists", keepsView: true, filters: { pay: "nonsense", vendor: "v1", returns: false }, showBy: "year", period: { preset: "yesterday" } },
      { id: "2", name: "good", fields: ["lorry"] },
      { id: "3", name: "No fields", fields: ["junk"] },
      { id: "4", name: "Dates", fields: ["p_with"], keepsView: true, period: { from: "2026-11-01", to: "2026-10-01" } },
      { id: "5", name: "Fixed", fields: ["p_with"], keepsView: true, period: { from: "2026-11-01", to: "2026-11-30" } },
      "junk", null,
    ],
  };
  const store = readSideTemplates(raw);
  assert.deepEqual(store.templates.map((t) => t.name), ["Good", "Dates", "Fixed"]);
  const good = store.templates[0]!;
  assert.deepEqual(good.fields, ["lorry", "s_with"]);
  assert.deepEqual([good.layout, good.filters.pay, good.filters.vendor, good.filters.returns, good.showBy, good.period], ["lists", "", "v1", false, "", { preset: "yesterday" }]);
  assert.equal(store.templates[1]!.period, null, "from after to is dropped");
  assert.deepEqual(store.templates[2]!.period, { from: "2026-11-01", to: "2026-11-30" });
  assert.equal(templateSummary(store.templates[2]!), "1 field · one line per stock · 01/11/2026 to 30/11/2026");
  assert.equal(store.defaultId, "");
  assert.deepEqual(readSideTemplates(null), { templates: [], defaultId: "" });
  assert.deepEqual(readSideTemplates([1, 2]), { templates: [], defaultId: "" });
  const many = readSideTemplates({ templates: Array.from({ length: 40 }, (_, i) => ({ id: `t${i}`, name: `T ${i}`, fields: ["lorry"] })) });
  assert.equal(many.templates.length, MAX_SIDE_TEMPLATES);
  assert.equal(templateNameProblem(many, "One more"), "At most 30 templates; delete one first");
});

test("the period a template keeps: a quick pick stays relative; else the kind of period; else the dates", () => {
  assert.deepEqual(periodOfScreen("day", "today", { from: "2026-12-14", to: "2026-12-14" }), { preset: "today" });
  assert.deepEqual(periodOfScreen("month", "", { from: "2026-10-01", to: "2026-10-31" }), { mode: "month" });
  assert.deepEqual(periodOfScreen("custom", "", { from: "2026-11-03", to: "2026-11-09" }), { from: "2026-11-03", to: "2026-11-09" });
  assert.equal(periodOfScreen("custom", "", { from: "", to: "" }), null);
});
