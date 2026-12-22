// Which orders a panel announces, and when (client, 22 Dec 2026: "Today orders came at morning but voice notifications came
// now"). The panel asks the server every 20 seconds, and at once when the live connection, the tab or the internet comes
// back; the server answers with orders by the moment they were placed. An order is said aloud only while it is new. One
// this computer could not say in time (page closed, laptop asleep) is shown once as missed, with its time, never spoken as
// if it had just come. No app imports, so the tests run it with their own clock.

/** Said aloud up to this long after the order was placed. */
export const SAY_WITHIN_MS = 5 * 60_000;
/** Shown as missed up to this long after. */
export const MISSED_WITHIN_MS = 12 * 3600_000;
export const WATCH_EVERY_MS = 20_000;

export type AlertTiming = "say" | "missed" | "old";
/** By the server's clock, so a computer whose clock is wrong behaves the same. */
export function alertTiming(placedAt: string, serverNow: string): AlertTiming {
  const age = Date.parse(serverNow) - Date.parse(placedAt);
  if (!Number.isFinite(age) || age > MISSED_WITHIN_MS) return "old";
  return age <= SAY_WITHIN_MS ? "say" : "missed";
}

/** "10:09 am" in India. */
export const placedClock = (placedAt: string) =>
  new Date(placedAt).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit", hour12: true });

type Placed = { id: string; placed_at: string };
export type WatchReply<O extends Placed> = { now: string; orders: O[] };

/**
 * `check` reads and announces; calls that overlap become one more read after the present one. `claim` is true for the one
 * tab that takes an order. An order that is not wanted here (another godown) is left unclaimed.
 */
export function createOrderWatch<O extends Placed>(deps: {
  read: (since: string | null) => Promise<WatchReply<O> | null>;
  wanted?: (order: O) => boolean; claim: (orderId: string) => boolean;
  say: (order: O) => void; missed: (orders: O[]) => void;
}) {
  let since: string | null = null;
  let reading: Promise<void> | null = null;
  let again = false;
  let stopped = false;
  const once = async () => {
    const reply = await deps.read(since);
    if (!reply || stopped) return; // not read (offline): the same time is asked again next time, so nothing is skipped
    const late: O[] = [];
    for (const order of reply.orders) {
      const timing = alertTiming(order.placed_at, reply.now);
      if (timing === "old" || (deps.wanted && !deps.wanted(order)) || !deps.claim(order.id)) continue;
      if (timing === "say") deps.say(order); else late.push(order);
    }
    if (late.length) deps.missed(late);
    // A minute's overlap: an order saved while this one was read is seen next time (claim stops a repeat).
    since = new Date(Date.parse(reply.now) - 60_000).toISOString();
  };
  const check = (): Promise<void> => {
    if (stopped) return Promise.resolve();
    if (reading) { again = true; return reading; }
    reading = (async () => {
      do { again = false; try { await once(); } catch { /* tried again at the next check */ } } while (again && !stopped);
    })().finally(() => { reading = null; });
    return reading;
  };
  return { check, stop: () => { stopped = true; } };
}
