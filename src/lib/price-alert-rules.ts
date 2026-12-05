// WhatsApp price messages (client, 5 Dec 2026: "If price update in app get notification on whatsapp").
//
// The database writes every selling-price change down (public.price_changes), whatever made it: an admin's edit, the
// Zoho price sync, the pricing sheet. From Admin › Price Alerts an admin shares a ready message with each customer who
// agreed to price messages, the channel partners of the godowns concerned, the head office, or a WhatsApp group, each
// with one tap (WhatsApp opens with the message; it goes from the admin's own WhatsApp). An automatic sender through
// the WhatsApp Cloud API (Meta) is built in but stays off until the owner has a WhatsApp Business account, an approved
// template and the two keys on the server. These rules have no app imports, so the tests and the server use them as is.

export type PriceChangeStatus = "new" | "shared" | "skipped";
export type PriceChangeSource = "admin" | "zoho" | "vendor" | "other";

export type PriceChange = {
  id: number;
  productId: string;
  productName: string;
  /** Null: the catalogue price, which godowns without a Zoho price list sell at. */
  branchId: string | null;
  oldPrice: number;
  newPrice: number;
  source: PriceChangeSource;
  changedByName: string;
  status: PriceChangeStatus;
  handledByName: string;
  handledAt: string | null;
  changedAt: string;
};

export type PriceAlertSubscriber = {
  id: string;
  userId: string | null;
  name: string;
  phone: string;
  branchId: string | null;
  source: "website" | "account" | "admin";
  consentAt: string;
  consentNote: string;
  active: boolean;
  stoppedAt: string | null;
  stoppedByName: string;
  stopReason: string;
  createdAt: string;
};

export type RecipientKind = "customer" | "partner" | "head_office" | "group" | "test";

export type PriceAlertMessageLog = {
  id: number;
  changeIds: number[];
  recipientKind: RecipientKind;
  recipientName: string;
  phone: string;
  channel: "whatsapp_link" | "whatsapp_api";
  status: "opened" | "sent" | "failed" | "skipped";
  detail: string;
  sentByName: string;
  createdAt: string;
};

/** A godown as these rules need it: its name, and whether it sells at its own Zoho price list. */
export type PriceGodown = { id: string; name: string; city?: string; active?: boolean; hasPriceList: boolean };

/** A channel partner who may get the price messages of their godown. */
export type PricePartner = { id: string; name: string; phone: string; branchId: string };

export type PriceAlertSettings = {
  /** The automatic sender (WhatsApp Cloud API). Off until the owner has set it up. */
  auto: boolean;
  /** The approved WhatsApp template's name and language, e.g. grain_bazar_price_update / en. */
  templateName: string;
  templateLanguage: string;
  /** The head office's WhatsApp number; empty: the company phone in Website details. */
  headOfficePhone: string;
  toHeadOffice: boolean;
  toPartners: boolean;
  toCustomers: boolean;
  /** When automatic sending was last switched on: only changes from then on go (never a backlog). */
  since: string;
};

export const PRICE_ALERTS_KEY = "price_alerts";
export const DEFAULT_PRICE_ALERT_SETTINGS: PriceAlertSettings = {
  auto: false, templateName: "", templateLanguage: "en", headOfficePhone: "", toHeadOffice: true, toPartners: true, toCustomers: true, since: "",
};
/** The template the owner asks Meta to approve (its two variables are filled by priceTemplateValues). */
export const SUGGESTED_TEMPLATE_NAME = "grain_bazar_price_update";
export const SUGGESTED_TEMPLATE_BODY = "Grain Bazar price update: {{1}}. Order here: {{2}} Reply STOP to stop these messages.";
/** The server's two keys, set in Hostinger › Environment variables (never in the database or this code). */
export const WHATSAPP_ENV = { token: "WHATSAPP_CLOUD_TOKEN", phoneNumberId: "WHATSAPP_PHONE_NUMBER_ID" } as const;
/** Changes wait this long before the automatic sender takes them, so a run of edits goes as one message. */
export const AUTO_SEND_AFTER_MINUTES = 10;

