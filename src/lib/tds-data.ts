/*
 * Reading and writing TDS records (14 Dec 2026). Head office only: the database refuses everyone else
 * (migration 20261214130000_tds_challans.sql). In the static demo build everything lives in this browser.
 */
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";
import { STATIC_DATA_MODE } from "@/lib/demo-mode";
import { EMPTY_DEDUCTOR, type Challan, type Deductee, type Deduction, type Deductor } from "@/lib/tds";

const DEDUCTOR_KEY = "tds_deductor";
const DEMO_KEY = "gb-demo-tds";

export type TdsPayout = { id: string; payoutNo: string; partnerId: string; partnerName: string; paidOn: string; amount: number };
export type TdsPerson = { id: string; name: string; phone: string; email: string; kind: "partner" | "vendor"; pan: string; address: string };
export type TdsBook = { deductor: Deductor; deductees: Deductee[]; deductions: Deduction[]; challans: Challan[]; payouts: TdsPayout[]; people: TdsPerson[] };

type Demo = { deductor: Deductor; deductees: Deductee[]; deductions: Deduction[]; challans: Challan[] };
const readDemo = (): Demo => {
  try {
    const raw = JSON.parse(localStorage.getItem(DEMO_KEY) ?? "null") as Demo | null;
    if (raw) return raw;
  } catch { /* fall through */ }
  return { deductor: { ...EMPTY_DEDUCTOR }, deductees: [], deductions: [], challans: [] };
};
const writeDemo = (demo: Demo) => localStorage.setItem(DEMO_KEY, JSON.stringify(demo));
const DEMO_PAYOUTS: TdsPayout[] = [
  { id: "demo-po-1", payoutNo: "PPO-000041", partnerId: "demo-p1", partnerName: "Ramesh (Challakere partner)", paidOn: "2026-11-30", amount: 38_500 },
  { id: "demo-po-2", payoutNo: "PPO-000042", partnerId: "demo-p2", partnerName: "Suresh (Belgaum partner)", paidOn: "2026-12-05", amount: 12_400 },
];
const DEMO_PEOPLE: TdsPerson[] = [
  { id: "demo-p1", name: "Ramesh (Challakere partner)", phone: "9876500010", email: "", kind: "partner", pan: "", address: "Challakere" },
  { id: "demo-p2", name: "Suresh (Belgaum partner)", phone: "9876500011", email: "", kind: "partner", pan: "", address: "Belgaum" },
];

const n = (v: unknown) => Number(v ?? 0) || 0;
type T = Database["public"]["Tables"];
type DeeRow = T["tds_deductees"]["Row"];
type DedRow = T["tds_deductions"]["Row"];
type ChaRow = T["tds_challans"]["Row"];
const toDeductee = (r: DeeRow): Deductee => ({
  id: String(r.id), name: String(r.name ?? ""), pan: String(r.pan ?? ""), deducteeCode: String(r.deductee_code ?? "01"),
  address1: String(r.address1 ?? ""), address2: String(r.address2 ?? ""), stateCode: String(r.state_code ?? ""), pin: String(r.pin ?? ""),
  email: String(r.email ?? ""), phone: String(r.phone ?? ""), defaultSection: String(r.default_section ?? ""),
  certificateNo: String(r.certificate_no ?? ""), certificateRate: r.certificate_rate === null || r.certificate_rate === undefined ? null : n(r.certificate_rate),
  source: (r.source as Deductee["source"]) ?? "manual", sourceId: String(r.source_id ?? ""), archivedAt: (r.archived_at as string | null) ?? null,
});
const toDeduction = (r: DedRow): Deduction => ({
  id: String(r.id), deducteeId: String(r.deductee_id), sectionCode: String(r.section_code), amountPaid: n(r.amount_paid),
  paidOn: String(r.paid_on).slice(0, 10), deductedOn: String(r.deducted_on).slice(0, 10), rate: n(r.rate), tds: n(r.tds),
  surcharge: n(r.surcharge), educationCess: n(r.education_cess), higherCess: n(r.higher_cess), reason: String(r.reason ?? ""),
  certificateNo: String(r.certificate_no ?? ""), referenceNo: String(r.reference_no ?? ""), note: String(r.note ?? ""),
  source: (r.source as Deduction["source"]) ?? "manual", sourceId: String(r.source_id ?? ""), challanId: (r.challan_id as string | null) ?? null,
  createdByName: String(r.created_by_name ?? ""), createdAt: String(r.created_at ?? ""), removedAt: (r.removed_at as string | null) ?? null,
  removeReason: String(r.remove_reason ?? ""),
});
const toChallan = (r: ChaRow): Challan => ({
  id: String(r.id), sectionCode: String(r.section_code), tds: n(r.tds), surcharge: n(r.surcharge), educationCess: n(r.education_cess),
  higherCess: n(r.higher_cess), interest: n(r.interest), other: n(r.other), fee: n(r.fee), chequeNo: String(r.cheque_no ?? ""),
  bsrCode: String(r.bsr_code), depositedOn: String(r.deposited_on).slice(0, 10), challanSerial: String(r.challan_serial),
  bookEntry: Boolean(r.book_entry), minorHead: String(r.minor_head ?? "200"), cin: String(r.cin ?? ""), note: String(r.note ?? ""),
  createdByName: String(r.created_by_name ?? ""), createdAt: String(r.created_at ?? ""), removedAt: (r.removed_at as string | null) ?? null,
  removeReason: String(r.remove_reason ?? ""),
});

