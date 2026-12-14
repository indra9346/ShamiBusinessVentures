/*
 * TDS (tax deducted at source) for head office (client, 14 Dec 2026, with the CA's "TDS-challans" Form 26Q sheet:
 * "implement this accurately … like how the official zoho and other firms maintain"). Pure rules, no React and no
 * database, so tests can load them in node:
 *   - the section codes the CA's sheet accepts (Income-tax Act 2025, section 393) with a suggested rate each,
 *   - the deductee and reason codes of the same sheet,
 *   - quarters, deposit and return due dates, interest for late deposit,
 *   - the Form 26Q workbook laid out exactly like the CA's sheet (tabs "Challan" and "Annexure").
 * Rates are suggestions to start from: the admin can change every rate, and the CA has the final word.
 */
import { safeSheetNames, type XlsxCell, type XlsxSheet } from "./xlsx.ts";

export type TdsSection = {
  code: string;
  nature: string;
  /** The section of the old 1961 Act, which most people still know. */
  old: string;
  /** Suggested rate % when the deductee has a PAN: company / everyone else. null = ask the CA. */
  rateCompany: number | null;
  rateOther: number | null;
  /** Shown first: payments a grain trading business usually makes. */
  common?: boolean;
  /** Rate without PAN when it is not 20% (goods, e-commerce). */
  noPanRate?: number;
};

/** In the order of the CA's sheet. */
export const TDS_SECTIONS: TdsSection[] = [
  { code: "393(1)-1(i)", nature: "Insurance commission", old: "194D", rateCompany: 10, rateOther: 2 },
  { code: "393(1)-1(ii)", nature: "Commission or brokerage", old: "194H", rateCompany: 2, rateOther: 2, common: true },
  { code: "393(1)-2(ii).D(a)", nature: "Rent of plant, machinery or equipment", old: "194I(a)", rateCompany: 2, rateOther: 2, common: true },
  { code: "393(1)-2(ii).D(b)", nature: "Rent of land, building (godown) or furniture", old: "194I(b)", rateCompany: 10, rateOther: 10, common: true },
  { code: "393(1)-3(ii)", nature: "Joint development agreement: cash payment", old: "194-IC", rateCompany: 10, rateOther: 10 },
  { code: "393(1)-3(iii)", nature: "Compensation on compulsory acquisition", old: "194LA", rateCompany: 10, rateOther: 10 },
  { code: "393(1)-4(i)", nature: "Income from mutual fund units", old: "194K", rateCompany: 10, rateOther: 10 },
  { code: "393(1)-4(ii)", nature: "Income from business trust units", old: "194LBA", rateCompany: 10, rateOther: 10 },
  { code: "393(1)-4(iii)", nature: "Income from investment fund units", old: "194LBB", rateCompany: 10, rateOther: 10 },
  { code: "393(1)-4(iv)", nature: "Income from securitisation trust", old: "194LBC", rateCompany: 10, rateOther: 10 },
  { code: "393(1)-5(i)", nature: "Interest on securities", old: "193", rateCompany: 10, rateOther: 10 },
  { code: "393(1)-5(ii).D(a)", nature: "Bank or post office interest: senior citizen", old: "194A", rateCompany: 10, rateOther: 10 },
  { code: "393(1)-5(ii).D(b)", nature: "Bank or post office interest: others", old: "194A", rateCompany: 10, rateOther: 10 },
  { code: "393(1)-5(iii)", nature: "Interest other than bank (loans, deposits)", old: "194A", rateCompany: 10, rateOther: 10, common: true },
  { code: "393(1)-6(i).D(a)", nature: "Contract work: individual or HUF (transport, loading, labour)", old: "194C", rateCompany: 1, rateOther: 1, common: true },
  { code: "393(1)-6(i).D(b)", nature: "Contract work: firm, company and others", old: "194C", rateCompany: 2, rateOther: 2, common: true },
  { code: "393(1)-6(iii).D(a)", nature: "Fees for technical services", old: "194J(a)", rateCompany: 2, rateOther: 2, common: true },
  { code: "393(1)-6(iii).D(b)", nature: "Fees for professional services, royalty, director's fees", old: "194J(b)", rateCompany: 10, rateOther: 10, common: true },
  { code: "393(1)-7", nature: "Dividend", old: "194", rateCompany: 10, rateOther: 10 },
  { code: "393(1)-8(i)", nature: "Life insurance policy payout", old: "194DA", rateCompany: 2, rateOther: 2 },
  { code: "393(1)-8(ii)", nature: "Purchase of goods (buyer turnover over ₹10 crore)", old: "194Q", rateCompany: 0.1, rateOther: 0.1, common: true, noPanRate: 5 },
  { code: "393(1)-8(iv)", nature: "Benefit or perquisite of business", old: "194R", rateCompany: 10, rateOther: 10 },
  { code: "393(1)-8(iv)-6", nature: "Benefit or perquisite of business (in kind)", old: "194R", rateCompany: 10, rateOther: 10 },
  { code: "393(1)-8(v)", nature: "Payment by e-commerce operator", old: "194-O", rateCompany: 0.1, rateOther: 0.1, noPanRate: 5 },
  { code: "393(1)-8(vi)", nature: "Transfer of virtual digital asset", old: "194S", rateCompany: 1, rateOther: 1 },
  { code: "393(1)-8(vi)-6", nature: "Transfer of virtual digital asset (in kind)", old: "194S", rateCompany: 1, rateOther: 1 },
  { code: "393(3)-1", nature: "Winnings from lottery, crossword, card game", old: "194B", rateCompany: 30, rateOther: 30 },
  { code: "393(3)-1-Note-2", nature: "Winnings from lottery (in kind)", old: "194B", rateCompany: 30, rateOther: 30 },
  { code: "393(3)-2", nature: "Winnings from online games", old: "194BA", rateCompany: 30, rateOther: 30 },
  { code: "393(3)-2-Note-2", nature: "Winnings from online games (in kind)", old: "194BA", rateCompany: 30, rateOther: 30 },
  { code: "393(3)-3", nature: "Winnings from horse races", old: "194BB", rateCompany: 30, rateOther: 30 },
  { code: "393(3)-4", nature: "Commission on sale of lottery tickets", old: "194G", rateCompany: 2, rateOther: 2 },
  { code: "393(3)-5.D(a)", nature: "Cash withdrawal (co-operative society)", old: "194N", rateCompany: 2, rateOther: 2 },
  { code: "393(3)-5.D(b)", nature: "Cash withdrawal (others)", old: "194N", rateCompany: 2, rateOther: 2 },
  { code: "393(3)-6", nature: "Other payment under section 393(3), table serial 6", old: "", rateCompany: null, rateOther: null },
  { code: "393(3)-7", nature: "Salary, bonus, interest to a partner of a firm", old: "194T", rateCompany: 10, rateOther: 10, common: true },
];
export const sectionOf = (code: string) => TDS_SECTIONS.find((s) => s.code === code) ?? null;
export const sectionLabel = (code: string) => {
  const s = sectionOf(code);
  return s ? `${s.code} · ${s.nature}${s.old ? ` (old ${s.old})` : ""}` : code;
};

