/*
 * The Grain Bazar WhatsApp group (Sandesh, 19 Dec 2026: "If customer submit his number automatically add our green Bazaar
 * group"). WhatsApp lets no website put a number into a group: a person joins by opening the group's invite link. So the
 * office saves that link once (Admin > Price Alerts), and whoever signs up for price updates gets a Join button at once.
 * A WhatsApp Channel link works the same way. No link saved: no button.
 */
import { useEffect, useState } from "react";
import type { Json } from "@/integrations/supabase/types";
import { supabase } from "@/integrations/supabase/client";
import { STATIC_DATA_MODE } from "@/lib/demo-mode";
import { whatsappInviteLink } from "@/lib/whatsapp-group-rules";

export { whatsappInviteKind, whatsappInviteLink } from "@/lib/whatsapp-group-rules";

const SETTING_KEY = "whatsapp_group";
const DEMO_KEY = "gb-demo-whatsapp-group";

export async function loadWhatsappGroup(): Promise<string> {
  if (STATIC_DATA_MODE) {
    try { return whatsappInviteLink(window.localStorage.getItem(DEMO_KEY) ?? "") ?? ""; } catch { return ""; }
  }
  const { data, error } = await supabase.from("settings").select("value").eq("key", SETTING_KEY).eq("is_public", true).maybeSingle();
  if (error) throw new Error(error.message);
  const value = data?.value;
  const link = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, Json>)["link"] : "";
  return whatsappInviteLink(typeof link === "string" ? link : "") ?? "";
}

/** Saves the link ("" takes the Join button away). Only an admin may write settings; the database checks. */
export async function saveWhatsappGroup(typed: string): Promise<string> {
  const link = typed.trim() ? whatsappInviteLink(typed) : "";
  if (link === null) throw new Error("Paste the invite link from WhatsApp. It starts with chat.whatsapp.com");
  if (STATIC_DATA_MODE) {
    try { window.localStorage.setItem(DEMO_KEY, link); } catch { /* storage blocked */ }
    return link;
  }
  const { error } = await supabase.from("settings").upsert(
    { key: SETTING_KEY, value: { link } as Json, is_public: true, updated_at: new Date().toISOString() }, { onConflict: "key" });
  if (error) throw new Error(error.message);
  return link;
}

/** The saved link, "" until it is read (and when there is none). */
export function useWhatsappGroup(): string {
  const [link, setLink] = useState("");
  useEffect(() => {
    let live = true;
    void loadWhatsappGroup().then((saved) => { if (live) setLink(saved); }).catch(() => undefined);
    return () => { live = false; };
  }, []);
  return link;
}
