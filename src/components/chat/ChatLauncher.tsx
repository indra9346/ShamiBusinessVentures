import { useEffect, useState } from "react";
import { Link, useRouterState } from "@tanstack/react-router";
import { ChevronUp, Loader2, MessageCircle, X } from "lucide-react";
import { ChatPanel, ChatWindowButtons } from "@/components/chat/ChatPanel";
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
 *
 * Minimise (client, 18 Dec 2026: "give a option to minimise the chat. X means close use —"): "—" folds the window to a
 * small bar with its name; it keeps what was typed, stays there on the next pages, and opens again with one tap. X
 * closes the chat back to the round button.
 */
const MINIMISED_KEY = "gb-chat-minimised";
const rememberMinimised = (on: boolean) => {
  try { if (on) sessionStorage.setItem(MINIMISED_KEY, "1"); else sessionStorage.removeItem(MINIMISED_KEY); } catch { /* private mode: for this page only */ }
};

export function ChatLauncher() {
  const { user, cartCount, orderAsGuest } = useApp();
  const userId = useSessionUserId();
  const { thread } = useMyChatThread(userId);
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  // "open" shows the window, "minimised" the small bar, "closed" the round button.
  const [view, setViewState] = useState<"closed" | "open" | "minimised">("closed");
  const setView = (next: "closed" | "open" | "minimised") => { rememberMinimised(next === "minimised"); setViewState(next); };
  const open = view === "open";
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [problem, setProblem] = useState("");
  const [starting, setStarting] = useState(false);
  // On the next page an open chat closes; a minimised one stays minimised.
  useEffect(() => {
    let minimised = false;
    try { minimised = sessionStorage.getItem(MINIMISED_KEY) === "1"; } catch { /* private mode */ }
    setViewState(minimised ? "minimised" : "closed");
  }, [pathname]);
  useEffect(() => {
    if (!open) return;
    const close = (event: KeyboardEvent) => { if (event.key === "Escape") { rememberMinimised(true); setViewState("minimised"); } };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [open]);

  const unread = thread?.user_unread ?? 0;
  const cartBar = cartCount > 0 && !cartBarHidden(pathname);
  const admin = user?.role === "admin";
  // Above the cart bar, and on a phone above checkout's Back and Continue buttons.
  const bottom = cartBar ? "bottom-24 sm:bottom-[5.5rem]" : pathname === "/checkout" ? "bottom-24 sm:bottom-4" : "bottom-4";

  const startAsGuest = async () => {
    const why = guestProblem(name, phone);
    if (why) { setProblem(why); return; }
    setProblem(""); setStarting(true);
    try { await orderAsGuest({ name, phone, purpose: "chat" }); } finally { setStarting(false); }
  };

  return (
    <>
      {view !== "closed" && (
        // Minimised, the window is only hidden: what was typed is still there when it opens again.
        <div role="dialog" aria-label="Chat with Grain Bazar" hidden={!open}
          className="fixed inset-x-2 top-16 bottom-2 z-[55] flex flex-col overflow-hidden rounded-2xl border border-border bg-white shadow-2xl sm:inset-x-auto sm:top-auto sm:bottom-4 sm:left-4 sm:h-[34rem] sm:max-h-[calc(100vh-6rem)] sm:w-[23rem] [&[hidden]]:hidden">
          {/* A signed-in shopper's chat draws its own title bar, with End chat beside the close button. */}
          {!(userId && !admin) && (
            <div className="flex items-center justify-between gap-2 bg-emerald-800 px-4 py-3 text-white">
              <div className="min-w-0">
                <p className="truncate font-semibold">{CHAT_TITLE}</p>
                <p className="truncate text-[11px] text-white/80">{CHAT_SUBTITLE}</p>
              </div>
              <div className="flex shrink-0 items-center gap-0.5">
                <ChatWindowButtons onMinimise={() => setView("minimised")} onClose={() => setView("closed")} />
              </div>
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
            <ChatPanel className="flex-1 rounded-none border-0" hidden={!open}
              header={{ title: CHAT_TITLE, subtitle: CHAT_SUBTITLE, onMinimise: () => setView("minimised"), onClose: () => setView("closed") }}
              onEnded={() => setView("closed")} />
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
      {view === "minimised" && (
        <div
          data-chat-minimised=""
          className={cn("fixed left-3 z-30 flex h-12 items-center overflow-hidden rounded-full bg-emerald-800 text-white shadow-lg transition-[bottom] duration-300 sm:left-4", bottom)}
          style={{ marginBottom: "env(safe-area-inset-bottom)" }}
        >
          <button type="button" onClick={() => setView("open")} aria-label={unread > 0 ? `Open the chat: ${unread} new` : "Open the chat"} className="flex h-full items-center gap-2 pr-2 pl-4 text-sm font-semibold hover:bg-white/10">
            <MessageCircle className="h-5 w-5" aria-hidden /> <span>Chat</span>
            <ChatCount count={unread} className="ring-2 ring-white" />
            <ChevronUp className="h-4 w-4" aria-hidden />
          </button>
          <button type="button" onClick={() => setView("closed")} aria-label="Close chat" title="Close" className="grid h-full w-10 place-items-center border-l border-white/20 hover:bg-white/10"><X className="h-4 w-4" /></button>
        </div>
      )}
      {view === "closed" && (
        <button
          type="button"
          onClick={() => setView("open")}
          aria-label={unread > 0 ? `Chat with us: ${unread} new` : "Chat with us"}
          data-chat-launcher=""
          className={cn(
            "fixed left-3 z-30 flex items-center gap-2 rounded-full bg-emerald-700 p-3 text-sm font-semibold text-white shadow-lg transition-[bottom] duration-300 hover:bg-emerald-800 sm:left-4 sm:pr-4",
            bottom,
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
