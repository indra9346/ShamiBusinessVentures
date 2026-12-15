import { CustomersPayingNow } from "@/components/panel/CustomersPayingNow";
import { FollowUpsDue } from "@/components/panel/FollowUpsDue";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import {
  Building2,
  Calendar,
  IndianRupee,
  Landmark,
  Package,
  ShoppingCart,
  Users,
  Wallet,
} from "lucide-react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { PanelLayout } from "@/components/panel/PanelLayout";
import { DataTable, Panel, StatCard, StatusBadge, ViewAll } from "@/components/panel/widgets";
import { ReportFilterBar, rangeSearchOf, useReportPeriod } from "@/components/panel/ReportFilterBar";
import { BusinessSummaryStrip } from "@/components/panel/BusinessSummaryStrip";
import { adminNav } from "@/lib/panel-nav";
import { inr } from "@/lib/data";
import { NEEDS_RESTOCK, OPEN_ORDERS, orderTimestamp } from "@/lib/panel-filters";
import { orderToneClass } from "@/lib/order-status-tone";
import { useApp } from "@/lib/store";
import { HOUSE_SELLER_ID } from "@/lib/house-seller";
import { netMoneyReceived } from "@/lib/net-receipts";
import { categoryShare, isLiveOrder, lineValue, ordersPlacedIn, periodSummary } from "@/lib/admin-report-stats";
import { bucketSeries, inReportRange } from "@/lib/report-range";
import { usePaymentsFeed } from "@/hooks/use-payments-feed";
import { supabase } from "@/integrations/supabase/client";
import { StorefrontPromotionsCard } from "@/components/panel/StorefrontPromotionsPanel";
import { LiveStockSalesCards } from "@/components/panel/LiveStockSalesCards";

