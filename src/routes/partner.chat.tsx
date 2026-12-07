import { createFileRoute } from "@tanstack/react-router";
import { ChatPanel } from "@/components/chat/ChatPanel";
import { usePartner } from "@/components/partners/PartnerLayout";

export const Route = createFileRoute("/partner/chat")({
  head: () => ({ meta: [{ title: "Chat with head office | Grain Bazar Partner" }, { name: "robots", content: "noindex" }] }),
  component: Page,
});

/** The channel partner's chat with head office (owner, 7 Dec 2026: "Chat Box option in app"). */
function Page() {
  const { me } = usePartner();
  return (
    <ChatPanel className="h-[calc(100vh-11rem)] min-h-[24rem]"
      intro={`Write to head office about ${me.godown}: stock, lorries, payments or anything else. Head office answers here.`} />
  );
}
