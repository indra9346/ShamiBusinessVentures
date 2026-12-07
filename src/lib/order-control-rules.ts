// Who may order (owner Sandesh, 5 Dec 2026: "Need option to restrict orders customer wise and separate and in restrict
// in one go option"). An admin can stop one customer, or many ticked at once, from placing orders, with a reason (for
// admins only) and an optional last day; and pause every new order in the store with one switch. Restricted customers
// still sign in and browse. The database refuses the order itself (trigger on public.orders), so this is not only a
// screen rule; every step is logged with who did it. Same day, "one guy placed 6 orders in 3 mins": a cap on quick
// repeat orders (3 checkouts per customer in 10 minutes, changed or switched off by admins). These rules have no app
// imports, so the tests use them as is.

export type OrderBlock = {
  userId: string;
  reason: string;
  /** Last moment of the restriction; null: until an admin allows the customer again. */
  until: string | null;
  blockedByName: string;
  createdAt: string;
};

export type OrderPause = { paused: boolean; message: string; since: string | null; byName: string };
export const ORDER_PAUSE_KEY = "order_pause";
export const NO_PAUSE: OrderPause = { paused: false, message: "", since: null, byName: "" };

/** limit: the cap on quick repeat orders changed (reason holds the new cap). */
export type OrderControlAction = "restricted" | "allowed" | "paused" | "resumed" | "limit" | "daily_limit";
export type OrderControlLogRow = {
  id: number;
  userId: string | null;
  customerName: string;
  action: OrderControlAction;
  reason: string;
  until: string | null;
  byName: string;
  createdAt: string;
};

/** What the shopper may do now (public.order_permission). busy: too many orders in a few minutes. */
export type OrderPermission = { allowed: boolean; paused: boolean; busy: boolean; message: string | null; until: string | null };
export const ORDER_ALLOWED: OrderPermission = { allowed: true, paused: false, busy: false, message: null, until: null };

/** The cap on quick repeat orders: at most `orders` checkouts per customer in `minutes`; 0 orders is off. */
export type OrderBurstLimit = { orders: number; minutes: number; byName: string; updatedAt: string | null };
export const ORDER_BURST_KEY = "order_burst_limit";
export const DEFAULT_BURST_LIMIT: OrderBurstLimit = { orders: 3, minutes: 10, byName: "", updatedAt: null };
/** Orders under this far apart are one checkout (one order per partner point). */
export const SAME_CHECKOUT_MS = 20_000;
/** However the orders are spread, never more than this many per allowed checkout in the window. */
export const ORDERS_PER_CHECKOUT_CEILING = 4;

export function cleanOrderPause(value: unknown): OrderPause {
  const v = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  return {
    paused: v["paused"] === true,
    message: typeof v["message"] === "string" ? v["message"].trim().slice(0, 200) : "",
    since: typeof v["since"] === "string" && Number.isFinite(Date.parse(v["since"])) ? v["since"] : null,
    byName: typeof v["byName"] === "string" ? v["byName"].slice(0, 120) : "",
  };
}

export function cleanOrderPermission(value: unknown): OrderPermission {
  const v = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  return {
    allowed: v["allowed"] !== false,
    paused: v["paused"] === true,
    busy: v["busy"] === true,
    message: typeof v["message"] === "string" && v["message"].trim() ? v["message"].trim() : null,
    until: typeof v["until"] === "string" && Number.isFinite(Date.parse(v["until"])) ? v["until"] : null,
  };
}

export function cleanOrderBurstLimit(value: unknown): OrderBurstLimit {
  if (!value || typeof value !== "object") return DEFAULT_BURST_LIMIT;
  const v = value as Record<string, unknown>;
  const whole = (x: unknown, low: number, high: number, fallback: number) =>
    typeof x === "number" && Number.isInteger(x) && x >= low && x <= high ? x : fallback;
  return {
    orders: whole(v["orders"], 0, 20, DEFAULT_BURST_LIMIT.orders),
    minutes: whole(v["minutes"], 1, 120, DEFAULT_BURST_LIMIT.minutes),
    byName: typeof v["byName"] === "string" ? v["byName"].slice(0, 120) : "",
    updatedAt: typeof v["updatedAt"] === "string" && Number.isFinite(Date.parse(v["updatedAt"])) ? v["updatedAt"] : null,
  };
}

/** Why the cap can't be saved, or null. */
export function burstLimitProblem(orders: number, minutes: number) {
  if (!Number.isInteger(orders) || orders < 0 || orders > 20) return "Orders: 0 (off) to 20";
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 120) return "Minutes: 1 to 120";
  return null;
}

/** The cap in a few words (also what the log keeps): "3 per 10 min" or "Off". */
export function burstLimitText(limit: Pick<OrderBurstLimit, "orders" | "minutes">) {
  return limit.orders === 0 ? "Off" : `${limit.orders} per ${limit.minutes} min`;
}

/**
 * When a customer may order again under the cap, or null when they may now (same rule as the database's
 * private.order_burst_refusal). times: their orders' times in ms; placing: asked by the order being saved, so the next
 * order of a checkout under way (partner points on) goes through.
 */
