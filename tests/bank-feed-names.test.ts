// Names on the bank feed and the payment lists (owner, 15 Dec 2026: "after matching automatically the names are not
// getting … need the names also accurately"). The narrations are the shapes Zoho Books lists for the IDFC FIRST
// Challakere account (UTRs and account numbers made up here).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { namesMissing, namesOn, payerFromNarration, payerKey, payerMatches, withNames, type BankFeedLineState } from "../src/lib/bank-feed-match.ts";

const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("who paid, read from the bank line as the bank wrote it", () => {
  assert.equal(payerFromNarration("UPI/CR/111484794461/SAI PAVA/ICIC/9000000000@ybl/UPI Pay"), "SAI PAVA");
  assert.equal(payerFromNarration("UPI/CR/209608540330/G R GAGA/KKBK/g.gagan/Grain Bazar CLK123456789012345678"), "G R GAGA");
  assert.equal(payerFromNarration("NEFT/HDFCH01475559684/M R COMMERCIALS/HDFC0001234/M R COMMERCIALS C/O M R COMMERCIALS"), "M R COMMERCIALS");
  assert.equal(payerFromNarration("IMPS/P2A/512345678901/RAMESH K/SBIN/remark"), "RAMESH K");
  assert.equal(payerFromNarration("RTGS/UTIBR52026121500012345/SRI LAKSHMI TRADERS/UTIB0000001"), "SRI LAKSHMI TRADERS");
  assert.equal(payerFromNarration("IFT/12345678901/SHAMI BUSINESS VENTU/1234567/AddMoney IFT"), "SHAMI BUSINESS VENTU");
  // Nothing to read: no name, or not a transfer the bank names.
  assert.equal(payerFromNarration("Cash deposit at branch"), "");
  assert.equal(payerFromNarration("UPI/CR/111484794461"), "");
  assert.equal(payerFromNarration(""), "");
  assert.equal(payerFromNarration(undefined), "");
});

test("same person or business: the bank's 8-letter UPI names, initials, firms", () => {
  const same: [string, string, string?][] = [
    ["SAI PAVA", "Sai Pavan", "SAI PAVAN TRADERS"],
    ["G R GAGA", "Gagan"],
    ["K SHANKA", "Shankar"],
    ["N J Vam", "vamshi Krishna nj"],
    ["N J VAMS", "vamshi Krishna nj"],
    ["M R COMMERCIALS", "Mallikarjun", "MR COMMERCIALS"],
    ["RAMESH K", "Ramesh"],
    ["SAIRAM T", "Someone", "Sairam Traders"],
  ];
  for (const [payer, customer, business] of same) assert.equal(payerMatches(payer, customer, business), "same", `${payer} / ${customer} / ${business ?? ""}`);
});

test("a different name is flagged, and common words alone never make a match", () => {
  const different: [string, string, string?][] = [
    ["SAVITHA", "Sairam", "SAIRAM TRADERS"],
    ["SAI PAVA", "Sairam", "SAIRAM TRADERS"],
    ["RAGHAVEN", "Raghu Guptha"],
    ["Anil Kumar P V", "Indra Kumar"],
    ["SRI LAKSHMI TRADERS", "Ravi", "Sri Venkateshwara Traders"],
    ["SHAMI BUSINESS VENTU", "Indra Kumar"],
  ];
  for (const [payer, customer, business] of different) assert.equal(payerMatches(payer, customer, business), "different", `${payer} / ${customer} / ${business ?? ""}`);
  assert.equal(payerMatches("", "Ramesh"), "", "the bank gave no name");
  assert.equal(payerMatches("RAMESH", "", undefined), "", "no customer name to compare");
});

test("names on a line, and the key a payer is kept under", () => {
  assert.deepEqual(namesOn({ customer: " Sairam ", business: "SAIRAM TRADERS" }, "SAVITHA"), { customer: "Sairam", business: "SAIRAM TRADERS", nameMatch: "different" });
  assert.deepEqual(namesOn({ customer: "Shankar", business: "" }, "K SHANKA"), { customer: "Shankar", nameMatch: "same" });
  assert.deepEqual(namesOn(undefined, "K SHANKA"), {});
  assert.equal(payerKey(" hdfch01475559684 ", 48654), "HDFCH01475559684|4865400");
  assert.equal(payerKey("111484794461", 98.04), "111484794461|9804");
});

