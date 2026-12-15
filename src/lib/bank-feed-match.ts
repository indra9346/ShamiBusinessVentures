/*
 * Zoho Books bank feed matched by UTR (client, 15 Dec 2026: "need automatic match should happen based on UTR"; "same
 * … reference number, both must match … if it's a pre-order it doesn't match").
 *
 * A bank line in Zoho (e.g. "UPI/CR/663540855897/N J Vam/SBIN/…/Payment from PhonePe" or
 * "NEFT/HDFCH01475559684/M R COMMERCIALS/…") carries the customer's UTR. Grain Bazar holds the same UTR on the
 * admin-confirmed website payment, and records that payment in Zoho Books with the UTR as its reference number. When the
 * bank line, the website payment and the Zoho payment agree on the UTR and the amount, the bank line is matched in Zoho,
 * with no one pressing Match.
 *
 * Pre-orders: their invoice waits for the goods (spec 7.4), and payments used to reach Zoho only on the invoice, so the
 * bank line had nothing to match. Their payment is now recorded in Zoho at once as the customer's advance (a customer
 * payment with no invoice yet, deposited to the godown's account), and applied to the invoice when it is made, never
 * recorded twice.
 *
 * Pure rules only (tested in tests/bank-feed-match.test.ts); the Zoho calls are in zoho-commerce.functions.ts.
 */
import type { DepositAccount } from "./deposit-accounts.ts";
import { extractRefs, sameRef } from "./bank-statement.ts";

export const BANK_FEED_STATE_KEY = "zoho_bank_feed_match";
/** The 15-minute job runs it at most this often (Zoho counts calls per day); "Match now" any time. */
export const BANK_FEED_EVERY_MS = 29 * 60_000;
/** Zoho calls are counted per day: matches tried per run. */
export const BANK_FEED_MAX_MATCHES = 25;
/** A line Zoho could not match (or a payment being recorded) is asked about again after this, not every run. */
export const BANK_FEED_RECHECK_MS = 2 * 60 * 60_000;

const paise = (amount: number) => Math.round(Number(amount) * 100);
const clean = (value: unknown) => (typeof value === "string" ? value : typeof value === "number" ? String(value) : "").trim();

/** The UTRs in a bank line (bank-statement.ts rules: a 12-digit UPI/IMPS number, or a 12-22 letter-and-digit NEFT/RTGS UTR). */
export function utrCandidates(...texts: unknown[]): string[] {
  return [...new Set(texts.flatMap((text) => extractRefs(clean(text))))];
}

export type BankLine = {
  transactionId: string;
  date: string;
  amount: number;
  /** Zoho's transaction_type (deposit, withdrawal, …), when it gives one. */
  type: string;
  /** From the bank account's side: money in is "debit" (seen live on IDFC-CLK, 15 Dec 2026). */
  debitOrCredit: string;
  description: string;
  reference: string;
};

/** A Zoho bank transaction row, as GET /banktransactions lists it. */
export function bankLineOf(row: Record<string, unknown>): BankLine {
  return {
    transactionId: clean(row["transaction_id"]),
    date: clean(row["date"]).slice(0, 10),
    amount: Number(row["amount"]) || 0,
    type: clean(row["transaction_type"]).toLowerCase(),
    debitOrCredit: clean(row["debit_or_credit"]).toLowerCase(),
    description: clean(row["description"]) || clean(row["payee"]),
    reference: clean(row["reference_number"]),
  };
}

const MONEY_IN_TYPES = new Set(["deposit", "customer_payment", "sales_without_invoices", "owner_contribution", "interest_income", "other_income", "sales_return"]);
const MONEY_OUT_TYPES = new Set(["withdrawal", "expense", "vendor_payment", "card_payment", "owner_drawings", "expense_refund", "refund"]);

/**
 * Money into the bank account. Zoho's own type says it when it gives one; else its debit/credit, which Zoho gives from
 * the bank account's side, so money in is a "debit" (first live run, 15 Dec 2026: all 13 deposits waiting on IDFC-CLK
 * said "debit" and were wrongly passed over as money out).
 */
export function isMoneyIn(line: Pick<BankLine, "type" | "debitOrCredit">) {
  if (MONEY_IN_TYPES.has(line.type)) return true;
  if (MONEY_OUT_TYPES.has(line.type)) return false;
  return line.debitOrCredit !== "credit";
}

export type SitePayment = {
  id: string;
  orderId: string;
  orderNo: string;
  orderStatus: string;
  /** The website payment's own status: only "Paid" (checked by the office) is in Zoho. */
  status: string;
  amount: number;
  txnRef: string;
  zohoPaymentId: string | null;
  /** The order's customer, and their business when they gave one (names on the bank feed lines). */
  customer?: string | undefined;
  business?: string | undefined;
};

