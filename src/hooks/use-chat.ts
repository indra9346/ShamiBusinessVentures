import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { chatProblem, mergeMessages, sortThreads, waitingCount, type ChatMessage, type ChatThread } from "@/lib/chat";

/*
 * The in-app chat with head office (owner, 7 Dec 2026: "Chat Box option in app"). One conversation per person; the
 * database (chat_send, chat_office_reply) decides who is writing and keeps the limits. Live updates come through Supabase
 * Realtime; a reload every 20 s while a conversation is open covers a dropped connection.
 */
const OPEN_RELOAD_MS = 20_000;
const MESSAGES_SHOWN = 200;
const channelName = (what: string) => `${what}-${Math.random().toString(36).slice(2)}`;

/** The signed-in account's id (null when nobody is signed in; undefined until known). */
export function useSessionUserId() {
  const [id, setId] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    void supabase.auth.getSession().then(({ data }) => { if (live) setId(data.session?.user.id ?? null); });
    const { data } = supabase.auth.onAuthStateChange((_event, session) => setId(session?.user.id ?? null));
    return () => { live = false; data.subscription.unsubscribe(); };
  }, []);
  return id;
}

/** The person's own conversation (its unread count for the badge), live. */
export function useMyChatThread(userId: string | null | undefined) {
  const [thread, setThread] = useState<ChatThread | null>(null);
  const [loaded, setLoaded] = useState(false);
  const reload = useCallback(async () => {
    if (!userId) { setThread(null); setLoaded(true); return; }
    const { data, error } = await supabase.from("chat_threads").select("*").eq("user_id", userId).maybeSingle();
    if (!error) setThread((data as ChatThread | null) ?? null);
    setLoaded(true);
  }, [userId]);
  useEffect(() => { void reload(); }, [reload]);
  useEffect(() => {
    if (!userId) return;
    const channel = supabase.channel(channelName("my-chat"))
      .on("postgres_changes", { event: "*", schema: "public", table: "chat_threads", filter: `user_id=eq.${userId}` }, (payload) => {
        if (payload.new && "id" in payload.new) setThread(payload.new as ChatThread);
      })
      .subscribe();
    return () => { void supabase.removeChannel(channel); };
  }, [userId]);
  return { thread, setThread, loaded, reload };
}

/** One conversation's messages, oldest first, live while `active`. */
export function useChatMessages(threadId: string | null | undefined, active: boolean) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loading, setLoading] = useState(false);
  const [problem, setProblem] = useState("");
  const shown = useRef<string | null>(null);
  const reload = useCallback(async () => {
    if (!threadId) { setMessages([]); return; }
    setLoading(true);
    const { data, error } = await supabase.from("chat_messages").select("*").eq("thread_id", threadId)
      .order("id", { ascending: false }).limit(MESSAGES_SHOWN);
    setLoading(false);
    if (error) { setProblem("Could not load the messages. Check the internet and try again."); return; }
    setProblem("");
    // Another conversation opened: start from its own messages.
    const fresh = shown.current !== threadId;
    shown.current = threadId;
    setMessages((current) => mergeMessages(fresh ? [] : current, (data ?? []) as ChatMessage[]));
  }, [threadId]);
  useEffect(() => { if (active) void reload(); }, [active, reload]);
  useEffect(() => {
    if (!threadId || !active) return;
    const channel = supabase.channel(channelName("chat-messages"))
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "chat_messages", filter: `thread_id=eq.${threadId}` }, (payload) => {
        setMessages((current) => mergeMessages(current, [payload.new as ChatMessage]));
      })
      .subscribe();
    const timer = window.setInterval(() => { if (!document.hidden) void reload(); }, OPEN_RELOAD_MS);
    return () => { window.clearInterval(timer); void supabase.removeChannel(channel); };
  }, [threadId, active, reload]);
  const add = useCallback((message: ChatMessage) => setMessages((current) => mergeMessages(current, [message])), []);
  return { messages, loading, problem, reload, add };
}

/** Sends the person's message; their conversation starts with the first one. */
export async function sendMyChatMessage(body: string, who?: { name?: string; phone?: string }) {
  const why = chatProblem(body);
  if (why) throw new Error(why);
  const { data, error } = await supabase.rpc("chat_send", { _body: body.trim(), _name: who?.name ?? null, _phone: who?.phone ?? null });
  if (error) throw new Error(error.message);
  return data as unknown as { thread_id: string; id: number; created_at: string };
}

