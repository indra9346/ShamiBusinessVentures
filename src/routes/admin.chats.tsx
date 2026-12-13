import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { ArrowLeft, Loader2, LogOut, MessageCircle, Phone, RefreshCw, Search } from "lucide-react";
import { ChatComposer, ChatCount, ChatMessageList } from "@/components/chat/ChatParts";
import { PanelLayout } from "@/components/panel/PanelLayout";
import { Input } from "@/components/ui/input";
import { endChat, markChatRead, sendOfficeReply, useChatInbox, useChatMessages } from "@/hooks/use-chat";
import { useBranches } from "@/lib/branches";
import { CHAT_WHO_LABEL, canEndChat, chatEnded, chatTime, threadMatches, type ChatThread, type ChatWho } from "@/lib/chat";
import { adminNav } from "@/lib/panel-nav";
import { useApp } from "@/lib/store";
import { cn } from "@/lib/utils";

type Search = { thread?: string };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const Route = createFileRoute("/admin/chats")({
  validateSearch: (search: Record<string, unknown>): Search =>
    (typeof search["thread"] === "string" && UUID.test(search["thread"]) ? { thread: search["thread"] } : {}),
  head: () => ({ meta: [{ title: "Chats | Shami Admin" }, { name: "robots", content: "noindex" }] }),
  component: AdminChats,
});

type Filter = "all" | "waiting" | ChatWho;
const FILTERS: { key: Filter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "waiting", label: "Waiting for answer" },
  { key: "customer", label: "Customers" },
  { key: "guest", label: "Guests" },
  { key: "partner", label: "Channel partners" },
  { key: "staff", label: "Godown staff" },
];
const WHO_TONE: Record<ChatWho, string> = {
  customer: "bg-sky-50 text-sky-800 border-sky-200",
  guest: "bg-amber-50 text-amber-800 border-amber-200",
  partner: "bg-emerald-50 text-emerald-800 border-emerald-200",
  staff: "bg-violet-50 text-violet-800 border-violet-200",
};

/**
 * Head office's chats (owner, 7 Dec 2026: "Chat Box option in app"): one conversation per customer, guest, channel
 * partner or godown employee, waiting answers first. Live; opening a conversation marks it read.
 */
