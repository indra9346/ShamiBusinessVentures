import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { Boxes, ClipboardCheck, CreditCard, FileCheck2, IndianRupee, Target, Timer, Trophy } from "lucide-react";
import { StatCard } from "@/components/panel/widgets";
import { usePartner } from "@/components/partners/PartnerLayout";
import { commissionTotals, usePartnerData } from "@/components/partners/PartnerWidgets";
import { ScanQrCard } from "@/components/partners/ScanQrCard";
import { DocumentsToSignCard } from "@/components/signing/DocumentsToSignCard";
import { ChatHomeCard } from "@/components/chat/ChatHomeCard";
import { supabase } from "@/integrations/supabase/client";
import { inrPrecise } from "@/lib/data";
import { monthLabel } from "@/lib/partners";
import { dailyCountStatus, indiaDayStartIso } from "@/lib/stock-counts";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/partner/")({
  head: () => ({ meta: [{ title: "Channel Partner Commission Platform | Grain Bazar" }, { name: "robots", content: "noindex" }] }),
  component: PartnerDashboard,
});

/**
 * The channel partner's dashboard (owner, 16 Nov 2026: a side menu like the admin's instead of one long page): what is
 * waiting for the partner, the month's figures and the QR scanner. Each card opens its page.
 */
function PartnerDashboard() {
  const navigate = useNavigate();
  const { me, month, statement } = usePartner();
  const { leaders, lines, error } = usePartnerData(month);
  const totals = useMemo(() => commissionTotals(lines), [lines]);
  const myRank = leaders?.find((row) => row.partner_id === me.id)?.rank;
  const waiting = useWaiting();
  const openLines = (view: "earned" | "pending" | "sales") => navigate({ to: "/partner/commissions", search: { view } });

  return (
    <>
      {error && <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      {/* 3 Dec 2026: shows only while head office has sent something to sign. */}
      <DocumentsToSignCard to="/partner/documents" quietWhenNone={false} />
      <ChatHomeCard to="/partner/chat" />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {/* 2 Dec 2026: the list also holds checkouts whose time ran out (last 15 days); only open ones are "waiting". */}
        <WaitingCard to="/partner/payments" icon={CreditCard} label="Customer payments" count={waiting.payments}
          hint={`checkouts waiting for payment${waiting.ended ? ` · ${waiting.ended} ended without payment` : ""}`} />
        <WaitingCard to="/partner/orders" icon={ClipboardCheck} label="Orders to confirm" count={waiting.orders} hint="paid orders to confirm" />
        <WaitingCard to="/partner/delivery-notes" icon={FileCheck2} label="Delivery notes" count={waiting.handover} hint="with goods still to hand over" />
        <StockCountCard branchId={me.branchId} />
      </div>
      <p className="text-xs text-slate">{monthLabel(month)} · updates live every 30 seconds</p>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {statement ? (
          <>
            <StatCard onClick={() => navigate({ to: "/partner/income" })} label="Total income" value={inrPrecise(statement.income)} icon={IndianRupee} description="Profit on delivered and fully paid orders" />
            <StatCard onClick={() => navigate({ to: "/partner/income" })} label="Your share" value={inrPrecise(statement.share_amount)} icon={Timer} description="After deductions and income tax" />
          </>
        ) : (
          <>
            <StatCard onClick={() => openLines("earned")} label="Commission earned" value={inrPrecise(totals.earned)} icon={IndianRupee} description="Delivered and fully paid orders" />
            <StatCard onClick={() => openLines("pending")} label="Commission pending" value={inrPrecise(totals.pending)} icon={Timer} description="Becomes earned on delivery + full payment" />
          </>
        )}
        <StatCard onClick={() => openLines("sales")} label="Sales (excl. GST)" value={inrPrecise(totals.sales)} icon={Target} description={`${totals.orders} orders`} />
        <StatCard onClick={() => navigate({ to: "/partner/leaderboard" })} label="Leaderboard rank" value={myRank ? `#${myRank} of ${leaders?.length ?? 0}` : "—"} icon={Trophy} />
      </div>
      <ScanQrCard godown={me.godown} />
    </>
  );
}

function WaitingCard({ to, icon: Icon, label, count, hint }: {
  to: "/partner/payments" | "/partner/orders" | "/partner/delivery-notes";
  icon: React.ComponentType<{ className?: string }>; label: string; count: number | null; hint: string;
}) {
  return (
    <Link to={to} className={cn("flex items-center gap-3 rounded-xl border bg-card p-4 shadow-sm hover:border-gold", count ? "border-amber-300" : "border-border")}>
      <Icon className="h-6 w-6 shrink-0 text-navy" />
      <span className="min-w-0">
        <span className="block text-sm font-bold text-navy">{label}</span>
        <span className={cn("block text-xs", count ? "font-semibold text-amber-800" : "text-slate")}>{count === null ? "Loading…" : `${count} ${hint}`}</span>
      </span>
    </Link>
  );
}

/**
 * Today's physical stock count at the partner's godown (7 Dec 2026, owner: "channel partner need option to update
 * physical stock every day"): how many items are counted today, by anyone at the godown. Opens Count stock.
 */
function StockCountCard({ branchId }: { branchId: string }) {
  const [state, setState] = useState<{ done: number; total: number } | null>(null);
  useEffect(() => {
    let stop = false;
    const load = async () => {
      const [products, todays] = await Promise.all([
        supabase.from("catalog_products").select("id,vendor_id"),
        supabase.from("stock_counts").select("product_id,created_at").eq("branch_id", branchId).gte("created_at", indiaDayStartIso()).limit(2000),
      ]);
      if (stop || products.error) return;
      const ids = (products.data ?? []).filter((row) => !String(row.vendor_id ?? "").startsWith("zoho:")).map((row) => row.id);
      const status = dailyCountStatus(ids, todays.data ?? []);
      setState({ done: status.done, total: status.total });
    };
    void load();
    const timer = window.setInterval(() => void load(), 60_000);
    return () => { stop = true; window.clearInterval(timer); };
  }, [branchId]);
  const left = state ? state.total - state.done : 0;
  return (
    <Link to="/partner/stock-count" className={cn("flex items-center gap-3 rounded-xl border bg-card p-4 shadow-sm hover:border-gold", state && left > 0 ? "border-amber-300" : "border-border")}>
      <Boxes className="h-6 w-6 shrink-0 text-navy" />
      <span className="min-w-0">
        <span className="block text-sm font-bold text-navy">Today's stock count</span>
        <span className={cn("block text-xs", state && left > 0 ? "font-semibold text-amber-800" : "text-slate")}>
          {state === null ? "Loading…" : left === 0 ? `All ${state.total} items counted today` : `${state.done} of ${state.total} items counted today`}
        </span>
      </span>
    </Link>
  );
}

/** How many things wait for the partner: checkouts to be paid, paid orders to confirm, notes with goods to hand over. */
function useWaiting() {
  const [state, setState] = useState<{ payments: number | null; ended: number; orders: number | null; handover: number | null }>({ payments: null, ended: 0, orders: null, handover: null });
  useEffect(() => {
    let stop = false;
    const load = async () => {
      const [payments, orders, notes] = await Promise.all([
        supabase.rpc("partner_payment_checkouts"),
        supabase.rpc("partner_orders_to_confirm"),
        supabase.rpc("godown_released_notes"),
      ]);
      if (stop) return;
      const rows = (result: { data: unknown; error: unknown }) => (!result.error && Array.isArray(result.data) ? (result.data as Record<string, unknown>[]) : []);
      setState({
        payments: rows(payments).filter((row) => row["status"] !== "Payment Expired").length,
        ended: rows(payments).filter((row) => row["status"] === "Payment Expired").length,
        orders: rows(orders).filter((row) => !row["confirmed_at"] && row["zoho_void"] !== true).length,
        handover: rows(notes).filter((row) => !row["delivered"] && Number(row["to_go"] ?? 0) > 0).length,
      });
    };
    void load();
    const timer = window.setInterval(() => void load(), 30_000);
    return () => { stop = true; window.clearInterval(timer); };
  }, []);
  return state;
}
