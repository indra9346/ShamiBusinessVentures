import type { LorryRow } from "./registers.ts";

/*
 * Delay notice (client, 14 Dec 2026, with the handwritten note on PO-0211260148: "5 days credit, profit 4777,
 * 4777/5 = 955.4/day, late 4 days → 3821.6"): on a lorry the customer paid late, head office makes a link to send on
 * WhatsApp showing the delay and what it cost us. The link never expires, opens anywhere without signing in, has the
 * invoice date and the product in its address, and each open is counted.
 *
 * The page is the customer's side only: their invoices, payments, the dates and the delay. It never carries the
 * vendor, the purchase price, what we paid or our TDS. Head office may leave out the working (earning a day), and then
 * only the loss is shown.
 */

export type DelayNoticeInvoice = { number: string; date: string; dueDate: string; salesOrder: string; amount: number; tds: number; balance: number };
export type DelayNoticeReceipt = { number: string; date: string; amount: number; tds: number; mode: string; reference: string; invoice: string };

export type DelayNoticeSnapshot = {
  v: 1;
  seller: string;
  customer: string;
  product: string;
  quantity: number;
  invoices: DelayNoticeInvoice[];
  receipts: DelayNoticeReceipt[];
  invoiceTotal: number;
  customerTds: number;
  received: number;
  balance: number;
  /** Lorry date: the day the credit starts (as the office's ledger counts it). */
  start: string;
  due: string;
  /** Paid in full on (blank while money is still due). */
  end: string;
  stillDue: boolean;
  /** The day the page was made (days late so far counts to here while money is still due). */
  asOf: string;
  creditDays: number | null;
  daysTaken: number | null;
  daysLate: number;
  /** Shown only when head office keeps the working on the page. */
  perDay: number | null;
  delayCost: number;
  showWorking: boolean;
  madeAt: string;
};

export const SELLER = "Grain Bazar · Shami Business Ventures Private Limited";
export const DELAY_PATH = "/delay";

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const isDay = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d);
const round2 = (n: number) => Math.round(n * 100) / 100;

/** The first product of the lorry (its items read "Sugar" or "Sugar, Rice"). */
export const lorryProduct = (r: Pick<LorryRow, "items">) => (r.items || "").split(",")[0]!.trim() || "Goods";

/** "Sugar S1 (50 kg)" → "sugar-s1-50-kg": words only, at most 30 letters. */
export function slugWords(text: string) {
  return text.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 30).replace(/-+$/g, "") || "goods";
}

/** 8 letters and digits nobody can guess (crypto in the browser and in Node). */
export function randomPart(length = 8) {
  const letters = "abcdefghijkmnpqrstuvwxyz23456789";
  const bytes = new Uint8Array(length);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => letters[b % letters.length]).join("");
}

/**
 * The link's address: the invoice date, the product, the invoice and a random part, e.g.
 * 03-dec-2026-sugar-inv0312260148-k3x9q2mf. It never changes once made, so a link already sent keeps working.
 */
export function delayNoticeSlug(r: Pick<LorryRow, "items" | "invoices" | "start">, random = randomPart()) {
  const inv = r.invoices[0];
  const day = isDay(inv?.date ?? "") ? inv!.date : r.start;
  const date = isDay(day) ? `${day.slice(8, 10)}-${MONTHS[Number(day.slice(5, 7)) - 1]}-${day.slice(0, 4)}` : "undated";
  const invoice = (inv?.number ?? "").toLowerCase().replace(/[^a-z0-9]/g, "") || "invoice";
  return `${date}-${slugWords(lorryProduct(r))}-${invoice}-${random}`;
}

/** What the address says, for the page title and the WhatsApp preview: "Sugar · 03 Dec 2026". */
export function slugTitle(slug: string) {
  const parts = slug.toLowerCase().split("-");
  if (parts.length < 6 || !/^\d{2}$/.test(parts[0]!) || !MONTHS.includes(parts[1]!) || !/^\d{4}$/.test(parts[2]!)) return null;
  const product = parts.slice(3, -2).map((w) => (/^\d/.test(w) ? w : w[0]!.toUpperCase() + w.slice(1))).join(" ");
  const month = parts[1]![0]!.toUpperCase() + parts[1]!.slice(1);
  return { product, date: `${parts[0]} ${month} ${parts[2]}`, invoice: parts.at(-2)!.toUpperCase() };
}

