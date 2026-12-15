// The stock state of an order: Admin › Orders › Stock column (client, 15 Dec 2026, with the Orders list showing
// "Pre-order · arriving by 16 Dec": "this need like --> available stock and add one more column for every corresponding
// order state -- maintenance control for admin like ready, like this some accurate states need accurately").
//
// Auto (no state set): worked out from the purchase lots the order's lines hold, as the Pre-order tag was: a line that
// holds units of a lot whose bill is not in Zoho yet waits for goods ("Pre-order · arriving by 16 Dec", or late once
// that day has passed), else the order is on available stock. Head office can set a state instead (public.order_stock_states
// through admin_set_order_stock_state), for one order or for every order ticked. A state changes no stock anywhere.
// No app imports: the tests run every case without a browser.
import { dayLabel } from "./preorder.ts";

export const STOCK_STATE_KEYS = ["available", "arrived", "preorder", "delayed", "on_hold", "short"] as const;
export type StockStateKey = (typeof STOCK_STATE_KEYS)[number];
/** What head office set (a row of public.order_stock_states). */
export type StockStateSet = { state: StockStateKey; expectedOn: string | null; note: string; setByName: string; setAt: string };
export type StockTone = "green" | "amber" | "red" | "slate";

export const STOCK_STATE_TEXT: Record<StockStateKey, { name: string; hint: string; tone: StockTone }> = {
  available: { name: "Available stock", hint: "In the godown, ready to hand over", tone: "green" },
  arrived: { name: "Arrived · bill pending", hint: "The goods reached the godown; the purchase bill is not in Zoho yet", tone: "green" },
  preorder: { name: "Pre-order", hint: "On the way to the godown", tone: "amber" },
  delayed: { name: "Arrival delayed", hint: "The goods are late", tone: "red" },
  on_hold: { name: "On hold", hint: "Kept aside: not to be handed over yet", tone: "slate" },
  short: { name: "Stock short", hint: "Not enough stock for this order", tone: "red" },
};

export const isStockStateKey = (value: unknown): value is StockStateKey => typeof value === "string" && (STOCK_STATE_KEYS as readonly string[]).includes(value);

/** A row of public.order_stock_states as the app keeps it; a row with an unknown state is left out (Auto). */
export function stockStateFromRow(row: { state?: unknown; expected_on?: unknown; note?: unknown; set_by_name?: unknown; set_at?: unknown } | null | undefined): StockStateSet | null {
  if (!row || !isStockStateKey(row.state)) return null;
  const date = typeof row.expected_on === "string" && /^\d{4}-\d{2}-\d{2}/.test(row.expected_on) ? row.expected_on.slice(0, 10) : null;
  return {
    state: row.state, expectedOn: row.state === "preorder" || row.state === "delayed" ? date : null,
    note: typeof row.note === "string" ? row.note : "", setByName: typeof row.set_by_name === "string" ? row.set_by_name : "",
    setAt: typeof row.set_at === "string" ? row.set_at : "",
  };
}

/** The Stock column's chip for one order. key "none": nothing to keep (cancelled, expired, handed over). */
export type OrderStock = {
  key: StockStateKey | "none"; label: string; tone: StockTone;
  /** Set by head office (not Auto). */
  manual: boolean;
  /** Counts as waiting for goods (the "Waiting for goods" filter, the customer's and partner's waiting notes). */
  waiting: boolean;
  /** The arrival day shown, when there is one. */
  by: string | null;
};

const CLOSED = new Set(["Cancelled", "Payment Expired"]);

/**
 * The order's stock state. waitingBy: undefined = no line waits for goods (Auto); a date (or "") = the latest expected day
 * of the lots its lines wait for. A state set by head office wins over Auto.
 */
export function orderStock(input: { set: StockStateSet | null | undefined; waitingBy: string | undefined; status: string; todayIst: string }): OrderStock {
  const { set, waitingBy, status, todayIst } = input;
  const day = (iso: string | null | undefined) => dayLabel(iso, { todayIst });
  if (set) {
    const text = STOCK_STATE_TEXT[set.state];
    const by = set.state === "preorder" || set.state === "delayed" ? (set.expectedOn || waitingBy || null) : null;
    const label = set.state === "preorder" ? (by ? `Pre-order · arriving by ${day(by)}` : text.name)
      : set.state === "delayed" ? (by ? `Arrival delayed · was due ${day(by)}` : text.name)
      : text.name;
    return { key: set.state, label, tone: text.tone, manual: true, waiting: set.state === "preorder" || set.state === "delayed", by };
  }
  if (CLOSED.has(status)) return { key: "none", label: "—", tone: "slate", manual: false, waiting: false, by: null };
  if (waitingBy !== undefined) {
    const by = waitingBy || null;
    if (by && by < todayIst) return { key: "delayed", label: `Pre-order · late (due ${day(by)})`, tone: "red", manual: false, waiting: true, by };
    return { key: "preorder", label: by ? `Pre-order · arriving by ${day(by)}` : "Pre-order", tone: "amber", manual: false, waiting: true, by };
  }
  if (status === "Delivered") return { key: "none", label: "Handed over", tone: "slate", manual: false, waiting: false, by: null };
  return { key: "available", label: "Available stock", tone: "green", manual: false, waiting: false, by: null };
}

/** The chip's hover text: what the state means and who set it, or how Auto worked it out. */
export function stockTitle(stock: OrderStock, set: StockStateSet | null | undefined, when: (iso: string) => string = (iso) => iso) {
  if (set && stock.manual) {
    const parts = [`${STOCK_STATE_TEXT[set.state].hint}.`, `Set by ${set.setByName || "head office"}${set.setAt ? ` on ${when(set.setAt)}` : ""}.`];
    if (set.note) parts.push(`Note: ${set.note}`);
    return parts.join(" ");
  }
  if (stock.key === "none") return "Nothing to keep for this order.";
  return stock.waiting
    ? "Auto: a line holds units of a purchase whose bill is not in Zoho yet. Head office can set the state."
    : "Auto: every line is on stock in the godown. Head office can set the state.";
}

/** The Stock filter on Admin › Orders. */
export const STOCK_FILTERS = [
  { value: "all", label: "All stock states" },
  { value: "available", label: "Available stock" },
  { value: "waiting", label: "Pre-order (waiting for goods)" },
  { value: "delayed", label: "Late or delayed" },
  { value: "arrived", label: "Arrived · bill pending" },
  { value: "on_hold", label: "On hold" },
  { value: "short", label: "Stock short" },
  { value: "manual", label: "Set by head office" },
] as const;
export type StockFilter = (typeof STOCK_FILTERS)[number]["value"];

export function matchesStockFilter(stock: OrderStock, filter: string) {
  switch (filter) {
    case "all": return true;
    case "waiting": return stock.waiting;
    case "manual": return stock.manual;
    default: return stock.key === filter;
  }
}

/**
 * What a customer (or partner) sees about the goods. Head office's available / arrived means the goods are here, so no
 * waiting note; pre-order / delayed uses head office's date; on hold and stock short are kept inside head office (the
 * customer sees what Auto would show).
 */
export function customerWaiting(input: { set: StockStateSet | null | undefined; waiting: number; by: string }) {
  const { set } = input;
  if (set?.state === "available" || set?.state === "arrived") return { waiting: 0, by: "", ready: true };
  if (set?.state === "preorder" || set?.state === "delayed") return { waiting: Math.max(1, input.waiting), by: set.expectedOn || input.by, ready: false };
  return { waiting: input.waiting, by: input.by, ready: false };
}
