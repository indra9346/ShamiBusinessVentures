/**
 * Pure helpers for the Grain Bazar -> Zoho order sync: the sales-order number, retry policy,
 * webhook key check, reconciliation and log lines. No network, no database, no secrets, so they
 * are unit-tested directly (`npm run test:zoho`).
 */

/**
 * The GB- sales-order number older website orders were created with in Zoho. New orders take the
 * godown's own Zoho transaction series (CLK-…, HBL-…) and carry the website order number in the
 * sales order's Reference#, so this is only used to find those older orders.
 */
export function zohoOrderNumber(orderNo: string | number) {
  return `GB-${String(orderNo).replace(/[^A-Za-z0-9-]/g, "-").slice(-40)}`;
}

export type HttpMethod = "GET" | "POST" | "PUT" | "DELETE";

/**
 * Whether a failed Zoho call may be sent again.
 * - 429 (throttled): Zoho did not process it, so any method may retry.
 * - 5xx / network error: only GET and PUT, which are safe to repeat. A POST may already have been
 *   applied; creating a sales order is instead made safe by looking up its unique number first.
 */
export function shouldRetryZohoCall(method: HttpMethod, status: number | "network") {
  if (status === 429) return true;
  if (method === "POST") return false;
  return status === "network" || (status >= 500 && status <= 599);
}

/**
 * What a reply says about a write to Zoho. "refused": nothing was made, so it can be sent again. "unclear":
 * Zoho may have made it, or be making it still. A 503 says the service didn't take the request; any other 5xx,
 * or a 408, may come from something that had already passed it on.
 */
export type ZohoWriteOutcome = "done" | "refused" | "unclear";
export function zohoStatusOutcome(status: number): ZohoWriteOutcome {
  if (status >= 200 && status <= 299) return "done";
  return status === 503 || (status >= 400 && status <= 499 && status !== 408) ? "refused" : "unclear";
}

/** A connection that never opened reached nothing. A timeout or a dropped connection may have. */
const NEVER_REACHED_ZOHO = ["ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED", "ENETUNREACH", "EHOSTUNREACH", "UND_ERR_CONNECT_TIMEOUT"];
export function zohoThrownOutcome(cause: unknown): ZohoWriteOutcome {
  const code = (cause as { cause?: { code?: unknown } } | null | undefined)?.cause?.code;
  return typeof code === "string" && NEVER_REACHED_ZOHO.includes(code) ? "refused" : "unclear";
}

/**
 * A POST to Zoho makes something, so one with no clear answer isn't sent again straight away. A sales
 * order has its own rule, because the push has to search for it. An email or a sign-in can just be repeated.
 */
export function zohoPostKind(url: string): "order_create" | "repeatable" | "other" {
  const { pathname } = new URL(url);
  if (pathname.endsWith("/inventory/v1/salesorders")) return "order_create";
  return pathname.endsWith("/email") || pathname.includes("/oauth/") ? "repeatable" : "other";
}

const UNANSWERED_CREATE_QUESTION = "Please check Zoho.";
/** What a person is asked when a create got no clear answer and Zoho's search still can't find the sales order. */
export function unansweredCreateQuestion(orderNo: string, cancelled = false) {
  if (cancelled)
    return `${UNANSWERED_CREATE_QUESTION} Order ${orderNo} is cancelled, but Zoho did not answer when it was sent, so a sales order may exist. Press Retry on this order's entry in Admin > Zoho: that never creates one, and it voids one if Zoho's search finds it. If you can see one in Zoho that stays open, void it there.`;
  return `${UNANSWERED_CREATE_QUESTION} It did not answer when order ${orderNo} was sent, and its search still finds no sales order with that Reference#. In Zoho Inventory > Sales Orders, look for Reference# ${orderNo}. If it is not there, press Retry on this order's entry in Admin > Zoho, and the sales order is created. If it is there, do not press Retry: open the order in Admin > Orders and press Push to Zoho, which links it once Zoho's search can find it and never makes a second one.`;
}
export function asksAboutUnansweredCreate(lastError: string | null | undefined) {
  return (lastError ?? "").startsWith(UNANSWERED_CREATE_QUESTION);
}

/** Wait before retry number `retry` (1-based): Retry-After when Zoho sends one, else 1s, 2s, 4s... capped. */
export function zohoRetryDelayMs(retry: number, retryAfterHeader: string | null, capMs = 10_000) {
  const header = Number(retryAfterHeader);
  if (retryAfterHeader && Number.isFinite(header) && header >= 0) return Math.min(capMs, Math.max(1000, header * 1000));
  return Math.min(capMs, 1000 * 2 ** Math.max(0, retry - 1));
}

/** Constant-time comparison of the webhook key. */
export function webhookKeyMatches(provided: string | null | undefined, expected: string) {
  const a = provided ?? "";
  if (!expected || a.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

/**
 * The string Zoho Books signs (Help > Webhooks > "Validate Webhooks"): every query-string and
 * x-www-form-urlencoded key-value pair, sorted by key and joined as key+value with no separators,
 * followed by the raw JSON body for Default Payload / Raw webhooks. Form payloads are decoded first.
 */
export function zohoSignatureBaseString(query: Array<[string, string]>, rawBody: string, contentType: string | null | undefined) {
  const pairs: Array<[string, string]> = [...query];
  let json = "";
  if (contentType && /x-www-form-urlencoded/i.test(contentType)) {
    for (const [key, value] of new URLSearchParams(rawBody)) pairs.push([key, value]);
  } else {
    json = rawBody;
  }
  pairs.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return pairs.map(([key, value]) => key + value).join("") + json;
}

/**
 * Checks Zoho's X-Zoho-Webhook-Signature: HMAC-SHA256 of zohoSignatureBaseString keyed with the
 * webhook's secret token. Zoho's sample code compares base64; live deliveries to this site carried
 * hex, so both encodings of the same digest are accepted. Returns which matched, or null.
 */
export async function verifyZohoSignature(
  rawBody: string,
  signature: string | null | undefined,
  secret: string,
  request: { query?: Array<[string, string]>; contentType?: string | null } = {},
) {
  const provided = (signature ?? "").trim();
  if (!provided || !secret) return null;
  const signed = zohoSignatureBaseString(request.query ?? [], rawBody, request.contentType ?? "application/json");
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const digest = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(signed)));
  const hex = Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
  const base64 = btoa(String.fromCharCode(...digest));
  if (webhookKeyMatches(provided.toLowerCase(), hex)) return "hex";
  if (webhookKeyMatches(provided, base64)) return "base64";
  return null;
}

/** The webhook secrets the server accepts: ZOHO_WEBHOOK_SECRET may list several, comma- or space-separated (one per Zoho webhook). */
export function webhookSecrets(raw: string | null | undefined) {
  return [...new Set((raw ?? "").split(/[\s,]+/).map((secret) => secret.trim()).filter(Boolean))];
}

export type GbOrderForReconcile = {
  order_no: string;
  order_status: string;
  total: number;
  zoho_salesorder_id: string | null;
  created_at: string;
};
export type ZohoOrderForReconcile = {
  salesorder_id: string;
  salesorder_number: string;
  /** The website order number, kept in the sales order's Reference#. */
  reference_number?: string;
  status: string;
  total: number;
};

/** A website order number as it appears in a Zoho Reference#: godown numbers and older ORD- ones. */
export const WEBSITE_ORDER_NUMBER = /^(?:[A-Z]{2,6}-\d{6}-\d{6}-\d{6}(?:-\d{1,3})?|ORD-\d+)$/;

/**
 * The website order a Zoho sales order belongs to, or null when it is not a Grain Bazar order:
 * older ones by their GB- number, newer ones (numbered in the godown's Zoho series) by Reference#.
 */
