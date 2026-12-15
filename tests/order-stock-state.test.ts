// Stock column on Admin › Orders (client, 15 Dec 2026, with the Orders list: "Pre-order · arriving by 16 Dec ---- this
// need like --> available stock and add one more column for every corresponding order state -- maintenance control for
// admin like ready, like this some accurate states need accurately").
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  STOCK_FILTERS, STOCK_STATE_KEYS, STOCK_STATE_TEXT, customerWaiting, matchesStockFilter, orderStock, stockStateFromRow, stockTitle,
  type StockStateSet,
} from "../src/lib/order-stock-state.ts";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const TODAY = "2026-12-15";
const set = (state: StockStateSet["state"], extra: Partial<StockStateSet> = {}): StockStateSet =>
  ({ state, expectedOn: null, note: "", setByName: "Indra Kumar", setAt: "2026-12-15T07:00:00Z", ...extra });

test("auto: a line waiting on a lot is a pre-order by its date, late once the date has passed, else available stock", () => {
  // The client's screenshot: sugar orders on lots expected 16 Dec.
  assert.deepEqual(orderStock({ set: null, waitingBy: "2026-12-16", status: "Accepted", todayIst: TODAY }),
    { key: "preorder", label: "Pre-order · arriving by 16 Dec", tone: "amber", manual: false, waiting: true, by: "2026-12-16" });
  assert.equal(orderStock({ set: null, waitingBy: "2026-12-15", status: "Accepted", todayIst: TODAY }).key, "preorder", "due today is not late yet");
  const late = orderStock({ set: null, waitingBy: "2026-12-14", status: "Accepted", todayIst: TODAY });
  assert.deepEqual([late.key, late.label, late.tone, late.waiting], ["delayed", "Pre-order · late (due 14 Dec)", "red", true]);
  assert.equal(orderStock({ set: null, waitingBy: "", status: "Placed", todayIst: TODAY }).label, "Pre-order", "a lot with no date");
  const ready = orderStock({ set: null, waitingBy: undefined, status: "Accepted", todayIst: TODAY });
  assert.deepEqual([ready.key, ready.label, ready.tone, ready.waiting, ready.manual], ["available", "Available stock", "green", false, false]);
  assert.deepEqual([orderStock({ set: null, waitingBy: undefined, status: "Delivered", todayIst: TODAY }).label,
    orderStock({ set: null, waitingBy: "2026-12-16", status: "Cancelled", todayIst: TODAY }).label,
    orderStock({ set: null, waitingBy: undefined, status: "Payment Expired", todayIst: TODAY }).key], ["Handed over", "—", "none"]);
});

test("head office's state wins over Auto, on every order (even a closed one), with its own date or the lot's", () => {
  const available = orderStock({ set: set("available"), waitingBy: "2026-12-16", status: "Accepted", todayIst: TODAY });
  assert.deepEqual([available.key, available.label, available.tone, available.manual, available.waiting], ["available", "Available stock", "green", true, false]);
  assert.equal(orderStock({ set: set("arrived"), waitingBy: "2026-12-16", status: "Accepted", todayIst: TODAY }).label, "Arrived · bill pending");
  assert.equal(orderStock({ set: set("preorder", { expectedOn: "2026-12-18" }), waitingBy: "2026-12-16", status: "Accepted", todayIst: TODAY }).label,
    "Pre-order · arriving by 18 Dec", "head office's date first");
  assert.equal(orderStock({ set: set("preorder"), waitingBy: "2026-12-16", status: "Accepted", todayIst: TODAY }).label, "Pre-order · arriving by 16 Dec");
  assert.equal(orderStock({ set: set("preorder"), waitingBy: undefined, status: "Accepted", todayIst: TODAY }).label, "Pre-order");
  const delayed = orderStock({ set: set("delayed", { expectedOn: "2026-12-14" }), waitingBy: undefined, status: "Accepted", todayIst: TODAY });
  assert.deepEqual([delayed.label, delayed.tone, delayed.waiting], ["Arrival delayed · was due 14 Dec", "red", true]);
  assert.deepEqual([orderStock({ set: set("on_hold"), waitingBy: undefined, status: "Accepted", todayIst: TODAY }).label,
    orderStock({ set: set("short"), waitingBy: undefined, status: "Delivered", todayIst: TODAY }).label], ["On hold", "Stock short"]);
  assert.deepEqual(STOCK_STATE_KEYS, ["available", "arrived", "preorder", "delayed", "on_hold", "short"]);
  for (const key of STOCK_STATE_KEYS) assert.ok(STOCK_STATE_TEXT[key].name && STOCK_STATE_TEXT[key].hint);
});

