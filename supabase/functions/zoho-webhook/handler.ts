// Parks a Zoho webhook call in public.zoho_webhook_inbox. The signature is checked later by the website, which holds
// the webhook secret, so no secret has to be copied here. The limits below stop a stranger who finds this address from
// filling the database: the website deletes anything badly signed on its next run.
// No imports, so the tests can run it directly.

export const MAX_BODY_BYTES = 256_000;
export const MAX_WAITING = 300;
const SIGNATURE_SHAPE = /^[A-Za-z0-9+/=_-]{40,128}$/;
const ZOHO_ID = /^\d{6,25}$/;

/**
 * Purchase orders, vendor bills, payments made, payments received and credit notes may come without a signature (their
 * Zoho workflow rules, 14 Dec 2026, carry no secret): the website only marks its copy of that one document to read again
 * from Zoho and uses nothing else in the call, so a stranger can at most cause a re-read. Sales orders, invoices and
 * items still need Zoho's signature. Keep in step with REREAD_HINT_KINDS in src/lib/zoho-webhook-inbox.ts.
 */
const HINT_IDS: Record<string, string[]> = {
  purchaseorder: ["purchaseorder_id"], purchase_order: ["purchaseorder_id"],
  bill: ["bill_id"],
  // Zoho's workflow webhooks send {"vendor_payment": {"vendor_payment_id"}} and {"customer_payment": {"customer_payment_id"}}.
  vendorpayment: ["payment_id", "vendorpayment_id", "vendor_payment_id"], vendor_payment: ["payment_id", "vendorpayment_id", "vendor_payment_id"],
  payment: ["payment_id", "customer_payment_id"], customerpayment: ["payment_id", "customer_payment_id"], customer_payment: ["payment_id", "customer_payment_id"],
  creditnote: ["creditnote_id"], credit_note: ["creditnote_id"],
};
const SIGNED_ONLY = ["salesorder", "sales_order", "salesorder_id", "invoice", "item", "item_id"];

/** True when an unsigned body only names a purchase order, bill, payment or credit note by its Zoho id. */
export function isRereadHintBody(body: string): boolean {
  const candidates: unknown[] = [];
  try {
    candidates.push(JSON.parse(body));
  } catch {
    for (const value of new URLSearchParams(body).values()) {
      try {
        candidates.push(JSON.parse(value));
      } catch {
        // not JSON
      }
    }
  }
  return candidates.some((candidate) => {
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) return false;
    const record = candidate as Record<string, unknown>;
    if (SIGNED_ONLY.some((key) => key in record)) return false;
    return Object.entries(HINT_IDS).some(([key, idFields]) => {
      const inner = record[key];
      if (!inner || typeof inner !== "object") return false;
      return idFields.some((field) => ZOHO_ID.test(String((inner as Record<string, unknown>)[field] ?? "")));
    });
  });
}

export type InboxEnvironment = {
  url: string | undefined;
  serviceKey: string | undefined;
  fetch: typeof fetch;
};

const reply = (status: number, body: Record<string, unknown>) => Response.json(body, { status });

export async function handleInboxRequest(request: Request, environment: InboxEnvironment): Promise<Response> {
  if (request.method !== "POST") return reply(405, { error: "Method not allowed" });
  const signature = (request.headers.get("x-zoho-webhook-signature") ?? "").trim();
  const signed = SIGNATURE_SHAPE.test(signature);
  if (!signed && signature) return reply(401, { error: "Unauthorized" });
  const body = await request.text();
  if (!body) return reply(signed ? 400 : 401, { error: signed ? "Empty body" : "Unauthorized" });
  if (new TextEncoder().encode(body).length > MAX_BODY_BYTES) return reply(413, { error: "Too large" });
  // Unsigned: only a purchase order, bill, payment or credit note named by its Zoho id (see HINT_IDS).
  if (!signed && !isRereadHintBody(body)) return reply(401, { error: "Unauthorized" });

  const { url, serviceKey } = environment;
  if (!url || !serviceKey) {
    console.error("zoho-webhook: SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY is missing");
    return reply(500, { error: "Not set up" });
  }
  const table = `${url.replace(/\/+$/, "")}/rest/v1/zoho_webhook_inbox`;
  const headers = { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` };

  const waiting = await environment.fetch(`${table}?select=id`, {
    headers: { ...headers, Prefer: "count=exact", Range: "0-0" },
  });
  if (!waiting.ok) {
    console.error("zoho-webhook: could not count the inbox", waiting.status);
    return reply(500, { error: "Could not store" });
  }
  const count = Number((waiting.headers.get("content-range") ?? "").split("/")[1]);
  // 503 makes Zoho try again later instead of losing the call.
  if (!Number.isFinite(count) || count >= MAX_WAITING) return reply(503, { error: "Inbox full" });

  const stored = await environment.fetch(table, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json", Prefer: "return=minimal" },
    body: JSON.stringify({
      body,
      signature: signed ? signature : "",
      content_type: (request.headers.get("content-type") ?? "").slice(0, 200) || null,
      query: new URL(request.url).search.slice(1, 2001),
    }),
  });
  if (!stored.ok) {
    console.error("zoho-webhook: could not store the call", stored.status);
    return reply(500, { error: "Could not store" });
  }
  return reply(200, { ok: true, queued: true });
}
