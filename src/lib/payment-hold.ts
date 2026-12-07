/*
 * Pay first, then the order is placed. A checkout is a held request ("Awaiting Payment") until the
 * full payment is matched or confirmed; one not paid in time becomes "Payment Expired". Neither is an order:
 * order lists, reports, dashboards and Zoho leave them out.
 */

export const AWAITING_PAYMENT = "Awaiting Payment";
export const PAYMENT_EXPIRED = "Payment Expired";
export const HELD_STATUSES = [AWAITING_PAYMENT, PAYMENT_EXPIRED] as const;

/** PostgREST filter value: `.not("order_status", "in", NOT_HELD)` keeps only real orders. */
export const HELD_STATUS_FILTER = `(${HELD_STATUSES.map((status) => `"${status}"`).join(",")})`;

export function isHeldStatus(status: string | null | undefined): boolean {
  return (HELD_STATUSES as readonly string[]).includes(status ?? "");
}

/** Whole seconds until the hold ends (0 when over or unknown). */
export function holdSecondsLeft(holdUntil: string | null | undefined, now = Date.now()): number {
  if (!holdUntil) return 0;
  const end = Date.parse(holdUntil);
  return Number.isFinite(end) ? Math.max(0, Math.ceil((end - now) / 1000)) : 0;
}

/** "14:05" for a countdown. */
export function clockText(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  return `${String(Math.floor(safe / 60)).padStart(2, "0")}:${String(safe % 60).padStart(2, "0")}`;
}

export type PaymentHold = {
  orderNo: string;
  amount: number;
  status: typeof AWAITING_PAYMENT | typeof PAYMENT_EXPIRED | "Payment Confirmed";
  holdUntil: string | null;
  createdAt: string;
  /** Who is paying (shown to admins). */
  customer?: string | undefined;
  /** To call them (shown to admins). */
  phone?: string | undefined;
  outcome?: "expired" | "dropped" | "ended" | null | undefined;
  /** UPI, NEFT or RTGS (decides which payment screen it gets). */
  method?: string | undefined;
  /** Product ids and quantities, to reorder the same items if it is not paid. */
  lines: { productId: string; qty: number; name?: string | undefined }[];
  /** When the bank's SMS showed this checkout's money (kept for it, an admin confirms); null until then. */
  moneySeenAt?: string | null | undefined;
  /** A GST bill: the firm it is made out to (the money should come from the firm's account); null for a personal bill. */
  gstBillTo?: string | null | undefined;
};

/**
 * The 1-hour rule (7 Dec 2026, owner: "after 1 hour they should not be able to update UTR number, just show order
 * cancelled; even channel partner should not have option to enter UTR after 1 hour; only admin will have in backend").
 * A customer or channel partner can send a UTR until 1 hour after the order was placed, or until its payment time ends
 * if that is later (a NEFT/RTGS checkout given more time). After it the order shows as cancelled; only our office can add
 * a payment. The database refuses a late UTR the same way (private.utr_window_closed).
 */
export const UTR_WINDOW_MINUTES = 60;

/** When customers and partners can no longer send a UTR for this order (ms), or null when the order time is unknown. */
export function utrWindowEnd(createdAt: string | null | undefined, holdUntil?: string | null | undefined): number | null {
  const placed = createdAt ? Date.parse(createdAt) : Number.NaN;
  if (!Number.isFinite(placed)) return null;
  const hold = holdUntil ? Date.parse(holdUntil) : Number.NaN;
  return Math.max(placed + UTR_WINDOW_MINUTES * 60_000, Number.isFinite(hold) ? hold : 0);
}

/** True while a customer or partner may still send a UTR (unknown order time: open, the database decides). */
export function utrWindowOpen(createdAt: string | null | undefined, holdUntil: string | null | undefined, now = Date.now()): boolean {
  const end = utrWindowEnd(createdAt, holdUntil);
  return end === null || now < end;
}

/** "4:35 pm", India time, for "send it until …". */
export function utrWindowClock(createdAt: string | null | undefined, holdUntil?: string | null | undefined): string {
  const end = utrWindowEnd(createdAt, holdUntil);
  return end === null ? "" : new Date(end).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
}

export const UTR_WINDOW_CLOSED_TITLE = "Order cancelled: not paid within 1 hour";
export const UTR_WINDOW_CLOSED_HELP = "If money already left your account, call Grain Bazar with the UTR from your bank or UPI app. Only our office can add a payment now: we check it and place the order or refund it.";

/** What the customer should see for a held request right now. */
export function holdView(hold: Pick<PaymentHold, "status" | "holdUntil" | "outcome"> & { moneySeenAt?: string | null | undefined }, utrSent: boolean, now = Date.now()) {
  if (hold.status === PAYMENT_EXPIRED) return hold.outcome === "dropped" ? ("dropped" as const) : ("expired" as const);
  // Any later status (Accepted, Packed...) means it was paid and is an order now.
  if (hold.status !== AWAITING_PAYMENT) return "confirmed" as const;
  // The bank shows the money; an admin confirms it. Nothing more to pay or send.
  if (hold.moneySeenAt) return "received" as const;
  if (utrSent) return "verifying" as const;
  return holdSecondsLeft(hold.holdUntil, now) > 0 ? ("pay" as const) : ("closing" as const);
}
