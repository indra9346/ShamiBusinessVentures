import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { Clock, RefreshCw } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Panel } from "@/components/panel/widgets";
import { inr } from "@/lib/data";
import { isHeldStatus } from "@/lib/payment-hold";

/*
 * An order the admin's order list does not hold (15 Dec 2026: the pop-up at the top right opened
 * /admin/orders/CLK-577522-151226-115158 and showed "Order Not Found"). The list leaves out checkouts not paid yet
 * (Awaiting Payment, Payment Expired: they are not orders until paid) and orders placed after the panel loaded.
 * Read the order by its number: a checkout waiting for payment says so with its details and the payments page; an
 * order placed since loading is loaded with one reload; only a number nobody has is "not found".
 */

type Found = {
  order_no: string; order_status: string; payment_status: string; total: number | null; customer_name: string | null;
  customer_phone: string | null; created_at: string; payment_hold_until: string | null; payment_method: string | null;
};
type State = { kind: "reading" } | { kind: "held"; order: Found } | { kind: "new" } | { kind: "missing" };

const RELOAD_KEY = "gb-order-reloaded";
const when = (iso: string | null) => iso
  ? new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" })
  : "—";

export function OrderNotInList({ orderNo, listLoaded }: { orderNo: string; listLoaded: boolean }) {
  const [state, setState] = useState<State>({ kind: "reading" });
  useEffect(() => {
    if (!listLoaded) return;
    let live = true;
    void (async () => {
      const { data, error } = await supabase.from("orders")
        .select("order_no,order_status,payment_status,total,customer_name,customer_phone,created_at,payment_hold_until,payment_method")
        .eq("order_no", orderNo).maybeSingle();
      if (!live) return;
      const order = (error ? null : data) as Found | null;
      if (!order) return setState({ kind: "missing" });
      if (isHeldStatus(order.order_status)) return setState({ kind: "held", order });
      // A real order placed after the panel loaded its list: load the list again, once.
      if (window.sessionStorage.getItem(RELOAD_KEY) !== orderNo) {
        window.sessionStorage.setItem(RELOAD_KEY, orderNo);
        window.location.reload();
        return setState({ kind: "new" });
      }
      setState({ kind: "missing" });
    })();
    return () => { live = false; };
  }, [orderNo, listLoaded]);

  if (state.kind === "reading" || state.kind === "new") {
    return (
      <Panel title={`Order ${orderNo}`}>
        <p className="flex items-center gap-2 text-sm text-slate" data-order-reading><RefreshCw className="h-4 w-4 animate-spin" /> Opening the order…</p>
      </Panel>
    );
  }
  if (state.kind === "held") {
    const o = state.order;
    const expired = o.order_status !== "Awaiting Payment";
    return (
      <Panel title={`Checkout ${o.order_no}`}>
        <div className="space-y-3" data-held-order={expired ? "expired" : "waiting"}>
          <p className={expired ? "rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-charcoal" : "flex items-center gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-900"}>
            {!expired && <Clock className="h-4 w-4 shrink-0" />}
            {expired
              ? "This checkout was not paid in time, so it never became an order. Nothing was sent to Zoho and no stock was taken."
              : "Waiting for payment. This is not an order yet: it shows in Orders once the payment is matched."}
          </p>
          <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
            <div><dt className="text-xs text-slate">Customer</dt><dd className="font-semibold text-charcoal">{o.customer_name || "—"}</dd></div>
            <div><dt className="text-xs text-slate">Amount</dt><dd className="font-semibold text-charcoal">{o.total != null ? inr(Number(o.total)) : "—"}</dd></div>
            <div><dt className="text-xs text-slate">Placed</dt><dd className="text-charcoal">{when(o.created_at)}</dd></div>
            <div><dt className="text-xs text-slate">{expired ? "Status" : "Pay by"}</dt><dd className="text-charcoal">{expired ? o.order_status : when(o.payment_hold_until)}</dd></div>
            {o.payment_method && <div><dt className="text-xs text-slate">Paying by</dt><dd className="text-charcoal">{o.payment_method}</dd></div>}
          </dl>
          <Link to="/admin/upi-payments" className="inline-block rounded-md bg-navy px-3 py-2 text-sm font-bold text-white" data-held-payments-link>
            Check the payment in UPI & Bank Payments
          </Link>
        </div>
      </Panel>
    );
  }
  return (
    <Panel title="404">
      <p className="text-sm text-slate">Order id "{orderNo}" was not found.</p>
      <Link to="/admin/orders" search={true} className="mt-3 inline-block text-sm font-semibold text-gold">Back to Orders</Link>
    </Panel>
  );
}
