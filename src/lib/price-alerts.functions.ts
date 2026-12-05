import { createServerFn } from "@tanstack/react-start";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { Database, Json } from "@/integrations/supabase/types";
import { SITE_URL } from "@/lib/seo";
import {
  AUTO_SEND_AFTER_MINUTES, PRICE_ALERTS_KEY, WHATSAPP_ENV, cleanPriceAlertSettings, priceAlertSettingsProblem, priceRecipients,
  priceTemplateValues, whatsappNumber, whatsappOutcome, whatsappTemplateRequest, type PriceAlertSubscriber, type PriceChange,
  type PriceChangeSource, type PriceChangeStatus, type PriceGodown, type PricePartner,
} from "@/lib/price-alert-rules";

/*
 * WhatsApp price messages, the automatic part (5 Dec 2026). Off until the owner has a WhatsApp Business account on
 * Meta, a template Meta approved, and the two keys in Hostinger › Environment variables (WHATSAPP_CLOUD_TOKEN and
 * WHATSAPP_PHONE_NUMBER_ID); the keys never go in the database or the code. When it is on, the Zoho sync job (every
 * few minutes) calls runAutoPriceAlerts: it takes the price changes nobody has shared that are at least 10 minutes old
 * (so a run of edits goes as one message), sends one template message to each person they concern, writes every
 * message down, and marks the changes shared. Each change is taken once, even by two runs at the same time.
 */

type Db = SupabaseClient<Database>;

function serviceClient(): Db {
  const url = process.env["SUPABASE_URL"];
  const key = process.env["SUPABASE_SERVICE_ROLE_KEY"];
  if (!url || !key) throw new Error("Server configuration is missing the Supabase service settings");
  return createClient<Database>(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

async function ensureAdmin(supabase: Db, userId: string) {
  const { data, error } = await supabase.rpc("has_role", { _user_id: userId, _role: "admin" });
  if (error || !data) throw new Error("Administrator access is required");
}

/** Whether the server has the two WhatsApp keys (their values are never sent to a page). */
function whatsappKeys() {
  const token = (process.env[WHATSAPP_ENV.token] ?? "").trim();
  const phoneNumberId = (process.env[WHATSAPP_ENV.phoneNumberId] ?? "").trim().replace(/\D/g, "");
  return { token, phoneNumberId, ready: Boolean(token && phoneNumberId) };
}

async function readSettings(db: Db) {
  const { data } = await db.from("settings").select("value").eq("key", PRICE_ALERTS_KEY).maybeSingle();
  return cleanPriceAlertSettings(data?.value);
}

async function companyPhone(db: Db) {
  const { data } = await db.from("settings").select("value").eq("key", "company").maybeSingle();
  const value = data?.value && typeof data.value === "object" ? (data.value as Record<string, unknown>) : {};
  return typeof value["phone"] === "string" ? value["phone"] : "";
}

async function personName(db: Db, userId: string) {
  const { data } = await db.from("profiles").select("full_name,email").eq("id", userId).maybeSingle();
  return data?.full_name?.trim() || data?.email?.trim() || "Admin";
}

async function godownsOf(db: Db): Promise<PriceGodown[]> {
  const { data } = await db.from("branches").select("id,name,city,active,zoho_pricebook_id");
  return (data ?? []).map((row) => ({ id: row.id, name: row.name, city: row.city ?? "", active: row.active !== false, hasPriceList: Boolean(row.zoho_pricebook_id) }));
}

/** The settings page: the switches, whether the server has the keys, and the company phone (the head office default). */
export const getPriceAlertSetup = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await ensureAdmin(context.supabase, context.userId);
    const db = serviceClient();
    const keys = whatsappKeys();
    return { settings: await readSettings(db), ready: keys.ready, tokenSet: Boolean(keys.token), phoneNumberIdSet: Boolean(keys.phoneNumberId), companyPhone: await companyPhone(db) };
  });

