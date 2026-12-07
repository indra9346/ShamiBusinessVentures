import { createFileRoute } from "@tanstack/react-router";
import { ChatPanel } from "@/components/chat/ChatPanel";
import { PanelLayout } from "@/components/panel/PanelLayout";
import { accountNav } from "@/lib/account-nav";

export const Route = createFileRoute("/account/chat")({
  head: () => ({ meta: [{ title: "Chat with us | Grain Bazar" }, { name: "robots", content: "noindex" }] }),
  component: AccountChat,
});

/** The customer's chat with head office (owner, 7 Dec 2026: "Chat Box option in app"). */
function AccountChat() {
  return (
    <PanelLayout items={accountNav} tone="customer" title="Chat with us" subtitle="Ask head office anything about products, orders or payments">
      <ChatPanel className="h-[calc(100vh-12rem)] min-h-[24rem]"
        intro="Ask about prices, stock, your order or a payment. Head office answers here; you see the answer in this chat and on the Chat button." />
    </PanelLayout>
  );
}