export function websiteOrderNoOf(zoho: { salesorder_number: string; reference_number?: string }): string | null {
  if (zoho.salesorder_number.startsWith("GB-")) return zoho.salesorder_number.slice(3);
  const reference = (zoho.reference_number ?? "").trim();
  return WEBSITE_ORDER_NUMBER.test(reference) ? reference : null;
}

/**
 * Whether this Zoho sales order is the one for this website order. Exact, because Zoho's search is
 * "contains". Reference# is compared as it is: the pattern above doesn't know every godown code the
 * admin can set (BLR2, HUBBALLI), and here the order's own number is known.
 */
export function zohoOrderIsFor(zoho: { salesorder_number: string; reference_number?: string }, orderNo: string) {
  if (zoho.salesorder_number.startsWith("GB-")) return zoho.salesorder_number === zohoOrderNumber(orderNo);
  return (zoho.reference_number ?? "").trim() === orderNo;
}
export type ReconcileIssue =
  | "missing_in_zoho"
  | "linked_but_not_listed"
  | "link_mismatch"
  | "duplicate_in_zoho"
  | "total_mismatch"
  | "status_mismatch"
  | "zoho_without_grain_bazar_order";
export type ReconcileRow = { orderNo: string; issue: ReconcileIssue; detail: string; zohoId?: string };

const ZOHO_CLOSED = new Set(["void", "cancelled"]);
const TOTAL_TOLERANCE = 2;

/**
 * Compares Grain Bazar orders with the Zoho sales orders fetched for the same period.
 * Read-only: it reports differences and changes nothing.
 */
export function reconcileOrders(gbOrders: GbOrderForReconcile[], zohoOrders: ZohoOrderForReconcile[]) {
  // Keyed by website order number: GB- numbers (older orders) or Reference# (godown series).
  const byOrderNo = new Map<string, ZohoOrderForReconcile[]>();
  for (const zoho of zohoOrders) {
    const orderNo = websiteOrderNoOf(zoho);
    if (!orderNo) continue;
    const list = byOrderNo.get(orderNo) ?? [];
    list.push(zoho);
    byOrderNo.set(orderNo, list);
  }
  const issues: ReconcileRow[] = [];
  let inSync = 0;
  const seen = new Set<string>();
  for (const order of gbOrders) {
    const key = websiteOrderNoOf({ salesorder_number: zohoOrderNumber(order.order_no) }) ?? order.order_no;
    seen.add(key);
    const matches = byOrderNo.get(key) ?? [];
    if (matches.length > 1) {
      issues.push({ orderNo: order.order_no, issue: "duplicate_in_zoho", detail: `${matches.length} Zoho sales orders are for ${order.order_no} (${matches.map((m) => m.salesorder_number).join(", ")})` });
      continue;
    }
    const zoho = matches[0];
    const number = zoho?.salesorder_number ?? order.order_no;
    if (!zoho) {
      issues.push(order.zoho_salesorder_id
        ? { orderNo: order.order_no, issue: "linked_but_not_listed", detail: `Linked to Zoho ID ${order.zoho_salesorder_id}, but it was not in the Zoho orders fetched; open it in Zoho to confirm`, zohoId: order.zoho_salesorder_id }
        : { orderNo: order.order_no, issue: "missing_in_zoho", detail: `No Zoho sales order for ${order.order_no}; it has not been pushed yet` });
      continue;
    }
    if (order.zoho_salesorder_id && order.zoho_salesorder_id !== zoho.salesorder_id) {
      issues.push({ orderNo: order.order_no, issue: "link_mismatch", detail: `Grain Bazar points to Zoho ID ${order.zoho_salesorder_id}, but ${number} is Zoho ID ${zoho.salesorder_id}`, zohoId: zoho.salesorder_id });
      continue;
    }
    const zohoClosed = ZOHO_CLOSED.has(zoho.status.toLowerCase());
    const gbCancelled = order.order_status === "Cancelled";
    if (zohoClosed !== gbCancelled) {
      issues.push({ orderNo: order.order_no, issue: "status_mismatch", detail: `Grain Bazar is ${order.order_status}; Zoho is ${zoho.status}`, zohoId: zoho.salesorder_id });
      continue;
    }
    if (!gbCancelled && Math.abs(Number(zoho.total) - Number(order.total)) > TOTAL_TOLERANCE) {
      issues.push({ orderNo: order.order_no, issue: "total_mismatch", detail: `Grain Bazar ₹${Number(order.total).toFixed(2)}; Zoho ₹${Number(zoho.total).toFixed(2)}`, zohoId: zoho.salesorder_id });
      continue;
    }
    if (!order.zoho_salesorder_id) {
      // Exists in Zoho but the ID was never stored; the next push records it (no duplicate is created).
      issues.push({ orderNo: order.order_no, issue: "missing_in_zoho", detail: `${number} exists in Zoho (ID ${zoho.salesorder_id}) but is not linked yet; "Push" links it without creating another`, zohoId: zoho.salesorder_id });
      continue;
    }
    inSync += 1;
  }
  for (const [orderNo, list] of byOrderNo) {
    const number = list[0]?.salesorder_number ?? orderNo;
    if (!seen.has(orderNo))
      issues.push({ orderNo: number, issue: "zoho_without_grain_bazar_order", detail: `Zoho has ${number} (for ${orderNo}), but no Grain Bazar order in this period matches it`, zohoId: list[0]?.salesorder_id ?? "" });
  }
  return { checked: gbOrders.length, inSync, issues };
}

export type AppProductForParity = { id: string; name: string; sku: string; price: number | null; stock: number | null; active: boolean };
export type ZohoItemForParity = { item_id: string; sku: string; name: string; rate: number | null; available: number | null; status: string };
export type CatalogIssue = "duplicate_sku" | "not_linked" | "missing_in_zoho" | "sku_mismatch" | "price_mismatch" | "stock_mismatch" | "inactive_in_zoho";
export type CatalogRow = { productId: string; name: string; issue: CatalogIssue; detail: string; zohoId?: string };

/**
 * Products: Grain Bazar catalogue vs the linked Zoho items. Grain Bazar is the stock master, so
 * Zoho's available-for-sale should equal the app stock. Read-only; reports differences only.
 * `zohoItems` holds the items fetched (available = null where it was not read).
 */
