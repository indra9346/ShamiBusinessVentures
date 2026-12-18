import { useEffect, useState } from "react";
import { History, Loader2, LogOut, Minus, X } from "lucide-react";
import { toast } from "sonner";
import { ChatComposer, ChatMessageList } from "@/components/chat/ChatParts";
import { endChat, markChatRead, sendMyChatMessage, useChatMessages, useMyChatThread, useSessionUserId } from "@/hooks/use-chat";
import { canEndChat, currentChat } from "@/lib/chat";
import { cn } from "@/lib/utils";

export const CHAT_EMPTY = "No messages yet. Write to us here: head office answers in this chat.";
export const CHAT_ENDED = "This chat has ended. Write below any time to start a new chat.";

/** The green title bar of the chat pop-up (shop pages); the chat pages have their own page title instead. */
export type ChatHeader = { title: string; subtitle: string; onMinimise: () => void; onClose: () => void };

/** "—" puts the chat away and keeps it (what was typed too); X closes it (client, 18 Dec 2026). */
export function ChatWindowButtons({ onMinimise, onClose }: Pick<ChatHeader, "onMinimise" | "onClose">) {
  return (
    <>
      <button type="button" onClick={onMinimise} data-chat-minimise="" className="grid h-9 w-9 place-items-center rounded-full text-white/90 hover:bg-white/15" aria-label="Minimise chat" title="Minimise">
        <Minus className="h-5 w-5" />
      </button>
      <button type="button" onClick={onClose} className="grid h-9 w-9 place-items-center rounded-full text-white/90 hover:bg-white/15" aria-label="Close chat" title="Close">
        <X className="h-5 w-5" />
      </button>
    </>
  );
}

/**
 * The signed-in person's chat with head office (customer, guest, channel partner or godown staff): their messages on the
 * right, head office's on the left, live. What head office wrote is marked read when it is on screen.
 *
 * End chat (client, 13 Dec 2026: "There is no option to end chat"): the person can end the chat after a short confirm.
 * Head office sees "Chat ended by customer"; earlier messages are put away behind "Show earlier messages", and the next
 * message starts a new chat. `onEnded` lets the pop-up close itself. `hidden`: minimised, so nothing new counts as read.
 */