const fail = (error: { message: string } | null, what: string) => {
  if (error) throw new Error(friendly(error.message) || `Could not ${what}`);
};
/** Database refusals in plain words. */
export function friendly(message: string) {
  if (/tds_challans_cin_uidx/.test(message)) return "This challan (same BSR code, date and serial) is already entered";
  if (/tds_deductions_source_uidx/.test(message)) return "TDS for this payout is already recorded";
  if (/tds_deductees_source_uidx/.test(message)) return "This person is already a deductee";
  if (/pan_check/.test(message)) return "PAN looks wrong: 5 letters, 4 numbers, 1 letter (like ABCDE1234F)";
  if (/pin_check/.test(message)) return "PIN code has 6 digits";
  if (/bsr_code_check/.test(message)) return "BSR code has 7 digits";
  if (/challan_serial_check/.test(message)) return "Challan serial number has 5 digits";
  if (/row-level security|permission denied/.test(message)) return "Only head office can change TDS records";
  return message;
}

export async function loadTdsBook(): Promise<TdsBook> {
  if (STATIC_DATA_MODE) return { ...readDemo(), payouts: DEMO_PAYOUTS, people: DEMO_PEOPLE };
  const [setting, deductees, deductions, challans, payouts, partners, vendors] = await Promise.all([
    supabase.from("settings").select("value").eq("key", DEDUCTOR_KEY).maybeSingle(),
    supabase.from("tds_deductees").select("*").order("name"),
    supabase.from("tds_deductions").select("*").order("paid_on", { ascending: false }).limit(5000),
    supabase.from("tds_challans").select("*").order("deposited_on", { ascending: false }).limit(2000),
    supabase.from("partner_payouts").select("id,payout_no,partner_id,paid_on,amount,status").eq("status", "paid").order("paid_on", { ascending: false }).limit(1000),
    supabase.from("channel_partners").select("id,name,phone,email"),
    supabase.from("profiles").select("id,full_name,company,phone,email,gstin,business_address,business_city,vendor_id").not("vendor_id", "is", null),
  ]);
  fail(deductees.error, "load deductees");
  fail(deductions.error, "load deductions");
  fail(challans.error, "load challans");
  const names = new Map((partners.data ?? []).map((p) => [p.id, p.name]));
  const people: TdsPerson[] = [
    ...(partners.data ?? []).map((p) => ({ id: p.id, name: p.name, phone: p.phone ?? "", email: p.email ?? "", kind: "partner" as const, pan: "", address: "" })),
    ...(vendors.data ?? []).map((v) => ({ id: String(v.vendor_id ?? v.id), name: v.company || v.full_name, phone: v.phone ?? "", email: v.email ?? "",
      kind: "vendor" as const, pan: (v.gstin ?? "").toUpperCase().slice(2, 12), address: [v.business_address, v.business_city].filter(Boolean).join(", ") })),
  ];
  return {
    deductor: { ...EMPTY_DEDUCTOR, ...((setting.data?.value as Partial<Deductor> | null) ?? {}) },
    deductees: (deductees.data ?? []).map((r) => toDeductee(r)),
    deductions: (deductions.data ?? []).map((r) => toDeduction(r)),
    challans: (challans.data ?? []).map((r) => toChallan(r)),
    payouts: (payouts.data ?? []).map((p) => ({ id: p.id, payoutNo: p.payout_no, partnerId: p.partner_id, partnerName: names.get(p.partner_id) ?? "Channel partner",
      paidOn: String(p.paid_on).slice(0, 10), amount: n(p.amount) })),
    people,
  };
}