export function reconcileCatalog(
  products: AppProductForParity[],
  links: Map<string, string>,
  zohoItems: ZohoItemForParity[],
) {
  const byId = new Map(zohoItems.map((item) => [item.item_id, item]));
  const linkedIds = new Set(links.values());
  const issues: CatalogRow[] = [];
  let inSync = 0;
  let inactiveUnlinked = 0;
  // Two Grain Bazar products with one SKU would both write to the same Zoho item.
  const skuCount = new Map<string, number>();
  for (const product of products) {
    const sku = product.sku.trim().toLowerCase();
    if (sku) skuCount.set(sku, (skuCount.get(sku) ?? 0) + 1);
  }
  for (const product of products) {
    const sharedBy = skuCount.get(product.sku.trim().toLowerCase()) ?? 0;
    if (sharedBy > 1) {
      issues.push({ productId: product.id, name: product.name, issue: "duplicate_sku", detail: `SKU ${product.sku} is used by ${sharedBy} Grain Bazar products; keep one` });
      continue;
    }
    const zohoId = links.get(product.id);
    if (!zohoId) {
      // Inactive products are never pushed to Zoho, so no link is expected for them.
      if (!product.active) { inactiveUnlinked += 1; continue; }
      issues.push({ productId: product.id, name: product.name, issue: "not_linked", detail: `SKU ${product.sku || "-"} has no Zoho item link yet` });
      continue;
    }
    const zoho = byId.get(zohoId);
    if (!zoho) {
      issues.push({ productId: product.id, name: product.name, issue: "missing_in_zoho", detail: `Linked Zoho item ${zohoId} was not found in Zoho`, zohoId });
      continue;
    }
    const before = issues.length;
    if (product.sku.trim().toLowerCase() !== zoho.sku.trim().toLowerCase())
      issues.push({ productId: product.id, name: product.name, issue: "sku_mismatch", detail: `Grain Bazar SKU ${product.sku || "-"}; Zoho SKU ${zoho.sku || "-"}`, zohoId });
    if (product.price !== null && zoho.rate !== null && Math.abs(product.price - zoho.rate) > 0.01)
      issues.push({ productId: product.id, name: product.name, issue: "price_mismatch", detail: `Grain Bazar \u20b9${product.price.toFixed(2)}; Zoho \u20b9${zoho.rate.toFixed(2)}`, zohoId });
    if (product.stock !== null && zoho.available !== null && Math.abs(product.stock - zoho.available) > 0.0005)
      issues.push({ productId: product.id, name: product.name, issue: "stock_mismatch", detail: `Grain Bazar stock ${product.stock}; Zoho available for sale ${zoho.available}`, zohoId });
    if (product.active && zoho.status.toLowerCase() === "inactive")
      issues.push({ productId: product.id, name: product.name, issue: "inactive_in_zoho", detail: "Active in Grain Bazar but inactive in Zoho", zohoId });
    if (issues.length === before) inSync += 1;
  }
  const zohoOnly = zohoItems.filter((item) => !linkedIds.has(item.item_id)).length;
  return { checked: products.length, inSync, issues, zohoOnly, inactiveUnlinked };
}

export type CustomerForParity = { id: string; name: string; hasOrders: boolean };
export type CustomerRow = { userId: string; name: string; issue: "not_linked_with_orders" | "contact_missing_in_zoho"; detail: string };

/**
 * Customers: Grain Bazar customer accounts vs their linked Zoho contacts. A customer without a
 * link is only a problem once they have ordered (contacts are created on the first order).
 * Pass `zohoContactIds` = null when Zoho's contact list could not be read completely.
 */
export function reconcileCustomers(
  customers: CustomerForParity[],
  links: Map<string, string>,
  zohoContactIds: Set<string> | null,
) {
  const issues: CustomerRow[] = [];
  let linked = 0;
  let notLinkedNoOrders = 0;
  for (const customer of customers) {
    const contactId = links.get(customer.id);
    if (!contactId) {
      if (customer.hasOrders) issues.push({ userId: customer.id, name: customer.name, issue: "not_linked_with_orders", detail: "Has orders but no linked Zoho contact" });
      else notLinkedNoOrders += 1;
      continue;
    }
    linked += 1;
    if (zohoContactIds && !zohoContactIds.has(contactId))
      issues.push({ userId: customer.id, name: customer.name, issue: "contact_missing_in_zoho", detail: `Linked Zoho contact ${contactId} was not found among Zoho contacts` });
  }
  return { checked: customers.length, linked, notLinkedNoOrders, issues };
}

/** Only well-formed, de-duplicated email addresses (at most `max`). */
export function cleanEmailList(values: string[], max = 5) {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of values) {
    const email = raw.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || seen.has(email)) continue;
    seen.add(email);
    out.push(email);
    if (out.length >= max) break;
  }
  return out;
}

/** Subject and body for Zoho Books "Email a sales order" when a website order reaches Zoho. */
export function newOrderEmail(order: { number: string; customer: string; total: number; delivery: string }) {
  return {
    subject: `New Grain Bazar order ${order.number}`,
    body: [
      `A new Grain Bazar website order has been created in Zoho: ${order.number}.`,
      `Customer: ${order.customer || "-"}`,
      `Total: \u20b9${order.total.toFixed(2)}`,
      `Fulfilment: ${order.delivery || "-"}`,
      "Open the sales order in Zoho to confirm and process it.",
    ].join("<br>"),
  };
}

/** One JSON log line per sync event, for Vercel logs. Never pass tokens or customer details. */
export function zohoLogLine(event: string, fields: Record<string, string | number | boolean | null | undefined>) {
  const clean: Record<string, string | number | boolean | null> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined) continue;
    clean[key] = typeof value === "string" ? value.slice(0, 300) : value;
  }
  return JSON.stringify({ source: "zoho-sync", event, at: new Date().toISOString(), ...clean });
}

/**
 * Whether a seller's products are kept in step with Zoho items. An empty list (setting not
 * saved yet) keeps every seller's products, as before the setting existed.
 */
export function zohoItemSyncAllows(vendorIds: string[], vendorId: string) {
  return vendorIds.length === 0 || vendorIds.includes(vendorId);
}

/** Reads the `zoho_item_sync_vendor_ids` setting value: a list of seller IDs, anything else = none. */
export function parseZohoItemSyncVendorIds(value: unknown) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((id): id is string => typeof id === "string").map((id) => id.trim()).filter(Boolean))];
}

/* ------------------------------------------------------------------------- */
/* Godown catalogue (Zoho-primary): price lists and stock per Zoho location.  */
/* ------------------------------------------------------------------------- */

const finite = (value: unknown) => {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

/**
 * A Zoho price list as godown prices: {productId: price}. "per_item" lists price only the items
 * they contain; "fixed_percentage" lists mark every linked item up or down from its base price.
 * Items not linked to a Grain Bazar product, and non-positive prices, are left out.
 */
export function godownPricesFromPricebook(
  pricebook: Record<string, unknown>,
  productByZohoItem: Map<string, string>,
  basePriceByProduct: Map<string, number>,
) {
  const prices: Record<string, number> = {};
  const type = String(pricebook["pricebook_type"] ?? "per_item");
  if (type === "fixed_percentage") {
    const percentage = finite(pricebook["percentage"]) ?? 0;
    const factor = pricebook["is_increase"] === false ? 1 - percentage / 100 : 1 + percentage / 100;
    for (const productId of new Set(productByZohoItem.values())) {
      const base = basePriceByProduct.get(productId);
      if (base && base > 0 && factor > 0) prices[productId] = Math.round(base * factor * 100) / 100;
    }
    return prices;
  }
  const items = Array.isArray(pricebook["pricebook_items"]) ? (pricebook["pricebook_items"] as Record<string, unknown>[]) : [];
  for (const item of items) {
    const productId = productByZohoItem.get(String(item["item_id"] ?? ""));
    const rate = finite(item["pricebook_rate"]);
    if (productId && rate !== null && rate > 0) prices[productId] = Math.round(rate * 100) / 100;
  }
  return prices;
}

/**
 * A godown's sellable stock from its Zoho location: Zoho's available stock there, less website
 * orders Zoho does not hold yet (no sales order, or a draft). Never below zero; null when the
 * item has no entry for that location.
 */
export function godownStockFromZohoItem(item: Record<string, unknown>, zohoLocationId: string, pendingQty = 0) {
  const locations = Array.isArray(item["locations"]) ? (item["locations"] as Record<string, unknown>[]) : [];
  const location = locations.find((entry) => String(entry["location_id"] ?? "") === zohoLocationId);
  if (!location) return null;
  const available = finite(location["location_available_stock"]) ?? finite(location["location_stock_on_hand"]);
  if (available === null) return null;
  return Math.max(0, Math.round((available - Math.max(0, pendingQty)) * 100) / 100);
}

/**
 * Zoho's available stock for an item at one location, as the pre-order hold step reads it (spec 2.2, 14 Nov 2026):
 * location_available_stock, else location_stock_on_hand; no entry for the location = 0. Not floored (a negative
 * number in Zoho stays negative, so the website never counts units Zoho does not have), 3 decimals.
 */
export function zohoAvailableAt(item: Record<string, unknown>, zohoLocationId: string) {
  const locations = Array.isArray(item["locations"]) ? (item["locations"] as Record<string, unknown>[]) : [];
  const location = locations.find((entry) => String(entry["location_id"] ?? "") === zohoLocationId);
  if (!location) return 0;
  const available = finite(location["location_available_stock"]) ?? finite(location["location_stock_on_hand"]) ?? 0;
  const rounded = Math.sign(available) * Math.round(Math.abs(available) * 1000 + 1e-7) / 1000;
  return rounded === 0 ? 0 : rounded;
}

export type GodownPriceRow = { product_id: string; price: number | string; listed: boolean; pending: boolean };

/** Zoho's godown prices with website edits still waiting for Zoho applied on top (they win). */
export function mergeGodownPrices(zohoPrices: Record<string, number>, rows: GodownPriceRow[]) {
  const merged: Record<string, number> = { ...zohoPrices };
  for (const row of rows) {
    if (!row.pending) continue;
    const price = Number(row.price);
    if (row.listed && Number.isFinite(price) && price > 0) merged[row.product_id] = Math.round(price * 100) / 100;
    else delete merged[row.product_id];
  }
  return merged;
}

export function sameGodownPrices(a: Record<string, number>, b: Record<string, number>) {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => b[key] === a[key]);
}