/** The CA's sheet: deductee codes. */
export const DEDUCTEE_CODES: { code: string; label: string }[] = [
  { code: "01", label: "Individual" },
  { code: "03", label: "HUF" },
  { code: "05", label: "Firm / LLP" },
  { code: "07", label: "AOP" },
  { code: "08", label: "AOP (Trust)" },
  { code: "10", label: "BOI" },
  { code: "11", label: "Co-operative society" },
  { code: "12", label: "Company (public interested)" },
  { code: "13", label: "Company (not public interested)" },
  { code: "14", label: "Company (private)" },
  { code: "16", label: "Local authority" },
];
export const isCompanyCode = (code: string) => code === "12" || code === "13" || code === "14";

/** The CA's sheet: reason for no or lower deduction (blank = normal deduction). */
export const REASONS: { code: string; label: string }[] = [
  { code: "", label: "Normal deduction" },
  { code: "A", label: "A · Lower or no deduction: certificate u/s 197" },
  { code: "B", label: "B · No deduction: declaration u/s 197A (15G / 15H)" },
  { code: "C", label: "C · Higher rate: no valid PAN" },
  { code: "T", label: "T · Transporter: no deduction (PAN + declaration)" },
  { code: "Y", label: "Y · Below the threshold: no deduction" },
  { code: "S", label: "S · Software bought: no deduction" },
  { code: "Z", label: "Z · No deduction u/s 197A(1F)" },
  { code: "R", label: "R" }, { code: "N", label: "N" }, { code: "D", label: "D" }, { code: "O", label: "O" },
  { code: "M", label: "M" }, { code: "E", label: "E" }, { code: "P", label: "P" }, { code: "Q", label: "Q" },
];

/** The CA's sheet: state codes. */
export const STATES: { code: string; name: string }[] = [
  ["01", "Andaman & Nicobar"], ["02", "Andhra Pradesh"], ["03", "Arunachal Pradesh"], ["04", "Assam"], ["05", "Bihar"],
  ["06", "Chandigarh"], ["07", "Dadra and Nagar Haveli"], ["08", "Daman & Diu"], ["09", "Delhi"], ["10", "Goa"],
  ["11", "Gujarat"], ["12", "Haryana"], ["13", "Himachal Pradesh"], ["14", "Jammu & Kashmir"], ["15", "Karnataka"],
  ["16", "Kerala"], ["17", "Lakshadweep"], ["18", "Madhya Pradesh"], ["19", "Maharashtra"], ["20", "Manipur"],
  ["21", "Meghalaya"], ["22", "Mizoram"], ["23", "Nagaland"], ["24", "Odisha"], ["25", "Puducherry"], ["26", "Punjab"],
  ["27", "Rajasthan"], ["28", "Sikkim"], ["29", "Tamil Nadu"], ["30", "Tripura"], ["31", "Uttar Pradesh"],
  ["32", "West Bengal"], ["33", "Chhattisgarh"], ["34", "Uttarakhand"], ["35", "Jharkhand"], ["36", "Telangana"],
  ["37", "Ladakh"], ["99", "Overseas"],
].map(([code, name]) => ({ code: code!, name: name! }));
export const stateLabel = (code: string) => {
  const s = STATES.find((x) => x.code === code);
  return s ? `${s.code} - ${s.name}` : "";
};

