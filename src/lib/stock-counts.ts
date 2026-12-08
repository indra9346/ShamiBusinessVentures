/*
 * Godown stock counts by godown staff (the staff app at /staff). Rules shared by the server function
 * (submitStockCount), the staff, admin and partner pages, and the tests. Kept free of app imports so
 * the node tests can load it.
 *
 *   * The employee counts the bags on the godown floor and enters that number.
 *   * Zoho is the stock master: Zoho's PHYSICAL stock at the godown's location (stock based on
 *     shipments and receives) is brought to the count with one inventory adjustment. An adjustment
 *     moves Zoho's accounting stock by the same amount, so both stay right.
 *   * The website then takes the godown stock the regular Zoho sync would give it: Zoho's stock at
 *     the location less website orders Zoho does not hold yet (godownStockFromZohoItem).
 *   * A count that differs from Zoho's physical stock by more than 20% is flagged for head office.
 */

export type StockCountReason = "daily_count" | "received" | "damaged" | "correction";

export const STOCK_COUNT_REASONS: { value: StockCountReason; label: string }[] = [
  { value: "daily_count", label: "Daily stock count" },
  { value: "received", label: "Stock received" },
  { value: "damaged", label: "Damaged / spoiled" },
  { value: "correction", label: "Correction" },
];

export const stockCountReasonLabel = (reason: string) =>
  STOCK_COUNT_REASONS.find((option) => option.value === reason)?.label ?? reason;

/** A count differing from Zoho's physical stock by more than this share is flagged. */
export const BIG_CHANGE_SHARE = 0.2;
export const MAX_COUNT = 1_000_000;

const finite = (value: unknown) => {
  const number = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
  return Number.isFinite(number) ? number : null;
};
const round = (value: number, places = 3) => Math.round(value * 10 ** places) / 10 ** places;

/**
 * Zoho's stock for one item at one location (from GET items/{id}): physical = based on shipments
 * and receives (what is on the floor), accounting = based on invoices and bills (what the website
 * sync reads). Null when the item has no record at that location.
 */
export function zohoLocationStock(item: Record<string, unknown>, zohoLocationId: string) {
  const locations = Array.isArray(item["locations"]) ? (item["locations"] as Record<string, unknown>[]) : [];
  const location = locations.find((entry) => String(entry["location_id"] ?? "") === zohoLocationId);
  if (!location) return null;
  const onHand = finite(location["location_stock_on_hand"]);
  const physical = finite(location["location_actual_available_stock"]) ?? onHand;
  const accounting = finite(location["location_available_stock"]) ?? onHand;
  if (physical === null || accounting === null) return null;
  return { physical, accounting };
}

/**
 * What a count does: the Zoho adjustment and the website's godown stock afterwards (Zoho accounting
 * after the adjustment, less website orders Zoho does not hold yet; never below 0, to the paisa like
 * godownStockFromZohoItem).
 *
 * Changed 8 Dec 2026 (owner: Challakere counted 53 bags of Sugar S1, the website showed 0): Zoho's
 * physical stock keeps a sold order's bags until its hand-over (the shipment takes them off). Bags
 * sold but not counted (set aside for the customer, or already taken) stay in Zoho's number, so
 * Zoho is set to count + soldNotCounted and the hand-over takes them off once. Before, the count
 * took them off and the hand-over took them off again.
 */
export function planStockCount({ counted, physical, accounting, pendingOrders, soldNotCounted = 0 }: {
  counted: number; physical: number; accounting: number; pendingOrders: number; soldNotCounted?: number;
}) {
  const zohoAfter = round(counted + Math.max(0, soldNotCounted));
  const delta = round(zohoAfter - physical);
  const siteAfter = Math.max(0, Math.round((accounting + delta - Math.max(0, pendingOrders)) * 100) / 100);
  return { delta, siteAfter, zohoAfter };
}

/** More than 20% away from Zoho's physical stock (any count when Zoho had none). */
export function isBigChange(before: number, counted: number) {
  if (before <= 0) return counted > 0;
  return Math.abs(counted - before) / before > BIG_CHANGE_SHARE;
}

/**
 * A website order whose bags Zoho still has on the godown floor: sold (or waiting for payment) but
 * not yet handed over, so Zoho has not shipped them. `bags` is what Zoho has not shipped yet.
 */
export type SoldWaitingOrder = {
  orderId: string; orderNo: string; customer: string; bags: number; paid: boolean; placedAt: string; handedOverAt: string | null;
};

