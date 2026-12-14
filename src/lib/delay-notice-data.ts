import { supabase } from "@/integrations/supabase/client";
import type { Json } from "@/integrations/supabase/types";
import { STATIC_DATA_MODE } from "@/lib/demo-mode";
import { readSnapshot, type DelayNoticeSnapshot } from "@/lib/delay-notice";
import { contactNumber } from "@/lib/purchase-orders";
import { loadContacts } from "@/lib/registers-data";

/*
 * Reading and saving delay notices (see delay-notice.ts and the 20261214210000_delay_notices migration). Head office
 * makes, updates, stops and sends links through admin-only database functions; the public page reads one only through
 * public.delay_notice(slug) and counts an open through public.delay_notice_opened. The static demo keeps them in this
 * browser (localStorage), so the whole flow can be tried without the live database.
 */

export type DelayNotice = {
  id: string;
  slug: string;
  poId: string;
  poNumber: string;
  invoiceNumbers: string[];
  customerId: string;
  customerName: string;
  product: string;
  snapshot: DelayNoticeSnapshot;
  note: string;
  active: boolean;
  createdByName: string;
  createdAt: string;
  updatedByName: string;
  updatedAt: string;
  stoppedAt: string;
  sentCount: number;
  lastSentAt: string;
  openCount: number;
  firstOpenedAt: string;
  lastOpenedAt: string;
};
export type DelayNoticeOpen = { openedAt: string; device: string };
export type PublicDelayNotice = { active: true; snapshot: DelayNoticeSnapshot; note: string; updatedAt: string } | { active: false };

type Row = {
  id: string; slug: string; po_id: string; po_number: string; invoice_numbers: string[] | null; customer_id: string; customer_name: string; product: string;
  snapshot: unknown; note: string; active: boolean; created_by_name: string; created_at: string; updated_by_name: string; updated_at: string;
  stopped_at: string | null; sent_count: number; last_sent_at: string | null; open_count: number; first_opened_at: string | null; last_opened_at: string | null;
};

const fromRow = (r: Row): DelayNotice | null => {
  const snapshot = readSnapshot(r.snapshot);
  if (!snapshot) return null;
  return {
    id: r.id, slug: r.slug, poId: r.po_id, poNumber: r.po_number, invoiceNumbers: r.invoice_numbers ?? [], customerId: r.customer_id, customerName: r.customer_name,
    product: r.product, snapshot, note: r.note ?? "", active: r.active, createdByName: r.created_by_name ?? "", createdAt: r.created_at, updatedByName: r.updated_by_name ?? "",
    updatedAt: r.updated_at, stoppedAt: r.stopped_at ?? "", sentCount: r.sent_count ?? 0, lastSentAt: r.last_sent_at ?? "", openCount: r.open_count ?? 0,
    firstOpenedAt: r.first_opened_at ?? "", lastOpenedAt: r.last_opened_at ?? "",
  };
};

// ---------------------------------------------------------------- static demo (this browser only)

const LOCAL = "gb-demo-delay-notices";
const LOCAL_OPENS = "gb-demo-delay-notice-opens";
const readLocal = <T,>(key: string, empty: T): T => { try { return JSON.parse(localStorage.getItem(key) ?? "") as T; } catch { return empty; } };
const demoNotices = () => readLocal<Record<string, DelayNotice>>(LOCAL, {});
const demoSave = (n: DelayNotice) => { localStorage.setItem(LOCAL, JSON.stringify({ ...demoNotices(), [n.poId]: n })); return n; };
const demoAdmin = () => readLocal<{ user?: { role?: string; name?: string } | null }>("sbv-state-v2", {}).user ?? null;

// ---------------------------------------------------------------- head office

/** The lorry's link, if one was made. */
export async function loadDelayNotice(poId: string): Promise<DelayNotice | null> {
  if (STATIC_DATA_MODE) return demoNotices()[poId] ?? null;
  const { data, error } = await supabase.from("delay_notices").select("*").eq("po_id", poId).maybeSingle();
  if (error) throw new Error(error.message);
  return data ? fromRow(data as Row) : null;
}

export type DelayNoticeInput = {
  poId: string; poNumber: string; slug: string; invoiceNumbers: string[]; customerId: string; customerName: string; product: string;
  invoiceDate: string; snapshot: DelayNoticeSnapshot; note: string;
};

/** Make the link, or update its page (the address stays the same). */
export async function saveDelayNotice(input: DelayNoticeInput): Promise<DelayNotice> {
  const now = new Date().toISOString();
  if (STATIC_DATA_MODE) {
    const old = demoNotices()[input.poId];
    const who = demoAdmin()?.name || "Office Admin";
    return demoSave({
      id: old?.id ?? `demo-${input.slug}`, slug: old?.slug ?? input.slug, poId: input.poId, poNumber: input.poNumber, invoiceNumbers: input.invoiceNumbers,
      customerId: input.customerId, customerName: input.customerName, product: input.product, snapshot: input.snapshot, note: input.note,
      active: old?.active ?? true, createdByName: old?.createdByName ?? who, createdAt: old?.createdAt ?? now, updatedByName: who, updatedAt: now,
      stoppedAt: old?.stoppedAt ?? "", sentCount: old?.sentCount ?? 0, lastSentAt: old?.lastSentAt ?? "", openCount: old?.openCount ?? 0,
      firstOpenedAt: old?.firstOpenedAt ?? "", lastOpenedAt: old?.lastOpenedAt ?? "",
    });
  }
  const { data, error } = await supabase.rpc("delay_notice_save", {
      _po_id: input.poId, _po_number: input.poNumber, _slug: input.slug, _invoice_numbers: input.invoiceNumbers, _customer_id: input.customerId,
      _customer_name: input.customerName, _product: input.product, _invoice_date: input.invoiceDate || null, _days_late: input.snapshot.daysLate,
      _delay_cost: input.snapshot.delayCost, _snapshot: input.snapshot as unknown as Json, _note: input.note,
  });
  if (error) throw new Error(error.message);
  const saved = fromRow(data as Row);
  if (!saved) throw new Error("The link was saved but could not be read back. Reload the page.");
  return saved;
}

