// Zoho Books bank feed matched by UTR (owner, 15 Dec 2026: "the same 897 reference number, both must match … if it's a
// pre-order it doesn't match"; "need automatic match should happen based on UTR").
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  advancesToRecord, applyAdvanceBody, bankLineOf, isMoneyIn, matchBody, parseBankFeedState, recentCheck, sameZohoPayment, skipNote, suggestionOf,
  utrCandidates, websitePaymentFor, withMatched, zohoAdvancePaymentBody, zohoMatchFor, zohoPaymentReadOf, type SitePayment,
} from "../src/lib/bank-feed-match.ts";

const upiLine = bankLineOf({
  transaction_id: "4001", date: "2026-12-14", amount: 21624, debit_or_credit: "debit",
  description: "UPI/CR/663540855897/N J Vam/SBIN/njvam@ybl/Payment from PhonePe", reference_number: "",
});
const neftLine = bankLineOf({
  transaction_id: "4002", date: "2026-12-15", amount: 48654, debit_or_credit: "debit",
  description: "NEFT/HDFCH01475559684/M R COMMERCIALS/HDFC0000001", reference_number: "",
});

function pay(over: Partial<SitePayment>): SitePayment {
  return {
    id: "p1", orderId: "o1", orderNo: "CLK-577522-141226-120242", orderStatus: "Delivered", status: "Paid", amount: 21624,
    txnRef: "663540855897", zohoPaymentId: "z1", ...over,
  };
}

test("the UTR is read from UPI and NEFT bank lines, nothing else", () => {
  assert.deepEqual(utrCandidates(upiLine.description), ["663540855897"]);
  assert.deepEqual(utrCandidates(neftLine.description), ["HDFCH01475559684"]);
  assert.deepEqual(utrCandidates("UPI/CR/730109637918/RAGHAVEN/UTIB/raghu@okaxis/UPI"), ["730109637918"]);
  assert.deepEqual(utrCandidates("Interest credit Q3"), []);
  assert.equal(upiLine.debitOrCredit, "debit");
  assert.equal(upiLine.transactionId, "4001");
});

test("a bank line is the one checked website payment with the same UTR and amount (the ₹21,624 · …897 case)", () => {
  const decision = websitePaymentFor(upiLine, [pay({}), pay({ id: "p2", txnRef: "730109637918", amount: 5406 })]);
  assert.equal(decision.kind, "payment");
  assert.equal(decision.kind === "payment" && decision.payment.id, "p1");
  assert.equal(decision.kind === "payment" && decision.utr, "663540855897");
  // NEFT UTR as typed by the customer in small letters.
  const neft = websitePaymentFor(neftLine, [pay({ id: "p3", txnRef: "hdfch01475559684", amount: 48654, orderStatus: "Accepted", zohoPaymentId: null })]);
  assert.equal(neft.kind === "payment" && neft.payment.id, "p3");
});

test("left for a person: other amount, two orders, not checked yet, cancelled, no UTR, unknown UTR, money out", () => {
  const reason = (payments: SitePayment[], line = upiLine) => {
    const d = websitePaymentFor(line, payments);
    return d.kind === "skip" ? d.reason : "payment";
  };
  assert.equal(reason([pay({ amount: 21000 })]), "amount_differs");
  assert.equal(reason([pay({}), pay({ id: "p2", orderNo: "CLK-2" })]), "several");
  assert.equal(reason([pay({ status: "Pending" })]), "not_confirmed");
  assert.equal(reason([pay({ status: "Rejected" }), pay({ id: "p2" })]), "payment", "a rejected try with the same UTR does not block the checked one");
  assert.equal(reason([pay({ orderStatus: "Cancelled" })]), "cancelled");
  assert.equal(reason([pay({})], bankLineOf({ transaction_id: "9", amount: 100, debit_or_credit: "debit", description: "CASH DEPOSIT" })), "no_utr");
  assert.equal(reason([pay({ txnRef: "111111111111" })]), "no_payment");
  assert.equal(reason([pay({})], { ...upiLine, debitOrCredit: "credit" }), "money_out");
  assert.equal(reason([pay({})], { ...upiLine, type: "withdrawal", debitOrCredit: "debit" }), "money_out");
  const note = websitePaymentFor(upiLine, [pay({ amount: 1 })]);
  assert.match(note.kind === "skip" ? skipNote(note) : "", /different amount/);
});