test("lines matched before names were kept get them: from the orders, and the bank lines Zoho lists as matched", () => {
  const line = (orderNo: string, utr: string, amount: number, extra: Partial<BankFeedLineState> = {}): BankFeedLineState & { at: string; accountName: string } =>
    ({ id: utr, date: "2026-12-15", amount, utr, orderNo, status: "matched", note: "", at: "2026-12-15T09:50:00Z", accountName: "IDFC-CLK", ...extra });
  const rows = [
    line("CLK-1", "111484794461", 48654),
    line("CLK-2", "091990383317", 27030),
    line("CLK-3", "222222222222", 1000),
    line("CLK-4", "333333333333", 500, { payer: "RAMESH K", customer: "Ramesh", nameMatch: "same" }),
  ];
  assert.equal(namesMissing(rows), true);
  const orders = [
    { order_no: "CLK-1", customer_name: "Sai Pavan", business_legal_name: "SAI PAVAN TRADERS" },
    { order_no: "CLK-2", customer_name: "Sairam", business_legal_name: "SAIRAM TRADERS" },
  ];
  // Zoho not asked (or it refused): customers filled, payers asked for again next time.
  const notAsked = withNames(rows, orders, null);
  assert.equal(notAsked[0]!.payer, undefined);
  assert.equal(notAsked[0]!.customer, "Sai Pavan");
  assert.equal(notAsked[0]!.nameMatch, "");
  assert.equal(namesMissing(notAsked), true);
  // Zoho asked: the payer by UTR and amount; a line Zoho did not list gets "" and is never asked about again.
  const payers = new Map([[payerKey("111484794461", 48654), "SAI PAVA"], [payerKey("091990383317", 27030), "SAVITHA"], [payerKey("222222222222", 999), "WRONG AMOUNT"]]);
  const filled = withNames(rows, orders, payers);
  assert.deepEqual([filled[0]!.payer, filled[0]!.customer, filled[0]!.business, filled[0]!.nameMatch], ["SAI PAVA", "Sai Pavan", "SAI PAVAN TRADERS", "same"]);
  assert.deepEqual([filled[1]!.payer, filled[1]!.nameMatch], ["SAVITHA", "different"]);
  assert.deepEqual([filled[2]!.payer, filled[2]!.customer], ["", ""], "order gone, amount differs: nothing invented");
  assert.equal(filled[3], rows[3], "a line with its names is left as it is");
  assert.equal(namesMissing(filled), false);
});

test("the matching run keeps the names, and both payment lists show them", () => {
  const run = read("src/lib/zoho-commerce.functions.ts");
  assert.match(run, /const payer = payerFromNarration\(line\.description\);/);
  assert.match(run, /select\("id,order_no,order_status,customer_name,business_legal_name"\)/);
  assert.match(run, /state\.matched = await matchedWithNames\(db, state\.matched, accounts, region, organizationId, token\);/);
  assert.match(run, /filter_by: "Status\.Matched"/);
  const panel = read("src/components/panel/BankFeedMatchPanel.tsx");
  assert.match(panel, /<th className="px-3 py-2 font-medium">Customer<\/th>/);
  assert.match(panel, /<th className="px-3 py-2 font-medium">Paid by \(bank\)<\/th>/);
  const upi = read("src/routes/admin.upi-payments.tsx");
  assert.match(upi, /<th className="px-2 py-2">Customer<\/th><th className="px-2 py-2 text-right">Amount<\/th><th className="px-2 py-2">UTR<\/th><th className="px-2 py-2">Paid by \(bank\)<\/th>/);
  assert.match(upi, /const bankLine = bankLines\.lineFor\(s\.utr, s\.amount\);/);
  assert.match(upi, /<th className="px-2 py-2">In the bank<\/th>/);
});
