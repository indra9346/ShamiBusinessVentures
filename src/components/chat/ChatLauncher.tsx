import { useEffect, useState } from "react";
import { Link, useRouterState } from "@tanstack/react-router";
import { Loader2, MessageCircle, X } from "lucide-react";
import { ChatPanel } from "@/components/chat/ChatPanel";
import { ChatCount } from "@/components/chat/ChatParts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useMyChatThread, useSessionUserId } from "@/hooks/use-chat";
import { cartBarHidden } from "@/components/site/StickyCartBar";
import { guestProblem } from "@/lib/guest-checkout";
import { useApp } from "@/lib/store";
import { cn } from "@/lib/utils";

const CHAT_TITLE = "Chat with Grain Bazar";
const CHAT_SUBTITLE = "Head office answers here as soon as we can.";

/*
 * The chat button on every shop page (owner, 7 Dec 2026: "Chat Box option in app"). Opens the chat with head office;
 * without login the shopper gives a name and mobile (the same no-login sign-in as ordering without login). An admin is
 * sent to the Chats inbox instead. Sits bottom left, above the cart bar when the cart has items.
 */
export function ChatLauncher() {
  const { user, cartCount, orderAsGuest } = useApp();
  const userId = useSessionUserId();
  const { thread } = useMyChatThread(userId);
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [problem, setProblem] = useState("");
  const [starting, setStarting] = useState(false);
  useEffect(() => { setOpen(false); }, [pathname]);
  useEffect(() => {
    if (!open) return;
    const close = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [open]);

  const unread = thread?.user_unread ?? 0;
  const cartBar = cartCount > 0 && !cartBarHidden(pathname);
  const admin = user?.role === "admin";

  const startAsGuest = async () => {
    const why = guestProblem(name, phone);
    if (why) { setProblem(why); return; }
    setProblem(""); setStarting(true);
    try { await orderAsGuest({ name, phone, purpose: "chat" }); } finally { setStarting(false); }
  };

  return (
    <>
      {open && (
        <div role="dialog" aria-label="Chat with Grain Bazar"
          className="fixed inset-x-2 top-16 bottom-2 z-[55] flex flex-col overflow-hidden rounded-2xl border border-border bg-white shadow-2xl sm:inset-x-auto sm:top-auto sm:bottom-4 sm:left-4 sm:h-[34rem] sm:max-h-[calc(100vh-6rem)] sm:w-[23rem]">
          {/* A signed-in shopper's chat draws its own title bar, with End chat beside the close button. */}
          {!(userId && !admin) && (
            <div className="flex items-center justify-between gap-2 bg-emerald-800 px-4 py-3 text-white">
              <div className="min-w-0">
                <p className="truncate font-semibold">{CHAT_TITLE}</p>
                <p className="truncate text-[11px] text-white/80">{CHAT_SUBTITLE}</p>
              </div>
              <button type="button" onClick={() => setOpen(false)} className="rounded-full p-1.5 text-white/90 hover:bg-white/15" aria-label="Close chat">
                <X className="h-5 w-5" />
              </button>
            </div>
          )}
          {userId === undefined ? (
            <p className="flex items-center gap-2 p-4 text-sm text-slate"><Loader2 className="h-4 w-4 animate-spin" /> Opening the chat…</p>
          ) : admin ? (
            <div className="space-y-3 p-4 text-sm text-charcoal">
              <p>You are signed in as head office. Customers', partners' and staff chats are in the admin panel.</p>
              <Button asChild className="bg-emerald-700 text-white hover:bg-emerald-800"><Link to="/admin/chats">Open Chats</Link></Button>
            </div>
          ) : userId ? (
            <ChatPanel className="flex-1 rounded-none border-0"
              header={{ title: CHAT_TITLE, subtitle: CHAT_SUBTITLE, onClose: () => setOpen(false) }}
              onEnded={() => setOpen(false)} />
          ) : (
            <div className="flex-1 space-y-4 overflow-y-auto p-4 text-sm text-charcoal">
              <div className="space-y-2">
                <p className="font-semibold text-navy">Have an account?</p>
                <Button asChild variant="outline" className="w-full"><Link to="/login">Log in to chat</Link></Button>
              </div>
              <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); void startAsGuest(); }}>
                <p className="font-semibold text-navy">Or chat without login</p>
                <Input value={name} onChange={(event) => setName(event.target.value)} placeholder="Your name" autoComplete="name" maxLength={80} aria-label="Your name" />
                <Input value={phone} onChange={(event) => setPhone(event.target.value)} placeholder="Mobile number" inputMode="tel" autoComplete="tel" maxLength={16} aria-label="Mobile number" />
                {problem && <p className="text-xs text-danger">{problem}</p>}
                <Button type="submit" disabled={starting} className="w-full bg-emerald-700 text-white hover:bg-emerald-800">
                  {starting ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <MessageCircle className="mr-1.5 h-4 w-4" />}Start chat
                </Button>
                <p className="text-[11px] text-slate">We use your mobile number only to answer you.</p>
              </form>
            </div>
          )}
        </div>
      )}
      {!open && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label={unread > 0 ? `Chat with us: ${unread} new` : "Chat with us"}
          data-chat-launcher=""
          className={cn(
            "fixed left-3 z-30 flex items-center gap-2 rounded-full bg-emerald-700 p-3 text-sm font-semibold text-white shadow-lg transition-[bottom] duration-300 hover:bg-emerald-800 sm:left-4 sm:pr-4",
            cartBar ? "bottom-24 sm:bottom-[5.5rem]" : "bottom-4",
          )}
          style={{ marginBottom: "env(safe-area-inset-bottom)" }}
        >
          <MessageCircle className="h-5 w-5" />
          <span className="hidden sm:inline">Chat</span>
          <ChatCount count={unread} className="absolute -top-1.5 -right-1.5 ring-2 ring-white" />
        </button>
      )}
    </>
  );
}