export function cleanPriceAlertSettings(value: unknown): PriceAlertSettings {
  const v = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const text = (x: unknown, max: number) => (typeof x === "string" ? x.trim().slice(0, max) : "");
  const flag = (x: unknown, fallback: boolean) => (typeof x === "boolean" ? x : fallback);
  return {
    auto: v["auto"] === true,
    templateName: text(v["templateName"], 120).toLowerCase().replace(/[^a-z0-9_]/g, ""),
    templateLanguage: text(v["templateLanguage"], 10).replace(/[^A-Za-z_]/g, "") || "en",
    headOfficePhone: text(v["headOfficePhone"], 20),
    toHeadOffice: flag(v["toHeadOffice"], true),
    toPartners: flag(v["toPartners"], true),
    toCustomers: flag(v["toCustomers"], true),
    since: typeof v["since"] === "string" && Number.isFinite(Date.parse(v["since"])) ? v["since"] : "",
  };
}

/** Why these settings can't be saved, or "". `ready`: the server has both WhatsApp keys. */
export function priceAlertSettingsProblem(s: PriceAlertSettings, ready: boolean) {
  if (s.headOfficePhone && !whatsappNumber(s.headOfficePhone)) return "Enter a valid head office WhatsApp number, or leave it empty";
  if (!s.auto) return "";
  if (!ready) return `Automatic sending needs the WhatsApp keys on the server first (${WHATSAPP_ENV.token} and ${WHATSAPP_ENV.phoneNumberId})`;
  if (!/^[a-z0-9_]{1,120}$/.test(s.templateName)) return "Enter the name of the template Meta approved (small letters, numbers and _)";
  if (!s.toHeadOffice && !s.toPartners && !s.toCustomers) return "Choose who gets the messages";
  return "";
}

/** A 10-digit Indian mobile from what was typed (+91, 0, spaces and dashes allowed), or "". */
export function indianMobileOf(text: string | null | undefined) {
  let digits = String(text ?? "").replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  return /^[6-9]\d{9}$/.test(digits) ? digits : "";
}

/** The number as WhatsApp wants it (country code, digits only), or "" when it is not usable. */
export function whatsappNumber(text: string | null | undefined) {
  const mobile = indianMobileOf(text);
  if (mobile) return `91${mobile}`;
  const digits = String(text ?? "").replace(/\D/g, "").replace(/^0+/, "");
  return digits.length >= 11 && digits.length <= 15 && !digits.startsWith("91") ? digits : "";
}

/** "₹1,450" or "₹98.04": whole rupees without paise, else two places (prices keep their paise). */
export function rupeeText(amount: number) {
  const whole = Math.abs(amount - Math.round(amount)) < 0.005;
  return `₹${amount.toLocaleString("en-IN", { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: whole ? 0 : 2 })}`;
}

/** Up or down, by how much, and by what share of the old price (one decimal). */
export function priceMove(change: Pick<PriceChange, "oldPrice" | "newPrice">) {
  const diff = Math.round((change.newPrice - change.oldPrice) * 100) / 100;
  const percent = change.oldPrice > 0 ? Math.round((Math.abs(diff) / change.oldPrice) * 1000) / 10 : 0;
  return { direction: diff < 0 ? ("down" as const) : ("up" as const), diff, percent };
}

/** Which godowns a change is for: its own godown, or every active godown without its own price list. */
export function godownsOfChange(change: Pick<PriceChange, "branchId">, godowns: PriceGodown[]) {
  if (change.branchId) return godowns.filter((g) => g.id === change.branchId);
  return godowns.filter((g) => g.active !== false && !g.hasPriceList);
}

/** "Challakere" or "Challakere, Hubli": short godown names for a message (the city, else the name). */
export function godownLabel(list: PriceGodown[]) {
  return list.map((g) => (g.city || g.name).replace(/^Grain Bazar\s+/i, "").replace(/\s+Godown$/i, "")).join(", ");
}

/** Whether a change concerns someone at this godown (null: we don't know their godown, so every change does). */
export function changeConcerns(change: Pick<PriceChange, "branchId">, branchId: string | null, godowns: PriceGodown[]) {
  if (!branchId) return true;
  if (change.branchId) return change.branchId === branchId;
  return godownsOfChange(change, godowns).some((g) => g.id === branchId);
}

/** The newest change per product and godown (an older one of the same pair is replaced by it in a message). */
export function latestPerProduct(changes: PriceChange[]) {
  const seen = new Map<string, PriceChange>();
  for (const change of [...changes].sort((a, b) => Date.parse(b.changedAt) - Date.parse(a.changedAt) || b.id - a.id)) {
    const key = `${change.productId}|${change.branchId ?? ""}`;
    if (!seen.has(key)) seen.set(key, change);
  }
  return [...seen.values()].sort((a, b) => a.productName.localeCompare(b.productName));
}