/**
 * The full item list to send back to a Zoho per-item price list: Zoho's own entries are kept as
 * they are (items not on the website, volume brackets), linked items take the merged price, items
 * dropped on the website are removed, and newly listed items are added.
 */
export function zohoPricebookItemsFor(
  originalItems: Record<string, unknown>[],
  merged: Record<string, number>,
  productByZohoItem: Map<string, string>,
  zohoItemByProduct: Map<string, string>,
) {
  const out: Record<string, unknown>[] = [];
  const seen = new Set<string>();
  for (const original of originalItems) {
    const itemId = String(original["item_id"] ?? "");
    if (!itemId) continue;
    const productId = productByZohoItem.get(itemId);
    const keep: Record<string, unknown> = { item_id: itemId, pricebook_rate: original["pricebook_rate"] };
    for (const key of ["pricebook_item_id", "pricing_scheme", "price_brackets", "pricebook_discount"]) {
      if (original[key] !== undefined && original[key] !== null && original[key] !== "") keep[key] = original[key];
    }
    if (!productId) { out.push(keep); continue; }
    seen.add(productId);
    if (productId in merged) out.push({ ...keep, pricebook_rate: merged[productId] });
  }
  for (const [productId, rate] of Object.entries(merged)) {
    if (seen.has(productId)) continue;
    const itemId = zohoItemByProduct.get(productId);
    if (itemId) out.push({ item_id: itemId, pricebook_rate: rate });
  }
  return out;
}

export type OrderForPending = {
  branch_id: string | null;
  order_status: string;
  zoho_salesorder_id: string | null;
  zoho_order_status: string | null;
  created_at: string;
  items: { product_id: string | null; qty: number }[];
};

/**
 * Website orders at each godown whose stock Zoho does not hold yet: not cancelled, with no Zoho
 * sales order or only a draft one. Only orders placed after Zoho became the stock master count;
 * earlier orders were already taken off Zoho's stock by the website's stock corrections.
 * Returns branch id -> product id -> quantity.
 */
export function pendingOrderQty(orders: OrderForPending[], since: string, defaultBranchId: string) {
  const cutoff = Date.parse(since);
  const out = new Map<string, Map<string, number>>();
  for (const order of orders) {
    // A cancelled order, or a checkout whose payment time ran out, gave its stock back.
    if (order.order_status === "Cancelled" || order.order_status === "Payment Expired") continue;
    if (!Number.isFinite(cutoff) || Date.parse(order.created_at) < cutoff) continue;
    const zohoStatus = (order.zoho_order_status ?? "").toLowerCase();
    if (order.zoho_salesorder_id && zohoStatus !== "" && zohoStatus !== "draft") continue;
    const branchId = order.branch_id || defaultBranchId;
    const byProduct = out.get(branchId) ?? new Map<string, number>();
    for (const item of order.items) {
      if (!item.product_id) continue;
      byProduct.set(item.product_id, (byProduct.get(item.product_id) ?? 0) + (Number(item.qty) || 0));
    }
    out.set(branchId, byProduct);
  }
  return out;
}

/* ---------------------------------------------------------------------------------------------
 * Zoho Books invoice + payment for a confirmed website order.
 * When an admin confirms an order (any status after "Placed" / "Awaiting Payment", except
 * Cancelled) its Zoho sales order is converted to a Books invoice, and every verified website
 * payment (UTR) is recorded against that invoice, so Books shows it PAID like the counter sales.
 * ------------------------------------------------------------------------------------------- */

/** Whether a website order is confirmed by the admin and should have a Zoho Books invoice. */
export function orderNeedsZohoInvoice(orderStatus: string) {
  return !["Placed", "Awaiting Payment", "Cancelled"].includes(orderStatus);
}

/** The Books payment mode for a website payment method (Books keeps the method in the description). */
export function zohoPaymentMode(method: string | null | undefined) {
  const value = (method ?? "").toLowerCase();
  if (value.includes("cash")) return "Cash";
  if (value.includes("card")) return "Credit Card";
  if (value.includes("cheque") || value.includes("check")) return "Check";
  return "Bank Transfer";
}

export type WebsitePayment = { amount: number; txnRef: string; method: string | null; paidAt: string; pushedToInvoice?: string | null; zohoPaymentId?: string | null };
export type PaymentToRecord = { amount: number; reference: string; date: string; mode: string; method: string };
export type InvoicePayment = { paymentId: string; reference: string; amount?: number };

/**
 * One reference read the way the database reads a UTR (private.utr_form and same_utr): a 12-digit number standing alone
 * is the transfer, O and 0, I and 1, L and 1 are alike, and one that is exactly 12 digits matches a longer one ending in
 * it. Below a bank UTR's 12 characters only the same text counts: RCPT1 and RCPTI are different money.
 */
const lookAlike = (text: string) => text.toUpperCase().replace(/O/g, "0").replace(/[IL]/g, "1");
function referenceForm(reference: string) {
  const standing = /(?:^|[^0-9A-Za-z])([0-9]{12})(?:$|[^0-9A-Za-z])/.exec(reference)?.[1];
  return lookAlike(standing ?? reference.replace(/[^0-9A-Za-z]/g, ""));
}
/** Runs of 12 to 22 letters and digits standing alone, with at least 8 digits: each could be the UTR (private.utr_tokens). */
function referenceTokens(reference: string) {
  return [...reference.matchAll(/(?:^|[^0-9A-Za-z])([0-9A-Za-z]{12,22})(?=$|[^0-9A-Za-z])/g)]
    .map((match) => match[1]!).filter((token) => token.replace(/[^0-9]/g, "").length >= 8).map(lookAlike);
}
export function sameReference(a: string, b: string) {
  const [x, y] = [referenceForm(a), referenceForm(b)];
  const twelve = /^[0-9]{12}$/;
  if (x.length >= 12 && y.length >= 12) {
    if (x === y || (twelve.test(x) && y.endsWith(x)) || (twelve.test(y) && x.endsWith(y))) return true;
    const [tokensA, tokensB] = [referenceTokens(a), referenceTokens(b)];
    if (tokensA.some((token) => tokensB.includes(token))) return true;
    const endsIn = (token: string, form: string, others: string[]) => twelve.test(token) && (form.endsWith(token) || others.some((other) => other.endsWith(token)));
    return tokensA.some((token) => endsIn(token, y, tokensB)) || tokensB.some((token) => endsIn(token, x, tokensA));
  }
  const plain = (text: string) => text.replace(/\s/g, "").toUpperCase();
  return plain(a) !== "" && plain(a) === plain(b);
}