test("money in, as Zoho lists a bank account's lines: a debit (the live IDFC-CLK deposits), or its type", () => {
  assert.equal(isMoneyIn({ type: "", debitOrCredit: "debit" }), true, "15 Dec 2026: the 13 deposits waiting on IDFC-CLK said debit");
  assert.equal(isMoneyIn({ type: "", debitOrCredit: "credit" }), false);
  assert.equal(isMoneyIn({ type: "deposit", debitOrCredit: "credit" }), true, "Zoho's type decides when it gives one");
  assert.equal(isMoneyIn({ type: "withdrawal", debitOrCredit: "debit" }), false);
  assert.equal(isMoneyIn({ type: "", debitOrCredit: "" }), true, "unknown: Zoho's own suggestions keep the direction");
});

test("the Zoho payment matched is the only one with the same UTR and amount, or the website's own", () => {
  const rows = [
    suggestionOf({ transaction_id: "z1", transaction_type: "customer_payment", reference_number: "663540855897", amount: 21624, debit_or_credit: "debit" }),
    suggestionOf({ transaction_id: "inv9", transaction_type: "invoice", reference_number: "663540855897", amount: 21624 }),
    suggestionOf({ transaction_id: "z7", transaction_type: "customer_payment", reference_number: "999", amount: 21624 }),
  ];
  assert.equal(zohoMatchFor(rows, "663540855897", 21624)?.transactionId, "z1");
  assert.equal(zohoMatchFor(rows, "663540855897", 21625), null, "another amount is never matched");
  const twice = [...rows, suggestionOf({ transaction_id: "z2", transaction_type: "customer_payment", reference_number: "663540855897", amount: 21624 })];
  assert.equal(zohoMatchFor(twice, "663540855897", 21624), null, "two that could be it: a person decides");
  assert.equal(zohoMatchFor(twice, "663540855897", 21624, "z2")?.transactionId, "z2", "unless one is the website's own Zoho payment");
  assert.deepEqual(matchBody(rows[0]!), { transactions_to_be_matched: [{ transaction_id: "z1", transaction_type: "customer_payment" }] });
});

test("a pre-order's payment goes to Zoho as the customer's advance: no invoice, godown account, UTR as reference", () => {
  const body = zohoAdvancePaymentBody(
    { amount: 48654, reference: "HDFCH01475559684", date: "2026-12-15", mode: "banktransfer", method: "NEFT" },
    { customerId: "c1", orderNo: "CLK-577522-151226-001105", salesOrderNumber: "SO-CLK-0042", placeOfSupply: "KA" },
    { accountId: "3579709000000000900", accountName: "IDFC-CLK", setAt: "", setBy: "" },
  );
  assert.deepEqual(body["invoices"], []);
  assert.equal(body["reference_number"], "HDFCH01475559684");
  assert.equal(body["account_id"], "3579709000000000900");
  assert.equal(body["amount"], 48654);
  assert.equal(body["place_of_supply"], "KA");
  assert.match(String(body["description"]), /pre-order CLK-577522-151226-001105 · sales order SO-CLK-0042/);
  assert.equal(zohoAdvancePaymentBody({ amount: 1, reference: "x", date: "", mode: "", method: "" }, { customerId: "c", orderNo: "o", salesOrderNumber: "" }, null)["account_id"], undefined);
});

test("only checked payments not yet in Zoho become advances", () => {
  const rows = [
    { id: "a", status: "Paid", txnRef: "730109637918", amount: 5406, zohoPaymentId: null, pushedToInvoice: null },
    { id: "b", status: "Paid", txnRef: "737548017380", amount: 5406, zohoPaymentId: "z9", pushedToInvoice: null },
    { id: "c", status: "Paid", txnRef: "", amount: 5406, zohoPaymentId: null, pushedToInvoice: null },
    { id: "d", status: "Pending", txnRef: "1", amount: 5406, zohoPaymentId: null, pushedToInvoice: null },
    { id: "e", status: "Paid", txnRef: "2", amount: 5406, zohoPaymentId: null, pushedToInvoice: "inv1" },
  ];
  assert.deepEqual(advancesToRecord(rows).map((row) => row.id), ["a"]);
  const found = sameZohoPayment([{ paymentId: "z5", reference: "730109637918", amount: 5406, customerId: "c1" }], "730109637918", 5406, "c1");
  assert.equal(found?.paymentId, "z5", "one already in Zoho (a lost reply) is noted, not posted again");
  assert.equal(sameZohoPayment([{ paymentId: "z5", reference: "730109637918", amount: 5406, customerId: "c2" }], "730109637918", 5406, "c1"), null);
});