export const savePriceAlertSettings = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(z.object({
    auto: z.boolean(), templateName: z.string().max(120), templateLanguage: z.string().max(10), headOfficePhone: z.string().max(20),
    toHeadOffice: z.boolean(), toPartners: z.boolean(), toCustomers: z.boolean(),
  }))
  .handler(async ({ data, context }) => {
    await ensureAdmin(context.supabase, context.userId);
    const db = serviceClient();
    const before = await readSettings(db);
    const next = cleanPriceAlertSettings({ ...before, ...data, since: before.since });
    const problem = priceAlertSettingsProblem(next, whatsappKeys().ready);
    if (problem) throw new Error(problem);
    // Switched on now (it was off): only changes from now on are sent, never what waited before.
    if (next.auto && !before.auto) next.since = new Date().toISOString();
    const { error } = await db.from("settings").upsert({ key: PRICE_ALERTS_KEY, value: next as unknown as Json, is_public: false, updated_at: new Date().toISOString() });
    if (error) throw new Error("Could not save the price message settings");
    return next;
  });

/** One sample template message to a number the admin types (to check the keys and the template). */
export const sendPriceAlertTest = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator(z.object({ phone: z.string().max(20), templateName: z.string().max(120), templateLanguage: z.string().max(10) }))
  .handler(async ({ data, context }) => {
    await ensureAdmin(context.supabase, context.userId);
    const db = serviceClient();
    const keys = whatsappKeys();
    if (!keys.ready) throw new Error(`Set ${WHATSAPP_ENV.token} and ${WHATSAPP_ENV.phoneNumberId} in Hostinger first, then redeploy`);
    const to = whatsappNumber(data.phone);
    if (!to) throw new Error("Enter a valid mobile number");
    const template = cleanPriceAlertSettings({ templateName: data.templateName, templateLanguage: data.templateLanguage });
    if (!template.templateName) throw new Error("Enter the name of the template Meta approved");
    const values = ["Sample Rice 25 kg ₹1,450 to ₹1,400 (Challakere) - this is a test", SITE_URL];
    const request = whatsappTemplateRequest({ token: keys.token, phoneNumberId: keys.phoneNumberId, to, templateName: template.templateName, language: template.templateLanguage, values });
    const outcome = await post(request);
    await db.from("price_alert_messages").insert({
      change_ids: [], recipient_kind: "test", recipient_name: "Test", phone: to, channel: "whatsapp_api",
      status: outcome.ok ? "sent" : "failed", detail: outcome.ok ? "Test message accepted by WhatsApp" : outcome.reason,
      message: values.join(" | "), provider_message_id: outcome.ok ? outcome.id : "", sent_by: context.userId, sent_by_name: await personName(db, context.userId),
    });
    if (!outcome.ok) throw new Error(outcome.reason);
    return { id: outcome.id };
  });

/** Sends the waiting changes now (the admin's button), without the 10-minute wait. */
export const sendPriceAlertsNow = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await ensureAdmin(context.supabase, context.userId);
    return runAutoPriceAlerts({ waitMinutes: 0 });
  });

async function post(request: { url: string; init: RequestInit }) {
  try {
    const response = await fetch(request.url, { ...request.init, signal: AbortSignal.timeout(15_000) });
    let json: unknown = null;
    try { json = await response.json(); } catch { json = null; }
    return whatsappOutcome(response.status, json);
  } catch (cause) {
    return { ok: false as const, reason: `Could not reach WhatsApp: ${cause instanceof Error ? cause.message.slice(0, 150) : "network error"}` };
  }
}

const SOURCES: PriceChangeSource[] = ["admin", "zoho", "vendor", "other"];
type ChangeRow = Database["public"]["Tables"]["price_changes"]["Row"];
const changeOf = (row: ChangeRow): PriceChange => ({
  id: Number(row.id), productId: row.product_id, productName: row.product_name, branchId: row.branch_id,
  oldPrice: Number(row.old_price), newPrice: Number(row.new_price),
  source: (SOURCES.includes(row.source as PriceChangeSource) ? row.source : "other") as PriceChangeSource,
  changedByName: row.changed_by_name, status: row.status as PriceChangeStatus, handledByName: row.handled_by_name,
  handledAt: row.handled_at, changedAt: row.changed_at,
});

export type AutoRunResult = { ran: boolean; why?: string; changes: number; sent: number; failed: number };
const MAX_PER_RUN = 500;

