/*
 * Ordering without logging in (3 Dec 2026, client: "Need one option to scan and order item without login, he should
 * place order and make payment, then after payment confirmation invoice will be generated and regular delivery flow
 * continues; who want GST input, mandatory login for them").
 *
 * A guest gets a session on their own phone (Supabase anonymous sign-in) carrying the name and mobile they type, so
 * every step after it is the normal one: pay first, invoice after the payment is confirmed, the godown's delivery
 * flow. A GST bill (input tax credit) needs a real account: the checkout asks guests to log in for it, and the
 * database refuses a GST bill on a guest's order.
 */

/** A 10-digit Indian mobile (6-9 first), from what was typed (+91, 0, spaces and dashes allowed), or null. */
export function cleanIndianMobile(raw: string): string | null {
  let digits = raw.replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  return /^[6-9]\d{9}$/.test(digits) ? digits : null;
}

/** What is wrong with the guest's details, in plain words, or null when they can order. */
export function guestProblem(name: string, phone: string): string | null {
  const cleanName = name.trim().replace(/\s+/g, " ");
  if (cleanName.length < 2) return "Enter your name";
  if (cleanName.length > 80) return "The name is too long";
  if (!/\p{L}/u.test(cleanName)) return "Enter your name in letters";
  if (!cleanIndianMobile(phone)) return "Enter a 10-digit mobile number";
  return null;
}

/** Shown where a signed-in customer ticks "GST bill": a guest is asked to log in first. */
export const GUEST_GST_NOTE =
  "Need a GST bill to claim input tax credit? Log in or create an account with your mobile number first. Orders without login get a bill in your own name.";

/** On My Orders for a guest: where the orders are kept. */
export const GUEST_ORDERS_NOTE =
  "You ordered without login, so your orders are kept on this phone while you stay signed in. Note your order number. For a GST bill, or to see your orders on another phone, create an account with the same mobile number.";

/** Asked before a guest signs out (they would lose the list of their orders on this phone). */
export const GUEST_SIGN_OUT_CONFIRM =
  "You ordered without login. If you sign out, this phone will no longer show those orders. Note your order number first: our office can still find it. Sign out?";

/** The link a product's "scan to order" QR opens: the product page, where Buy now leads to checkout without login. */
export function orderQrLink(origin: string, productId: string): string {
  return `${origin.replace(/\/+$/, "")}/product/${encodeURIComponent(productId)}`;
}
