import { useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { STATIC_DATA_MODE } from "@/lib/demo-mode";

/*
 * Live reports with Zoho (client, 14 Dec 2026: "this also need the best 2-way sync accurately in realtime"). While a
 * report page is open it listens to the one zoho_live_signal row (Supabase Realtime):
 *   - Zoho sent a webhook (inbox_at moved): ask the website to apply it and read the change now;
 *   - the website's copy of Zoho really changed (copy_at moved, from any page, the 15-minute job or a webhook): reload
 *     the page's figures, keeping the period, filters and fields chosen;
 *   - every 5 minutes while the page is on screen: ask the website to check Zoho (for changes no webhook covers).
 * The server makes sure Zoho is asked at most every 10 s / 4½ minutes however many pages are open.
 */
const POLL_MS = 5 * 60_000;
const RELOAD_DEBOUNCE_MS = 1_500;
const INBOX_DEBOUNCE_MS = 2_000;

export type ZohoLive = {
  /** Listening to Realtime right now. */
  connected: boolean;
  /** When this page last reloaded because Zoho changed (India time "hh:mm:ss"), or "". */
  changedAt: string;
  /** Reading a Zoho change right now. */
  reading: boolean;
};

const clock = () => new Date().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false, timeZone: "Asia/Kolkata" });

export function useZohoLive(reload: () => void | Promise<void>): ZohoLive {
  const [connected, setConnected] = useState(false);
  const [changedAt, setChangedAt] = useState("");
  const [reading, setReading] = useState(false);
  // The latest reload, so a new period or filter is used without subscribing again.
  const reloadRef = useRef(reload);
  reloadRef.current = reload;

  useEffect(() => {
    if (STATIC_DATA_MODE) return;
    let alive = true;
    let reloadTimer: ReturnType<typeof setTimeout> | undefined;
    let inboxTimer: ReturnType<typeof setTimeout> | undefined;
    const reloadSoon = () => {
      clearTimeout(reloadTimer);
      reloadTimer = setTimeout(() => {
        if (!alive) return;
        setChangedAt(clock());
        void reloadRef.current();
      }, RELOAD_DEBOUNCE_MS);
    };
    const live = async (reason: "inbox" | "poll") => {
      if (!alive || (reason === "poll" && document.visibilityState !== "visible")) return;
      setReading(true);
      try {
        const { liveZohoSync } = await import("@/lib/zoho-commerce.functions");
        await liveZohoSync({ data: { reason } });
      } catch {
        // A dropped connection or Zoho busy: the next signal, poll or the 15-minute job catches up.
      } finally {
        if (alive) setReading(false);
      }
    };
    const inboxSoon = () => {
      clearTimeout(inboxTimer);
      inboxTimer = setTimeout(() => void live("inbox"), INBOX_DEBOUNCE_MS);
    };
    // Realtime sends only the new row, so the page remembers what it saw last.
    const seen = { inbox: "", copy: "" };
    void supabase.from("zoho_live_signal").select("inbox_at,copy_at").maybeSingle().then(({ data }) => {
      seen.inbox = data?.inbox_at ?? "";
      seen.copy = data?.copy_at ?? "";
    });
    const channel = supabase.channel(`zoho-live-${Math.random().toString(36).slice(2)}`)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "zoho_live_signal" }, (payload) => {
        const row = payload.new as { inbox_at?: string | null; copy_at?: string | null };
        const inbox = row.inbox_at ?? "", copy = row.copy_at ?? "";
        if (inbox && inbox !== seen.inbox) { seen.inbox = inbox; inboxSoon(); }
        if (copy && copy !== seen.copy) { seen.copy = copy; reloadSoon(); }
      })
      .subscribe((status) => { if (alive) setConnected(status === "SUBSCRIBED"); });
    const poll = setInterval(() => void live("poll"), POLL_MS);
    // Back on the page after a while away: check at once (the server skips it if Zoho was read recently).
    const onVisible = () => { if (document.visibilityState === "visible") void live("poll"); };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive = false;
      clearTimeout(reloadTimer);
      clearTimeout(inboxTimer);
      clearInterval(poll);
      document.removeEventListener("visibilitychange", onVisible);
      void supabase.removeChannel(channel);
    };
  }, []);

  return { connected, changedAt, reading };
}