// ---------- PAN, TAN, BSR, serial ----------
export const PAN_RE = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
export const TAN_RE = /^[A-Z]{4}[0-9]{5}[A-Z]$/;
export const NO_PAN = ["PANNOTAVBL", "PANAPPLIED", "PANINVALID"];
export const cleanPan = (text: string) => text.toUpperCase().replace(/\s+/g, "");
export const panProblem = (pan: string): string | null => {
  if (!pan) return "Enter the PAN (or PANNOTAVBL when the party has none)";
  if (NO_PAN.includes(pan)) return null;
  if (pan.length !== 10) return "PAN has 10 letters and numbers, like ABCDE1234F";
  return PAN_RE.test(pan) ? null : "PAN looks wrong: 5 letters, 4 numbers, 1 letter (like ABCDE1234F)";
};
export const hasPan = (pan: string) => PAN_RE.test(pan);
/** The 4th letter of a PAN tells who holds it. */
export function deducteeCodeFromPan(pan: string): string | null {
  if (!PAN_RE.test(pan)) return null;
  const kind = pan[3];
  return ({ P: "01", H: "03", F: "05", A: "07", T: "08", B: "10", L: "16", C: "13" } as Record<string, string>)[kind!] ?? null;
}
/** A GSTIN carries the PAN in characters 3-12. */
export function panFromGstin(gstin: string | null | undefined): string | null {
  const g = (gstin ?? "").toUpperCase().trim();
  if (!/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/.test(g)) return null;
  return g.slice(2, 12);
}
export const bsrProblem = (bsr: string) => (/^[0-9]{7}$/.test(bsr) ? null : "BSR code has 7 digits (on the challan receipt)");
export const serialProblem = (serial: string) => (/^[0-9]{5}$/.test(serial) ? null : "Challan serial number has 5 digits (keep leading zeros, like 01333)");
export const pinProblem = (pin: string) => (!pin || /^[1-9][0-9]{5}$/.test(pin) ? null : "PIN code has 6 digits");

// ---------- money ----------
/** TDS is rounded off to the nearest rupee. */
export const tdsOf = (amount: number, rate: number) => Math.round((amount * rate) / 100 + Number.EPSILON);
/** Suggested rate for a deductee and section (with no PAN: 20%, or 5% for goods / e-commerce, whichever is higher). */
export function suggestedRate(section: string, deducteeCode: string, pan: string, certificateRate?: number | null): number | null {
  const s = sectionOf(section);
  if (!s) return null;
  if (certificateRate !== null && certificateRate !== undefined) return certificateRate;
  const base = isCompanyCode(deducteeCode) ? s.rateCompany : s.rateOther;
  if (base === null) return null;
  if (!hasPan(pan)) return Math.max(base, s.noPanRate ?? 20);
  return base;
}