test("the chip says who set it and when, or how Auto worked it out", () => {
  const s = set("available", { note: "Lorry unloaded at CLK" });
  const stock = orderStock({ set: s, waitingBy: "2026-12-16", status: "Accepted", todayIst: TODAY });
  assert.equal(stockTitle(stock, s, () => "15/12/2026, 12:30 pm"),
    "In the godown, ready to hand over. Set by Indra Kumar on 15/12/2026, 12:30 pm. Note: Lorry unloaded at CLK");
  assert.match(stockTitle(orderStock({ set: null, waitingBy: "2026-12-16", status: "Accepted", todayIst: TODAY }), null), /^Auto: a line holds units of a purchase whose bill is not in Zoho yet/);
  assert.match(stockTitle(orderStock({ set: null, waitingBy: undefined, status: "Accepted", todayIst: TODAY }), null), /^Auto: every line is on stock/);
});

test("the Stock filter: each state, waiting (pre-order and delayed), and set by head office", () => {
  const o = (s: StockStateSet | null, waitingBy?: string) => orderStock({ set: s, waitingBy, status: "Accepted", todayIst: TODAY });
  const list = { auto: o(null), pre: o(null, "2026-12-16"), late: o(null, "2026-12-10"), arrived: o(set("arrived")), hold: o(set("on_hold")), short: o(set("short")), avail: o(set("available"), "2026-12-16") };
  const pick = (filter: string) => Object.entries(list).filter(([, stock]) => matchesStockFilter(stock, filter)).map(([name]) => name);
  assert.deepEqual(pick("all"), Object.keys(list));
  assert.deepEqual(pick("available"), ["auto", "avail"]);
  assert.deepEqual(pick("waiting"), ["pre", "late"]);
  assert.deepEqual(pick("delayed"), ["late"]);
  assert.deepEqual(pick("arrived"), ["arrived"]);
  assert.deepEqual(pick("on_hold"), ["hold"]);
  assert.deepEqual(pick("short"), ["short"]);
  assert.deepEqual(pick("manual"), ["arrived", "hold", "short", "avail"]);
  assert.deepEqual(STOCK_FILTERS.map((f) => f.value), ["all", "available", "waiting", "delayed", "arrived", "on_hold", "short", "manual"]);
});

test("what the customer sees: available / arrived = goods here (no waiting); pre-order / delayed = head office's date; hold and short stay inside", () => {
  assert.deepEqual(customerWaiting({ set: set("available"), waiting: 50, by: "2026-12-16" }), { waiting: 0, by: "", ready: true });
  assert.deepEqual(customerWaiting({ set: set("arrived"), waiting: 50, by: "2026-12-16" }), { waiting: 0, by: "", ready: true });
  assert.deepEqual(customerWaiting({ set: set("preorder", { expectedOn: "2026-12-18" }), waiting: 0, by: "" }), { waiting: 1, by: "2026-12-18", ready: false });
  assert.deepEqual(customerWaiting({ set: set("delayed"), waiting: 50, by: "2026-12-16" }), { waiting: 50, by: "2026-12-16", ready: false });
  assert.deepEqual(customerWaiting({ set: set("on_hold"), waiting: 0, by: "" }), { waiting: 0, by: "", ready: false });
  assert.deepEqual(customerWaiting({ set: null, waiting: 50, by: "2026-12-16" }), { waiting: 50, by: "2026-12-16", ready: false });
});

