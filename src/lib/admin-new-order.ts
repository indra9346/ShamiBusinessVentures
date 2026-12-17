/*
 * Head office enters an order for a customer (client, 17 Dec 2026: "one person made payment and told us to create a new
 * order in our admin portal", "option to create new order ... in the orders page, by selecting list of customers").
 * The rules of the New order window, kept free of app imports so the node tests can load them. The database checks
 * all of it again (public.admin_place_order, public.admin_customers_with_mobile).
 */

/** How the money came, as the payment records and Zoho know them. */
export const PAYMENT_METHODS = ["UPI", "NEFT", "RTGS", "IMPS", "Cash", "Cheque"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

/** An Indian mobile number as 10 digits (98450 12345, +91-9845012345, 09845012345 all give 9845012345), or null. */
export function mobileOf(input: string): string | null {
  let digits = input.replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  return /^[6-9]\d{9}$/.test(digits) ? digits : null;
}

const GSTIN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export type NewCustomerInput = { name: string; mobile: string; email?: string | undefined; gstin?: string | undefined };
export type NewCustomerChecked =
  | { ok: true; name: string; mobile: string; email: string; gstin: string }
  | { ok: false; problem: string };

/** A new customer's details, cleaned, or what is wrong with them. */
export function checkNewCustomer(input: NewCustomerInput): NewCustomerChecked {
  const name = input.name.replace(/\s+/g, " ").trim();
  if (name.length < 2 || name.length > 80) return { ok: false, problem: "Type the customer's name" };
  const mobile = mobileOf(input.mobile);
  if (!mobile) return { ok: false, problem: "Type a 10-digit mobile number" };
  const email = (input.email ?? "").trim().toLowerCase();
  if (email && (!EMAIL.test(email) || email.length > 200)) return { ok: false, problem: "The email does not look right. Correct it or leave it empty." };
  const gstin = (input.gstin ?? "").replace(/\s/g, "").toUpperCase();
  if (gstin && !GSTIN.test(gstin)) return { ok: false, problem: "The GSTIN must be 15 characters, like 29ABCDE1234F1Z5. Correct it or leave it empty." };
  return { ok: true, name, mobile, email, gstin };
}

/** Whether a customer matches what head office typed in the search box: name, mobile (any way written) or email. */
export function customerMatches(customer: { name: string; phone: string; email: string }, query: string): boolean {
  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const text = `${customer.name} ${customer.email}`.toLowerCase();
  const phone = customer.phone.replace(/\D/g, "");
  return words.every((word) => {
    if (text.includes(word)) return true;
    if (!/^[+\d-]+$/.test(word)) return false;
    const digits = word.replace(/\D/g, "");
    const mobile = mobileOf(digits) ?? digits;
    return digits.length >= 3 && phone.includes(mobile);
  });
}

export type PaymentForm = { method: string; reference: string; amount: string; paidOn: string };
export type PaymentChecked =
  | { ok: true; method: PaymentMethod; reference: string; amount: number | null; paidOn: string }
  | { ok: false; problem: string };

/**
 * The money already received, cleaned, or what is wrong. An empty amount means the order's full total (the database
 * works it out at the godown's price). paidOn is yyyy-mm-dd, today or earlier (India's day, given as today).
 */
export function checkPayment(form: PaymentForm, today: string): PaymentChecked {
  const method = PAYMENT_METHODS.find((m) => m === form.method);
  if (!method) return { ok: false, problem: "Choose how the customer paid" };
  const reference = form.reference.trim();
  if (reference.length < 4) {
    return { ok: false, problem: method === "Cash" ? "Type the cash receipt number" : "Type the UTR / transfer reference from the bank" };
  }
  if (reference.length > 100) return { ok: false, problem: "The reference is too long" };
  let amount: number | null = null;
  const typed = form.amount.replace(/[,₹\s]/g, "");
  if (typed) {
    if (!/^\d+(\.\d{1,2})?$/.test(typed) || Number(typed) <= 0) return { ok: false, problem: "Type the amount received in rupees, or leave it empty for the full order total" };
    amount = Number(typed);
  }
  const paidOn = form.paidOn.trim() || today;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(paidOn)) return { ok: false, problem: "Choose the day the customer paid" };
  if (paidOn > today) return { ok: false, problem: "The payment date cannot be after today" };
  return { ok: true, method, reference, amount, paidOn };
}

/** What the order will cost at the godown: each bag at its price (GST included), plus delivery when it is charged. */
export function orderEstimate(
  lines: { price: number | null; qty: number }[],
  delivery: { pickup: boolean; fee: number; freeAbove: number | null },
): { goods: number; delivery: number; total: number } {
  const goods = Math.round(lines.reduce((sum, line) => sum + (line.price ?? 0) * (Number.isFinite(line.qty) ? line.qty : 0), 0) * 100) / 100;
  const charge = delivery.pickup || (delivery.freeAbove !== null && goods >= delivery.freeAbove) ? 0 : Math.max(0, delivery.fee);
  return { goods, delivery: charge, total: Math.round((goods + charge) * 100) / 100 };
}