export const Route = createFileRoute("/admin/dashboard")({
  head: () => ({
    meta: [
      { title: "Admin Control Centre | Shami Business Ventures" },
      {
        name: "description",
        content: "Platform-wide revenue, vendors, customers, products and payouts.",
      },
      { property: "og:title", content: "Admin Control Centre | Shami" },
      { property: "og:description", content: "Marketplace analytics and management." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: AdminDashboard,
});

const pieColors = ["var(--navy)", "var(--gold)", "var(--gold-light)", "var(--slate)"];

function AdminDashboard() {
  const { orders, products, vendors } = useApp();
  const periodState = useReportPeriod("This Month");
  const payments = usePaymentsFeed();
  const [payouts, setPayouts] = useState<{ id: string; date: string; amount: number; status: string }[]>([]);
  useEffect(() => {
    let active = true;
    let revision = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let connectedOnce = false;
    const load = async () => {
      const requestRevision = ++revision;
      const { data, error } = await supabase.from("vendor_payout_requests").select("id,requested_at,processed_at,amount,status");
      if (!active || requestRevision !== revision || error) return;
      setPayouts((data ?? []).map((p) => ({ id: p.id, date: p.status === "Paid" && p.processed_at ? p.processed_at : p.requested_at, amount: Number(p.amount), status: p.status })));
    };
    const refreshSoon = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void load(), 100);
    };
    void load();
    const channel = supabase.channel("admin-dashboard-payouts")
      .on("postgres_changes", { event: "*", schema: "public", table: "vendor_payout_requests" }, refreshSoon)
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          if (connectedOnce) refreshSoon();
          connectedOnce = true;
        }
      });
    return () => {
      active = false;
      ++revision;
      if (timer) clearTimeout(timer);
      void supabase.removeChannel(channel);
    };
  }, []);

  // The period (IST calendar) and the godown chosen above; `orders` already holds only the chosen godown's orders.
  const dateRange = periodState.range;
  const filteredOrders = useMemo(() => ordersPlacedIn(orders, dateRange), [orders, dateRange]);
  const summary = useMemo(() => periodSummary(orders, payments, dateRange), [orders, payments, dateRange]);

  // All-time figures from the website's records (not a bank feed).
  const lifetime = useMemo(() => netMoneyReceived(orders, payouts), [orders, payouts]);

  // A card's order list shows the same date range as the card.
  const rangeSearch = rangeSearchOf(dateRange);

  const lowStockProducts = products
    // At or below its alert level (15 Dec 2026, as the bell and the voice alerts count it); a level of 0 = none.
    .filter((product) => product.stock <= 0 || ((product.minimumStock ?? 30) > 0 && product.stock <= (product.minimumStock ?? 30)))
    .sort((a, b) => a.stock - b.stock || a.name.localeCompare(b.name));
  const lowStockCount = lowStockProducts.length;

  const activeVendorCount = useMemo(() => {
    const set = new Set(filteredOrders.filter(isLiveOrder).flatMap((o) => o.items.map((i) => i.vendorId || i.vendor).filter(Boolean)));
    return set.size;
  }, [filteredOrders]);

  // Money by the time each payment was recorded (only this godown's orders), and customers by order time. Every
  // bucket of the period is shown in time order, quiet days included.
  const scopedPayments = useMemo(() => {
    if (!payments) return null;
    const ids = new Set(orders.map((order) => order.dbOrderId).filter(Boolean));
    return payments.filter((payment) => payment.status === "Paid" && ids.has(payment.orderId) && inReportRange(payment.createdAt, dateRange));
  }, [payments, orders, dateRange]);
  const dynamicSalesSeries = useMemo(() => {
    const money = scopedPayments
      ? bucketSeries(dateRange, scopedPayments, (p) => p.createdAt, (p) => ({ revenue: p.amount }), ["revenue"] as const)
      : bucketSeries(dateRange, filteredOrders, (o) => o.createdAt || o.date, (o) => ({ revenue: Math.max(0, o.paidAmount ?? (o.payment === "Paid" ? o.amount : 0)) }), ["revenue"] as const);
    const buyers = new Map<number, Set<string>>();
    const people = bucketSeries(dateRange, filteredOrders.filter(isLiveOrder), (o) => o.createdAt || o.date, () => ({ orders: 1 }), ["orders"] as const);
    for (const order of filteredOrders.filter(isLiveOrder)) {
      const at = orderTimestamp(order).getTime();
      const bucket = [...people].reverse().find((row) => row.key <= at);
      if (!bucket) continue;
      const set = buyers.get(bucket.key) ?? new Set<string>();
      set.add(order.customerId || order.email || order.customer);
      buyers.set(bucket.key, set);
    }
    return money.map((row) => ({ month: row.label, revenue: row.revenue, customers: buyers.get(row.key)?.size ?? 0 }));
  }, [dateRange, scopedPayments, filteredOrders]);

  // Category share in rupees, with whole percentages that add up to 100.
  const dynamicCategorySales = useMemo(() => categoryShare(orders, dateRange), [orders, dateRange]);

  // Aggregate vendor activity from the matched order lines so a missing profile row
  // cannot hide real sales from this report.
  const dynamicVendorPerf = useMemo(() => {
    const stats = new Map<string, {
      business: string;
      orderIds: Set<string>;
      periodSales: number;
      commission: number | null;
      status: string;
    }>();
    for (const order of filteredOrders) {
      if (order.status === "Cancelled") continue;
      for (const item of order.items) {
        const key = item.vendorId || item.vendor.trim().toLowerCase();
        if (!key) continue;
        const vendor = vendors.find((candidate) => candidate.id === item.vendorId)
          ?? vendors.find((candidate) => candidate.business.toLowerCase() === item.vendor.toLowerCase());
        const current = stats.get(key) ?? {
          business: vendor?.business || item.vendor || "Vendor",
          orderIds: new Set<string>(),
          periodSales: 0,
          commission: vendor?.commission ?? null,
          // The company itself sells its own products (no vendor account).
          status: vendor?.status ?? (item.vendorId === HOUSE_SELLER_ID ? "approved" : "Unknown"),
        };
        current.orderIds.add(order.id);
        current.periodSales = Math.round((current.periodSales + lineValue({ qty: item.qty, unitPrice: item.unitPrice ?? item.product.price })) * 100) / 100;
        stats.set(key, current);
      }
    }
    return Array.from(stats.values())
      .map((vendor) => ({ ...vendor, periodOrders: vendor.orderIds.size }))
      .sort((a, b) => b.periodSales - a.periodSales);
  }, [vendors, filteredOrders]);

  const latestOrders = [...filteredOrders]
    .sort((a, b) => orderTimestamp(b).getTime() - orderTimestamp(a).getTime())
    .slice(0, 10);

  return (
    <PanelLayout
      items={adminNav}
      tone="admin"
      title="Control Centre"
      subtitle="Platform overview · All vendors"
    >
      <CustomersPayingNow compact />
      <FollowUpsDue />
      <ReportFilterBar
        state={periodState}
        summary={`${summary.ordersPlaced} orders placed (${summary.cancelled} cancelled) · ${inr(summary.salesValue)} sales · ${inr(summary.received)} received`}
      />
      <BusinessSummaryStrip range={dateRange} />
      <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate">Website and godown orders</p>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          link={{ to: "/admin/payments" }}
          label="Net Money Received (All Time)"
          value={inr(lifetime.net)}
          description={`${inr(lifetime.paid)} paid − ${inr(lifetime.refunded)} refunded − ${inr(lifetime.toSellers)} to sellers (website records)`}
          icon={Landmark}
          highlight
        />
        <StatCard
          link={{ to: "/admin/payments" }}
          label="Payments Received"
          value={inr(summary.received)}
          description={payments
            ? `Recorded in this period${summary.receivedByMethod.length ? `: ${summary.receivedByMethod.map((row) => `${row.method} ${inr(row.amount)}`).join(" · ")}` : ""}${summary.refunded ? ` · ${inr(summary.refunded)} refunded` : ""}`
            : "Paid on orders placed in this period"}
          icon={IndianRupee}
        />
        <StatCard
          link={{ to: "/admin/orders", search: { ...rangeSearch, status: "not-cancelled" } }}
          label="Sales (Order Value)"
          value={inr(summary.salesValue)}
          description={`${summary.ordersLive} orders not cancelled · GST ${inr(summary.gst)} · before GST ${inr(summary.salesBeforeGst)}`}
          icon={Wallet}
        />
        <StatCard link={{ to: "/admin/orders", search: rangeSearch }} label="Orders Placed" value={String(summary.ordersPlaced)} description={`${summary.delivered} delivered · ${summary.cancelled} cancelled`} icon={ShoppingCart} />
        <StatCard link={{ to: "/admin/orders", search: { ...rangeSearch, status: OPEN_ORDERS } }} label="Pending Orders" value={String(summary.open)} description={summary.dueOnPeriodOrders ? `${inr(summary.dueOnPeriodOrders)} still to collect on this period's orders` : "Placed in this period, not yet delivered"} icon={ShoppingCart} />
        <StatCard
          link={{ to: "/admin/customers" }}
          label="Customers in Range"
          value={String(summary.customers)}
          description="Unique customers with orders (not cancelled) in range"
          icon={Users}
        />
        <StatCard
          link={{ to: "/admin/vendors" }}
          label="Vendors in Range"
          value={String(activeVendorCount)}
          description="Unique vendors with orders in range"
          icon={Building2}
        />
        <StatCard
          link={{ to: "/admin/inventory", search: { filter: NEEDS_RESTOCK } }}
          label="Low Stock Products"
          value={String(lowStockCount)}
          description="Current inventory · independent of date range"
          icon={Package}
          highlight={lowStockCount > 0}
        />
      </div>

      {/* Live stock & sales flip cards (client, 15 Dec 2026): all products, a category or chosen products; today live. */}
      <LiveStockSalesCards mode="dashboard" orders={filteredOrders} todayOrders={orders} openOrders={orders}
        fromDay={dateRange.fromDay} toDay={dateRange.toDay} periodLabel={dateRange.label} />

      {/* Client, 3 Dec 2026: switch Today's Pick and Steal Deals on from the dashboard; products are chosen in Home & Deals. */}
      <div className="mt-6 max-w-xl">
        <Panel title="Storefront · Home & Deals" action={<ViewAll to="/admin/promotions" />}>
          <StorefrontPromotionsCard />
        </Panel>
      </div>

      <div className="mt-6 grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
        <Panel title={`Payments Received (${dateRange.label})`} action={<ViewAll to="/admin/payments" />}>
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={dynamicSalesSeries}>
                <defs>
                  <linearGradient id="rev" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="var(--gold)" stopOpacity={0.5} />
                    <stop offset="100%" stopColor="var(--gold)" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke="var(--border)" vertical={false} />
                <XAxis dataKey="month" stroke="var(--slate)" fontSize={12} />
                <YAxis
                  stroke="var(--slate)"
                  fontSize={12}
                  tickFormatter={(v: number) =>
                    v >= 100000 ? `${(v / 100000).toFixed(1)}L` : inr(v)
                  }
                />
                <Tooltip formatter={(v: number) => inr(v)} />
                <Area
                  type="monotone"
                  dataKey="revenue"
                  stroke="var(--gold)"
                  strokeWidth={3}
                  fill="url(#rev)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </Panel>
        <Panel title={`Category Order Value (${dateRange.label})`} action={<ViewAll to="/admin/reports" />}>
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              {dynamicCategorySales.length ? (
                <PieChart>
                  <Pie
                    data={dynamicCategorySales}
                    dataKey="value"
                    nameKey="name"
                    innerRadius={60}
                    outerRadius={95}
                    paddingAngle={3}
                  >
                    {dynamicCategorySales.map((_, i) => (
                      <Cell key={i} fill={pieColors[i % pieColors.length]} />
                    ))}
                  </Pie>
                  <Tooltip formatter={(value: number, name: string) => {
                    const row = dynamicCategorySales.find((entry) => entry.name === name);
                    return `${inr(value)} (${row?.percent ?? 0}%)`;
                  }} />
                  <Legend />
                </PieChart>
              ) : (
                <div className="grid h-full place-items-center text-sm text-slate">No order value in this date range.</div>
              )}
            </ResponsiveContainer>
          </div>
        </Panel>
      </div>

      <div className="mt-6 grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Panel title={`Customers with Orders (${dateRange.label})`} action={<ViewAll to="/admin/customers" />}>
          <div className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={dynamicSalesSeries}>
                <CartesianGrid stroke="var(--border)" vertical={false} />
                <XAxis dataKey="month" stroke="var(--slate)" fontSize={12} />
                <YAxis stroke="var(--slate)" fontSize={12} />
                <Tooltip />
                <Bar dataKey="customers" fill="var(--navy)" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Panel>
        <Panel title={`Vendor Performance · Order Value (${dateRange.label})`} action={<ViewAll to="/admin/vendors" />}>
          <DataTable
            columns={["Vendor", "Period Orders", "Period Sales", "Commission", "Status"]}
            rows={dynamicVendorPerf.map((v) => [
              <span className="font-semibold text-navy">{v.business}</span>,
              v.periodOrders,
              inr(v.periodSales),
              v.commission === null ? "—" : `${v.commission}%`,
              <StatusBadge status={v.status} />,
            ])}
          />
        </Panel>
      </div>

      <div className="mt-6">
        <Panel title={`Latest Orders (${dateRange.label})`} action={<ViewAll to="/admin/orders" search={rangeSearch} />}>
          <DataTable
            columns={["Order", "Date", "Customer", "Vendor", "Amount", "Payment", "Status"]}
            // Each row tinted by its order status: waiting yellow, confirmed green, cancelled red.
            rowClassNames={latestOrders.map((o) => orderToneClass(o.status, "row"))}
            rows={latestOrders.map((o) => [
              <span className="font-semibold text-navy">{o.id}</span>,
              o.date,
              o.customer,
              o.items[0]?.vendor || "—",
              inr(o.amount),
              <StatusBadge status={o.payment} />,
              <StatusBadge status={o.status} />,
            ])}
          />
        </Panel>
      </div>

      <div className="mt-6">
        <Panel title="LOW STOCK ALERTS" action={<ViewAll to="/admin/inventory" search={{ filter: NEEDS_RESTOCK }} />}>
          {lowStockProducts.length ? (
            <div className="max-h-[34rem] overflow-auto">
              <DataTable
                columns={["Product", "Current Stock", "Minimum Stock", "Required Stock", "Shortage"]}
                rows={lowStockProducts.map((product) => {
                const minimum = product.minimumStock ?? 30;
                const required = Math.max(product.requiredStock ?? 0, minimum);
                return [
                  product.name,
                  product.stock,
                  minimum,
                  required,
                  <span className="font-bold text-amber-700">
                    {Math.max(0, required - product.stock)}
                  </span>,
                ];
                })}
              />
            </div>
          ) : (
            <div className="grid min-h-36 place-items-center text-center">
              <div>
                <p className="font-semibold text-navy">Stock levels look healthy</p>
                <p className="mt-1 text-sm text-slate">No products are out of stock or below their reorder level.</p>
              </div>
            </div>
          )}
        </Panel>
      </div>
    </PanelLayout>
  );
}