function AdminChats() {
  const search = Route.useSearch();
  const navigate = useNavigate();
  const { user } = useApp();
  const { branches } = useBranches();
  const { threads, setThreads, loaded, problem, reload, waiting } = useChatInbox(true);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const selected = threads.find((thread) => thread.id === search.thread) ?? null;
  const { messages, problem: messagesProblem, add } = useChatMessages(selected?.id, Boolean(selected));
  const godown = (id: string | null) => (id ? branches.find((branch) => branch.id === id)?.name ?? id : "");

  const shown = useMemo(() => threads.filter((thread) =>
    (filter === "all" || (filter === "waiting" ? thread.office_unread > 0 : thread.who === filter)) && threadMatches(thread, query)), [threads, filter, query]);
  const counts = useMemo(() => {
    const map = new Map<Filter, number>([["all", threads.length], ["waiting", waiting]]);
    for (const thread of threads) map.set(thread.who, (map.get(thread.who) ?? 0) + 1);
    return map;
  }, [threads, waiting]);

  // The conversation on screen is read: head office's count for it goes.
  const unread = selected?.office_unread ?? 0;
  useEffect(() => {
    if (!selected || unread <= 0 || document.hidden) return;
    void markChatRead(selected.id);
    setThreads((current) => current.map((thread) => (thread.id === selected.id ? { ...thread, office_unread: 0 } : thread)));
  }, [selected?.id, unread, setThreads]); // eslint-disable-line react-hooks/exhaustive-deps

  const [ending, setEnding] = useState(false);
  // Head office ends a chat (client, 13 Dec 2026: "There is no option to end chat"): a note goes into the conversation.
  const end = async () => {
    if (!selected || !window.confirm(`End the chat with ${selected.name || "this person"}? They can start a new chat any time.`)) return;
    setEnding(true);
    try {
      const note = await endChat(selected.id);
      if (note) {
        add({ id: note.id, thread_id: selected.id, sender: "system", sender_id: null, sender_name: "", body: note.body, created_at: note.created_at });
        setThreads((current) => current.map((thread) => (thread.id === selected.id ? { ...thread, ended_at: note.created_at, ended_by: "office", office_unread: 0 } : thread)));
      }
      toast.success("Chat ended");
    } catch (cause) {
      toast.error("Could not end the chat", { description: cause instanceof Error ? cause.message : "Check the internet and try again." });
    } finally {
      setEnding(false);
    }
  };

  const open = (thread: ChatThread | null) => navigate({ to: "/admin/chats", search: thread ? { thread: thread.id } : {}, replace: Boolean(selected) && Boolean(thread) });

  const reply = async (body: string) => {
    if (!selected) return false;
    try {
      const done = await sendOfficeReply(selected.id, body);
      add({ id: Number(done.id), thread_id: selected.id, sender: "office", sender_id: null, sender_name: user?.name ?? "", body, created_at: done.created_at });
      setThreads((current) => current.map((thread) => (thread.id === selected.id
        ? { ...thread, last_message: body.slice(0, 200), last_from: "office", last_message_at: done.created_at, office_unread: 0 } : thread)));
      return true;
    } catch (cause) {
      toast.error("Answer not sent", { description: cause instanceof Error ? cause.message : "Check the internet and try again." });
      return false;
    }
  };

  return (
    <PanelLayout items={adminNav} tone="admin" title="Chats" subtitle="Customers, guests, channel partners and godown staff write to head office here">
      <div className="grid gap-4 lg:grid-cols-[24rem_minmax(0,1fr)]">
        <section className={cn("flex h-[calc(100vh-10rem)] min-h-[28rem] flex-col overflow-hidden rounded-xl border border-border bg-white", selected && "hidden lg:flex")}>
          <div className="space-y-2 border-b border-border p-3">
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 h-4 w-4 -translate-y-1/2 text-slate" />
                <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search name, mobile or message" className="pl-8" aria-label="Search chats" />
              </div>
              <button type="button" onClick={() => void reload()} className="grid h-9 w-9 place-items-center rounded-md border border-border text-navy hover:border-gold" aria-label="Refresh chats" title="Refresh">
                <RefreshCw className="h-4 w-4" />
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {FILTERS.map((item) => (
                <button key={item.key} type="button" onClick={() => setFilter(item.key)} aria-pressed={filter === item.key}
                  className={cn("rounded-full border px-2.5 py-1 text-xs font-medium transition-colors",
                    filter === item.key ? "border-emerald-700 bg-emerald-700 text-white" : "border-border bg-white text-charcoal hover:border-gold",
                    item.key === "waiting" && filter !== item.key && waiting > 0 && "border-red-300 text-red-700")}>
                  <span>{item.label}</span> <span className="tabular-nums">({counts.get(item.key) ?? 0})</span>
                </button>
              ))}
            </div>
          </div>
          <div className="flex-1 overflow-y-auto">
            {!loaded ? <p className="flex items-center gap-2 p-4 text-sm text-slate"><Loader2 className="h-4 w-4 animate-spin" /> Loading chats…</p>
              : problem ? <p className="p-4 text-sm text-danger">{problem}</p>
                : shown.length === 0 ? <p className="p-4 text-sm text-slate">{threads.length === 0 ? "No chats yet. When a customer, partner or staff member writes, it shows here." : "No chat matches."}</p>
                  : (
                    <ul className="divide-y divide-border" data-chat-list="">
                      {shown.map((thread) => (
                        <li key={thread.id}>
                          <button type="button" onClick={() => open(thread)}
                            className={cn("flex w-full items-start gap-3 px-3 py-3 text-left transition-colors hover:bg-ivory/60", thread.id === selected?.id && "bg-emerald-50", thread.office_unread > 0 && "bg-red-50/40")}>
                            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-navy text-sm font-bold text-gold">{(thread.name || "?").slice(0, 1).toUpperCase()}</span>
                            <span className="min-w-0 flex-1">
                              <span className="flex items-center justify-between gap-2">
                                <span className={cn("truncate text-sm text-navy", thread.office_unread > 0 ? "font-bold" : "font-semibold")} data-no-translate={thread.name ? "" : undefined}>{thread.name || "No name"}</span>
                                <span className="shrink-0 text-[11px] text-slate">{chatTime(thread.last_message_at)}</span>
                              </span>
                              <span className="mt-0.5 flex flex-wrap items-center gap-1">
                                <span className={cn("rounded border px-1.5 py-px text-[10px] font-semibold", WHO_TONE[thread.who])}>{CHAT_WHO_LABEL[thread.who]}</span>
                                {thread.branch_id && <span className="truncate text-[11px] text-slate">{godown(thread.branch_id)}</span>}
                                {chatEnded(thread) && <span className="rounded border border-stone-200 bg-stone-100 px-1.5 py-px text-[10px] font-semibold text-stone-600">{thread.ended_by === "office" ? "Ended by you" : "Ended by them"}</span>}
                              </span>
                              <span className="mt-0.5 flex items-center justify-between gap-2">
                                <span className={cn("truncate text-xs", thread.office_unread > 0 ? "font-semibold text-charcoal" : "text-slate")}>
                                  {thread.last_from === "office" && <span className="font-medium">You: </span>}
                                  <span data-no-translate="">{thread.last_message}</span>
                                </span>
                                <ChatCount count={thread.office_unread} />
                              </span>
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
          </div>
        </section>

        <section className={cn("flex h-[calc(100vh-10rem)] min-h-[28rem] flex-col overflow-hidden rounded-xl border border-border bg-white", !selected && "hidden lg:flex")}>
          {selected ? (
            <>
              <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-2.5">
                <div className="flex min-w-0 items-center gap-2">
                  <button type="button" onClick={() => open(null)} className="grid h-9 w-9 shrink-0 place-items-center rounded-md border border-border text-navy hover:border-gold lg:hidden" aria-label="Back to the chats">
                    <ArrowLeft className="h-4 w-4" />
                  </button>
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-navy" data-no-translate={selected.name ? "" : undefined}>{selected.name || "No name"}</p>
                    <p className="truncate text-xs text-slate">
                      <span>{CHAT_WHO_LABEL[selected.who]}</span>
                      {selected.branch_id && <span>{` · ${godown(selected.branch_id)}`}</span>}
                    </p>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  {canEndChat(messages) && (
                    <button type="button" onClick={() => void end()} disabled={ending} data-chat-end=""
                      className="inline-flex h-9 items-center gap-1.5 rounded-md border border-red-200 px-2.5 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-60">
                      {ending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <LogOut className="h-3.5 w-3.5" />}<span className="hidden sm:inline">End chat</span>
                    </button>
                  )}
                  {selected.phone && (
                    <a href={`tel:${selected.phone.replace(/[^\d+]/g, "")}`} className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-md border border-border px-2.5 text-xs font-medium text-navy hover:border-gold">
                      <Phone className="h-3.5 w-3.5" />{selected.phone}
                    </a>
                  )}
                </div>
              </div>
              <ChatMessageList messages={messages} mine="office" otherName={selected.name || CHAT_WHO_LABEL[selected.who]} empty="No messages in this chat yet." />
              {messagesProblem && <p className="px-3 py-1 text-xs text-danger">{messagesProblem}</p>}
              <ChatComposer onSend={reply} placeholder="Type your answer…" />
            </>
          ) : (
            <div className="grid flex-1 place-items-center p-6 text-center text-sm text-slate">
              <div className="space-y-2">
                <MessageCircle className="mx-auto h-10 w-10 text-emerald-700/60" />
                <p>{waiting > 0 ? `${waiting} chat${waiting === 1 ? "" : "s"} waiting for an answer. Choose one on the left.` : "Choose a chat on the left."}</p>
              </div>
            </div>
          )}
        </section>
      </div>
    </PanelLayout>
  );
}
