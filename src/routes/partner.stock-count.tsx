import { createFileRoute } from "@tanstack/react-router";
import { StaffStockCount } from "@/components/attendance/StaffStockCount";
import { usePartner } from "@/components/partners/PartnerLayout";

export const Route = createFileRoute("/partner/stock-count")({
  head: () => ({ meta: [{ title: "Count stock | Grain Bazar Partner" }, { name: "robots", content: "noindex" }] }),
  component: Page,
});

/**
 * The channel partner's daily physical stock count (7 Dec 2026, owner: "channel partner need option to update physical
 * stock every day"): their own godown only. Each count corrects Zoho first and then the website; a big change is
 * flagged for head office, and the list shows what is counted today and what is left.
 * 8 Dec 2026: bags already sold and waiting for pickup are listed when counting (StaffStockCount).
 */
function Page() {
  const { me } = usePartner();
  return (
    <div className="space-y-3">
      <p className="rounded-lg border border-border bg-ivory/60 px-4 py-3 text-sm text-charcoal">
        {`Count the packs on the floor at ${me.godown} every day and enter the number for each item. Head office matches your count with Zoho's stock and marks it checked. Your count does not change stock in Zoho or on the website.`}
        <span className="mt-1 block">When bags are already sold and waiting for pickup, the app lists those orders: say whether your count includes them.</span>
      </p>
      <StaffStockCount branchId={me.branchId} />
    </div>
  );
}
