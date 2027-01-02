import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";
import { STATIC_DATA_MODE } from "@/lib/demo-mode";
import {
  indianMobileOf, type PriceAlertMessageLog, type PriceAlertSubscriber, type PriceChange, type PriceChangeSource, type PriceChangeStatus,
  type PricePartner, type RecipientKind,
} from "@/lib/price-alert-rules";

export * from "@/lib/price-alert-rules";

/*
 * WhatsApp price messages (5 Dec 2026): the database's list of price changes, the customers who agreed to price
 * messages, and every message shared or sent. Admins read them (RLS); customers only join or leave through the
 * database's functions. The static demo keeps everything in this browser so the pages can be tried without a database.
 */
type ChangeRow = Database["public"]["Tables"]["price_changes"]["Row"];
type SubscriberRow = Database["public"]["Tables"]["price_alert_subscribers"]["Row"];
type MessageRow = Database["public"]["Tables"]["price_alert_messages"]["Row"];

const listeners = new Set<() => void>();
const changed = () => listeners.forEach((listener) => listener());
export function onPriceAlertsChanged(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

const STATUSES: PriceChangeStatus[] = ["new", "shared", "skipped"];
const SOURCES: PriceChangeSource[] = ["admin", "zoho", "vendor", "other"];

function changeOf(row: ChangeRow): PriceChange {
  return {
    id: Number(row.id), productId: row.product_id, productName: row.product_name, branchId: row.branch_id,
    oldPrice: Number(row.old_price), newPrice: Number(row.new_price),
    source: (SOURCES.includes(row.source as PriceChangeSource) ? row.source : "other") as PriceChangeSource,
    changedByName: row.changed_by_name, status: (STATUSES.includes(row.status as PriceChangeStatus) ? row.status : "new") as PriceChangeStatus,
    handledByName: row.handled_by_name, handledAt: row.handled_at, changedAt: row.changed_at,
  };
}
function subscriberOf(row: SubscriberRow): PriceAlertSubscriber {
  return {
    id: row.id, userId: row.user_id, name: row.name, phone: row.phone, branchId: row.branch_id,
    source: (["website", "account", "admin"].includes(row.source) ? row.source : "website") as PriceAlertSubscriber["source"],
    consentAt: row.consent_at, consentNote: row.consent_note, active: row.active, stoppedAt: row.stopped_at,
    stoppedByName: row.stopped_by_name, stopReason: row.stop_reason, createdAt: row.created_at,
  };
}
function messageOf(row: MessageRow): PriceAlertMessageLog {
  return {
    id: Number(row.id), changeIds: (row.change_ids ?? []).map(Number), recipientKind: row.recipient_kind as RecipientKind,
    recipientName: row.recipient_name, phone: row.phone, channel: row.channel === "whatsapp_api" ? "whatsapp_api" : "whatsapp_link",
    status: (["opened", "sent", "failed", "skipped"].includes(row.status) ? row.status : "opened") as PriceAlertMessageLog["status"],
    detail: row.detail, sentByName: row.sent_by_name, createdAt: row.created_at,
  };
}

// ---------------------------------------------------------------------------------------------------------- demo
type Demo = { changes: PriceChange[]; subscribers: PriceAlertSubscriber[]; messages: PriceAlertMessageLog[] };
const DEMO_KEY = "gb-demo-price-alerts";
function demoSeed(): Demo {
  const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
  return {
    changes: [
      { id: 3, productId: "P001", productName: "Sona Masoori Rice 25 kg", branchId: null, oldPrice: 1450, newPrice: 1400, source: "zoho", changedByName: "Zoho sync", status: "new", handledByName: "", handledAt: null, changedAt: ago(25) },
      { id: 2, productId: "P004", productName: "Toor Dal 1 kg", branchId: null, oldPrice: 152, newPrice: 158, source: "admin", changedByName: "Head Office Admin", status: "new", handledByName: "", handledAt: null, changedAt: ago(40) },
      { id: 1, productId: "P002", productName: "Sugar 50 kg", branchId: null, oldPrice: 2150, newPrice: 2100, source: "admin", changedByName: "Head Office Admin", status: "shared", handledByName: "Head Office Admin", handledAt: ago(60 * 20), changedAt: ago(60 * 22) },
    ],
    subscribers: [
      { id: "demo-s1", userId: null, name: "Ravi Kumar", phone: "9876500001", branchId: null, source: "website", consentAt: ago(60 * 48), consentNote: "", active: true, stoppedAt: null, stoppedByName: "", stopReason: "", createdAt: ago(60 * 48) },
      { id: "demo-s2", userId: null, name: "Lakshmi Stores", phone: "9876500002", branchId: null, source: "admin", consentAt: ago(60 * 30), consentNote: "Said yes on the phone (Head Office Admin)", active: true, stoppedAt: null, stoppedByName: "", stopReason: "", createdAt: ago(60 * 30) },
      { id: "demo-s3", userId: null, name: "Mohan Traders", phone: "9876500003", branchId: null, source: "website", consentAt: ago(60 * 90), consentNote: "", active: false, stoppedAt: ago(60 * 10), stoppedByName: "Head Office Admin", stopReason: "Replied STOP", createdAt: ago(60 * 90) },
    ],
    messages: [
      { id: 1, changeIds: [1], recipientKind: "group", recipientName: "WhatsApp group", phone: "", channel: "whatsapp_link", status: "opened", detail: "WhatsApp opened with the message; sent from the admin's own WhatsApp", sentByName: "Head Office Admin", createdAt: ago(60 * 20) },
    ],
  };
}
function readDemo(): Demo {
  try {
    const value = JSON.parse(window.localStorage.getItem(DEMO_KEY) ?? "null") as Demo | null;
    if (value && Array.isArray(value.changes)) return value;
  } catch { /* fall through */ }
  const seed = demoSeed();
  writeDemo(seed);
  return seed;
}
function writeDemo(value: Demo) {
  window.localStorage.setItem(DEMO_KEY, JSON.stringify(value));
}
const demoUpdate = (fn: (value: Demo) => void) => { const value = readDemo(); fn(value); writeDemo(value); changed(); };

// ---------------------------------------------------------------------------------------------------------- admin
const fail = (error: { message: string } | null, fallback: string) => { if (error) throw new Error(error.message || fallback); };

export async function listPriceChanges(limit = 300): Promise<PriceChange[]> {
  if (STATIC_DATA_MODE) return readDemo().changes;
  const { data, error } = await supabase.from("price_changes").select("*").order("changed_at", { ascending: false }).limit(limit);
  fail(error, "Could not read the price changes");
  return (data ?? []).map(changeOf);
}

export async function listPriceAlertSubscribers(): Promise<PriceAlertSubscriber[]> {
  if (STATIC_DATA_MODE) return readDemo().subscribers;
  const { data, error } = await supabase.from("price_alert_subscribers").select("*").order("created_at", { ascending: false }).limit(5000);
  fail(error, "Could not read who gets price messages");
  return (data ?? []).map(subscriberOf);
}

export async function listPriceAlertMessages(limit = 100): Promise<PriceAlertMessageLog[]> {
  if (STATIC_DATA_MODE) return readDemo().messages;
  const { data, error } = await supabase.from("price_alert_messages").select("id,change_ids,recipient_kind,recipient_name,phone,subscriber_id,channel,status,detail,message,provider_message_id,sent_by,sent_by_name,created_at").order("created_at", { ascending: false }).limit(limit);
  fail(error, "Could not read the messages sent");
  return (data ?? []).map((row) => messageOf(row as MessageRow));
}

/** Active channel partners with a mobile (for their godown's price messages). */
export async function listPricePartners(): Promise<PricePartner[]> {
  if (STATIC_DATA_MODE) return [{ id: "demo-p1", name: "Ramesh (Challakere partner)", phone: "9876500010", branchId: "BR-CLK" }];
  const { data, error } = await supabase.from("channel_partners").select("id,name,phone,branch_id,status").eq("status", "active");
  fail(error, "Could not read the channel partners");
  return (data ?? []).filter((row) => indianMobileOf(row.phone)).map((row) => ({ id: row.id, name: row.name, phone: row.phone ?? "", branchId: row.branch_id }));
}

/** Writes down that WhatsApp was opened with this message for someone (or a group); the changes become shared. */
export async function logPriceAlertShare(input: { changeIds: number[]; kind: RecipientKind; name: string; phone: string; message: string; subscriberId?: string | null; byName: string }) {
  if (STATIC_DATA_MODE) {
    demoUpdate((value) => {
      const id = Math.max(0, ...value.messages.map((m) => m.id)) + 1;
      value.messages.unshift({ id, changeIds: input.changeIds, recipientKind: input.kind, recipientName: input.name, phone: input.phone, channel: "whatsapp_link", status: "opened", detail: "WhatsApp opened with the message; sent from the admin's own WhatsApp", sentByName: input.byName, createdAt: new Date().toISOString() });
      for (const change of value.changes) if (input.changeIds.includes(change.id) && change.status === "new") Object.assign(change, { status: "shared", handledByName: input.byName, handledAt: new Date().toISOString() });
    });
    return;
  }
  const { error } = await supabase.rpc("admin_log_price_alert_share", {
    _change_ids: input.changeIds, _kind: input.kind, _name: input.name, _phone: input.phone, _message: input.message, _subscriber_id: input.subscriberId ?? null,
  });
  fail(error, "Could not write down the message");
  changed();
}

export async function setPriceChangeStatus(ids: number[], status: PriceChangeStatus, byName: string) {
  if (STATIC_DATA_MODE) {
    demoUpdate((value) => {
      for (const change of value.changes) if (ids.includes(change.id)) Object.assign(change, { status, handledByName: status === "new" ? "" : byName, handledAt: status === "new" ? null : new Date().toISOString() });
    });
    return;
  }
  const { error } = await supabase.rpc("admin_set_price_change_status", { _ids: ids, _status: status });
  fail(error, "Could not save");
  changed();
}

export async function addPriceAlertSubscriber(input: { name: string; phone: string; branchId: string | null; consentNote: string; byName: string }) {
  if (STATIC_DATA_MODE) {
    const phone = indianMobileOf(input.phone);
    if (!phone) throw new Error("Enter a valid 10-digit mobile number");
    if (input.consentNote.trim().length < 3) throw new Error("Write how the customer agreed (for example: said yes on the phone)");
    demoUpdate((value) => {
      value.subscribers = value.subscribers.filter((s) => s.phone !== phone);
      value.subscribers.unshift({ id: crypto.randomUUID(), userId: null, name: input.name.trim(), phone, branchId: input.branchId, source: "admin", consentAt: new Date().toISOString(), consentNote: `${input.consentNote.trim()} (${input.byName})`, active: true, stoppedAt: null, stoppedByName: "", stopReason: "", createdAt: new Date().toISOString() });
    });
    return;
  }
  const { error } = await supabase.rpc("admin_add_price_alert_subscriber", { _name: input.name, _phone: input.phone, _branch_id: input.branchId, _consent_note: input.consentNote });
  fail(error, "Could not add the customer");
  changed();
}

export async function setPriceAlertSubscriber(id: string, active: boolean, reason: string, byName: string) {
  if (STATIC_DATA_MODE) {
    demoUpdate((value) => {
      const row = value.subscribers.find((s) => s.id === id);
      if (row) Object.assign(row, active
        ? { active: true, stoppedAt: null, stoppedByName: "", stopReason: "", consentAt: new Date().toISOString() }
        : { active: false, stoppedAt: new Date().toISOString(), stoppedByName: byName, stopReason: reason || "Stopped by admin" });
    });
    return;
  }
  const { error } = await supabase.rpc("admin_set_price_alert_subscriber", { _id: id, _active: active, _reason: reason });
  fail(error, "Could not save");
  changed();
}

// ---------------------------------------------------------------------------------------------------------- shoppers
/** Joins WhatsApp price messages. Returns "subscribed" or "already_subscribed"; throws with a plain message when refused. */
export async function subscribeToPriceAlerts(input: { name: string; phone: string; branchId?: string | null; consent: boolean }) {
  if (STATIC_DATA_MODE) {
    const phone = indianMobileOf(input.phone);
    if (!phone) throw new Error("Enter a valid 10-digit mobile number");
    const value = readDemo();
    const existing = value.subscribers.find((s) => s.phone === phone);
    if (existing?.active) return "already_subscribed";
    if (existing) throw new Error("This number asked us to stop price messages. Sign in to your account to start them again, or call us.");
    demoUpdate((v) => {
      v.subscribers.unshift({ id: crypto.randomUUID(), userId: null, name: input.name.trim(), phone, branchId: input.branchId ?? null, source: "website", consentAt: new Date().toISOString(), consentNote: "", active: true, stoppedAt: null, stoppedByName: "", stopReason: "", createdAt: new Date().toISOString() });
    });
    return "subscribed";
  }
  const { data, error } = await supabase.rpc("price_alerts_subscribe", { _name: input.name, _phone: input.phone, _branch_id: input.branchId ?? null, _consent: input.consent });
  fail(error, "Could not save. Please try again.");
  return String(data ?? "subscribed");
}

export type MyPriceAlerts = { subscribed: boolean; phone: string; name: string };
const DEMO_MINE = "gb-demo-my-price-alerts";
const NOT_MINE: MyPriceAlerts = { subscribed: false, phone: "", name: "" };
const mineOf = (data: unknown): MyPriceAlerts => {
  const v = (data ?? {}) as Record<string, unknown>;
  const text = (key: string) => (typeof v[key] === "string" ? (v[key] as string) : "");
  return { subscribed: v["subscribed"] === true, phone: text("phone"), name: text("name") };
};

/** The signed-in customer's own number for price messages. */
export async function myPriceAlerts(): Promise<MyPriceAlerts> {
  if (STATIC_DATA_MODE) {
    try { return mineOf(JSON.parse(window.localStorage.getItem(DEMO_MINE) ?? "{}")); } catch { return NOT_MINE; }
  }
  const { data, error } = await supabase.rpc("my_price_alerts");
  fail(error, "Could not read your price messages");
  return mineOf(data);
}

/** On (with the number, and the name if given) or off. One number per account: a new number replaces the old one. */
export async function setMyPriceAlerts(on: boolean, phone: string, branchId: string | null, name?: string): Promise<MyPriceAlerts> {
  if (STATIC_DATA_MODE) {
    const mobile = indianMobileOf(phone);
    if (on && !mobile) throw new Error("Enter a valid 10-digit mobile number");
    const next = { subscribed: on, phone: mobile || phone, name: name?.trim() || (await myPriceAlerts()).name };
    window.localStorage.setItem(DEMO_MINE, JSON.stringify(next));
    changed();
    return next;
  }
  const { data, error } = await supabase.rpc("set_my_price_alerts", { _on: on, _phone: phone || null, _branch_id: branchId, ...(name?.trim() ? { _name: name.trim() } : {}) });
  fail(error, "Could not save");
  changed();
  return mineOf(data);
}

/*
 * Someone who is not signed in: this browser remembers the name and number they gave, so the button shows a tick and the
 * form opens to edit (29 Dec 2026, reviewer: "I'm able to update this multiple times").
 */
const DEVICE_MINE = "gb-price-alerts-here";
export function devicePriceAlerts(): MyPriceAlerts {
  try { return mineOf(JSON.parse(window.localStorage.getItem(DEVICE_MINE) ?? "{}")); } catch { return NOT_MINE; }
}
export function rememberDevicePriceAlerts(name: string, phone: string) {
  try {
    window.localStorage.setItem(DEVICE_MINE, JSON.stringify({ subscribed: true, name: name.trim(), phone: indianMobileOf(phone) || phone }));
  } catch { /* storage blocked: it asks again next time */ }
  changed();
}