// ---------- dates (India) ----------
const pad = (n: number) => String(n).padStart(2, "0");
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** 2026-08-07 → 07-Aug-2026 (as the CA's sheet shows dates). */
export const dayText = (day: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(day);
  return m ? `${m[3]}-${MONTHS[Number(m[2]) - 1]}-${m[1]}` : "";
};
export type Quarter = 1 | 2 | 3 | 4;
/** Financial year starting year: 2026-08-07 → 2026 (FY 2026-27); 2027-02-01 → 2026. */
export const fyStartOf = (day: string) => {
  const y = Number(day.slice(0, 4)), m = Number(day.slice(5, 7));
  return m >= 4 ? y : y - 1;
};
export const fyLabel = (start: number) => `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
export const quarterOf = (day: string): Quarter => {
  const m = Number(day.slice(5, 7));
  return (m >= 4 && m <= 6 ? 1 : m >= 7 && m <= 9 ? 2 : m >= 10 && m <= 12 ? 3 : 4) as Quarter;
};
export function quarterRange(fyStart: number, q: Quarter) {
  const ranges = { 1: [`${fyStart}-04-01`, `${fyStart}-06-30`], 2: [`${fyStart}-07-01`, `${fyStart}-09-30`],
    3: [`${fyStart}-10-01`, `${fyStart}-12-31`], 4: [`${fyStart + 1}-01-01`, `${fyStart + 1}-03-31`] } as const;
  const [from, to] = ranges[q];
  return { from, to };
}
export const quarterLabel = (fyStart: number, q: Quarter) => {
  const names = { 1: "Apr–Jun", 2: "Jul–Sep", 3: "Oct–Dec", 4: "Jan–Mar" } as const;
  return `Q${q} (${names[q]}) FY ${fyLabel(fyStart)}`;
};
/** Deposit due: 7th of the next month; tax deducted in March by 30 April. */
export function depositDue(deductedOn: string) {
  const y = Number(deductedOn.slice(0, 4)), m = Number(deductedOn.slice(5, 7));
  if (m === 3) return `${y}-04-30`;
  return m === 12 ? `${y + 1}-01-07` : `${y}-${pad(m + 1)}-07`;
}
/** Quarterly return due: 31 Jul, 31 Oct, 31 Jan, 31 May. */
export function returnDue(fyStart: number, q: Quarter) {
  return { 1: `${fyStart}-07-31`, 2: `${fyStart}-10-31`, 3: `${fyStart + 1}-01-31`, 4: `${fyStart + 1}-05-31` }[q];
}
/** Months or part of a month from one day to another, as interest is counted (both months included). */
export function monthsOrPart(from: string, to: string) {
  if (to <= from) return 0;
  const months = (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(to.slice(5, 7)) - Number(from.slice(5, 7));
  return months + 1;
}
/** Interest for depositing late: 1.5% a month or part, from the day of deduction to the day paid, when paid after the due day. */
export function lateDepositInterest(tds: number, deductedOn: string, depositedOn: string) {
  if (depositedOn <= depositDue(deductedOn)) return 0;
  return Math.round(tds * 0.015 * monthsOrPart(deductedOn, depositedOn));
}

// ---------- records ----------
export type Deductor = { name: string; tan: string; pan: string; address: string; responsible: string; phone: string; email: string };
export const EMPTY_DEDUCTOR: Deductor = { name: "", tan: "", pan: "", address: "", responsible: "", phone: "", email: "" };
export type Deductee = {
  id: string; name: string; pan: string; deducteeCode: string; address1: string; address2: string; stateCode: string; pin: string;
  email: string; phone: string; defaultSection: string; certificateNo: string; certificateRate: number | null;
  source: "manual" | "partner" | "vendor"; sourceId: string; archivedAt: string | null;
};
export type Deduction = {
  id: string; deducteeId: string; sectionCode: string; amountPaid: number; paidOn: string; deductedOn: string; rate: number;
  tds: number; surcharge: number; educationCess: number; higherCess: number; reason: string; certificateNo: string;
  referenceNo: string; note: string; source: "manual" | "partner_payout"; sourceId: string; challanId: string | null;
  createdByName: string; createdAt: string; removedAt: string | null; removeReason: string;
};
export type Challan = {
  id: string; sectionCode: string; tds: number; surcharge: number; educationCess: number; higherCess: number; interest: number;
  other: number; fee: number; chequeNo: string; bsrCode: string; depositedOn: string; challanSerial: string; bookEntry: boolean;
  minorHead: string; cin: string; note: string; createdByName: string; createdAt: string; removedAt: string | null; removeReason: string;
};
export const challanTotal = (c: Pick<Challan, "tds" | "surcharge" | "educationCess" | "higherCess" | "interest" | "other" | "fee">) =>
  c.tds + c.surcharge + c.educationCess + c.higherCess + c.interest + c.other + c.fee;
export const deductionTax = (d: Pick<Deduction, "tds" | "surcharge" | "educationCess" | "higherCess">) => d.tds + d.surcharge + d.educationCess + d.higherCess;

/** Deductions problems before saving (null = fine). */
export function deductionProblem(d: { deducteeId: string; sectionCode: string; amountPaid: number; paidOn: string; deductedOn: string; rate: number; tds: number; reason: string; certificateNo: string }) {
  if (!d.deducteeId) return "Choose the deductee";
  if (!sectionOf(d.sectionCode)) return "Choose the section";
  if (!(d.amountPaid > 0)) return "Enter the amount paid or credited";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d.paidOn)) return "Enter the date paid or credited";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d.deductedOn)) return "Enter the date tax was deducted";
  if (!(d.rate >= 0 && d.rate <= 100)) return "Rate is between 0 and 100";
  if (!(d.tds >= 0)) return "TDS cannot be below zero";
  if (d.reason === "A" && !d.certificateNo.trim()) return "Enter the section 197 certificate number for reason A";
  if (d.tds === 0 && !d.reason) return "No tax deducted: choose the reason (for example Y, below the threshold)";
  return null;
}

/** "1  (6360014, 07-Aug-2026, 35734)": how the CA's sheet names a challan in the Annexure. */
export const challanDetail = (no: number, c: Pick<Challan, "bsrCode" | "depositedOn" | "challanSerial">) =>
  `${no}  (${c.bsrCode}, ${dayText(c.depositedOn)}, ${c.challanSerial})`;

/** The whole name goes in First Name, as in the CA's sheet (companies and people alike). */
export const nameParts = (name: string): [string, string, string] => [name.replace(/\s+/g, " ").trim(), "", ""];

export type Form26QInput = {
  deductor: Deductor; fyStart: number; quarter: Quarter;
  challans: Challan[]; deductions: Deduction[]; deductees: Deductee[];
};
export type Form26QCheck = { level: "error" | "warning"; text: string };

/** The quarter's challans and deductions (removed ones left out), challans by date then serial. */
export function quarterData(input: Form26QInput) {
  const { from, to } = quarterRange(input.fyStart, input.quarter);
  const deductions = input.deductions
    .filter((d) => !d.removedAt && d.paidOn >= from && d.paidOn <= to)
    .sort((a, b) => a.paidOn.localeCompare(b.paidOn) || a.createdAt.localeCompare(b.createdAt));
  const used = new Set(deductions.map((d) => d.challanId).filter(Boolean));
  const challans = input.challans
    .filter((c) => !c.removedAt && used.has(c.id))
    .sort((a, b) => a.depositedOn.localeCompare(b.depositedOn) || a.challanSerial.localeCompare(b.challanSerial));
  return { from, to, deductions, challans };
}

/** What stops (error) or should be looked at (warning) before the return. */
export function form26QChecks(input: Form26QInput): Form26QCheck[] {
  const out: Form26QCheck[] = [];
  const { deductions, challans } = quarterData(input);
  const people = new Map(input.deductees.map((d) => [d.id, d]));
  if (!TAN_RE.test(input.deductor.tan)) out.push({ level: "error", text: "Enter the company's TAN in TDS settings (like BLRS12345A)" });
  if (!input.deductor.name.trim()) out.push({ level: "error", text: "Enter the company name in TDS settings" });
  if (!deductions.length) out.push({ level: "warning", text: "No deductions in this quarter" });
  const unpaid = deductions.filter((d) => !d.challanId && deductionTax(d) > 0);
  if (unpaid.length) out.push({ level: "error", text: `${unpaid.length} deduction${unpaid.length > 1 ? "s are" : " is"} not paid by any challan yet` });
  for (const d of deductions) {
    const p = people.get(d.deducteeId);
    if (!p) continue;
    if (!hasPan(p.pan)) out.push({ level: "warning", text: `${p.name}: no valid PAN, so tax must be deducted at the higher rate (reason C)` });
  }
  for (const c of challans) {
    const linked = deductions.filter((d) => d.challanId === c.id);
    const sum = linked.reduce((s, d) => s + d.tds, 0);
    if (Math.abs(sum - c.tds) > 0.005) out.push({ level: "warning", text: `Challan ${c.challanSerial}: TDS ${c.tds} but its deductions in this quarter add up to ${sum}` });
    for (const d of linked) {
      if (c.depositedOn > depositDue(d.deductedOn)) {
        out.push({ level: "warning", text: `Challan ${c.challanSerial} was paid after the due date ${dayText(depositDue(d.deductedOn))}: interest about ₹${lateDepositInterest(d.tds, d.deductedOn, c.depositedOn)}` });
        break;
      }
    }
  }
  return [...new Map(out.map((c) => [c.text, c])).values()];
}

const blankRow = (n: number): XlsxCell[] => Array.from({ length: n }, () => "");

/** The Form 26Q workbook, laid out like the CA's sheet: "Challan" and "Annexure", header on row 4, data from row 5. */
export function form26QSheets(input: Form26QInput): XlsxSheet[] {
  const { from, to, deductions, challans } = quarterData(input);
  const people = new Map(input.deductees.map((d) => [d.id, d]));
  const party = `${input.deductor.name.trim().toUpperCase()}`;
  const head = (cols: number, extra: XlsxCell[] = []) => {
    const row = blankRow(cols);
    row[0] = "Party Name :"; row[2] = party; row[5] = "TAN :"; row[6] = input.deductor.tan;
    extra.forEach((v, i) => { row[cols - extra.length + i] = v; });
    return row;
  };

  // Challan sheet: 37 columns as in the CA's sheet (period and form in the last three).
  const challanRows: XlsxCell[][] = [];
  challanRows.push(head(37, [{ date: from }, { date: to }, "26Q"]));
  const notice = blankRow(37); notice[6] = `Prepared in Grain Bazar admin for ${quarterLabel(input.fyStart, input.quarter)}. Please do not cut/copy/paste in the CA's utility.`;
  challanRows.push(notice);
  const title = blankRow(37); title[0] = "Details of tax deducted and paid to the credit of the Central Government";
  challanRows.push(title);
  challanRows.push(["S. No.", "Section Code", "TDS(Rs.)", "Surcharge (Rs.)", "Education Cess (Rs.)", "Higher Education Cess", "Interest (Rs.)",
    "Other (Rs.)", "Fees Amount (Rs.)", "Cheque/DD No.", "BSR Code", "Date on which Tax Deposited", "Transfer Voucher/ Challan Serial No.",
    "Whether TDS deposited by book entry?", "Minor Head"]);
  challans.forEach((c, i) => {
    const row: XlsxCell[] = [i + 1, c.sectionCode, c.tds, c.surcharge || "", c.educationCess || "", c.higherCess || "", c.interest || "",
      c.other || "", c.fee || "", c.chequeNo, Number(c.bsrCode), { date: c.depositedOn }, c.challanSerial, c.bookEntry ? "Yes" : "No",
      Number(c.minorHead)];
    while (row.length < 18) row.push("");
    row[18] = challanDetail(i + 1, c);
    challanRows.push(row);
  });

  // Annexure sheet: one row per deduction.
  const number = new Map(challans.map((c, i) => [c.id, i + 1]));
  const annexure: XlsxCell[][] = [];
  annexure.push(head(36, [{ date: from }, { date: to }]));
  const notice2 = blankRow(36); notice2[3] = "Please do not Cut/Copy/Paste (it may cause inconsistancy in data).";
  annexure.push(notice2);
  const cinRow = blankRow(36); cinRow[18] = "CIN DETAIL";
  annexure.push(cinRow);
  annexure.push(["Deductee code", "PAN of deductee", "First Name", "Middle Name", "Last Name", "Address 1", "Address 2", "State", "Pin Code",
    "Amount of payment (Rs.)", "Date on which amount paid/credited", "Section code", "Rate at which tax deducted", "TDS(Rs.)", "Surcharge (Rs.)",
    "Education cess (Rs.)", "Higher Education Cess", "Date on which tax deducted", "Date on which tax paid to the credit of Central Governemt",
    "Bank Branch Code", "Challan number given by bank", "Challan Detail\n\n[Sr No (BSR, Date, Challan No.)]", "Date of furnishing Tax Deduction  Certificate",
    "Reason for non-deduction / lower deduction if any", "Paid by book entry or otherwise", "Certificate No u/s 197", "Deductee/Party Reference No"]);
  for (const d of deductions) {
    const p = people.get(d.deducteeId);
    const c = d.challanId ? challans.find((x) => x.id === d.challanId) : undefined;
    const [first, middle, last] = nameParts(p?.name ?? "");
    annexure.push([
      Number(p?.deducteeCode ?? "1"), p?.pan ?? "", first, middle, last, p?.address1 ?? "", p?.address2 ?? "", p?.stateCode ? stateLabel(p.stateCode) : "",
      p?.pin ? Number(p.pin) : 0, d.amountPaid, { date: d.paidOn }, d.sectionCode, d.rate / 100, d.tds, d.surcharge || "", d.educationCess || "",
      d.higherCess || "", { date: d.deductedOn }, "", "", "", c ? challanDetail(number.get(c.id)!, c) : "", "", d.reason,
      c?.bookEntry ? "Yes" : "", d.reason === "A" ? d.certificateNo : "", d.referenceNo,
    ]);
  }
  const [challanName, annexureName] = safeSheetNames(["Challan", "Annexure"]);
  return [
    { name: challanName!, rows: challanRows, boldRows: [3], widths: [7, 20, 11, 11, 11, 11, 10, 10, 10, 12, 11, 14, 14, 12, 10, 3, 3, 3, 34] },
    { name: annexureName!, rows: annexure, boldRows: [3], widths: [9, 13, 34, 8, 8, 18, 14, 20, 9, 13, 13, 20, 9, 10, 9, 9, 9, 13, 13, 9, 9, 34, 11, 9, 9, 14, 14] },
  ];
}