/**
 * The automatic sender (the Zoho sync job calls it; the admin's "Send now" too). Does nothing unless it is switched on
 * and the server has the keys. Never throws for a message that fails: that is written down instead.
 */
export async function runAutoPriceAlerts(options: { waitMinutes?: number } = {}): Promise<AutoRunResult> {
  const db = serviceClient();
  const settings = await readSettings(db);
  const keys = whatsappKeys();
  if (!settings.auto) return { ran: false, why: "Automatic WhatsApp is off", changes: 0, sent: 0, failed: 0 };
  if (!keys.ready) return { ran: false, why: "The WhatsApp keys are not on the server", changes: 0, sent: 0, failed: 0 };
  if (!settings.templateName || !settings.since) return { ran: false, why: "No template", changes: 0, sent: 0, failed: 0 };

  const wait = options.waitMinutes ?? AUTO_SEND_AFTER_MINUTES;
  const now = new Date();
  const cutoff = new Date(now.getTime() - wait * 60_000).toISOString();
  // Taking the changes is one update: a change already taken (auto_sent_at set) is not taken again.
  const { data: taken, error } = await db.from("price_changes")
    .update({ auto_sent_at: now.toISOString() })
    .eq("status", "new").is("auto_sent_at", null).lte("changed_at", cutoff).gte("changed_at", settings.since)
    .select("*");
  if (error) throw new Error(`Could not take the price changes: ${error.message}`);
  const changes = (taken ?? []).map(changeOf);
  if (!changes.length) return { ran: true, changes: 0, sent: 0, failed: 0 };

  const [godowns, subscribersResult, partnersResult, phone] = await Promise.all([
    godownsOf(db),
    db.from("price_alert_subscribers").select("*").eq("active", true).limit(10_000),
    db.from("channel_partners").select("id,name,phone,branch_id,status").eq("status", "active"),
    companyPhone(db),
  ]);
  const subscribers: PriceAlertSubscriber[] = (subscribersResult.data ?? []).map((row) => ({
    id: row.id, userId: row.user_id, name: row.name, phone: row.phone, branchId: row.branch_id, source: row.source as PriceAlertSubscriber["source"],
    consentAt: row.consent_at, consentNote: row.consent_note, active: row.active, stoppedAt: row.stopped_at, stoppedByName: row.stopped_by_name,
    stopReason: row.stop_reason, createdAt: row.created_at,
  }));
  const partners: PricePartner[] = (partnersResult.data ?? []).map((row) => ({ id: row.id, name: row.name, phone: row.phone ?? "", branchId: row.branch_id }));
  const recipients = priceRecipients({ changes, godowns, subscribers, partners, headOfficePhone: settings.headOfficePhone || phone, settings }).slice(0, MAX_PER_RUN);

  let sent = 0;
  let failed = 0;
  for (const recipient of recipients) {
    const values = priceTemplateValues(recipient.changes, godowns, SITE_URL);
    const outcome = await post(whatsappTemplateRequest({
      token: keys.token, phoneNumberId: keys.phoneNumberId, to: recipient.phone, templateName: settings.templateName, language: settings.templateLanguage, values,
    }));
    if (outcome.ok) sent += 1; else failed += 1;
    await db.from("price_alert_messages").insert({
      change_ids: recipient.changes.map((c) => c.id), recipient_kind: recipient.kind, recipient_name: recipient.name.slice(0, 120),
      phone: whatsappNumber(recipient.phone), subscriber_id: recipient.subscriberId, channel: "whatsapp_api",
      status: outcome.ok ? "sent" : "failed", detail: outcome.ok ? "Sent automatically" : outcome.reason, message: values.join(" | ").slice(0, 4000),
      provider_message_id: outcome.ok ? outcome.id : "", sent_by: null, sent_by_name: "Automatic WhatsApp",
    });
  }
  // Shared when at least one message went; when every one failed they stay "not shared" for an admin to send by hand.
  if (sent > 0) {
    await db.from("price_changes").update({ status: "shared", handled_by_name: "Automatic WhatsApp", handled_at: new Date().toISOString() })
      .in("id", changes.map((c) => c.id)).eq("status", "new");
  }
  return { ran: true, changes: changes.length, sent, failed };
}
