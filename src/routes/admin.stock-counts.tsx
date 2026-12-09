import { createFileRoute } from "@tanstack/react-router";
import { PanelLayout } from "@/components/panel/PanelLayout";
import { StockCountLog } from "@/components/stock/StockCountLog";
import { adminNav } from "@/lib/panel-nav";
import { useBranches } from "@/lib/branches";

export const Route = createFileRoute("/admin/stock-counts")({
  head: () => ({ meta: [{ title: "Stock Counts | Grain Bazar Admin" }, { name: "robots", content: "noindex" }] }),
  component: AdminStockCounts,
});

/**
 * Head office: every stock count made by godown staff and channel partners, next to Zoho's stock. Changed 9 Dec 2026
 * (owner): a count changes nothing; head office matches it with Zoho and marks it checked here.
 */
function AdminStockCounts() {
  const { branches } = useBranches();
  const godowns = branches.filter((branch) => !branch.vendorId).map((branch) => ({ id: branch.id, name: branch.name }));
  return (
    <PanelLayout items={adminNav} tone="admin" title="Stock Counts" subtitle="Godown stock counts by staff and channel partners, to match with Zoho and mark checked">
      <StockCountLog godowns={godowns} canCheck />
    </PanelLayout>
  );
}
