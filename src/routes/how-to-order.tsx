import { createFileRoute } from "@tanstack/react-router";
import { HowToOrderContent } from "@/components/site/HowToOrder";
import { SiteLayout } from "@/components/site/SiteLayout";
import { pageHead } from "@/lib/seo";

/*
 * "How to order and pay" without login (client, 19 Dec 2026: "move this to home tab"): the home page's row opens it, so a
 * new customer can watch it before signing up. The same video and steps are under Account › How to order.
 */
export const Route = createFileRoute("/how-to-order")({
  head: () => pageHead({
    title: "How to order and pay | Grain Bazar",
    description: "A short video in English and Kannada: sign in, order rice, sugar and oil, pay by UPI or bank transfer and send your UTR.",
    path: "/how-to-order",
  }),
  component: HowToOrderPage,
});

function HowToOrderPage() {
  return (
    <SiteLayout>
      <div className="mx-auto max-w-5xl px-4 py-6 sm:px-6 sm:py-10">
        <h1 className="text-2xl font-bold text-navy sm:text-3xl">How to order and pay</h1>
        <p className="mt-1 mb-5 text-sm text-slate sm:text-base">A short video: sign in, order, pay by UPI and send your UTR.</p>
        <HowToOrderContent />
      </div>
    </SiteLayout>
  );
}
