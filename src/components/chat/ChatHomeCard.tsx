import { Link } from "@tanstack/react-router";
import { ChevronRight, MessageCircle } from "lucide-react";
import { ChatCount } from "@/components/chat/ChatParts";
import { useMyChatThread, useSessionUserId } from "@/hooks/use-chat";
import { cn } from "@/lib/utils";

/** The chat with head office on the staff and partner home: head office's new answers stand out. */
export function ChatHomeCard({ to }: { to: "/staff/chat" | "/partner/chat" }) {
  const userId = useSessionUserId();
  const { thread } = useMyChatThread(userId);
  const unread = thread?.user_unread ?? 0;
  return (
    <Link to={to} data-testid="chat-home-card"
      className={cn("flex items-center gap-3 rounded-2xl border p-4 shadow-sm hover:border-gold", unread > 0 ? "border-2 border-emerald-500 bg-emerald-50" : "border-border bg-card")}>
      <MessageCircle className={cn("h-7 w-7 shrink-0", unread > 0 ? "text-emerald-700" : "text-navy")} />
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-extrabold text-navy">Chat with head office</span>
        <span className="block text-xs text-slate">{unread > 0 ? "Head office has answered you. Open the chat." : "Ask head office anything. The answer comes here."}</span>
      </span>
      <ChatCount count={unread} />
      <ChevronRight className="h-5 w-5 shrink-0 text-slate" />
    </Link>
  );
}