/** A file name the CA can tell apart: TDS-26Q-Q2-2026-27-BLRS12345A.xlsx */
export const form26QFileName = (fyStart: number, q: Quarter, tan: string) => `TDS-26Q-Q${q}-${fyLabel(fyStart)}${tan ? `-${tan}` : ""}.xlsx`;

/** Challans to pay now: unpaid deductions grouped by section, with the due date (earliest deduction decides). */
export function challansToPay(deductions: Deduction[]) {
  const groups = new Map<string, { sectionCode: string; tds: number; count: number; due: string; ids: string[] }>();
  for (const d of deductions) {
    if (d.removedAt || d.challanId || deductionTax(d) <= 0) continue;
    const g = groups.get(d.sectionCode) ?? { sectionCode: d.sectionCode, tds: 0, count: 0, due: depositDue(d.deductedOn), ids: [] };
    g.tds += deductionTax(d); g.count += 1; g.ids.push(d.id);
    if (depositDue(d.deductedOn) < g.due) g.due = depositDue(d.deductedOn);
    groups.set(d.sectionCode, g);
  }
  return [...groups.values()].sort((a, b) => a.due.localeCompare(b.due) || a.sectionCode.localeCompare(b.sectionCode));
}

// ---------- reports (client, 14 Dec 2026: "reports in that format i gave for vendor wise etc.") ----------
export type TdsReportKind = "deductee" | "section" | "challan" | "month";
export const REPORT_KINDS: { key: TdsReportKind; label: string }[] = [
  { key: "deductee", label: "Deductee-wise (vendor / party)" },
  { key: "section", label: "Section-wise" },
  { key: "challan", label: "Challan-wise" },
  { key: "month", label: "Month-wise" },
];
export type TdsReportFilter = { from: string; to: string; deducteeId?: string; sectionCode?: string };
export type TdsReportGroup = {
  key: string; title: string; subtitle: string; rows: Deduction[];
  count: number; amount: number; tds: number; paid: number; unpaid: number;
};