/** yyyy-mm-dd of a timestamp in India time (Books dates are the organization's local dates). */
export function indiaDate(timestamp: string) {
  const time = Date.parse(timestamp);
  const at = Number.isFinite(time) ? new Date(time + 330 * 60_000) : new Date(Date.now() + 330 * 60_000);
  return at.toISOString().slice(0, 10);
}

/**
 * The website payments still to record in Books against an invoice: each verified payment whose
 * UTR is not already on the invoice (case-insensitive), oldest first, never more than the
 * invoice's balance. Re-running after a partial failure therefore never records a payment twice.
 * One pushed to Zoho before is never posted again, on any invoice: if it is gone, it was removed there, or voiding an
 * invoice left it as the customer's credit, and posting it would count the money twice (see paymentsGoneFromInvoice).
 */
export function paymentsToRecord(payments: WebsitePayment[], recordedReferences: string[], invoiceBalance: number): PaymentToRecord[] {
  const recorded = [...recordedReferences];
  let balance = Math.round(Math.max(0, invoiceBalance) * 100);
  const result: PaymentToRecord[] = [];
  for (const payment of [...payments].sort((a, b) => Date.parse(a.paidAt) - Date.parse(b.paidAt))) {
    const reference = payment.txnRef.trim();
    const amount = Math.round(Number(payment.amount) * 100);
    if (!reference || !(amount > 0) || balance <= 0 || payment.pushedToInvoice) continue;
    if (recorded.some((ref) => sameReference(ref, reference))) continue;
    const applied = Math.min(amount, balance);
    balance -= applied;
    recorded.push(reference);
    result.push({ amount: applied / 100, reference, date: indiaDate(payment.paidAt), mode: zohoPaymentMode(payment.method), method: payment.method ?? "" });
  }
  return result;
}

/** The row of Zoho's list of an invoice's payments for this website payment: by Zoho's id (a reference can be edited there) or its UTR. */
function rowOnInvoice(payment: WebsitePayment, onInvoice: InvoicePayment[]) {
  return onInvoice.find((row) => payment.zohoPaymentId && row.paymentId === payment.zohoPaymentId)
    ?? onInvoice.find((row) => sameReference(row.reference, payment.txnRef));
}

/** Pushed to Zoho before and not on this invoice now: removed in Zoho, or left as the customer's credit when an invoice was voided. */
export function paymentsGoneFromInvoice<T extends WebsitePayment>(payments: T[], onInvoice: InvoicePayment[]): T[] {
  return payments.filter((payment) => payment.pushedToInvoice && !rowOnInvoice(payment, onInvoice));
}

/**
 * Website payments on this invoice not yet noted against it: the note was lost after the post, the payment was pushed
 * before notes were kept, or someone moved it here in Zoho. Noting them keeps them from ever being posted again.
 */
export function paymentsToNoteAsPushed<T extends WebsitePayment>(payments: T[], onInvoice: InvoicePayment[], invoiceId: string): { payment: T; zohoPaymentId: string | null }[] {
  return payments.flatMap((payment) => {
    const row = payment.pushedToInvoice === invoiceId ? undefined : rowOnInvoice(payment, onInvoice);
    return row ? [{ payment, zohoPaymentId: row.paymentId || payment.zohoPaymentId || null }] : [];
  });
}

export type InvoicePaymentReview = "gone" | "short" | "over" | "above" | null;

/**
 * The money on a Books invoice: its `payment_made`, because "paid" can also mean a credit note or a write-off. Total
 * less balance only when Zoho does not say.
 */
export function invoicePaidOf(invoice: { total?: number | null; balance?: number | null; payment_made?: number | null }) {
  const made = invoice.payment_made;
  return made != null && String(made).trim() !== "" && Number.isFinite(Number(made)) ? Number(made) : Number(invoice.total) - Number(invoice.balance);
}

/**
 * What a person must look at once the payments are on the invoice, in paise so floats can't decide it. "gone": a pushed
 * payment is missing and the invoice really is short of it (re-entered under another reference, nothing is missing).
 * "short": Books holds more than ₹1 less money than the website recorded, with no missing payment to blame. An invoice
 * for less than the website can hold no more than its total. "over": Books holds more than ₹1 more than the website
 * recorded, so one transfer may be entered twice. "above": paid in full here, but the invoice's own total leaves more
 * than ₹1 due: Re-sync can't clear that.
 */
export function invoicePaymentReview(goneCount: number, websitePaid: number, orderTotal: number, invoiceTotal: number, invoicePaid: number, invoiceBalance: number): InvoicePaymentReview {
  if (![websitePaid, orderTotal, invoiceTotal, invoicePaid, invoiceBalance].every(Number.isFinite)) return null;
  const paise = (value: number) => Math.round(value * 100);
  const missing = Math.min(paise(websitePaid), paise(invoiceTotal)) - paise(invoicePaid);
  const limit = paise(ROUNDING_WRITE_OFF_LIMIT);
  if (goneCount > 0 && missing > 0) return "gone";
  if (missing > limit) return "short";
  if (paise(invoicePaid) - paise(websitePaid) > limit) return "over";
  if (paise(websitePaid) >= paise(orderTotal) && paise(invoiceBalance) > limit) return "above";
  return null;
}

/** Zoho rounds CGST and SGST separately (₹51.225 → ₹51.23 each), so its invoice can exceed the website total by a paisa or two. */
export const ROUNDING_WRITE_OFF_LIMIT = 1;

/**
 * The invoice balance to write off as GST rounding: only when the website order is paid in full
 * and what is left on the Books invoice is at most ₹1. Anything larger is a real shortfall.
 */
export function roundingWriteOff(orderTotal: number, paidAmount: number, invoiceBalance: number) {
  const paidInFull = Math.round(paidAmount * 100) >= Math.round(orderTotal * 100);
  const balance = Math.round(invoiceBalance * 100) / 100;
  return paidInFull && balance > 0 && balance <= ROUNDING_WRITE_OFF_LIMIT ? balance : 0;
}

/* ---------------------------------------------------------------------------------------------
 * Order fulfilment, both ways, at the order's godown location in Zoho:
 *   website Packed            -> Zoho package          (Zoho package      -> website Packed)
 *   website Dispatched / Out  -> Zoho shipment          (Zoho shipped      -> website Dispatched)
 *   website Delivered         -> shipment Delivered     (Zoho delivered    -> website Delivered)
 * Status only ever moves forward on either side.
 * ------------------------------------------------------------------------------------------- */

const FULFILMENT_RANK: Record<string, number> = {
  "Placed": 0, "Awaiting Payment": 0, "Payment Confirmed": 1, "Accepted": 2,
  "Packed": 3, "Dispatched": 4, "Out for Delivery": 5, "Delivered": 6,
};

/** How far an order has got (Cancelled and unknown statuses are -1). */
export const fulfilmentRank = (status: string) => FULFILMENT_RANK[status] ?? -1;

export type ZohoPackageState = { packageId: string; status: string; shipmentId: string; shipmentStatus: string };