/** The page as it is sent: the customer's side of the lorry, with the dates and the delay. */
export function delaySnapshot(r: LorryRow, opts: { showWorking: boolean; today: string; madeAt: string }): DelayNoticeSnapshot {
  const invoiceTotal = round2(r.invoices.reduce((a, i) => a + i.total, 0));
  const balance = round2(r.invoices.reduce((a, i) => a + i.balance, 0));
  return {
    v: 1,
    seller: SELLER,
    customer: r.customer,
    product: lorryProduct(r),
    quantity: r.quantity,
    invoices: r.invoices.map((i) => ({ number: i.number, date: i.date, dueDate: i.dueDate, salesOrder: i.salesOrder, amount: i.total, tds: i.tds, balance: i.balance })),
    receipts: r.receipts.map((p) => ({ number: p.number, date: p.date, amount: p.amount, tds: p.tds, mode: p.mode, reference: p.reference, invoice: p.invoice })),
    invoiceTotal,
    customerTds: r.customerTds,
    received: r.received,
    balance,
    start: r.start,
    due: r.due,
    end: r.end,
    stillDue: !r.end,
    asOf: opts.today,
    creditDays: r.creditDays,
    daysTaken: r.daysTaken,
    daysLate: Math.max(0, r.daysLate ?? 0),
    perDay: opts.showWorking ? r.profitPerDay : null,
    delayCost: r.delayCost ?? 0,
    showWorking: opts.showWorking,
    madeAt: opts.madeAt,
  };
}

/** The ledger has moved on since the page was made (paid since, more days late, a new payment): offer Update page. */
export function snapshotIsOld(s: DelayNoticeSnapshot, r: LorryRow) {
  return s.daysLate !== Math.max(0, r.daysLate ?? 0) || Math.abs(s.delayCost - (r.delayCost ?? 0)) > 0.005 || s.end !== r.end
    || Math.abs(s.received - r.received) > 0.005 || s.invoices.length !== r.invoices.length;
}

const dmy = (d: string) => (isDay(d) ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : d || "—");
const rupees = (n: number) => `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** The WhatsApp message (head office still taps send in WhatsApp). */
export function delayMessage(s: DelayNoticeSnapshot, url: string) {
  const invoices = s.invoices.map((i) => i.number).join(", ");
  const dated = s.invoices[0] ? dmy(s.invoices[0].date) : dmy(s.start);
  const when = s.stillDue
    ? `Due ${dmy(s.due)}, ${rupees(s.balance)} still to pay: ${s.daysLate} days late so far.`
    : `Due ${dmy(s.due)}, paid in full ${dmy(s.end)}: ${s.daysLate} days late (credit ${s.creditDays ?? "—"} days).`;
  const loss = s.showWorking && s.perDay !== null
    ? `Our loss from the delay: ${rupees(s.delayCost)} (${rupees(s.perDay)} a day × ${s.daysLate} days).`
    : `Our loss from the delay: ${rupees(s.delayCost)}.`;
  return [
    `Dear ${s.customer},`,
    `Payment delay on invoice ${invoices} (${s.product}${s.quantity ? ` · ${s.quantity.toLocaleString("en-IN")}` : ""}) dated ${dated}.`,
    when,
    loss,
    `Details: ${url}`,
    `— ${s.seller}`,
  ].join("\n");
}

/** A WhatsApp number from a Zoho contact's mobile or phone: 98450 12345 → 919845012345 (India); "" when not a phone. */
export function whatsappNumber(raw: string) {
  const digits = (raw || "").replace(/\D/g, "").replace(/^0+/, "");
  if (digits.length === 10 && /^[6-9]/.test(digits)) return `91${digits}`;
  if (digits.length === 12 && digits.startsWith("91") && /^[6-9]/.test(digits.slice(2))) return digits;
  return "";
}

/** wa.me opens WhatsApp with the message ready: to the customer's number when known, else WhatsApp asks whom to send it to. */
export const whatsappLink = (number: string, text: string) => `https://wa.me/${number}?text=${encodeURIComponent(text)}`;

/** The timeline drawn on the page: credit days (green) then the late days (red), as parts of the whole. */
export function delayBar(s: Pick<DelayNoticeSnapshot, "creditDays" | "daysLate">) {
  const credit = Math.max(0, s.creditDays ?? 0);
  const late = Math.max(0, s.daysLate);
  const total = credit + late;
  if (!total) return { credit: 100, late: 0 };
  const latePart = Math.round((late / total) * 1000) / 10;
  return { credit: Math.round((100 - latePart) * 10) / 10, late: latePart };
}

/** Reads a saved page back (anything unexpected → null, so the public page shows "not found" rather than breaking). */
export function readSnapshot(raw: unknown): DelayNoticeSnapshot | null {
  if (!raw || typeof raw !== "object") return null;
  const s = raw as Partial<DelayNoticeSnapshot>;
  if (s.v !== 1 || typeof s.customer !== "string" || !Array.isArray(s.invoices) || !Array.isArray(s.receipts) || typeof s.delayCost !== "number") return null;
  return s as DelayNoticeSnapshot;
}