const monthName = (ym: string) => `${["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"][Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;

/** Deductions in the period (removed left out), grouped for the report, groups in a natural order. */
export function tdsReport(kind: TdsReportKind, filter: TdsReportFilter, data: { deductions: Deduction[]; deductees: Deductee[]; challans: Challan[] }): TdsReportGroup[] {
  const people = new Map(data.deductees.map((d) => [d.id, d]));
  const challans = new Map(data.challans.map((c) => [c.id, c]));
  const rows = data.deductions
    .filter((d) => !d.removedAt && d.paidOn >= filter.from && d.paidOn <= filter.to
      && (!filter.deducteeId || d.deducteeId === filter.deducteeId) && (!filter.sectionCode || d.sectionCode === filter.sectionCode))
    .sort((a, b) => a.paidOn.localeCompare(b.paidOn) || a.createdAt.localeCompare(b.createdAt));
  const keyOf = (d: Deduction) => kind === "deductee" ? d.deducteeId : kind === "section" ? d.sectionCode
    : kind === "challan" ? (d.challanId ?? "") : d.paidOn.slice(0, 7);
  const groups = new Map<string, Deduction[]>();
  for (const d of rows) groups.set(keyOf(d), [...(groups.get(keyOf(d)) ?? []), d]);
  const out: TdsReportGroup[] = [...groups.entries()].map(([key, list]) => {
    let title = key, subtitle = "";
    if (kind === "deductee") { const p = people.get(key); title = p?.name ?? "Unknown deductee"; subtitle = `${p?.pan || "No PAN"} · code ${p?.deducteeCode ?? ""}`; }
    else if (kind === "section") { const s = sectionOf(key); title = key; subtitle = s ? `${s.nature}${s.old ? ` (old ${s.old})` : ""}` : ""; }
    else if (kind === "challan") { const c = challans.get(key); title = c ? `${c.bsrCode} · ${dayText(c.depositedOn)} · ${c.challanSerial}` : "Not paid yet"; subtitle = c ? `${c.sectionCode} · total paid ${challanTotal(c)}` : "Waiting for a challan"; }
    else { title = monthName(key); subtitle = `Pay by ${dayText(depositDue(`${key}-01`))}`; }
    const tax = list.reduce((s, d) => s + deductionTax(d), 0);
    const paid = list.filter((d) => d.challanId).reduce((s, d) => s + deductionTax(d), 0);
    return { key, title, subtitle, rows: list, count: list.length, amount: list.reduce((s, d) => s + d.amountPaid, 0), tds: tax, paid, unpaid: tax - paid };
  });
  if (kind === "deductee") out.sort((a, b) => a.title.localeCompare(b.title));
  else if (kind === "section") out.sort((a, b) => TDS_SECTIONS.findIndex((s) => s.code === a.key) - TDS_SECTIONS.findIndex((s) => s.code === b.key));
  else if (kind === "challan") out.sort((a, b) => (a.key ? 0 : 1) - (b.key ? 0 : 1) || (challans.get(a.key)?.depositedOn ?? "").localeCompare(challans.get(b.key)?.depositedOn ?? ""));
  else out.sort((a, b) => a.key.localeCompare(b.key));
  return out;
}

/**
 * The report as a workbook in the CA's format: "Summary" (one line per group), "Annexure" (the sheet's columns, rows
 * grouped with a bold total after each group) and "Challan" (the challans those rows were paid by).
 */
export function tdsReportSheets(kind: TdsReportKind, filter: TdsReportFilter, input: Omit<Form26QInput, "fyStart" | "quarter">, periodText: string): XlsxSheet[] {
  const groups = tdsReport(kind, filter, input);
  const kindLabel = REPORT_KINDS.find((k) => k.key === kind)!.label;
  const people = new Map(input.deductees.map((d) => [d.id, d]));
  const used = new Set(groups.flatMap((g) => g.rows.map((d) => d.challanId)).filter(Boolean) as string[]);
  const challans = input.challans.filter((c) => used.has(c.id) && !c.removedAt)
    .sort((a, b) => a.depositedOn.localeCompare(b.depositedOn) || a.challanSerial.localeCompare(b.challanSerial));
  const number = new Map(challans.map((c, i) => [c.id, i + 1]));
  const party = input.deductor.name.trim().toUpperCase();
  const top = (cols: number): XlsxCell[] => { const r = blankRow(cols); r[0] = "Party Name :"; r[2] = party; r[5] = "TAN :"; r[6] = input.deductor.tan; return r; };

  const summary: XlsxCell[][] = [top(8), [`TDS report · ${kindLabel}`], [periodText], [
    kind === "deductee" ? "Deductee" : kind === "section" ? "Section code" : kind === "challan" ? "Challan (BSR · date · serial)" : "Month",
    kind === "deductee" ? "PAN · code" : kind === "section" ? "Nature of payment" : "Detail", "Deductions", "Amount of payment (Rs.)", "TDS(Rs.)", "Paid by challan (Rs.)", "Not paid yet (Rs.)"]];
  const bold = [1, 3];
  for (const g of groups) summary.push([g.title, g.subtitle, g.count, g.amount, g.tds, g.paid, g.unpaid]);
  summary.push(["Total", "", groups.reduce((s, g) => s + g.count, 0), groups.reduce((s, g) => s + g.amount, 0), groups.reduce((s, g) => s + g.tds, 0),
    groups.reduce((s, g) => s + g.paid, 0), groups.reduce((s, g) => s + g.unpaid, 0)]);
  bold.push(summary.length - 1);

  const annexure: XlsxCell[][] = [top(36)];
  const note = blankRow(36); note[3] = `${kindLabel} · ${periodText}`; annexure.push(note);
  const cin = blankRow(36); cin[18] = "CIN DETAIL"; annexure.push(cin);
  annexure.push(["Deductee code", "PAN of deductee", "First Name", "Middle Name", "Last Name", "Address 1", "Address 2", "State", "Pin Code",
    "Amount of payment (Rs.)", "Date on which amount paid/credited", "Section code", "Rate at which tax deducted", "TDS(Rs.)", "Surcharge (Rs.)",
    "Education cess (Rs.)", "Higher Education Cess", "Date on which tax deducted", "Date on which tax paid to the credit of Central Governemt",
    "Bank Branch Code", "Challan number given by bank", "Challan Detail\n\n[Sr No (BSR, Date, Challan No.)]", "Date of furnishing Tax Deduction  Certificate",
    "Reason for non-deduction / lower deduction if any", "Paid by book entry or otherwise", "Certificate No u/s 197", "Deductee/Party Reference No"]);
  const annexBold = [3];
  for (const g of groups) {
    const head = blankRow(27); head[0] = `${g.title}${g.subtitle ? ` · ${g.subtitle}` : ""}`; annexure.push(head); annexBold.push(annexure.length - 1);
    for (const d of g.rows) {
      const p = people.get(d.deducteeId);
      const c = d.challanId ? challans.find((x) => x.id === d.challanId) : undefined;
      annexure.push([
        Number(p?.deducteeCode ?? "1"), p?.pan ?? "", p?.name ?? "", "", "", p?.address1 ?? "", p?.address2 ?? "", p?.stateCode ? stateLabel(p.stateCode) : "",
        p?.pin ? Number(p.pin) : 0, d.amountPaid, { date: d.paidOn }, d.sectionCode, d.rate / 100, d.tds, d.surcharge || "", d.educationCess || "",
        d.higherCess || "", { date: d.deductedOn }, c ? { date: c.depositedOn } : "", c ? Number(c.bsrCode) : "", c ? c.challanSerial : "",
        c ? challanDetail(number.get(c.id)!, c) : "Not paid yet", "", d.reason, c?.bookEntry ? "Yes" : "", d.reason === "A" ? d.certificateNo : "", d.referenceNo,
      ]);
    }
    const total = blankRow(27); total[0] = `Total · ${g.title}`; total[9] = g.amount; total[13] = g.tds; annexure.push(total); annexBold.push(annexure.length - 1);
  }
  const grand = blankRow(27); grand[0] = "Grand total"; grand[9] = groups.reduce((s, g) => s + g.amount, 0); grand[13] = groups.reduce((s, g) => s + g.tds, 0);
  annexure.push(grand); annexBold.push(annexure.length - 1);

  const challanRows: XlsxCell[][] = [top(19), blankRow(19)];
  const title = blankRow(19); title[0] = "Details of tax deducted and paid to the credit of the Central Government"; challanRows.push(title);
  challanRows.push(["S. No.", "Section Code", "TDS(Rs.)", "Surcharge (Rs.)", "Education Cess (Rs.)", "Higher Education Cess", "Interest (Rs.)",
    "Other (Rs.)", "Fees Amount (Rs.)", "Cheque/DD No.", "BSR Code", "Date on which Tax Deposited", "Transfer Voucher/ Challan Serial No.",
    "Whether TDS deposited by book entry?", "Minor Head"]);
  challans.forEach((c, i) => {
    const row: XlsxCell[] = [i + 1, c.sectionCode, c.tds, c.surcharge || "", c.educationCess || "", c.higherCess || "", c.interest || "", c.other || "",
      c.fee || "", c.chequeNo, Number(c.bsrCode), { date: c.depositedOn }, c.challanSerial, c.bookEntry ? "Yes" : "No", Number(c.minorHead)];
    while (row.length < 18) row.push("");
    row[18] = challanDetail(i + 1, c);
    challanRows.push(row);
  });
  const [s1, s2, s3] = safeSheetNames(["Summary", "Annexure", "Challan"]);
  return [
    { name: s1!, rows: summary, boldRows: bold, widths: [38, 40, 11, 16, 13, 16, 15] },
    { name: s2!, rows: annexure, boldRows: annexBold, widths: [9, 13, 34, 8, 8, 18, 14, 20, 9, 13, 13, 20, 9, 10, 9, 9, 9, 13, 13, 9, 9, 34, 11, 9, 9, 14, 14] },
    { name: s3!, rows: challanRows, boldRows: [3], widths: [7, 20, 11, 11, 11, 11, 10, 10, 10, 12, 11, 14, 14, 12, 10, 3, 3, 3, 34] },
  ];
}
export const tdsReportFileName = (kind: TdsReportKind, periodSlug: string) => `TDS-report-${kind}-wise-${periodSlug}.xlsx`;
