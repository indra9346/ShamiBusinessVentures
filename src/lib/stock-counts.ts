/*
 * Godown stock counts by godown staff (the staff app at /staff) and channel partners (partner app, Count stock). Rules
 * shared by the server function (submitStockCount), the staff, admin and partner pages, and the tests. Kept free of app
 * imports so the node tests can load it.
 *
 * Changed 9 Dec 2026 (owner: "when channel partner updates stock counts it is getting updated as inventory adjustment;
 * it is not for inventory changes, it is to match godown stock and tally stock, and give an option to mark checked in
 * the admin panel"). A count changes nothing in Zoho, on the website or in the batches:
 *   * The counter counts the bags on the godown floor and enters the number.
 *   * The server keeps it with Zoho's PHYSICAL stock at the godown's location at that moment (stock based on shipments
 *     and receives), and the sold bags waiting for pickup the counter left out (Zoho still has them on the floor).
 *   * Head office matches the two in Admin > Stock Counts and marks each count checked.
 *   * A count more than 20% away from Zoho's physical stock is flagged.
 * Before 9 Dec a count set Zoho to the count with an inventory adjustment, and the website and batches followed; those
 * counts stay in the list marked as the old way (kind "adjustment").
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

/** More than 20% away from Zoho's physical stock (any count when Zoho had none). */
export function isBigChange(before: number, counted: number) {
  if (before <= 0) return counted > 0;
  return Math.abs(counted - before) / before > BIG_CHANGE_SHARE;
}

/**
 * A count against Zoho: what the counter found on the floor (the bags counted + the sold bags waiting for pickup they
 * left out, which Zoho still has until the hand-over) and the difference from Zoho's physical stock (below 0: fewer on
 * the floor than Zoho has; above 0: more). Flagged when more than 20% away.
 */
export function checkStockCount({ counted, physical, soldNotCounted = 0 }: { counted: number; physical: number; soldNotCounted?: number }) {
  const found = round(counted + Math.max(0, soldNotCounted));
  const difference = round(found - physical);
  return { found, difference, flagged: isBigChange(physical, found) };
}

/** The difference of a saved count, old or new: counted + sold bags not counted − Zoho's physical stock at the count. */
export function stockCountDifference(row: { counted: unknown; sold_not_counted?: unknown; zoho_physical_before: unknown }) {
  return round((finite(row.counted) ?? 0) + Math.max(0, finite(row.sold_not_counted) ?? 0) - (finite(row.zoho_physical_before) ?? 0));
}

/** How a difference reads: "Matches Zoho", "Short by 2", "3 more than Zoho". */
export function stockDifferenceText(difference: number) {
  const units = Math.abs(round(difference));
  return units === 0 ? "Matches Zoho" : difference < 0 ? `Short by ${units}` : `${units} more than Zoho`;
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

// ---------------------------------------------------------------- ticks, like WhatsApp (14 Dec 2026)

/**
 * Client, 14 Dec 2026: when a partner updates a count, head office comes to know, sees it and marks it, "after marked by
 * admin it should become double tick like in WhatsApp … as viewed". ✓ sent (saved, head office has not opened it yet),
 * ✓✓ seen (head office had it on screen), blue ✓✓ checked (head office matched it with Zoho and marked it).
 */
export type CountTick = "sent" | "seen" | "checked";
export function countTick(row: { seen_at?: string | null; checked_at?: string | null }): CountTick {
  return row.checked_at ? "checked" : row.seen_at ? "seen" : "sent";
}
export const COUNT_TICK_TEXT: Record<CountTick, string> = {
  sent: "Sent · not seen by head office yet",
  seen: "Seen by head office",
  checked: "Checked by head office",
};

export type CountBatch = { code: string; productId: string; branchId: string; createdAt: string; depletedAt: string | null };

/** The stock no. (batches) holding this product at this godown when the count was saved: made by then and not yet used up. */
export function stockNumbersAt(batches: readonly CountBatch[], row: { product_id: string; branch_id: string; created_at: string }) {
  const at = Date.parse(row.created_at);
  return batches
    .filter((b) => b.productId === row.product_id && b.branchId === row.branch_id && b.code
      && Date.parse(b.createdAt) <= at && (!b.depletedAt || Date.parse(b.depletedAt) > at))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .map((b) => b.code);
}