/** The packages on a Zoho sales order, with their shipment (if any). */
export function zohoPackagesOf(salesOrder: Record<string, unknown>): ZohoPackageState[] {
  const packages = Array.isArray(salesOrder["packages"]) ? salesOrder["packages"] as Record<string, unknown>[] : [];
  return packages.map((pkg) => {
    const shipment = pkg["shipment_order"] && typeof pkg["shipment_order"] === "object" ? pkg["shipment_order"] as Record<string, unknown> : {};
    const text = (value: unknown) => (typeof value === "string" || typeof value === "number" ? String(value) : "");
    return {
      packageId: text(pkg["package_id"]),
      status: text(pkg["status"]).toLowerCase(),
      shipmentId: text(shipment["shipment_id"] ?? pkg["shipment_id"]),
      shipmentStatus: text(shipment["status"] ?? pkg["shipment_status"]).toLowerCase(),
    };
  }).filter((pkg) => pkg.packageId && pkg.status !== "void");
}

const SHIPPED_STATES = ["shipped", "in_transit", "in transit", "fulfilled", "delivered"];

/**
 * The next Zoho step that makes a sales order match the website status, or null when it already
 * matches. Called again after each step (packages first, then shipment, then delivered).
 */
export function nextZohoFulfilmentStep(appStatus: string, packages: ZohoPackageState[]):
  | { step: "package" }
  | { step: "shipment"; packageId: string }
  | { step: "delivered"; shipmentId: string }
  | null {
  const rank = fulfilmentRank(appStatus);
  if (rank < FULFILMENT_RANK["Packed"]!) return null;
  if (!packages.length) return { step: "package" };
  if (rank < FULFILMENT_RANK["Dispatched"]!) return null;
  const unshipped = packages.find((pkg) => !pkg.shipmentId && !SHIPPED_STATES.includes(pkg.status));
  if (unshipped) return { step: "shipment", packageId: unshipped.packageId };
  if (rank < FULFILMENT_RANK["Delivered"]!) return null;
  const undelivered = packages.find((pkg) => pkg.shipmentId && pkg.shipmentStatus !== "delivered" && pkg.status !== "delivered");
  return undelivered ? { step: "delivered", shipmentId: undelivered.shipmentId } : null;
}

/** Zoho's fulfilment progress as a website status (Packed / Dispatched / Delivered), or null. */
export function zohoFulfilmentStatus(packages: ZohoPackageState[], shippedStatus = ""): "Packed" | "Dispatched" | "Delivered" | null {
  const states = packages.flatMap((pkg) => [pkg.status, pkg.shipmentStatus]).concat(shippedStatus.toLowerCase());
  if (states.includes("delivered")) return "Delivered";
  if (states.some((state) => ["shipped", "in_transit", "in transit", "fulfilled"].includes(state))) return "Dispatched";
  if (packages.length) return "Packed";
  return null;
}

/** Whether a status from Zoho moves the website order forward (never backwards, never a cancelled order). */
export function zohoStatusMovesForward(currentStatus: string, incoming: string) {
  const current = fulfilmentRank(currentStatus);
  return current >= 0 && fulfilmentRank(incoming) > current;
}

/* ---------------------------------------------------------------------------------------------
 * The order's Zoho Books invoice, tracked on the website (table zoho_order_invoices):
 * the first invoice is automatic when an admin confirms; if it is later deleted or voided in
 * Zoho the website records that, and a new one is created only after an admin approves it.
 * ------------------------------------------------------------------------------------------- */

/**
 * How an order's coupon goes to Zoho: each line carries its own share, so the tax is worked out on what is left of each line
 * (prices include GST). An order without per-line shares is sent as before.
 */
export function zohoDiscountFields(orderDiscount: unknown, items: ReadonlyArray<{ coupon_share?: unknown }>) {
  return items.some((item) => Number(item.coupon_share) > 0)
    ? { discount_type: "item_level" as const }
    : { discount: Number(orderDiscount) || 0, discount_type: "entity_level" as const, is_discount_before_tax: true };
}

export type ZohoInvoiceRef = { invoiceId: string; number: string; status: string; total: number | null; balance: number | null; date?: string };
export type InvoiceRecord = { zohoInvoiceId: string | null; invoiceNumber: string | null; status: string; autoAttempts: number; adminApproved: boolean };

const amountOrNull = (value: unknown) => {
  const amount = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
  return Number.isFinite(amount) ? amount : null;
};

/** Zoho's invoice status as the website shows it. */
export function websiteInvoiceStatus(zohoStatus: string) {
  const status = zohoStatus.toLowerCase().replace(/\s+/g, "_");
  if (status === "paid") return "paid";
  if (status === "partially_paid") return "partially_paid";
  if (status === "overdue") return "overdue";
  if (status === "void") return "void";
  return "sent";
}

/**
 * The invoices listed on a Zoho sales order (detail record only), or null when the record does not
 * carry the list (Zoho's list endpoints leave it out), so a missing list is never read as "deleted".
 */
export function zohoInvoicesOf(salesOrder: Record<string, unknown>): ZohoInvoiceRef[] | null {
  if (!Array.isArray(salesOrder["invoices"])) return null;
  return (salesOrder["invoices"] as Record<string, unknown>[]).map((invoice) => ({
    invoiceId: String(invoice["invoice_id"] ?? ""),
    number: String(invoice["invoice_number"] ?? ""),
    status: String(invoice["status"] ?? "").toLowerCase(),
    total: amountOrNull(invoice["total"]),
    balance: amountOrNull(invoice["balance"]),
    ...(/^\d{4}-\d{2}-\d{2}/.test(String(invoice["date"] ?? "")) ? { date: String(invoice["date"]).slice(0, 10) } : {}),
  })).filter((invoice) => invoice.invoiceId);
}

/**
 * What Zoho Books says about a sales order's invoice, in the form the database's delivery note check
 * takes (private.delivery_note_gate). `listed` comes from the sales order, `books` from Books' own
 * invoice record. An amount Zoho left out stays null, so it can never read as zero.
 */
export type ZohoInvoiceFacts =
  | { read: true; live_invoices: number; invoice_id?: string; invoice_number?: string; status?: string; total?: number | null; balance?: number | null; payment_made?: number | null; credits_applied?: number | null; write_off_amount?: number | null }
  | { read: false; error: string };

export function zohoInvoiceFacts(listed: ZohoInvoiceRef[], books: Record<string, unknown> | null): ZohoInvoiceFacts {
  const live = listed.filter((invoice) => invoice.status !== "void");
  if (live.length !== 1) return { read: true, live_invoices: live.length };
  const invoice = live[0]!;
  if (!books) return { read: false, error: "Zoho Books did not return the invoice" };
  if (String(books["invoice_id"] ?? "") !== invoice.invoiceId) return { read: false, error: "Zoho Books returned a different invoice" };
  return {
    read: true, live_invoices: 1, invoice_id: invoice.invoiceId,
    invoice_number: String(books["invoice_number"] ?? "") || invoice.number,
    status: String(books["status"] ?? "").toLowerCase(),
    total: amountOrNull(books["total"]), balance: amountOrNull(books["balance"]),
    payment_made: amountOrNull(books["payment_made"]), credits_applied: amountOrNull(books["credits_applied"]), write_off_amount: amountOrNull(books["write_off_amount"]),
  };
}

export type InvoiceDecision =
  | { action: "track"; invoice: ZohoInvoiceRef }
  | { action: "create"; reason: "automatic" | "approved" }
  | { action: "lost"; status: "void" | "deleted"; number: string }
  | { action: "await_approval" };

/**
 * What to do about a confirmed order's invoice, given what the website recorded and what Zoho
 * lists now: keep tracking the live invoice; record that a known invoice was voided/deleted in
 * Zoho; create the first invoice automatically; create another only after admin approval.
 */
