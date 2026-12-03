import { createFileRoute } from "@tanstack/react-router";
import { PanelLayout } from "@/components/panel/PanelLayout";
import { StorefrontPromotionsEditor } from "@/components/panel/StorefrontPromotionsPanel";
import { adminNav } from "@/lib/panel-nav";

// Admin › Home & Deals (3 Dec 2026, client's list): Today's Pick and Steal Deals, switched on and filled here.
export const Route = createFileRoute("/admin/promotions")({
  head: () => ({ meta: [{ title: "Home & Deals | Shami Admin" }, { name: "robots", content: "noindex" }] }),
  component: AdminPromotions,
});

function AdminPromotions() {
  return (
    <PanelLayout items={adminNav} tone="admin" title="Home & Deals" subtitle="Choose the products the storefront pushes: Today's Pick on the home page, and Steal Deals in the cart">
      <StorefrontPromotionsEditor />
    </PanelLayout>
  );
}