/** Head office's answer in a conversation. */
export async function sendOfficeReply(threadId: string, body: string) {
  const why = chatProblem(body);
  if (why) throw new Error(why);
  const { data, error } = await supabase.rpc("chat_office_reply", { _thread: threadId, _body: body.trim() });
  if (error) throw new Error(error.message);
  return data as unknown as { id: number; created_at: string };
}

/**
 * Ends a chat: the person's own (no id), or, for head office, the conversation given. Returns the "Chat ended" note, or
 * null when there was nothing to end.
 */
export async function endChat(threadId?: string) {
  const { data, error } = await supabase.rpc("chat_end", { _thread: threadId ?? null });
  if (error) throw new Error(error.message);
  const done = data as unknown as { ended: boolean; thread_id?: string; id?: number; created_at?: string; body?: string; by?: "user" | "office" };
  if (!done?.ended || !done.thread_id || done.id === undefined || !done.created_at) return null;
  return { thread_id: done.thread_id, id: Number(done.id), created_at: done.created_at, body: done.body ?? "Chat ended", by: done.by ?? "user" };
}

/** Marks a conversation read: the person's own unread, or head office's for an admin. */
export async function markChatRead(threadId: string) {
  await supabase.rpc("chat_mark_read", { _thread: threadId });
}

/**
 * How many conversations wait for head office, live, for the admin menu: only the waiting ones are read, so every admin
 * page stays light. `onNewMessage` hears each new message while the page is open.
 */
export function useChatWaiting(enabled: boolean, onNewMessage?: (thread: ChatThread) => void) {
  const [waiting, setWaiting] = useState<ReadonlyMap<string, number>>(new Map());
  const heard = useRef(onNewMessage);
  heard.current = onNewMessage;
  const known = useRef(waiting);
  known.current = waiting;
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    void supabase.from("chat_threads").select("id,office_unread").gt("office_unread", 0).limit(500).then(({ data, error }) => {
      if (live && !error) setWaiting(new Map((data ?? []).map((row) => [row.id, row.office_unread])));
    });
    const channel = supabase.channel(channelName("chat-waiting"))
      .on("postgres_changes", { event: "*", schema: "public", table: "chat_threads" }, (payload) => {
        const next = payload.new as ChatThread | undefined;
        if (!next || !("id" in next)) return;
        if (next.last_from === "user" && next.office_unread > (known.current.get(next.id) ?? 0)) heard.current?.(next);
        setWaiting((current) => {
          const map = new Map(current);
          if (next.office_unread > 0) map.set(next.id, next.office_unread); else map.delete(next.id);
          return map;
        });
      })
      .subscribe();
    return () => { live = false; void supabase.removeChannel(channel); };
  }, [enabled]);
  return waiting.size;
}

/**
 * Head office's list of conversations, live (admins read all of them). `onNewMessage` hears each new message from a
 * customer, guest, partner or staff member while the list is open (not the ones already there when it opened).
 */
export function useChatInbox(enabled: boolean, onNewMessage?: (thread: ChatThread) => void) {
  const [threads, setThreads] = useState<ChatThread[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [problem, setProblem] = useState("");
  const heard = useRef(onNewMessage);
  heard.current = onNewMessage;
  const listed = useRef(threads);
  listed.current = threads;
  const reload = useCallback(async () => {
    if (!enabled) return;
    const { data, error } = await supabase.from("chat_threads").select("*").order("last_message_at", { ascending: false }).limit(500);
    setLoaded(true);
    if (error) { setProblem("Could not load the chats. Check the internet and try again."); return; }
    setProblem("");
    setThreads(sortThreads((data ?? []) as ChatThread[]));
  }, [enabled]);
  useEffect(() => { void reload(); }, [reload]);
  useEffect(() => {
    if (!enabled) return;
    const channel = supabase.channel(channelName("chat-inbox"))
      .on("postgres_changes", { event: "*", schema: "public", table: "chat_threads" }, (payload) => {
        const next = payload.new as ChatThread | undefined;
        if (!next || !("id" in next)) return;
        const before = listed.current.find((thread) => thread.id === next.id);
        if (next.last_from === "user" && next.office_unread > (before?.office_unread ?? 0)) heard.current?.(next);
        setThreads((current) => sortThreads([next, ...current.filter((thread) => thread.id !== next.id)]));
      })
      .subscribe();
    // A dropped live connection: the list still catches up every minute.
    const timer = window.setInterval(() => { if (!document.hidden) void reload(); }, 60_000);
    return () => { window.clearInterval(timer); void supabase.removeChannel(channel); };
  }, [enabled, reload]);
  return { threads, setThreads, loaded, problem, reload, waiting: waitingCount(threads) };
}
