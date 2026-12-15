import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { STATIC_DATA_MODE } from "@/lib/demo-mode";
import { stockStateFromRow, type StockStateKey, type StockStateSet } from "@/lib/order-stock-state";

/*
 * The stock state head office set for orders (Admin › Orders › Stock, client 15 Dec 2026): read from
 * public.order_stock_states (whoever can read an order can read its state), changed only through
 * admin_set_order_stock_state. A change anywhere on the page sends the "gb-order-stock-states" event so every list and
 * chip reads again. The static demo keeps them in the browser (localStorage "gb-demo-order-stock").
 */

export const ORDER_STOCK_EVENT = "gb-order-stock-states";
const DEMO_KEY = "gb-demo-order-stock";
const DEMO_LOG = "gb-demo-order-stock-log";

type StateRow = { order_id: string; state: string; expected_on: string | null; note: string; set_by_name: string; set_at: string };
export type StockLogRow = { order_id: string; state: string; expected_on: string | null; note: string; set_by_name: string; set_at: string };

const readJson = <T,>(key: string, empty: T): T => {
  try { return (JSON.parse(localStorage.getItem(key) ?? "null") as T) ?? empty; } catch { return empty; }
};
const toMap = (rows: StateRow[]) =>
  new Map(rows.flatMap((row) => { const set = stockStateFromRow(row); return set ? [[row.order_id, set] as const] : []; }));

/** Head office's states, by order id. orderIds: only these orders (a customer's page); left out: every order (admin). */
export function useOrderStockStates(orderIds?: string[], reloadKey = "") {
  const [byOrder, setByOrder] = useState<Map<string, StockStateSet>>(new Map());
  const [tick, setTick] = useState(0);
  const key = orderIds ? [...new Set(orderIds.filter(Boolean))].sort().join(",") : "*";
  useEffect(() => {
    const again = () => setTick((n) => n + 1);
    window.addEventListener(ORDER_STOCK_EVENT, again);
    return () => window.removeEventListener(ORDER_STOCK_EVENT, again);
  }, []);
  useEffect(() => {
    if (!key) { setByOrder(new Map()); return; }
    const wanted = key === "*" ? null : new Set(key.split(","));
    if (STATIC_DATA_MODE) {
      const rows = Object.values(readJson<Record<string, StateRow>>(DEMO_KEY, {}));
      setByOrder(toMap(wanted ? rows.filter((row) => wanted.has(row.order_id)) : rows));
      return;
    }
    let live = true;
    void (async () => {
      const columns = "order_id,state,expected_on,note,set_by_name,set_at";
      const { data, error } = wanted
        ? await supabase.from("order_stock_states").select(columns).in("order_id", [...wanted])
        : await supabase.from("order_stock_states").select(columns);
      // Before the stock-state release the table is not there: every order is Auto.
      if (live) setByOrder(error ? new Map() : toMap((data ?? []) as StateRow[]));
    })();
    return () => { live = false; };
  }, [key, tick, reloadKey]);
  return byOrder;
}

/** Sets (or, with "auto", clears) the stock state of these orders. actor: the name kept in the demo's history. */
export async function saveOrderStockState(orderIds: string[], state: StockStateKey | "auto", options: { expectedOn?: string | null; note?: string; actor?: string } = {}) {
  const ids = [...new Set(orderIds.filter(Boolean))];
  const expectedOn = state === "preorder" || state === "delayed" ? (options.expectedOn || null) : null;
  const note = (options.note ?? "").trim().slice(0, 300);
  if (!ids.length) return { ok: true as const, count: 0 };
  if (STATIC_DATA_MODE) {
    const rows = readJson<Record<string, StateRow>>(DEMO_KEY, {});
    const log = readJson<StockLogRow[]>(DEMO_LOG, []);
    const at = new Date().toISOString();
    for (const id of ids) {
      if (state === "auto") delete rows[id];
      else rows[id] = { order_id: id, state, expected_on: expectedOn, note, set_by_name: options.actor || "Head office", set_at: at };
      log.unshift({ order_id: id, state, expected_on: expectedOn, note, set_by_name: options.actor || "Head office", set_at: at });
    }
    localStorage.setItem(DEMO_KEY, JSON.stringify(rows));
    localStorage.setItem(DEMO_LOG, JSON.stringify(log.slice(0, 500)));
    window.dispatchEvent(new Event(ORDER_STOCK_EVENT));
    return { ok: true as const, count: ids.length };
  }
  const { data, error } = await supabase.rpc("admin_set_order_stock_state", { _order_ids: ids, _state: state, _expected_on: expectedOn, _note: note });
  if (error) return { ok: false as const, error: error.message };
  window.dispatchEvent(new Event(ORDER_STOCK_EVENT));
  return { ok: true as const, count: Number(data) || 0 };
}

/** Admin: the order's stock-state history, newest first. */
export function useOrderStockLog(orderId: string | undefined) {
  const [rows, setRows] = useState<StockLogRow[]>([]);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const again = () => setTick((n) => n + 1);
    window.addEventListener(ORDER_STOCK_EVENT, again);
    return () => window.removeEventListener(ORDER_STOCK_EVENT, again);
  }, []);
  useEffect(() => {
    if (!orderId) { setRows([]); return; }
    if (STATIC_DATA_MODE) { setRows(readJson<StockLogRow[]>(DEMO_LOG, []).filter((row) => row.order_id === orderId).slice(0, 20)); return; }
    let live = true;
    void supabase.from("order_stock_state_log").select("order_id,state,expected_on,note,set_by_name,set_at").eq("order_id", orderId)
      .order("set_at", { ascending: false }).limit(20)
      .then(({ data, error }) => { if (live) setRows(error ? [] : (data ?? []) as StockLogRow[]); });
    return () => { live = false; };
  }, [orderId, tick]);
  return rows;
}