const readBack = ({ data, error }: { data: unknown; error: { message: string } | null }) => {
  if (error) throw new Error(error.message);
  const saved = fromRow(data as Row);
  if (!saved) throw new Error("Reload the page.");
  return saved;
};

/** Stop the link (the page then says it was withdrawn) or start it again. */
export async function setDelayNoticeActive(n: DelayNotice, active: boolean): Promise<DelayNotice> {
  if (STATIC_DATA_MODE) return demoSave({ ...n, active, stoppedAt: active ? "" : new Date().toISOString(), updatedAt: new Date().toISOString() });
  return readBack(await supabase.rpc("delay_notice_set_active", { _id: n.id, _active: active }));
}

/** WhatsApp was opened with the message (the person still taps send there). */
export async function markDelayNoticeSent(n: DelayNotice): Promise<DelayNotice> {
  if (STATIC_DATA_MODE) return demoSave({ ...n, sentCount: n.sentCount + 1, lastSentAt: new Date().toISOString() });
  return readBack(await supabase.rpc("delay_notice_mark_sent", { _id: n.id }));
}

/** The last opens (newest first). */
export async function loadDelayNoticeOpens(n: DelayNotice, limit = 20): Promise<DelayNoticeOpen[]> {
  if (STATIC_DATA_MODE) return (readLocal<Record<string, DelayNoticeOpen[]>>(LOCAL_OPENS, {})[n.id] ?? []).slice(0, limit);
  const { data, error } = await supabase.from("delay_notice_opens")
    .select("opened_at, device").eq("notice_id", n.id).order("opened_at", { ascending: false }).limit(limit);
  if (error) throw new Error(error.message);
  return (data ?? []).map((o) => ({ openedAt: o.opened_at, device: o.device }));
}

/** The customer's WhatsApp number from their Zoho contact (mobile, else phone); "" when there is none. */
export async function customerPhone(customerId: string): Promise<string> {
  if (!customerId) return "";
  if (STATIC_DATA_MODE) return contactNumber((await loadContacts()).get(customerId));
  const { data } = await supabase.from("zoho_contacts_copy").select("mobile, phone").eq("contact_id", customerId).maybeSingle();
  return data ? contactNumber(data) : "";
}

// ---------------------------------------------------------------- the public page

/** The page for an address: null when there is no such link. */
export async function readPublicDelayNotice(slug: string): Promise<PublicDelayNotice | null> {
  if (STATIC_DATA_MODE) {
    const n = Object.values(demoNotices()).find((x) => x.slug === slug.toLowerCase());
    if (!n) return null;
    return n.active ? { active: true, snapshot: n.snapshot, note: n.note, updatedAt: n.updatedAt } : { active: false };
  }
  const { data, error } = await supabase.rpc("delay_notice", { _slug: slug });
  if (error) throw new Error(error.message);
  const raw = data as { active?: boolean; snapshot?: unknown; note?: string; updated_at?: string } | null;
  if (!raw) return null;
  if (!raw.active) return { active: false };
  const snapshot = readSnapshot(raw.snapshot);
  return snapshot ? { active: true, snapshot, note: raw.note ?? "", updatedAt: raw.updated_at ?? "" } : null;
}

/** A short name for this phone or computer, kept in this browser, so opening again soon counts once. */
export function deviceName() {
  if (typeof window === "undefined") return "";
  let id = "";
  try {
    id = localStorage.getItem("gb-device-id") ?? "";
    if (!id) { id = Math.random().toString(36).slice(2, 10); localStorage.setItem("gb-device-id", id); }
  } catch { /* private mode: no id */ }
  const ua = navigator.userAgent;
  const system = /Android/i.test(ua) ? "Android" : /iPhone|iPad/i.test(ua) ? "iPhone" : /Windows/i.test(ua) ? "Windows" : /Mac OS/i.test(ua) ? "Mac" : "Other";
  const browser = /WhatsApp/i.test(ua) ? "WhatsApp" : /Edg\//.test(ua) ? "Edge" : /SamsungBrowser/i.test(ua) ? "Samsung" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : /Firefox\//.test(ua) ? "Firefox" : "Browser";
  return `${system} · ${browser}${id ? ` · ${id}` : ""}`;
}

/** Count this open (head office's own opens and a second open within 10 minutes are not counted). */
export async function countDelayNoticeOpen(slug: string, device: string): Promise<void> {
  if (STATIC_DATA_MODE) {
    if (demoAdmin()?.role === "admin") return;
    const n = Object.values(demoNotices()).find((x) => x.slug === slug.toLowerCase() && x.active);
    if (!n) return;
    const opens = readLocal<Record<string, DelayNoticeOpen[]>>(LOCAL_OPENS, {});
    const mine = opens[n.id] ?? [];
    if (mine.some((o) => o.device === device && Date.now() - Date.parse(o.openedAt) < 10 * 60_000)) return;
    const at = new Date().toISOString();
    localStorage.setItem(LOCAL_OPENS, JSON.stringify({ ...opens, [n.id]: [{ openedAt: at, device }, ...mine] }));
    demoSave({ ...n, openCount: n.openCount + 1, firstOpenedAt: n.firstOpenedAt || at, lastOpenedAt: at });
    return;
  }
  await supabase.rpc("delay_notice_opened", { _slug: slug, _device: device });
}