export function productUrl(siteUrl: string, productId: string) {
  return `${siteUrl.replace(/\/$/, "")}/product/${encodeURIComponent(productId)}`;
}

/** "5 Dec 2026" in India. */
export function indiaDay(at: Date) {
  return at.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" });
}

export const STOP_LINE = "Reply STOP to stop price messages.";
/** At most this many products in one message; more are left for the website link. */
export const MAX_LINES = 15;

/**
 * The message an admin shares (multi-line, for WhatsApp): one line per product with old and new price and the godown,
 * a link to the product (a few changes) or to the website (many), and how to stop.
 */
export function priceAlertMessage(input: { changes: PriceChange[]; godowns: PriceGodown[]; siteUrl: string; now: Date; greetingName?: string | undefined }) {
  const list = latestPerProduct(input.changes);
  if (!list.length) return "";
  const lines: string[] = [];
  const first = (input.greetingName ?? "").trim().split(/\s+/)[0];
  if (first) lines.push(`Hello ${first},`);
  lines.push(`*Grain Bazar price update* (${indiaDay(input.now)})`);
  const shown = list.slice(0, MAX_LINES);
  const withLinks = shown.length <= 3;
  for (const change of shown) {
    const where = godownLabel(godownsOfChange(change, input.godowns));
    const arrow = priceMove(change).direction === "down" ? "▼" : "▲";
    lines.push(`• ${change.productName}: ${rupeeText(change.oldPrice)} → *${rupeeText(change.newPrice)}* ${arrow}${where ? ` (${where})` : ""}`);
    if (withLinks) lines.push(`  ${productUrl(input.siteUrl, change.productId)}`);
  }
  if (list.length > shown.length) lines.push(`…and ${list.length - shown.length} more on the website.`);
  if (!withLinks) lines.push(`Order: ${input.siteUrl.replace(/\/$/, "")}`);
  lines.push("", STOP_LINE);
  return lines.join("\n");
}

/**
 * The template's two variables for the automatic sender. WhatsApp refuses a variable with a new line, a tab or more
 * than four spaces in a row, and longer than 1,024 letters, so the products go on one line, cut short if needed.
 */
export function priceTemplateValues(changes: PriceChange[], godowns: PriceGodown[], siteUrl: string): [string, string] {
  const list = latestPerProduct(changes);
  const parts = list.map((change) => {
    const where = godownLabel(godownsOfChange(change, godowns));
    return `${change.productName} ${rupeeText(change.oldPrice)} to ${rupeeText(change.newPrice)}${where ? ` (${where})` : ""}`;
  });
  let text = "";
  let used = 0;
  for (const part of parts) {
    const next = text ? `${text}; ${part}` : part;
    if (next.length > 960) break;
    text = next;
    used += 1;
  }
  if (used < parts.length) text += `; and ${parts.length - used} more`;
  const only = list.length === 1 ? list[0] : undefined;
  const link = only ? productUrl(siteUrl, only.productId) : siteUrl.replace(/\/$/, "");
  const clean = (value: string) => value.replace(/[\r\n\t]+/g, " ").replace(/ {4,}/g, "   ").slice(0, 1024);
  return [clean(text), clean(link)];
}

/** wa.me link: a chat with this number and the message ready, or (no number) WhatsApp's own "send to" list, for groups. */
export function whatsappShareLink(phone: string | null, message: string) {
  if (phone === null) return `https://wa.me/?text=${encodeURIComponent(message)}`;
  const number = whatsappNumber(phone);
  return number ? `https://wa.me/${number}?text=${encodeURIComponent(message)}` : "";
}

export type PriceRecipient = {
  key: string;
  kind: Exclude<RecipientKind, "group" | "test">;
  name: string;
  phone: string;
  subscriberId: string | null;
  branchId: string | null;
  /** The changes that concern this person (their godown's). */
  changes: PriceChange[];
};

/**
 * Who gets a message about these changes: the head office (all of them), each active channel partner of a godown
 * concerned, and each customer who agreed and has not stopped (their godown's changes, or all when we don't know it).
 * One message per mobile: a number that is two of these gets the first.
 */
