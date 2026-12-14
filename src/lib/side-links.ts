/*
 * Linking a purchase order to its sale invoice by hand on Sales & purchase side by side (client, 14 Dec 2026: "PO no and
 * sales no need to get link option, like manually admin need to link those; once tapped either, the other match gets
 * highlighted, and the arrow can be dragged and connected to those two by admin ... need accurately, and need feature to
 * make this connection automatically also after the admin taps both records").
 *
 * The links are the lorry ledger's own (settings "lorry_invoice_links": PO number -> sale invoice numbers), so both pages
 * always agree. One invoice belongs to one purchase order: linking it to another order takes it off the first. Removing
 * a link that was found by number keeps it removed (an empty list = "no sale invoice", by hand) until "Automatic" again.
 * Suggestions pair a lorry not sold yet with a sale that has no purchase order: same quantity, amount within a few per
 * cent, same item, sold within 60 days. Pure, so the node tests load it.
 */
import { daysBetween, isDay } from "./period-buckets.ts";
import type { LorryLinks } from "./registers.ts";
import type { PurchaseSide, SaleSide, SideRow } from "./side-by-side.ts";

/** PO number -> its new invoice list (null = back to finding the invoice by number). */
export type LinkChanges = Record<string, string[] | null>;

const up = (n: string) => n.trim().toUpperCase();
const unique = (list: string[]) => [...new Set(list.map(up).filter(Boolean))];

/** The sale invoices each purchase order is paired with now (by number, sales order or by hand). */
export function pairedNow(rows: readonly SideRow[]) {
  const out = new Map<string, string[]>();
  for (const r of rows) if (r.purchase) out.set(r.purchase.number, r.sales.filter((s) => s.kind === "invoice").map((s) => up(s.number)));
  return out;
}

/** Link `invoice` to `po` (kept with the order's other invoices); the invoice leaves any order it was linked to by hand. */
export function connectChanges(links: LorryLinks, paired: ReadonlyMap<string, string[]>, po: string, invoice: string): LinkChanges {
  const inv = up(invoice);
  const current = unique(links[po] ?? paired.get(po) ?? []);
  if (current.includes(inv)) return {};
  const changes: LinkChanges = {};
  for (const [other, list] of Object.entries(links)) {
    if (other === po || !list.map(up).includes(inv)) continue;
    const rest = unique(list.filter((n) => up(n) !== inv));
    changes[other] = rest.length ? rest : null;
  }
  changes[po] = [...current, inv];
  return changes;
}

/** Take `invoice` off `po`; it stays off (an empty list means "no sale invoice yet", by hand). */
export function disconnectChanges(links: LorryLinks, paired: ReadonlyMap<string, string[]>, po: string, invoice: string): LinkChanges {
  const inv = up(invoice);
  const current = unique(links[po] ?? paired.get(po) ?? []);
  if (!current.includes(inv)) return {};
  return { [po]: current.filter((n) => n !== inv) };
}

/** The links after the changes (what saving them gives). */
export function applyLinkChanges(links: LorryLinks, changes: LinkChanges): LorryLinks {
  const next: LorryLinks = { ...links };
  for (const [po, list] of Object.entries(changes)) {
    if (list === null) delete next[po];
    else next[po] = unique(list);
  }
  return next;
}

/** The changes that put the links back as they were before `changes` (for Undo). */
export function undoChanges(before: LorryLinks, changes: LinkChanges): LinkChanges {
  return Object.fromEntries(Object.keys(changes).map((po) => [po, before[po] ? [...before[po]!] : null]));
}

export type Suggestion = {
  po: string;
  poId: string;
  invoice: string;
  invoiceId: string;
  score: number;
  /** Strong: same quantity and amount within 3 %; possible: one of them. */
  strength: "strong" | "possible";
  reasons: string[];
};

const words = (text: string) => new Set(text.toLowerCase().split(/[^a-z]+/).filter((w) => w.length >= 3));
const pct = (n: number) => `${Math.round(Math.abs(n) * 1000) / 10}%`;