/**
 * How many bags of an order Zoho still has on the floor. No sales order in Zoho (or a draft): all
 * of them. Otherwise Zoho's lines for the item, less what Zoho shipped or cancelled; a void sales
 * order holds none. Zoho's quantities win over the website's (the office may have edited the order).
 */
export function unshippedBags(orderedBags: number, salesOrder: Record<string, unknown> | null, zohoItemId: string) {
  const ordered = Math.max(0, finite(orderedBags) ?? 0);
  if (!salesOrder) return round(ordered);
  const status = String(salesOrder["status"] ?? salesOrder["order_status"] ?? "").toLowerCase();
  if (status === "void") return 0;
  const lines = (Array.isArray(salesOrder["line_items"]) ? (salesOrder["line_items"] as Record<string, unknown>[]) : [])
    .filter((line) => String(line["item_id"] ?? "") === zohoItemId);
  if (lines.length === 0) return round(ordered);
  const open = lines.reduce((sum, line) => sum + Math.max(0,
    (finite(line["quantity"]) ?? 0) - (finite(line["quantity_shipped"]) ?? 0) - (finite(line["quantity_cancelled"]) ?? 0)), 0);
  return round(Math.max(0, open));
}

/**
 * The counter's answers for the waiting orders: every order must be answered (an order that appeared
 * or changed since the list was shown is not), and the sold bags left out of the count.
 */
export function soldNotCountedOf(waiting: readonly SoldWaitingOrder[], answers: readonly { orderId: string; counted: boolean }[]) {
  const answer = new Map(answers.map((entry) => [entry.orderId, entry.counted]));
  const unanswered = waiting.filter((order) => !answer.has(order.orderId));
  const notCounted = round(waiting.reduce((sum, order) => sum + (answer.get(order.orderId) === false ? order.bags : 0), 0));
  const waitingBags = round(waiting.reduce((sum, order) => sum + order.bags, 0));
  return { unanswered, notCounted, counted: round(waitingBags - notCounted), waitingBags };
}

/**
 * What the count form shows before saving: Zoho's number until the pickups (count + sold bags not
 * counted) and what the website can sell (count − sold bags that were counted). The server decides.
 */
export function previewStockCount(counted: number, waiting: readonly SoldWaitingOrder[], answers: readonly { orderId: string; counted: boolean }[]) {
  const sold = soldNotCountedOf(waiting, answers);
  return { zohoHolds: round(counted + sold.notCounted), canSell: Math.max(0, round(counted - sold.counted)), ...sold };
}

/** Midnight today in India, as an ISO time (to read today's counts). */
export function indiaDayStartIso(now = Date.now()) {
  const ist = new Date(now + 330 * 60_000);
  return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()) - 330 * 60_000).toISOString();
}

/** The last count of each item today at the godown (counts newest first), and how many items are done. */
export function dailyCountStatus<T extends { product_id: string; created_at: string }>(itemIds: readonly string[], todaysCounts: readonly T[]) {
  const latest = new Map<string, T>();
  for (const count of todaysCounts) {
    const seen = latest.get(count.product_id);
    if (!seen || seen.created_at < count.created_at) latest.set(count.product_id, count);
  }
  const done = itemIds.filter((id) => latest.has(id)).length;
  return { latest, done, total: itemIds.length, left: itemIds.length - done };
}

/** Why a counted quantity can't be saved, or null. Whole packs (bags, tins, cartons) only. */
export function stockCountProblem(counted: number) {
  if (!Number.isFinite(counted)) return "Enter the counted quantity";
  if (!Number.isInteger(counted)) return "Enter whole bags / packs";
  if (counted < 0) return "The count can't be negative";
  if (counted > MAX_COUNT) return "That count is too large";
  return null;
}

/** The Zoho adjustment's description, so Zoho shows who counted what and why. */
export function stockCountDescription({ godown, employee, counted, physical, reason, note, soldNotCounted = 0 }: {
  godown: string; employee: string; counted: number; physical: number; reason: string; note: string; soldNotCounted?: number;
}) {
  const sold = soldNotCounted > 0 ? ` + ${soldNotCounted} sold bags waiting for pickup, not counted` : "";
  const text = `${stockCountReasonLabel(reason)} at ${godown} by ${employee} (Grain Bazar staff app): counted ${counted}${sold}, Zoho had ${physical}`;
  return (note.trim() ? `${text}. ${note.trim()}` : text).slice(0, 500);
}