export function burstRetryAt(times: number[], limit: Pick<OrderBurstLimit, "orders" | "minutes">, splitOn: boolean, nowMs: number, placing: boolean) {
  if (limit.orders < 1 || limit.minutes < 1) return null;
  const windowMs = limit.minutes * 60_000;
  const recent = times.filter((t) => t > nowMs - windowMs).sort((a, b) => a - b);
  if (!recent.length) return null;
  // When each checkout ended (its last order).
  const ends: number[] = [];
  let last = -Infinity;
  for (const t of recent) {
    if (splitOn && ends.length && t - last <= SAME_CHECKOUT_MS) ends[ends.length - 1] = t;
    else ends.push(t);
    last = t;
  }
  const ceiling = limit.orders * ORDERS_PER_CHECKOUT_CEILING;
  if (ends.length < limit.orders && recent.length < ceiling) return null;
  if (placing && splitOn && recent.length < ceiling && last > nowMs - SAME_CHECKOUT_MS) return null;
  const opens = Math.max(
    ends.length >= limit.orders ? ends[ends.length - limit.orders] ?? -Infinity : -Infinity,
    recent.length >= ceiling ? recent[recent.length - ceiling] ?? -Infinity : -Infinity,
  );
  return opens + windowMs;
}

/** "5:53 pm" in India, rounded up to the minute. */
export function indiaTime(ms: number) {
  const at = new Date(Math.ceil(ms / 60_000) * 60_000 + 5.5 * 3_600_000);
  const hours = at.getUTCHours();
  return `${hours % 12 || 12}:${String(at.getUTCMinutes()).padStart(2, "0")} ${hours < 12 ? "am" : "pm"}`;
}

/** What the customer sees when the cap holds them (same words as the database's refusal). */
export function busyText(retryMs: number, office: string) {
  return `Too many orders in a few minutes. Please try again after ${indiaTime(retryMs)}. To pay for an order already placed, open My Orders. For help, call Grain Bazar${office.trim() ? ` on ${office.trim()}` : ""}.`;
}

/** Whether a restriction is in force now (one past its last day has ended by itself). */
export function blockActive(block: Pick<OrderBlock, "until">, nowMs: number) {
  return block.until === null || Date.parse(block.until) > nowMs;
}

/** The last moment of a day picked on a date field ("2026-12-15"), in India: 15 Dec 23:59:59 IST. "" for no day. */
export function untilEndOfDay(day: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return "";
  const at = Date.parse(`${day}T23:59:59.999+05:30`);
  return Number.isFinite(at) ? new Date(at).toISOString() : "";
}

/** Today in India as yyyy-mm-dd (the earliest last day an admin may pick). */
export function indiaToday(nowMs: number) {
  return new Date(nowMs + 5.5 * 3_600_000).toISOString().slice(0, 10);
}

/** "15 Dec 2026" in India. */
export function indiaDate(iso: string) {
  const at = new Date(iso);
  return Number.isFinite(at.getTime()) ? at.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" }) : "";
}

/** Why the restriction can't be saved, or null. */
export function restrictProblem(input: { count: number; reason: string; untilDay: string }, nowMs: number) {
  if (input.count < 1) return "Choose at least one customer";
  if (input.count > 2000) return "Choose at most 2,000 customers at a time";
  const reason = input.reason.replace(/\s+/g, " ").trim();
  if (reason.length < 3) return "Write the reason (for admins only; the customer does not see it)";
  if (reason.length > 300) return "Keep the reason under 300 letters";
  if (input.untilDay) {
    const until = untilEndOfDay(input.untilDay);
    if (!until) return "Pick a valid last day";
    if (Date.parse(until) <= nowMs) return "The last day must be today or later";
  }
  return null;
}

/** The admin's word for a customer's ordering now. */
export function orderingStatus(block: Pick<OrderBlock, "until"> | undefined, nowMs: number) {
  if (!block || !blockActive(block, nowMs)) return { restricted: false, label: "Can order" };
  return { restricted: true, label: block.until ? `Restricted until ${indiaDate(block.until)}` : "Restricted" };
}

/** Whether an error from placing an order is the store's pause or a restriction (shown as a notice, not a fault). */
export function isOrderBlockedError(error: { message?: string; hint?: string | null } | null | undefined) {
  if (!error) return false;
  if (error.hint === "order_blocked") return true;
  return /^(New orders are paused for now|Ordering is on hold for your account|Too many orders in a few minutes)/.test(String(error.message ?? "").trim());
}

export const ORDER_CONTROL_LABEL: Record<OrderControlAction, string> = {
  restricted: "Restricted",
  allowed: "Allowed again",
  paused: "Store paused",
  resumed: "Store resumed",
  limit: "Order limit changed",
  daily_limit: "Daily limit",
};

/** The heading over the shopper's notice. */
export function orderRefusalTitle(permission: Pick<OrderPermission, "paused" | "busy">) {
  return permission.paused ? "Orders are paused" : permission.busy ? "Please wait a few minutes" : "Ordering is on hold";
}

/** The pause message shoppers see when the admin writes none. */
export const DEFAULT_PAUSE_TEXT = "Please try again later.";

/** What the customer sees while the store is paused (same words as the database's refusal). */
export function pausedText(message: string) {
  return `New orders are paused for now. ${message.trim() || DEFAULT_PAUSE_TEXT} You can still look around.`;
}