export function ChatPanel({ intro, className, header, onEnded, hidden = false }: { intro?: string; className?: string; header?: ChatHeader; onEnded?: () => void; hidden?: boolean }) {
  const userId = useSessionUserId();
  const { thread, setThread, loaded, reload: reloadThread } = useMyChatThread(userId);
  const { messages, problem, add } = useChatMessages(thread?.id, true);
  const [showEarlier, setShowEarlier] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [ending, setEnding] = useState(false);

  const unread = thread?.user_unread ?? 0;
  useEffect(() => {
    if (!thread?.id || unread <= 0 || document.hidden || hidden) return;
    void markChatRead(thread.id);
    setThread((current) => (current ? { ...current, user_unread: 0 } : current));
  }, [thread?.id, unread, setThread, hidden]);

  const { current, earlier } = currentChat(messages);
  const endable = Boolean(thread?.id) && canEndChat(messages);
  const shown = showEarlier ? messages : current;
  const justEnded = current.length > 0 && current.every((message) => message.sender === "system");

  const send = async (body: string) => {
    try {
      const done = await sendMyChatMessage(body);
      add({ id: Number(done.id), thread_id: done.thread_id, sender: "user", sender_id: userId ?? null, sender_name: "", body, created_at: done.created_at });
      if (thread?.id !== done.thread_id) await reloadThread();
      return true;
    } catch (cause) {
      toast.error("Message not sent", { description: cause instanceof Error ? cause.message : "Check the internet and try again." });
      return false;
    }
  };

  const end = async () => {
    setEnding(true);
    try {
      const note = await endChat();
      if (note) {
        add({ id: note.id, thread_id: note.thread_id, sender: "system", sender_id: userId ?? null, sender_name: "", body: note.body, created_at: note.created_at });
        setThread((existing) => (existing ? { ...existing, ended_at: note.created_at, ended_by: "user", user_unread: 0 } : existing));
      }
      setConfirming(false);
      setShowEarlier(false);
      toast.success("Chat ended", { description: "Tap Chat any time to start a new one." });
      onEnded?.();
    } catch (cause) {
      toast.error("Could not end the chat", { description: cause instanceof Error ? cause.message : "Check the internet and try again." });
    } finally {
      setEnding(false);
    }
  };

  const endButton = endable && !confirming && (
    <button type="button" onClick={() => setConfirming(true)} data-chat-end=""
      className={cn("inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition-colors",
        header ? "border border-white/40 text-white hover:bg-white/15" : "border border-red-200 bg-white text-red-700 hover:bg-red-50")}>
      <LogOut className="h-3.5 w-3.5" /> End chat
    </button>
  );

  const top = header ? (
    <div className="flex items-center justify-between gap-2 bg-emerald-800 px-4 py-3 text-white">
      <div className="min-w-0">
        <p className="truncate font-semibold">{header.title}</p>
        <p className="truncate text-[11px] text-white/80">{header.subtitle}</p>
      </div>
      <div className="flex shrink-0 items-center gap-0.5">
        {endButton}
        <ChatWindowButtons onMinimise={header.onMinimise} onClose={header.onClose} />
      </div>
    </div>
  ) : endButton ? (
    <div className="flex justify-end border-b border-border bg-white px-3 py-2">{endButton}</div>
  ) : null;

  if (userId === undefined || (userId && !loaded)) {
    return (
      <div className={cn("flex min-h-0 flex-col overflow-hidden", className)}>
        {top}
        <p className="flex items-center gap-2 p-4 text-sm text-slate"><Loader2 className="h-4 w-4 animate-spin" /> Opening the chat…</p>
      </div>
    );
  }
  if (!userId) return <p className="p-4 text-sm text-slate">Sign in to chat with us.</p>;
  return (
    <div className={cn("flex min-h-0 flex-col overflow-hidden rounded-xl border border-border bg-white", className)} data-chat-panel="">
      {top}
      {confirming && (
        <div className="space-y-2 border-b border-red-100 bg-red-50 px-3 py-2.5" role="alertdialog" aria-label="End this chat?">
          <p className="text-sm font-semibold text-red-800">End this chat?</p>
          <p className="text-xs text-charcoal">Head office will see that you ended it. You can start a new chat any time.</p>
          <div className="flex gap-2">
            <button type="button" onClick={() => void end()} disabled={ending}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-red-600 px-3 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-60">
              {ending ? <Loader2 className="h-4 w-4 animate-spin" /> : <LogOut className="h-4 w-4" />} End chat
            </button>
            <button type="button" onClick={() => setConfirming(false)} disabled={ending}
              className="h-9 rounded-lg border border-border bg-white px-3 text-sm font-medium text-charcoal hover:border-gold">
              Keep chatting
            </button>
          </div>
        </div>
      )}
      {intro && <p className="border-b border-border bg-ivory/60 px-3 py-2 text-xs text-charcoal">{intro}</p>}
      <ChatMessageList
        messages={shown}
        mine="user"
        otherName="Head office"
        empty={CHAT_EMPTY}
        before={earlier > 0 && (
          <div className="flex justify-center">
            <button type="button" onClick={() => setShowEarlier((value) => !value)}
              className="inline-flex items-center gap-1.5 rounded-full border border-border bg-white px-3 py-1 text-[11px] font-semibold text-navy hover:border-gold">
              <History className="h-3.5 w-3.5" />
              {showEarlier ? "Hide earlier messages" : `Show earlier messages (${earlier})`}
            </button>
          </div>
        )}
      />
      {justEnded && !showEarlier && <p className="border-t border-border bg-ivory/60 px-3 py-2 text-center text-xs text-charcoal">{CHAT_ENDED}</p>}
      {problem && <p className="px-3 py-1 text-xs text-danger">{problem}</p>}
      <ChatComposer onSend={send} />
    </div>
  );
}