export type SkipReason = "money_out" | "no_utr" | "no_payment" | "not_confirmed" | "amount_differs" | "several" | "cancelled";

export type LineDecision =
  | { kind: "payment"; payment: SitePayment; utr: string }
  | { kind: "skip"; reason: SkipReason; utr?: string | undefined; orderNo?: string | undefined };

/**
 * The one website payment a bank line is: the same UTR (bank-statement.ts sameRef) and the same amount to the paisa,
 * checked by the office. One transfer pays one order, so two payments with the line's UTR, or a different amount, is
 * left for a person.
 */
export function websitePaymentFor(line: BankLine, payments: SitePayment[]): LineDecision {
  if (!isMoneyIn(line)) return { kind: "skip", reason: "money_out" };
  const refs = utrCandidates(line.description, line.reference);
  if (!refs.length) return { kind: "skip", reason: "no_utr" };
  const same = payments.filter((payment) => payment.txnRef.trim() && refs.some((ref) => sameRef(ref, payment.txnRef)));
  if (!same.length) return { kind: "skip", reason: "no_payment", utr: refs[0] };
  const paid = same.filter((payment) => payment.status === "Paid");
  if (!paid.length) return { kind: "skip", reason: "not_confirmed", utr: same[0]!.txnRef.trim().toUpperCase(), orderNo: same[0]!.orderNo };
  const utr = paid[0]!.txnRef.trim().toUpperCase();
  if (paid.length > 1) return { kind: "skip", reason: "several", utr, orderNo: paid.map((p) => p.orderNo).join(", ") };
  const payment = paid[0]!;
  if (paise(payment.amount) !== paise(line.amount)) return { kind: "skip", reason: "amount_differs", utr, orderNo: payment.orderNo };
  if (payment.orderStatus === "Cancelled") return { kind: "skip", reason: "cancelled", utr, orderNo: payment.orderNo };
  return { kind: "payment", payment, utr };
}

export type ZohoSuggestion = {
  transactionId: string;
  transactionType: string;
  reference: string;
  amount: number;
  debitOrCredit: string;
};

/** A row of GET /banktransactions/uncategorized/{id}/match. */
export function suggestionOf(row: Record<string, unknown>): ZohoSuggestion {
  return {
    transactionId: clean(row["transaction_id"]),
    transactionType: clean(row["transaction_type"]),
    reference: clean(row["reference_number"]),
    amount: Number(row["amount"]) || 0,
    debitOrCredit: clean(row["debit_or_credit"]).toLowerCase(),
  };
}

/** Documents Zoho lists but never matches directly (it would make a new payment instead). */
const NOT_MATCHED_DIRECTLY = new Set(["invoice", "bill", "creditnote", "credit_note", "vendor_credit", "salesorder", "purchaseorder"]);

/**
 * The one Zoho transaction to match: the website payment's own Zoho payment when Zoho lists it, else the only one with the
 * same UTR as its reference and the same amount; none, or two that could be it, and a person looks.
 */
export function zohoMatchFor(suggestions: ZohoSuggestion[], utr: string, amount: number, zohoPaymentId: string | null = null): ZohoSuggestion | null {
  const fit = suggestions.filter((row) => row.transactionId
    && !NOT_MATCHED_DIRECTLY.has(row.transactionType.toLowerCase())
    && sameRef(row.reference, utr)
    && paise(row.amount) === paise(amount));
  const own = zohoPaymentId ? fit.filter((row) => row.transactionId === zohoPaymentId) : [];
  if (own.length === 1) return own[0]!;
  return fit.length === 1 ? fit[0]! : null;
}

/** The match call's body: exactly the row Zoho suggested. */
export function matchBody(row: ZohoSuggestion) {
  return { transactions_to_be_matched: [{ transaction_id: row.transactionId, transaction_type: row.transactionType }] };
}

export type AdvanceInput = { amount: number; reference: string; date: string; mode: string; method: string };