export async function saveDeductor(deductor: Deductor) {
  if (STATIC_DATA_MODE) { const d = readDemo(); writeDemo({ ...d, deductor }); return; }
  const { error } = await supabase.from("settings").upsert({ key: DEDUCTOR_KEY, value: deductor as never, is_public: false, updated_at: new Date().toISOString() }, { onConflict: "key" });
  fail(error, "save the company details");
}

const deducteeRow = (d: Omit<Deductee, "id" | "archivedAt">) => ({
  name: d.name.trim(), pan: d.pan, deductee_code: d.deducteeCode, address1: d.address1.trim(), address2: d.address2.trim(), state_code: d.stateCode,
  pin: d.pin.trim(), email: d.email.trim(), phone: d.phone.trim(), default_section: d.defaultSection, certificate_no: d.certificateNo.trim(),
  certificate_rate: d.certificateRate, source: d.source, source_id: d.sourceId,
});
export async function saveDeductee(id: string | null, d: Omit<Deductee, "id" | "archivedAt">): Promise<string> {
  if (STATIC_DATA_MODE) {
    const demo = readDemo();
    const newId = id ?? `demo-dee-${Date.now().toString(36)}`;
    const row: Deductee = { ...d, id: newId, archivedAt: null };
    writeDemo({ ...demo, deductees: id ? demo.deductees.map((x) => (x.id === id ? row : x)) : [...demo.deductees, row] });
    return newId;
  }
  if (id) {
    const { error } = await supabase.from("tds_deductees").update({ ...deducteeRow(d), updated_at: new Date().toISOString() }).eq("id", id);
    fail(error, "save the deductee");
    return id;
  }
  const { data, error } = await supabase.from("tds_deductees").insert(deducteeRow(d)).select("id").single();
  fail(error, "save the deductee");
  return data!.id;
}

