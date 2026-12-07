// "Notify me when available" (client's list, 3 Dec 2026). A shopper leaves a name and mobile on a product that is out
// of stock (or on a category with nothing on sale); the request is saved in public.stock_alert_requests and every admin
// gets an in-app notification. Nothing is sent to the shopper automatically yet: how WhatsApp/SMS messages go out is
// still being decided, so the number and the shopper's consent are stored for that sender, and the admin can open a
// WhatsApp chat by hand from Admin › Notify-me Requests. No app imports, so the tests load it directly.

export type StockAlertStatus = "open" | "notified" | "closed";

export type StockAlertRequest = {
  id: string;
  productId: string | null;
  productName: string;
  category: string;
  branchId: string | null;
  branchName: string;
  name: string;
  phone: string;
  consent: boolean;
  status: StockAlertStatus;
  note: string;
  handledByName: string;
  handledAt: string | null;
  createdAt: string;
};

/** A 10-digit Indian mobile from what was typed (+91, 0, spaces and dashes allowed), or null. Same rule as the database. */
export function cleanMobile(text: string): string | null {
  let digits = String(text ?? "").replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  return /^[6-9]\d{9}$/.test(digits) ? digits : null;
}

export function cleanAlertName(text: string): string {
  return String(text ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
}

/** What is wrong with the form, or null when it can be sent. */
export function stockAlertProblem(input: { name: string; phone: string; consent: boolean }): string | null {
  if (cleanAlertName(input.name).length < 2) return "Enter your name";
  if (!cleanMobile(input.phone)) return "Enter a valid 10-digit mobile number";
  if (!input.consent) return "Tick the box so we may message you on this number";
  return null;
}

/** The text the shopper sees after sending, by the database's answer. */
export function stockAlertReply(result: string, what: string): string {
  if (result === "already_requested") return `You are already on the list for ${what}. We will message you when it is back.`;
  return `Thank you. We will message you on WhatsApp or SMS when ${what} is back in stock.`;
}

/** wa.me link to a number (business or customer) with a ready message; empty when the number is unusable. */
export function whatsappLink(phone: string, message: string): string {
  let digits = String(phone ?? "").replace(/\D/g, "").replace(/^0+/, "");
  if (digits.length === 10) digits = `91${digits}`;
  if (digits.length < 11) return "";
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}

/** The message a shopper sends the business from the product page, if they prefer to ask directly. */
export function askOnWhatsappText(what: string): string {
  return `Hello Grain Bazar, please tell me when ${what} is back in stock.`;
}

/** The message the admin can send by hand once stock is in (also the text a later automatic sender can use). */
export function backInStockText(name: string, what: string, link: string): string {
  const first = cleanAlertName(name).split(" ")[0] || "there";
  return `Hello ${first}, ${what} is back in stock at Grain Bazar. Order here: ${link}`;
}

export const STOCK_ALERT_STATUS_LABEL: Record<StockAlertStatus, string> = {
  open: "Waiting",
  notified: "Customer told",
  closed: "Closed",
};