/** A pre-order's payment as the customer's advance: no invoice yet, in the godown's account, the UTR as its reference. */
export function zohoAdvancePaymentBody(
  payment: AdvanceInput,
  input: { customerId: string; orderNo: string; salesOrderNumber: string; placeOfSupply?: string },
  account: DepositAccount | null,
): Record<string, unknown> {
  const so = input.salesOrderNumber ? ` · sales order ${input.salesOrderNumber}` : "";
  const place = (input.placeOfSupply ?? "").trim();
  return {
    customer_id: input.customerId,
    payment_mode: payment.mode,
    amount: payment.amount,
    date: payment.date,
    reference_number: payment.reference,
    description: `Advance for Grain Bazar pre-order ${input.orderNo}${so} · ${payment.method || "website payment"} · UTR ${payment.reference}`,
    invoices: [],
    ...(account ? { account_id: account.accountId } : {}),
    // Zoho Books India asks where an advance's goods go; the sales order's own place.
    ...(place ? { place_of_supply: place } : {}),
  };
}

/** What Zoho says of a customer payment (GET /customerpayments/{id}). */
export type ZohoPaymentRead = {
  customerId: string;
  mode: string;
  amount: number;
  unused: number;
  date: string;
  reference: string;
  description: string;
  accountId: string;
  invoices: { invoiceId: string; applied: number }[];
};

export function zohoPaymentReadOf(row: Record<string, unknown>): ZohoPaymentRead {
  const invoices = Array.isArray(row["invoices"]) ? row["invoices"] as Record<string, unknown>[] : [];
  const amount = Number(row["amount"]) || 0;
  const unusedRaw = row["unused_amount"];
  return {
    customerId: clean(row["customer_id"]),
    mode: clean(row["payment_mode"]),
    amount,
    unused: unusedRaw == null || clean(unusedRaw) === "" ? amount - invoices.reduce((sum, inv) => sum + (Number(inv["amount_applied"]) || 0), 0) : Number(unusedRaw) || 0,
    date: clean(row["date"]).slice(0, 10),
    reference: clean(row["reference_number"]),
    description: clean(row["description"]),
    accountId: clean(row["account_id"]),
    invoices: invoices.map((inv) => ({ invoiceId: clean(inv["invoice_id"]), applied: Number(inv["amount_applied"]) || 0 })).filter((inv) => inv.invoiceId),
  };
}

/**
 * The advance applied to the order's invoice (PUT /customerpayments/{id}): everything as Zoho holds it, with this invoice
 * added. null when the advance has less unused money than the invoice needs (used elsewhere in Zoho: a person looks).
 */
export function applyAdvanceBody(read: ZohoPaymentRead, invoiceId: string, amount: number): Record<string, unknown> | null {
  if (read.invoices.some((inv) => inv.invoiceId === invoiceId)) return null;
  if (paise(read.unused) < paise(amount)) return null;
  return {
    customer_id: read.customerId,
    payment_mode: read.mode,
    amount: read.amount,
    date: read.date,
    reference_number: read.reference,
    description: read.description,
    ...(read.accountId ? { account_id: read.accountId } : {}),
    invoices: [...read.invoices.map((inv) => ({ invoice_id: inv.invoiceId, amount_applied: inv.applied })), { invoice_id: invoiceId, amount_applied: amount }],
  };
}

/** Website payments to record as advances: verified, with a UTR, not yet in Zoho, not on an invoice. */
export function advancesToRecord<T extends { status: string; txnRef: string; amount: number; zohoPaymentId: string | null; pushedToInvoice: string | null }>(payments: T[]): T[] {
  return payments.filter((payment) => payment.status === "Paid" && payment.txnRef.trim() && paise(payment.amount) > 0 && !payment.zohoPaymentId && !payment.pushedToInvoice);
}

/** An existing Zoho payment that is this one (recorded earlier and the reply lost, or entered by the accountant). */
export function sameZohoPayment(rows: { paymentId: string; reference: string; amount: number; customerId: string }[], utr: string, amount: number, customerId: string) {
  return rows.find((row) => row.paymentId && sameRef(row.reference, utr) && paise(row.amount) === paise(amount)
    && (!row.customerId || !customerId || row.customerId === customerId)) ?? null;
}

/*
 * Names (owner, 15 Dec 2026: "after matching automatically the names are not getting … need the names also accurately").
 * The bank line names who paid: "UPI/CR/<UTR>/<name>/<bank>/…", "NEFT/<UTR>/<name>/<IFSC>/…", "IMPS/P2A/<UTR>/<name>/…",
 * "IFT/<ref>/<name>/…" (IDFC FIRST, as Zoho Books lists it). The website order names who ordered. Both are kept on the
 * line, with whether they agree, so the office sees a payment made from someone else's account.
 */
const NARRATION_KINDS = new Set(["UPI", "NEFT", "IMPS", "RTGS", "IFT", "NFT"]);
const NARRATION_SKIP = new Set(["CR", "DR", "P2A", "P2M", "P2P", "MOB", "INB", "IB"]);