export function invoiceDecision(record: InvoiceRecord | null, invoices: ZohoInvoiceRef[]): InvoiceDecision {
  const live = invoices.find((invoice) => invoice.status !== "void");
  if (live) return { action: "track", invoice: live };
  if (record?.zohoInvoiceId && !["void", "deleted"].includes(record.status)) {
    const voided = invoices.find((invoice) => invoice.invoiceId === record.zohoInvoiceId);
    return { action: "lost", status: voided ? "void" : "deleted", number: record.invoiceNumber ?? voided?.number ?? "" };
  }
  if (record?.adminApproved) return { action: "create", reason: "approved" };
  if (!record || record.autoAttempts < 1) return { action: "create", reason: "automatic" };
  return { action: "await_approval" };
}

/* ---------------------------------------------------------------------------------------------
 * Zoho's API budget: calls a day for the organization by Zoho Inventory plan (Free 1,000, Standard 2,000,
 * Professional 5,000). Webhooks bring Zoho's changes at once,
 * so the scheduled re-check of everything runs hourly, and the site pauses its Zoho calls for an
 * hour once Zoho reports the daily limit, instead of failing call after call.
 * ------------------------------------------------------------------------------------------- */

export const INBOUND_POLL_EVERY_MINUTES = 60;
export const DAILY_LIMIT_PAUSE_MINUTES = 60;

/** Zoho's "maximum call rate limit" (daily API budget used up) message. */
export const isZohoDailyLimitError = (message: string) => /exceeded the maximum call rate limit|maximum call rate limit of/i.test(message);

/** Whether the scheduled full re-check from Zoho is due (none yet, or the last one is an hour old). */
export function inboundPollDue(lastAt: string | null | undefined, nowMs: number, everyMinutes = INBOUND_POLL_EVERY_MINUTES) {
  const last = Date.parse(lastAt ?? "");
  return !Number.isFinite(last) || nowMs - last >= everyMinutes * 60_000 - 30_000;
}

export type ContactBuyer = { company?: string | null; gstin?: string | null };

/** Whether two website accounts buy as the same business (or both as a person): company and GSTIN alike, blank equals blank. */
export function sameBuyer(a: ContactBuyer, b: ContactBuyer) {
  const plain = (value: string | null | undefined) => (value ?? "").replace(/\s+/g, " ").trim().toLowerCase();
  return plain(a.company) === plain(b.company) && plain(a.gstin) === plain(b.gstin);
}

/**
 * Which Zoho contact a website account without a link takes (31 Dec 2026). Accounts without an email reach Zoho under
 * an address made from their phone, so two accounts with one phone find the same contact. `owners`: the account each
 * contact already belongs to. Same buyer: share it. Nobody's: take it. All belong to other buyers: make a new one.
 */
export function pickZohoContact(me: ContactBuyer, contactIds: string[], owners: Map<string, ContactBuyer>):
  { action: "share" | "take"; contactId: string } | { action: "choose"; contactIds: string[] } | { action: "create" } {
  const shared = contactIds.find((id) => owners.has(id) && sameBuyer(me, owners.get(id)!));
  if (shared) return { action: "share", contactId: shared };
  const free = contactIds.filter((id) => !owners.has(id));
  if (free.length === 1) return { action: "take", contactId: free[0]! };
  return free.length ? { action: "choose", contactIds: free } : { action: "create" };
}

/** Records opened in full each hour even when Zoho's list shows no change: a slow safety net behind the lists and webhooks. */
export const HOURLY_FULL_READS = { contacts: 2, items: 1, orders: 5 } as const;

/** Whether Zoho's list shows a record changed after the website last took it (a list row without a readable time: no). */
export function zohoListChanged(listModifiedAt: unknown, knownModifiedAt: string | null | undefined) {
  const listed = Date.parse(String(listModifiedAt ?? ""));
  if (!Number.isFinite(listed)) return false;
  const known = Date.parse(knownModifiedAt ?? "");
  return !Number.isFinite(known) || listed > known;
}

/**
 * What the hourly check opens in full (31 Dec 2026): records Zoho's list shows as changed, up to `limit`, then the
 * `extra` longest unopened. `links` come longest unopened first.
 */
export function pickFullReads<T>(links: T[], changed: (link: T) => boolean, limit: number, extra: number): T[] {
  const picked = links.filter(changed).slice(0, limit);
  const taken = new Set(picked);
  return [...picked, ...links.filter((link) => !taken.has(link)).slice(0, extra)];
}

/**
 * Whether a row of Zoho's bulk item call can stand in for opening the item: every godown in it has a real stock number
 * (a blank is not zero). Otherwise the item is opened on its own.
 */
export function bulkItemHasStock(row: Record<string, unknown> | undefined) {
  const locations = Array.isArray(row?.["locations"]) ? (row["locations"] as Record<string, unknown>[]) : [];
  return locations.length > 0 && locations.every((entry) =>
    finite(entry["location_available_stock"]) !== null || finite(entry["location_stock_on_hand"]) !== null);
}

/** Whether a pause set after Zoho's daily limit is still running. */
export function zohoPaused(pausedUntil: string | null | undefined, nowMs: number) {
  const until = Date.parse(pausedUntil ?? "");
  return Number.isFinite(until) && until > nowMs;
}

/* ---------------------------------------------------------------------------------------------
 * GST on Zoho records (B2B with a GSTIN, else B2C) and e-invoice (IRP) readiness.
 * ------------------------------------------------------------------------------------------- */

const GSTIN_PATTERN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;
/** Zoho's two-letter place codes by GST state code. */
export const ZOHO_PLACE_CODES: Record<string, string> = {
  "01": "JK", "02": "HP", "03": "PB", "04": "CH", "05": "UT", "06": "HR", "07": "DL",
  "08": "RJ", "09": "UP", "10": "BR", "11": "SK", "12": "AR", "13": "NL", "14": "MN",
  "15": "MZ", "16": "TR", "17": "ML", "18": "AS", "19": "WB", "20": "JH", "21": "OR",
  "22": "CT", "23": "MP", "24": "GJ", "26": "DN", "27": "MH", "28": "AP", "29": "KA",
  "30": "GA", "31": "LD", "32": "KL", "33": "TN", "34": "PY", "35": "AN", "36": "TS",
  "37": "AD", "38": "LA",
};

/**
 * The GST fields of a Zoho contact, sales order or invoice. A valid GSTIN makes it a registered
 * business ("business_gst", gst_no, place from the GSTIN's state); a company name without a GSTIN
 * is an unregistered business ("business_none"); anything else is a consumer.
 * Contacts carry the place as place_of_contact, orders and invoices as place_of_supply.
 */
export function zohoGstFields(rawGstin: string | null | undefined, record: "contact" | "order" | "invoice", companyName?: string | null): Record<string, string | boolean> {
  const gstin = (rawGstin ?? "").replace(/\s+/g, "").toUpperCase();
  if (!GSTIN_PATTERN.test(gstin)) return { gst_treatment: (companyName ?? "").trim() ? "business_none" : "consumer" };
  const place = ZOHO_PLACE_CODES[gstin.slice(0, 2)];
  return {
    gst_treatment: "business_gst",
    gst_no: gstin,
    ...(place ? (record === "contact" ? { place_of_contact: place } : { place_of_supply: place }) : {}),
    ...(record === "invoice" ? { is_reverse_charge_applicable: false } : {}),
  };
}

/**
 * The GST bill a Zoho Books invoice carries (7 Dec 2026: the office changed an invoice to a registered business in
 * Zoho, and the website's order kept "no GST bill"). A valid GSTIN: a GST bill to it. A business treatment without
 * one: an unregistered business. Anything else (consumer, overseas): no GST bill. Null when Zoho's answer has no
 * GST treatment, so nothing is copied.
 */