function scorePair(p: PurchaseSide, s: SaleSide): Omit<Suggestion, "po" | "poId" | "invoice" | "invoiceId"> | null {
  if (!isDay(p.date) || !isDay(s.date)) return null;
  const days = daysBetween(p.date, s.date);
  if (days < -7 || days > 60) return null;
  const pw = words(p.items), sw = words(s.items);
  const sameItem = pw.size && sw.size ? [...pw].some((w) => sw.has(w)) : null;
  if (sameItem === false) return null;
  const buy = p.withGst ?? p.paid;
  const ratio = buy > 0 ? s.withGst / buy - 1 : Number.NaN;
  const amountClose = Number.isFinite(ratio) && ratio >= -0.03 && ratio <= 0.08;
  const sameUnit = !p.unit || !s.unit || p.unit === s.unit;
  const sameQty = s.quantity !== null && p.quantity > 0 && sameUnit && Math.abs(s.quantity - p.quantity) <= Math.max(0.01, p.quantity * 0.005);
  if (!amountClose && !sameQty) return null;
  const reasons: string[] = [];
  if (sameQty) reasons.push(`Same quantity (${p.quantity.toLocaleString("en-IN")}${p.unit ? ` ${p.unit}` : ""})`);
  if (amountClose) reasons.push(Math.abs(ratio) < 0.0005 ? "Same amount" : `Amount ${ratio >= 0 ? "+" : "−"}${pct(ratio)}`);
  if (sameItem) reasons.push("Same item");
  reasons.push(days === 0 ? "Sold the same day" : days > 0 ? `Sold ${days} day${days === 1 ? "" : "s"} after` : `Invoice ${-days} day${days === -1 ? "" : "s"} before the PO`);
  const score = (sameQty ? 50 : 0) + (amountClose ? 30 - Math.min(30, Math.abs(ratio) * 300) : 0) + (sameItem ? 10 : 0)
    + Math.max(0, 10 - Math.abs(days) / 3) + (p.location && p.location === s.location ? 5 : 0);
  return { score: Math.round(score * 10) / 10, strength: sameQty && amountClose && Math.abs(ratio) <= 0.03 ? "strong" : "possible", reasons };
}

/**
 * Best one-to-one matches between the lines' purchase orders that have no sale and their sale invoices that have no
 * purchase order, highest score first.
 */
export function suggestLinks(rows: readonly SideRow[]): Suggestion[] {
  const buys = rows.filter((r) => r.purchase && !r.sales.some((s) => s.kind === "invoice")).map((r) => r.purchase!);
  const sells = rows.filter((r) => !r.purchase).flatMap((r) => r.sales.filter((s) => s.kind === "invoice"));
  const all: Suggestion[] = [];
  for (const p of buys) for (const s of sells) {
    const scored = scorePair(p, s);
    if (scored) all.push({ po: p.number, poId: p.id, invoice: s.number, invoiceId: s.id, ...scored });
  }
  all.sort((a, b) => b.score - a.score || a.po.localeCompare(b.po) || a.invoice.localeCompare(b.invoice));
  const usedPo = new Set<string>(), usedInv = new Set<string>();
  const out: Suggestion[] = [];
  for (const m of all) {
    if (usedPo.has(m.po) || usedInv.has(up(m.invoice))) continue;
    usedPo.add(m.po);
    usedInv.add(up(m.invoice));
    out.push(m);
  }
  return out;
}

/** Strong suggestions for orders whose links were not set by hand: the ones "Link all" makes. */
export function strongSuggestions(list: readonly Suggestion[], links: LorryLinks) {
  return list.filter((m) => m.strength === "strong" && !(m.po in links));
}

/** All the changes for linking several pairs at once. */
export function connectMany(links: LorryLinks, paired: ReadonlyMap<string, string[]>, pairs: readonly { po: string; invoice: string }[]): LinkChanges {
  let working = { ...links };
  const changes: LinkChanges = {};
  for (const { po, invoice } of pairs) {
    const step = connectChanges(working, paired, po, invoice);
    Object.assign(changes, step);
    working = applyLinkChanges(working, step);
  }
  return changes;
}