/** The payer's name as the bank wrote it ("" when the line does not say). UPI names are cut to 8 letters by the bank. */
export function payerFromNarration(description: unknown): string {
  const parts = clean(description).split("/").map((part) => part.trim());
  if (parts.length < 3 || !NARRATION_KINDS.has(parts[0]!.toUpperCase())) return "";
  for (const part of parts.slice(1)) {
    if (!part || NARRATION_SKIP.has(part.toUpperCase()) || /\d{6,}/.test(part) || !/[A-Za-z]/.test(part)) continue;
    const name = part.replace(/[^A-Za-z .&'-]+/g, " ").replace(/\s+/g, " ").trim();
    return name.length >= 2 ? name.slice(0, 60) : "";
  }
  return "";
}

/** Words that say nothing about who it is: titles, business words and very common family names. */
const WEAK_WORDS = new Set([
  "MR", "MRS", "MS", "DR", "SRI", "SHRI", "SMT", "KUM", "THE", "AND", "CO", "COMPANY", "PVT", "PRIVATE", "LTD", "LIMITED", "LLP",
  "TRADERS", "TRADING", "TRADE", "ENTERPRISES", "ENTERPRISE", "AGENCIES", "AGENCY", "STORES", "STORE", "COMMERCIALS",
  "COMMERCIAL", "SONS", "BROTHERS", "BROS", "INDUSTRIES", "MART", "CENTRE", "CENTER", "GENERAL", "KIRANA", "WHOLESALE",
  "KUMAR", "GOWDA", "REDDY", "RAO", "SHETTY", "NAIK", "SINGH", "SHARMA", "PATIL", "BHAT", "GUPTA", "GUPTHA", "SWAMY",
  "MURTHY", "PRASAD", "BABU", "DEVI", "BAI", "NAIDU",
]);
/** Letters only, in capitals, with initials written apart ("N J") joined ("NJ"). */
function nameWords(name: string): string[] {
  const words = name.toUpperCase().replace(/[^A-Z]+/g, " ").trim().split(" ").filter(Boolean);
  const out: string[] = [];
  let initials = false;
  for (const word of words) {
    if (word.length === 1 && initials) out[out.length - 1] += word;
    else out.push(word);
    initials = word.length === 1;
  }
  return out;
}

export type NameMatch = "same" | "different" | "";

/**
 * Whether the bank's payer is the customer (or their business): a distinctive word in both, or the same letters, with
 * the bank's last word allowed to be cut short (UPI keeps 8 letters: "K SHANKA" is Shankar, "N J Vam" is Vamshi).
 * Titles, business words and common family names alone never make a match. "" when the bank gives no name.
 */
export function payerMatches(payer: string, ...names: (string | null | undefined)[]): NameMatch {
  const bank = nameWords(payer);
  if (!bank.join("")) return "";
  const bankCompact = bank.join("");
  const last = bank[bank.length - 1]!;
  for (const name of names) {
    const theirs = nameWords(name ?? "");
    const compact = theirs.join("");
    if (!compact) continue;
    if (compact === bankCompact || (bankCompact.length >= 6 && compact.startsWith(bankCompact))) return "same";
    const strong = (word: string) => word.length >= 3 && !WEAK_WORDS.has(word);
    if (bank.some((word) => strong(word) && theirs.includes(word))) return "same";
    if (strong(last) && theirs.some((word) => word.length > last.length && word.startsWith(last) && !WEAK_WORDS.has(word))) return "same";
  }
  return names.some((name) => nameWords(name ?? "").length) ? "different" : "";
}

export type BankFeedLineState = {
  id: string;
  date: string;
  amount: number;
  utr: string;
  orderNo: string;
  status: "matched" | "recording" | "waiting" | "skipped" | "failed";
  note: string;
  /** When Zoho was last asked about it (or the order's sync was asked to record its payment). */
  checkedAt?: string | undefined;
  /** Who paid, as the bank line says it (UPI cuts it to 8 letters). */
  payer?: string | undefined;
  /** Who ordered: the website order's customer, and their business when they gave one. */
  customer?: string | undefined;
  business?: string | undefined;
  /** Whether the payer is the customer or their business ("" when the bank line gives no name). */
  nameMatch?: NameMatch | undefined;
};

/**
 * The last run's word on this line, kept without asking Zoho again: the same order, not matched for a reason Zoho gave
 * (or its payment still being recorded), asked less than 2 hours ago. "Match now" asks again whatever this says.
 */
export function recentCheck(previous: BankFeedLineState | undefined, orderNo: string, hasZohoPayment: boolean, nowMs: number) {
  if (!previous || previous.orderNo !== orderNo || !previous.checkedAt) return null;
  const fits = hasZohoPayment ? previous.status === "waiting" || previous.status === "failed" : previous.status === "recording";
  const age = nowMs - Date.parse(previous.checkedAt);
  return fits && Number.isFinite(age) && age >= 0 && age < BANK_FEED_RECHECK_MS ? previous : null;
}

/** The names on a line: who ordered (the website order) and whether the bank's payer is them. */
export function namesOn(order: { customer?: string | undefined; business?: string | undefined } | undefined, payer: string) {
  if (!order) return {};
  const customer = clean(order.customer);
  const business = clean(order.business);
  return { ...(customer ? { customer } : {}), ...(business ? { business } : {}), nameMatch: payerMatches(payer, customer, business) };
}

/** The key a bank line's payer is kept under: its UTR and amount to the paisa. */
export const payerKey = (utr: string, amount: number) => `${clean(utr).toUpperCase()}|${paise(amount)}`;

/**
 * Lines matched before names were kept (the first run, 15 Dec 2026) get them now: who ordered from the orders, who paid
 * from the bank lines Zoho lists as matched (payers). Without payers (Zoho not asked, or it refused) the payer stays
 * unknown and is asked for next time; asked and not found, it is "" and never asked again.
 */
export function withNames<T extends BankFeedLineState>(rows: T[], orders: { order_no: string; customer_name: string | null; business_legal_name: string | null }[], payers: Map<string, string> | null): T[] {
  return rows.map((row) => {
    if (row.payer !== undefined && row.customer !== undefined) return row;
    const order = orders.find((item) => item.order_no === row.orderNo);
    const payer = row.payer ?? (payers ? payers.get(payerKey(row.utr, row.amount)) ?? "" : undefined);
    const names = order ? namesOn({ customer: order.customer_name ?? "", business: order.business_legal_name ?? "" }, payer ?? "") : {};
    // The orders were read: a line whose order has no name (or is gone) is not looked up again.
    return { ...row, ...(payer !== undefined ? { payer } : {}), customer: row.customer ?? "", ...names };
  });
}

/** Whether some matched line still waits for its names (Zoho is asked only then). */
export const namesMissing = (rows: BankFeedLineState[]) => rows.some((row) => row.payer === undefined || row.customer === undefined);

export type BankFeedState = {
  /** Every 15 minutes by itself; an admin can switch it off (Match now still works). */
  auto: boolean;
  lastRunAt: string;
  by: string;
  accounts: { accountId: string; accountName: string; uncategorized: number; lines: BankFeedLineState[] }[];
  matched: (BankFeedLineState & { at: string; accountName: string })[];
  problem: string;
};

export const EMPTY_BANK_FEED_STATE: BankFeedState = { auto: true, lastRunAt: "", by: "", accounts: [], matched: [], problem: "" };

export function parseBankFeedState(value: unknown): BankFeedState {
  const v = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
  const list = <T,>(x: unknown) => (Array.isArray(x) ? x as T[] : []);
  return {
    // Only an explicit "off" stops it: the owner asked for matching by itself.
    auto: v["auto"] !== false,
    lastRunAt: clean(v["lastRunAt"]),
    by: clean(v["by"]),
    accounts: list<BankFeedState["accounts"][number]>(v["accounts"]),
    matched: list<BankFeedState["matched"][number]>(v["matched"]).slice(0, 100),
    problem: clean(v["problem"]),
  };
}

/** Plain words for a line left unmatched. */
export function skipNote(decision: Extract<LineDecision, { kind: "skip" }>): string {
  switch (decision.reason) {
    case "money_out": return "Money out: not a customer payment";
    case "no_utr": return "No UTR in the bank line";
    case "no_payment": return "No website payment has this UTR (not a website order, or the UTR was not entered)";
    case "not_confirmed": return `Order ${decision.orderNo}: the payment with this UTR is not confirmed on the website yet`;
    case "amount_differs": return `Order ${decision.orderNo}: the website payment with this UTR is a different amount`;
    case "several": return `Several website payments have this UTR (${decision.orderNo}): a person decides`;
    case "cancelled": return `Order ${decision.orderNo} is cancelled: match it to its refund by hand`;
  }
}

/** The newest matches first, at most 100 kept. */
export function withMatched(previous: BankFeedState["matched"], added: BankFeedState["matched"]) {
  const seen = new Set(added.map((row) => row.id));
  return [...added, ...previous.filter((row) => !seen.has(row.id))].slice(0, 100);
}