test("a database row: unknown states are Auto; a date is kept only for pre-order and delayed", () => {
  assert.equal(stockStateFromRow(null), null);
  assert.equal(stockStateFromRow({ state: "auto" }), null);
  assert.equal(stockStateFromRow({ state: "ready" }), null);
  assert.deepEqual(stockStateFromRow({ state: "preorder", expected_on: "2026-12-18", note: "x", set_by_name: "Indra Kumar", set_at: "2026-12-15T07:00:00Z" }),
    { state: "preorder", expectedOn: "2026-12-18", note: "x", setByName: "Indra Kumar", setAt: "2026-12-15T07:00:00Z" });
  assert.equal(stockStateFromRow({ state: "available", expected_on: "2026-12-18" })?.expectedOn, null);
});

test("migration: own table (no orders trigger runs), admin-only setter with history, readable with the order, partners follow it", () => {
  const sql = read("supabase/migrations/20261215130000_order_stock_states.sql");
  assert.match(sql, /^BEGIN;[\s\S]*COMMIT;\s*$/m);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.order_stock_states \(\s*order_id uuid PRIMARY KEY REFERENCES public\.orders\(id\) ON DELETE CASCADE/);
  assert.match(sql, /CHECK \(state IN \('available', 'arrived', 'preorder', 'delayed', 'on_hold', 'short'\)\)/);
  assert.doesNotMatch(sql, /UPDATE public\.orders|ALTER TABLE public\.orders/, "the orders row is never changed");
  assert.match(sql, /USING \(EXISTS \(SELECT 1 FROM public\.orders o WHERE o\.id = order_stock_states\.order_id\)\)/);
  assert.match(sql, /REVOKE ALL ON public\.order_stock_states FROM PUBLIC, anon, authenticated;\nGRANT SELECT ON public\.order_stock_states TO authenticated;/);
  assert.doesNotMatch(sql, /GRANT (INSERT|UPDATE|DELETE|ALL)/, "writes only through the function");
  const fn = sql.slice(sql.indexOf("CREATE OR REPLACE FUNCTION public.admin_set_order_stock_state"));
  assert.match(fn, /SECURITY DEFINER SET search_path TO 'public'/);
  assert.match(fn, /IF auth\.uid\(\) IS NULL OR NOT public\.has_role\(auth\.uid\(\), 'admin'\) THEN/);
  assert.match(fn, /cardinality\(_order_ids\) > 500/);
  assert.match(fn, /IF _state = 'auto' THEN\s*DELETE FROM public\.order_stock_states/);
  assert.match(fn, /INSERT INTO public\.order_stock_state_log/);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.admin_set_order_stock_state\(uuid\[\], text, date, text\) FROM PUBLIC, anon;/);
  assert.match(sql, /CREATE POLICY order_stock_state_log_admin_read[\s\S]*?USING \(public\.has_role\(auth\.uid\(\), 'admin'\)\)/);
  const partner = sql.slice(sql.indexOf("CREATE OR REPLACE FUNCTION public.partner_orders_waiting_goods"));
  assert.match(partner, /RETURNS TABLE\(order_no text, waiting numeric, expected_date date\)/, "same columns as before");
  assert.match(partner, /AND \(s\.state IS NULL OR s\.state NOT IN \('available', 'arrived'\)\)/);
  assert.match(partner, /OR s\.state IN \('preorder', 'delayed'\)/);
});

test("the Orders page: a Stock column with a picker on each order, a Stock filter, set for the listed orders after a yes", () => {
  const page = read("src/routes/admin.orders.tsx");
  assert.match(page, /"Order Status",\n\s*"Stock",\n\s*"Total",/);
  assert.match(page, /<StockChip stock=\{stockOf\(o\)\}/);
  assert.match(page, /<StockStateSelect orderKey=\{stockKeyOf\(o\)\}/);
  assert.match(page, /STOCK_FILTERS\.map/);
  assert.match(page, /status === WAITING_FOR_GOODS \? stock\.waiting/);
  assert.doesNotMatch(page, /preorderText\.badge/, "the old tag under the order no. moved into the Stock column");
  assert.match(page, /"Stock",\n\s*"Stock set by",/, "the download has the stock state too");
  const parts = read("src/components/orders/OrderStock.tsx");
  assert.match(parts, /data-stock-bulk-confirm/);
  assert.match(parts, /Set \$\{count\} order/);
});