export function priceRecipients(input: {
  changes: PriceChange[];
  godowns: PriceGodown[];
  subscribers: PriceAlertSubscriber[];
  partners: PricePartner[];
  headOfficePhone: string;
  settings: Pick<PriceAlertSettings, "toHeadOffice" | "toPartners" | "toCustomers">;
}): PriceRecipient[] {
  const out: PriceRecipient[] = [];
  const phones = new Set<string>();
  const add = (recipient: Omit<PriceRecipient, "key">) => {
    const number = whatsappNumber(recipient.phone);
    if (!number || phones.has(number) || !recipient.changes.length) return;
    phones.add(number);
    out.push({ ...recipient, key: `${recipient.kind}:${number}` });
  };
  if (input.settings.toHeadOffice && input.headOfficePhone) {
    add({ kind: "head_office", name: "Head office", phone: input.headOfficePhone, subscriberId: null, branchId: null, changes: input.changes });
  }
  if (input.settings.toPartners) {
    for (const partner of input.partners) {
      add({
        kind: "partner", name: partner.name, phone: partner.phone, subscriberId: null, branchId: partner.branchId,
        changes: input.changes.filter((change) => changeConcerns(change, partner.branchId, input.godowns)),
      });
    }
  }
  if (input.settings.toCustomers) {
    for (const subscriber of input.subscribers.filter((s) => s.active)) {
      add({
        kind: "customer", name: subscriber.name, phone: subscriber.phone, subscriberId: subscriber.id, branchId: subscriber.branchId,
        changes: input.changes.filter((change) => changeConcerns(change, subscriber.branchId, input.godowns)),
      });
    }
  }
  return out;
}

export const GRAPH_API_VERSION = "v21.0";

/** The WhatsApp Cloud API request for one template message (body variables in order). */
export function whatsappTemplateRequest(input: {
  token: string; phoneNumberId: string; to: string; templateName: string; language: string; values: string[];
}) {
  const body = {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to: whatsappNumber(input.to),
    type: "template",
    template: {
      name: input.templateName,
      language: { code: input.language || "en" },
      components: [{ type: "body", parameters: input.values.map((text) => ({ type: "text", text })) }],
    },
  };
  return {
    url: `https://graph.facebook.com/${GRAPH_API_VERSION}/${encodeURIComponent(input.phoneNumberId)}/messages`,
    init: {
      method: "POST",
      headers: { authorization: `Bearer ${input.token}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    },
  };
}

/** What WhatsApp answered: the message id when accepted, else a short reason (never the key). */
export function whatsappOutcome(status: number, json: unknown): { ok: true; id: string } | { ok: false; reason: string } {
  const v = json && typeof json === "object" ? (json as Record<string, unknown>) : {};
  const messages = Array.isArray(v["messages"]) ? (v["messages"] as Array<Record<string, unknown>>) : [];
  const id = typeof messages[0]?.["id"] === "string" ? (messages[0]["id"] as string) : "";
  if (status >= 200 && status < 300 && id) return { ok: true, id };
  const error = v["error"] && typeof v["error"] === "object" ? (v["error"] as Record<string, unknown>) : {};
  const message = typeof error["message"] === "string" ? error["message"] : "";
  const code = typeof error["code"] === "number" || typeof error["code"] === "string" ? String(error["code"]) : "";
  return { ok: false, reason: `WhatsApp refused (HTTP ${status}${code ? `, code ${code}` : ""})${message ? `: ${message.slice(0, 200)}` : ""}` };
}

export const PRICE_SOURCE_LABEL: Record<PriceChangeSource, string> = { admin: "Admin", zoho: "Zoho sync", vendor: "Vendor", other: "Other" };
export const PRICE_STATUS_LABEL: Record<PriceChangeStatus, string> = { new: "Not shared yet", shared: "Shared", skipped: "Skipped" };
export const RECIPIENT_LABEL: Record<RecipientKind, string> = {
  customer: "Customer", partner: "Channel partner", head_office: "Head office", group: "WhatsApp group", test: "Test",
};

/** What is wrong with the opt-in form, or null when it can be sent. */
export function priceAlertSignupProblem(input: { name: string; phone: string; consent: boolean }) {
  if (String(input.name ?? "").replace(/\s+/g, " ").trim().length < 2) return "Enter your name";
  if (!indianMobileOf(input.phone)) return "Enter a valid 10-digit mobile number";
  if (!input.consent) return "Tick the box so we may send you price messages on WhatsApp";
  return null;
}

export function priceAlertSignupReply(result: string) {
  return result === "already_subscribed"
    ? "This number already gets our price messages on WhatsApp."
    : "Done. We will send you a WhatsApp message when our prices change. Reply STOP at any time to stop.";
}