test("the advance is applied to the invoice with everything else Zoho holds kept", () => {
  const read = zohoPaymentReadOf({
    customer_id: "c1", payment_mode: "banktransfer", amount: 48654, date: "2026-12-15", reference_number: "HDFCH01475559684",
    description: "Advance", account_id: "900", invoices: [],
  });
  assert.equal(read.unused, 48654, "no unused_amount from Zoho: amount less what is applied");
  const body = applyAdvanceBody(read, "inv1", 48654);
  assert.deepEqual(body?.["invoices"], [{ invoice_id: "inv1", amount_applied: 48654 }]);
  assert.equal(body?.["account_id"], "900");
  assert.equal(body?.["reference_number"], "HDFCH01475559684");
  assert.equal(applyAdvanceBody({ ...read, unused: 100 }, "inv1", 48654), null, "used elsewhere in Zoho: a person looks");
  assert.equal(applyAdvanceBody({ ...read, invoices: [{ invoiceId: "inv1", applied: 48654 }] }, "inv1", 48654), null, "already applied");
});

test("matching state: on by default, off only when switched off, newest matches first", () => {
  assert.equal(parseBankFeedState(null).auto, true);
  assert.equal(parseBankFeedState({ auto: false }).auto, false);
  const old = [{ id: "1", date: "", amount: 1, utr: "", orderNo: "", status: "matched" as const, note: "", at: "a", accountName: "" }];
  assert.deepEqual(withMatched(old, [{ ...old[0]!, id: "2" }]).map((row) => row.id), ["2", "1"]);
});

test("Zoho is asked about an unmatched line again after 2 hours, not every run; a newly recorded payment at once", () => {
  const now = Date.parse("2026-12-15T12:00:00Z");
  const line = { id: "4002", date: "2026-12-15", amount: 48654, utr: "HDFCH01475559684", orderNo: "CLK-1", status: "waiting" as const, note: "", checkedAt: "2026-12-15T11:00:00Z" };
  assert.equal(recentCheck(line, "CLK-1", true, now), line);
  assert.equal(recentCheck({ ...line, checkedAt: "2026-12-15T09:59:00Z" }, "CLK-1", true, now), null, "older than 2 hours");
  assert.equal(recentCheck(line, "CLK-2", true, now), null, "another order now has this UTR");
  assert.equal(recentCheck({ ...line, status: "recording" }, "CLK-1", true, now), null, "its payment is in Zoho now: try at once");
  assert.equal(recentCheck({ ...line, status: "recording" }, "CLK-1", false, now)?.status, "recording");
  assert.equal(recentCheck(undefined, "CLK-1", true, now), null);
});

test("wired in: advances before the invoice, applied not re-posted, matched every 15 minutes, permissions asked", () => {
  const fns = readFileSync(new URL("../src/lib/zoho-commerce.functions.ts", import.meta.url), "utf8");
  assert.match(fns, /if \(!invoicing && order\.order_status !== "Cancelled" && !ZOHO_CLOSED_ORDER_STATES\.includes\(zohoStatus\(\)\)\)\s*await recordZohoAdvances\(/);
  assert.match(fns, /const settled = website\.filter\(\(payment\) => !unapplied\.has\(payment\.id\)\);/);
  assert.match(fns, /paymentsToRecord\(settled, /);
  assert.match(fns, /invoices\/\$\{encodeURIComponent\(invoiceId\)\}\/credits`, "POST"/);
  assert.match(fns, /banktransactions\/uncategorized\/\$\{encodeURIComponent\(line\.transactionId\)\}\/match`/);
  const route = readFileSync(new URL("../src/routes/api.zoho.sync.ts", import.meta.url), "utf8");
  assert.match(route, /runZohoBankFeedCron/);
  const scopes = readFileSync(new URL("../src/lib/zoho-commerce-mode.ts", import.meta.url), "utf8");
  assert.match(scopes, /"ZohoBooks\.banking\.CREATE", "ZohoBooks\.customerpayments\.UPDATE"/);
});
