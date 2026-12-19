import { createFileRoute } from "@tanstack/react-router";
import { PanelLayout } from "@/components/panel/PanelLayout";
import { HowToOrderContent } from "@/components/site/HowToOrder";
import { accountNav } from "@/lib/account-nav";

/*
 * The customer's "How to order and pay" video (13 Nov 2026): sign in, order, pay by UPI and send the UTR, in English and
 * Kannada. The video follows the site language and can be switched here without changing the site's language.
 */
export const Route = createFileRoute("/account/how-to-order")({
  head: () => ({
    meta: [
      { title: "How to order | Shami Business Ventures" },
      { name: "description", content: "A short video: sign in, order, pay by UPI and send your UTR." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: HowToOrder,
});

function HowToOrder() {
  return (
    <PanelLayout
      items={accountNav}
      tone="customer"
      title="How to order and pay"
      subtitle="A short video: sign in, order, pay by UPI and send your UTR."
    >
      <HowToOrderContent />
    </PanelLayout>
  );
}