export function zohoInvoiceGstBill(invoice: Record<string, unknown>): { b2b: boolean; gstin: string | null } | null {
  const treatment = String(invoice["gst_treatment"] ?? "").trim().toLowerCase();
  if (!treatment) return null;
  const gstin = String(invoice["gst_no"] ?? "").replace(/\s+/g, "").toUpperCase();
  if (GSTIN_PATTERN.test(gstin)) return { b2b: true, gstin };
  return { b2b: treatment.startsWith("business"), gstin: null };
}

/** True when the order's GST bill is not the one its Zoho invoice carries. */
export function orderGstBillDiffers(order: { is_b2b?: boolean | null; customer_gstin?: string | null }, bill: { b2b: boolean; gstin: string | null }) {
  return Boolean(order.is_b2b) !== bill.b2b || (order.customer_gstin ?? "").replace(/\s+/g, "").toUpperCase() !== (bill.gstin ?? "");
}

/** The body of Zoho's "update sales order address" call (Commerce: salesorders/{id}/address/{type}). */
export type ZohoOrderAddress = { attention: string; address: string; street2: string; city: string; state: string; zip: string; country: string; phone: string };

/**
 * A website order's own copy of its address (orders.shipping_address) as that body; null when the
 * copy lacks the street, city, state or PIN. street2 is sent empty because the copy has none:
 * whatever the contact's address held there (its landmark) belongs to another address.
 */
export function zohoOrderAddress(shippingAddress: unknown): ZohoOrderAddress | null {
  const copy = shippingAddress && typeof shippingAddress === "object" ? shippingAddress as Record<string, unknown> : {};
  const text = (key: string) => String(copy[key] ?? "").trim();
  const address = text("line"), city = text("city"), state = text("state"), zip = text("pin");
  if (!address || !city || !state || !zip) return null;
  return { attention: text("name"), address, street2: "", city, state, zip, country: "India", phone: text("phone") };
}

const zohoPlaceKey = (address: Record<string, unknown>) => [address["address"], address["city"], address["state"], address["zip"]]
  .map((part) => String(part ?? "").replace(/\s+/g, " ").trim().toLowerCase()).join("|");
const zohoAddressFields = (value: unknown) => (value && typeof value === "object" ? value as Record<string, unknown> : {});

/** The same place: street, city, state and PIN. Phone, street2 and country don't count: the contact's address has no phone. */
export const sameZohoPlace = (a: unknown, b: unknown) => zohoPlaceKey(zohoAddressFields(a)) === zohoPlaceKey(zohoAddressFields(b));

/** The same person at the same place. */
export const sameZohoAddress = (a: unknown, b: unknown) => sameZohoPlace(a, b)
  && String(zohoAddressFields(a)["attention"] ?? "").replace(/\s+/g, " ").trim().toLowerCase() === String(zohoAddressFields(b)["attention"] ?? "").replace(/\s+/g, " ").trim().toLowerCase();

/** Which addresses of a Zoho sales order differ from the order's own. An order to the contact's address needs no write. */
export function zohoAddressesToUpdate(salesOrder: Record<string, unknown>, address: ZohoOrderAddress) {
  return (["shipping", "billing"] as const).filter((type) => !sameZohoAddress(salesOrder[`${type}_address`], address));
}

/** Those of `types` a sales order or invoice still holds as its contact's copy: nobody set them for this order. */
export function zohoAddressesFromContact(record: Record<string, unknown>, contact: Record<string, unknown>, types: readonly ("shipping" | "billing")[]) {
  return types.filter((type) => sameZohoAddress(record[`${type}_address`], contact[`${type}_address`]));
}

/** A Zoho address as the body of its "update address" calls; null when it lacks the street, city, state or PIN. */
export function zohoAddressBody(value: unknown): ZohoOrderAddress | null {
  const fields = zohoAddressFields(value);
  const text = (key: string) => String(fields[key] ?? "").trim();
  const address = text("address"), city = text("city"), state = text("state"), zip = text("zip");
  if (!address || !city || !state || !zip) return null;
  return { attention: text("attention"), address, street2: text("street2"), city, state, zip, country: text("country") || "India", phone: text("phone") };
}

/** Which addresses to copy from a sales order to its invoice: those it has that the invoice shows differently. */
export function zohoInvoiceAddressesToCopy(invoice: Record<string, unknown>, salesOrder: Record<string, unknown>) {
  return (["shipping", "billing"] as const).filter((type) => zohoAddressBody(salesOrder[`${type}_address`]) && !sameZohoAddress(invoice[`${type}_address`], salesOrder[`${type}_address`]));
}

const zohoOrderValue = (salesOrder: Record<string, unknown>, key: string) => String(salesOrder[key] ?? "").toLowerCase();

const zohoOrderShipped = (salesOrder: Record<string, unknown>) => /^(partially_)?(shipped|fulfilled|delivered)$/.test(zohoOrderValue(salesOrder, "shipped_status"));
const zohoOrderStatus = (salesOrder: Record<string, unknown>) => zohoOrderValue(salesOrder, "order_status") || zohoOrderValue(salesOrder, "status");

/**
 * Void, or closed with the goods gone: its address no longer matters, whatever it says. Closed alone
 * is not enough, because Zoho closes a sales order as soon as it is invoiced (seen live, 3 Nov 2026).
 */
export function zohoOrderFinished(salesOrder: Record<string, unknown>) {
  const status = zohoOrderStatus(salesOrder);
  return ["void", "cancelled"].includes(status) || (["closed", "fulfilled"].includes(status) && zohoOrderShipped(salesOrder));
}

/** Whether a Zoho sales order's address can still be written: not void, closed, invoiced or shipped. */
export function zohoOrderAddressOpen(salesOrder: Record<string, unknown>) {
  if (["void", "cancelled", "closed", "fulfilled"].includes(zohoOrderStatus(salesOrder))) return false;
  if (!["", "null", "not_invoiced"].includes(zohoOrderValue(salesOrder, "invoiced_status"))) return false;
  return !zohoOrderShipped(salesOrder);
}

export type EinvoiceInput = {
  gstin: string | null | undefined;
  legalName: string | null | undefined;
  address: { line?: string | null; city?: string | null; state?: string | null; pin?: string | null };
  lines: { name: string; hsn: string | null | undefined }[];
};

/**
 * What a B2B invoice still lacks for the Invoice Registration Portal (IRN + QR): a valid GSTIN,
 * the legal name, a complete billing address with a 6-digit PIN, and a 6- or 8-digit HSN on every
 * line. Empty = ready.
 */
export function einvoiceProblems(input: EinvoiceInput): string[] {
  const problems: string[] = [];
  const gstin = (input.gstin ?? "").replace(/\s+/g, "").toUpperCase();
  if (!GSTIN_PATTERN.test(gstin)) problems.push("buyer GSTIN missing or invalid");
  if ((input.legalName ?? "").trim().length < 2) problems.push("buyer legal name missing");
  if (!(input.address.line ?? "").trim()) problems.push("billing address line missing");
  if (!(input.address.city ?? "").trim()) problems.push("billing city missing");
  if (!(input.address.state ?? "").trim()) problems.push("billing state missing");
  if (!/^[1-9][0-9]{5}$/.test((input.address.pin ?? "").trim())) problems.push("billing PIN code must be 6 digits");
  for (const line of input.lines) {
    const hsn = (line.hsn ?? "").replace(/\s+/g, "");
    if (!/^(\d{6}|\d{8})$/.test(hsn)) problems.push(`HSN of ${line.name || "an item"} must be 6 or 8 digits (now "${hsn || "none"}")`);
  }
  return problems;
}