export type DeductionInput = Omit<Deduction, "id" | "challanId" | "createdByName" | "createdAt" | "removedAt" | "removeReason">;
const deductionRow = (d: DeductionInput) => ({
  deductee_id: d.deducteeId, section_code: d.sectionCode, amount_paid: d.amountPaid, paid_on: d.paidOn, deducted_on: d.deductedOn, rate: d.rate,
  tds: d.tds, surcharge: d.surcharge, education_cess: d.educationCess, higher_cess: d.higherCess, reason: d.reason, certificate_no: d.certificateNo.trim(),
  reference_no: d.referenceNo.trim(), note: d.note.trim(), source: d.source, source_id: d.sourceId,
});
export async function saveDeduction(id: string | null, d: DeductionInput, byName: string) {
  if (STATIC_DATA_MODE) {
    const demo = readDemo();
    if (!id && d.source !== "manual" && demo.deductions.some((x) => !x.removedAt && x.source === d.source && x.sourceId === d.sourceId)) throw new Error(friendly("tds_deductions_source_uidx"));
    const old = id ? demo.deductions.find((x) => x.id === id) : undefined;
    if (old?.challanId && (old.tds !== d.tds || old.sectionCode !== d.sectionCode)) throw new Error("This deduction is paid by a challan. Remove it from the challan first.");
    const row: Deduction = { ...d, id: id ?? `demo-ded-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, challanId: old?.challanId ?? null,
      createdByName: old?.createdByName ?? byName, createdAt: old?.createdAt ?? new Date().toISOString(), removedAt: null, removeReason: "" };
    writeDemo({ ...demo, deductions: id ? demo.deductions.map((x) => (x.id === id ? row : x)) : [row, ...demo.deductions] });
    return;
  }
  if (id) {
    const { error } = await supabase.from("tds_deductions").update(deductionRow(d)).eq("id", id);
    fail(error, "save the deduction");
    return;
  }
  const { error } = await supabase.from("tds_deductions").insert({ ...deductionRow(d), created_by_name: byName });
  fail(error, "save the deduction");
}

export async function removeDeduction(id: string, reason: string, byName: string) {
  if (STATIC_DATA_MODE) {
    const demo = readDemo();
    if (demo.deductions.find((x) => x.id === id)?.challanId) throw new Error("This deduction is paid by a challan. Remove it from the challan first.");
    writeDemo({ ...demo, deductions: demo.deductions.map((x) => (x.id === id ? { ...x, removedAt: new Date().toISOString(), removeReason: reason } : x)) });
    return;
  }
  const { error } = await supabase.from("tds_deductions").update({ removed_at: new Date().toISOString(), removed_by_name: byName, remove_reason: reason }).eq("id", id);
  fail(error, "remove the deduction");
}

export type ChallanInput = Pick<Challan, "sectionCode" | "interest" | "other" | "fee" | "chequeNo" | "bsrCode" | "depositedOn" | "challanSerial" | "bookEntry" | "minorHead" | "cin" | "note">;
export async function saveChallan(id: string | null, c: ChallanInput, deductionIds: string[], byName: string): Promise<string> {
  if (STATIC_DATA_MODE) {
    const demo = readDemo();
    const ticked = demo.deductions.filter((d) => deductionIds.includes(d.id));
    if (!ticked.length) throw new Error("Tick the deductions this challan pays");
    if (ticked.some((d) => d.removedAt || d.sectionCode !== c.sectionCode || (d.challanId && d.challanId !== id))) {
      throw new Error("Some ticked deductions are of another section, removed, or already paid by another challan");
    }
    if (demo.challans.some((x) => !x.removedAt && x.id !== id && x.bsrCode === c.bsrCode && x.depositedOn === c.depositedOn && x.challanSerial === c.challanSerial)) {
      throw new Error(friendly("tds_challans_cin_uidx"));
    }
    const newId = id ?? `demo-ch-${Date.now().toString(36)}`;
    const sum = (k: "tds" | "surcharge" | "educationCess" | "higherCess") => ticked.reduce((s, d) => s + d[k], 0);
    const old = id ? demo.challans.find((x) => x.id === id) : undefined;
    const row: Challan = { ...c, id: newId, tds: sum("tds"), surcharge: sum("surcharge"), educationCess: sum("educationCess"), higherCess: sum("higherCess"),
      createdByName: old?.createdByName ?? byName, createdAt: old?.createdAt ?? new Date().toISOString(), removedAt: null, removeReason: "" };
    writeDemo({
      ...demo,
      challans: id ? demo.challans.map((x) => (x.id === id ? row : x)) : [row, ...demo.challans],
      deductions: demo.deductions.map((d) => (deductionIds.includes(d.id) ? { ...d, challanId: newId } : d.challanId === newId ? { ...d, challanId: null } : d)),
    });
    return newId;
  }
  const { data, error } = await supabase.rpc("tds_save_challan", {
    _id: id, _deduction_ids: deductionIds,
    _challan: { section_code: c.sectionCode, interest: c.interest, other: c.other, fee: c.fee, cheque_no: c.chequeNo, bsr_code: c.bsrCode,
      deposited_on: c.depositedOn, challan_serial: c.challanSerial, book_entry: c.bookEntry, minor_head: c.minorHead, cin: c.cin, note: c.note },
  });
  fail(error, "save the challan");
  return String(data);
}

export async function removeChallan(id: string, reason: string) {
  if (STATIC_DATA_MODE) {
    const demo = readDemo();
    writeDemo({ ...demo, challans: demo.challans.map((x) => (x.id === id ? { ...x, removedAt: new Date().toISOString(), removeReason: reason } : x)),
      deductions: demo.deductions.map((d) => (d.challanId === id ? { ...d, challanId: null } : d)) });
    return;
  }
  const { error } = await supabase.rpc("tds_remove_challan", { _id: id, _reason: reason });
  fail(error, "remove the challan");
}
