import { useEffect } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { ChatComposer, ChatMessageList } from "@/components/chat/ChatParts";
import { markChatRead, sendMyChatMessage, useChatMessages, useMyChatThread, useSessionUserId } from "@/hooks/use-chat";
import { cn } from "@/lib/utils";

export const CHAT_EMPTY = "No messages yet. Write to us here: head office answers in this chat.";

/**
 * The signed-in person's chat with head office (customer, guest, channel partner or godown staff): their messages on the
 * right, head office's on the left, live. What head office wrote is marked read when it is on screen.
 */
export function ChatPanel({ intro, className }: { intro?: string; className?: string }) {
  const userId = useSessionUserId();
  const { thread, setThread, loaded, reload: reloadThread } = useMyChatThread(userId);
  const { messages, problem, add } = useChatMessages(thread?.id, true);

  const unread = thread?.user_unread ?? 0;
  useEffect(() => {
    if (!thread?.id || unread <= 0 || document.hidden) return;
    void markChatRead(thread.id);
    setThread((current) => (current ? { ...current, user_unread: 0 } : current));
  }, [thread?.id, unread, setThread]);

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

  if (userId === undefined || (userId && !loaded)) {
    return <p className="flex items-center gap-2 p-4 text-sm text-slate"><Loader2 className="h-4 w-4 animate-spin" /> Opening the chat…</p>;
  }
  if (!userId) return <p className="p-4 text-sm text-slate">Sign in to chat with us.</p>;
  return (
    <div className={cn("flex min-h-0 flex-col overflow-hidden rounded-xl border border-border bg-white", className)} data-chat-panel="">
      {intro && <p className="border-b border-border bg-ivory/60 px-3 py-2 text-xs text-charcoal">{intro}</p>}
      <ChatMessageList messages={messages} mine="user" otherName="Head office" empty={CHAT_EMPTY} />
      {problem && <p className="px-3 py-1 text-xs text-danger">{problem}</p>}
      <ChatComposer onSend={send} />
    </div>
  );
}
