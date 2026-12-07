// The invoice on WhatsApp after payment (owner, 7 Dec 2026: "After payment received invoice get in whatsapp to customer").
//
// Two ways, both with the Zoho Books invoice (the GST invoice the customer also gets by email):
// 1. Automatic: when a payment is confirmed and Zoho Books makes the invoice, the server sends the invoice PDF on
//    WhatsApp through the WhatsApp Cloud API (Meta) with a template Meta approved. Off until the owner has the WhatsApp
//    Business number, the approved template and the two keys on the server (the same keys as price alerts).
// 2. One tap, works today: on a paid order, head office or the godown taps "Send invoice on WhatsApp"; WhatsApp opens
//    with the customer's number and a message holding the invoice link (Zoho's secure link opens the invoice and its PDF
//    without a login). It goes from their own WhatsApp.
// These rules have no app imports, so the tests and the server use them as is.

import { GRAPH_API_VERSION, rupeeText, whatsappNumber } from "./price-alert-rules.ts";

export const WHATSAPP_INVOICE_KEY = "whatsapp_invoice";

export type WhatsappInvoiceSettings = {
  /** Send the invoice automatically when the payment is confirmed (needs the WhatsApp keys and an approved template). */
  auto: boolean;
  /** The name of the template Meta approved (Utility, header: Document). */
  templateName: string;
  templateLanguage: string;
  /** When automatic sending was switched on: only orders from then get it (never a backlog). */
  since: string;
};

export const DEFAULT_WHATSAPP_INVOICE: WhatsappInvoiceSettings = { auto: false, templateName: "grain_bazar_invoice", templateLanguage: "en", since: "" };

/** The template to create in Meta's WhatsApp Manager (shown to the admin, word for word). */
export const SUGGESTED_INVOICE_TEMPLATE = {
  name: "grain_bazar_invoice",
  category: "Utility",
  language: "English (en)",
  header: "Document",
  body: "Hello {{1}}, we have received your payment of {{2}} for order {{3}}. Your invoice {{4}} is attached. Thank you for buying from Grain Bazar.",
} as const;

export function cleanWhatsappInvoiceSettings(value: unknown): WhatsappInvoiceSettings {
  const v = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const name = typeof v["templateName"] === "string" ? v["templateName"].trim().toLowerCase().replace(/[^a-z0-9_]/g, "").slice(0, 120) : "";
  const language = typeof v["templateLanguage"] === "string" ? v["templateLanguage"].trim() : "";
  return {
    auto: v["auto"] === true,
    templateName: name || DEFAULT_WHATSAPP_INVOICE.templateName,
    templateLanguage: /^[a-z]{2}(_[A-Z]{2})?$/.test(language) ? language : "en",
    since: typeof v["since"] === "string" && Number.isFinite(Date.parse(v["since"])) ? v["since"] : "",
  };
}

/** Why automatic sending can't be switched on, or "". */
export function whatsappInvoiceProblem(s: WhatsappInvoiceSettings, keysReady: boolean) {
  if (!s.auto) return "";
  if (!keysReady) return "Automatic sending needs the WhatsApp keys on the server first (WHATSAPP_CLOUD_TOKEN and WHATSAPP_PHONE_NUMBER_ID)";
  if (!s.templateName) return "Enter the name of the template Meta approved";
  return "";
}

/** A paid order's invoice, for the message. */
export type PaidInvoice = { customer: string; orderNo: string; total: number; invoiceNumber: string; invoiceUrl: string; godown: string; pickup: boolean };

/** The template's four values, in order: name, amount, order, invoice number. */
export function invoiceTemplateValues(o: PaidInvoice) {
  const first = o.customer.trim().split(/\s+/)[0] || "Customer";
  return [first, rupeeText(o.total), o.orderNo, o.invoiceNumber || o.orderNo];
}

/** "Invoice-CLKINV0712260432.pdf": the file name the customer sees in WhatsApp. */
export function invoicePdfName(invoiceNumber: string, orderNo = "") {
  const base = (invoiceNumber || orderNo || "invoice").replace(/[^A-Za-z0-9-]/g, "");
  return `Invoice-${base || "GrainBazar"}.pdf`;
}

/** Zoho's secure invoice link, only when it is an https link (Zoho returns it with a trailing space). */
export function cleanInvoiceUrl(url: unknown) {
  const text = typeof url === "string" ? url.trim() : "";
  return /^https:\/\/[^\s]+$/.test(text) ? text : "";
}

/** The message for the one-tap share: payment received, the invoice link, where to collect. */
export function invoiceShareText(o: PaidInvoice) {
  const first = o.customer.trim().split(/\s+/)[0];
  const lines = [
    first ? `Hello ${first},` : "Hello,",
    `We have received your payment of ${rupeeText(o.total)} for Grain Bazar order ${o.orderNo}. Thank you!`,
    o.invoiceUrl ? `Your invoice ${o.invoiceNumber}: ${o.invoiceUrl}` : `Your invoice number is ${o.invoiceNumber}.`,
    o.pickup ? `Collect your goods at ${o.godown || "our godown"}; show the QR code on the invoice.` : "We will tell you when it is on the way.",
    "- Grain Bazar",
  ];
  return lines.join("\n");
}

/** WhatsApp with the message ready: to the customer's number when we have one, else WhatsApp asks whom to send it to. */
export function whatsappShareLink(phone: string | null | undefined, text: string) {
  const to = whatsappNumber(phone);
  return `https://wa.me/${to}?text=${encodeURIComponent(text)}`;
}

/** Upload the invoice PDF to WhatsApp (Cloud API media), which answers with the media id the message uses. */
export function whatsappMediaUrl(phoneNumberId: string) {
  return `https://graph.facebook.com/${GRAPH_API_VERSION}/${encodeURIComponent(phoneNumberId)}/media`;
}

/** The template message with the invoice PDF as its document header. */
export function whatsappInvoiceRequest(input: {
  token: string; phoneNumberId: string; to: string; templateName: string; language: string; mediaId: string; fileName: string; values: string[];
}) {
  const body = {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to: whatsappNumber(input.to),
    type: "template",
    template: {
      name: input.templateName,
      language: { code: input.language || "en" },
      components: [
        { type: "header", parameters: [{ type: "document", document: { id: input.mediaId, filename: input.fileName } }] },
        { type: "body", parameters: input.values.map((text) => ({ type: "text", text })) },
      ],
    },
  };
  return {
    url: `https://graph.facebook.com/${GRAPH_API_VERSION}/${encodeURIComponent(input.phoneNumberId)}/messages`,
    init: { method: "POST", headers: { authorization: `Bearer ${input.token}`, "content-type": "application/json" }, body: JSON.stringify(body) },
  };
}

/** What WhatsApp answered to the upload: the media id, else a short reason (never the key). */
export function whatsappMediaOutcome(status: number, json: unknown): { ok: true; id: string } | { ok: false; reason: string } {
  const v = json && typeof json === "object" ? (json as Record<string, unknown>) : {};
  const id = typeof v["id"] === "string" ? v["id"] : "";
  if (status >= 200 && status < 300 && id) return { ok: true, id };
  const error = v["error"] && typeof v["error"] === "object" ? (v["error"] as Record<string, unknown>) : {};
  const message = typeof error["message"] === "string" ? error["message"] : "";
  return { ok: false, reason: `WhatsApp refused the invoice file (HTTP ${status})${message ? `: ${message.slice(0, 200)}` : ""}` };
}
