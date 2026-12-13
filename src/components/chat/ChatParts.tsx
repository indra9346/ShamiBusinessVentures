import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Loader2, SendHorizonal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CHAT_MAX, chatProblem, chatTime, type ChatMessage } from "@/lib/chat";
import { cn } from "@/lib/utils";

/** A small count on a menu item or the chat button (nothing when there is nothing waiting). */
export function ChatCount({ count, className }: { count: number; className?: string }) {
  if (count <= 0) return null;
  return (
    <span className={cn("inline-grid h-5 min-w-5 place-items-center rounded-full bg-red-600 px-1 text-[11px] leading-none font-bold text-white tabular-nums", className)}
      aria-label={`${count} unread`}>
      {count > 99 ? "99+" : count}
    </span>
  );
}

/**
 * The messages of one conversation, oldest at the top, the newest in view. `mine` is the side of the person looking:
 * their own messages sit on the right.
 */
export function ChatMessageList({ messages, mine, otherName, empty, before, className }: {
  messages: ChatMessage[];
  mine: "user" | "office";
  /** Shown over the other side's messages when they have no name of their own. */
  otherName: string;
  empty: string;
  /** Shown above the messages (such as "Show earlier messages"). */
  before?: ReactNode;
  className?: string;
}) {
  const end = useRef<HTMLDivElement>(null);
  const last = messages.at(-1)?.id;
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [last]);
  return (
    <div className={cn("flex-1 space-y-2 overflow-y-auto bg-[oklch(0.975_0.006_95)] px-3 py-3", className)} aria-live="polite">
      {before}
      {messages.length === 0 && <p className="mx-auto max-w-xs py-8 text-center text-sm text-slate">{empty}</p>}
      {messages.map((message) => {
        // A note in the conversation ("Chat ended by customer"): centred, between the messages.
        if (message.sender === "system") {
          return (
            <div key={message.id} className="flex justify-center py-1" data-chat-message="system">
              <p className="rounded-full border border-border bg-white px-3 py-1 text-center text-[11px] font-medium text-slate shadow-xs">
                <span>{message.body}</span>
                <span className="text-slate/80">{` · ${chatTime(message.created_at)}`}</span>
              </p>
            </div>
          );
        }
        const own = message.sender === mine;
        const name = message.sender === "office" ? (message.sender_name ? `Head office · ${message.sender_name}` : "Head office") : message.sender_name || otherName;
        return (
          <div key={message.id} className={cn("flex", own ? "justify-end" : "justify-start")} data-chat-message={message.sender}>
            <div className={cn("max-w-[85%] rounded-2xl px-3 py-2 shadow-sm", own ? "rounded-br-sm bg-navy text-white" : "rounded-bl-sm border border-border bg-white text-charcoal")}>
              {!own && <p className="mb-0.5 text-[11px] font-semibold text-emerald-800">{name}</p>}
              <p className="text-sm break-words whitespace-pre-wrap" data-no-translate="">{message.body}</p>
              <p className={cn("mt-1 text-right text-[10px]", own ? "text-white/70" : "text-slate")}>{chatTime(message.created_at)}</p>
            </div>
          </div>
        );
      })}
      <div ref={end} />
    </div>
  );
}

/** The message box: Enter sends, Shift+Enter starts a new line. */
export function ChatComposer({ onSend, disabled, placeholder = "Type your message…" }: {
  onSend: (body: string) => Promise<boolean>;
  disabled?: boolean;
  placeholder?: string;
}) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const send = async () => {
    const why = chatProblem(text);
    if (why) { setProblem(why); return; }
    setBusy(true); setProblem("");
    try {
      if (await onSend(text.trim())) setText("");
    } finally {
      setBusy(false);
    }
  };
  const onKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void send(); }
  };
  const left = CHAT_MAX - text.length;
  return (
    <div className="border-t border-border bg-white p-2">
      <div className="flex items-end gap-2">
        <textarea
          value={text}
          onChange={(event) => { setText(event.target.value.slice(0, CHAT_MAX)); if (problem) setProblem(""); }}
          onKeyDown={onKey}
          rows={2}
          maxLength={CHAT_MAX}
          disabled={disabled || busy}
          placeholder={placeholder}
          aria-label="Message"
          className="min-h-[2.75rem] flex-1 resize-none rounded-xl border border-border bg-white px-3 py-2 text-base text-charcoal outline-none focus:border-gold sm:text-sm"
        />
        <Button type="button" onClick={() => void send()} disabled={disabled || busy || !text.trim()} className="h-11 shrink-0 rounded-xl bg-emerald-700 px-3 text-white hover:bg-emerald-800" aria-label="Send">
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <SendHorizonal className="h-4 w-4" />}
          <span className="ml-1.5 hidden sm:inline">Send</span>
        </Button>
      </div>
      {(problem || left < 200) && (
        <p className={cn("mt-1 px-1 text-[11px]", problem ? "text-danger" : "text-slate")}>{problem || `${left} characters left`}</p>
      )}
    </div>
  );
}
