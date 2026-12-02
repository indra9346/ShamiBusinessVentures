import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { Download, FileBarChart, IndianRupee, Package, ShoppingCart, Users } from "lucide-react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { PanelLayout } from "@/components/panel/PanelLayout";
import { DataTable, Panel, StatCard } from "@/components/panel/widgets";
import { ReportFilterBar, rangeSearchOf, useReportPeriod } from "@/components/panel/ReportFilterBar";
import { adminNav } from "@/lib/panel-nav";
import { APPROVED_VENDORS, NOT_CANCELLED } from "@/lib/panel-filters";
import { useApp } from "@/lib/store";
import { compactInr, getOrderItemTotal, getVendorPaidSales, inr } from "@/lib/data";
import { HOUSE_SELLER_ID } from "@/lib/house-seller";
import { categoryShare, isLiveOrder, ordersPlacedIn, periodSummary, productSales } from "@/lib/admin-report-stats";
import { bucketSeries, inReportRange } from "@/lib/report-range";
import { usePaymentsFeed } from "@/hooks/use-payments-feed";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { downloadCSV } from "@/lib/export-utils";

export const Route = createFileRoute("/admin/reports")({
  head: () => ({
    meta: [
      { title: "Reports & Analytics | Shami Business Ventures Admin" },
      {
        name: "description",
        content: "Revenue, order, vendor and category reports for the Shami marketplace.",
      },
      { property: "og:title", content: "Reports & Analytics | Shami Admin" },
      {
        property: "og:description",
        content: "Business intelligence for the marketplace control centre.",
      },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: AdminReports,
});

const PIE_COLORS = [
  "#1F4D3A",
  "#C99A2E",
  "#2F6B4F",
  "#E0B84A",
  "#4E8A68",
  "#8A6A1C",
  "#7FA98C",
  "#D8C48C",
  "#163A2B",
  "#B08A3E",
];

type ReportType = "Money received" | "Sales" | "Orders" | "Customers";

function shippedVendorLine(order: { status: string; vendorStatuses?: { vendorId: string; status: string }[] }, vendorId: string): boolean {
  const status = order.vendorStatuses?.find((fulfillment) => fulfillment.vendorId === vendorId)?.status ?? order.status;
  return ["Dispatched", "Out for Delivery", "Delivered"].includes(status);
}

function AdminReports() {
  const { orders, customers, vendors, products } = useApp();
  const periodState = useReportPeriod("This Month");
  const range = periodState.range;
  const payments = usePaymentsFeed();
  const [reportType, setReportType] = useState<ReportType>("Money received");

  const filteredOrders = useMemo(() => ordersPlacedIn(orders, range), [orders, range]);
  const summary = useMemo(() => periodSummary(orders, payments, range), [orders, payments, range]);
  const rangeSearch = rangeSearchOf(range);

  // One row per day (or hour / week / month, by the period's length), oldest first, quiet days included. Money is by
  // the time it was recorded; orders, sales and customers by the time the order was placed (cancelled left out).
  const reportSeries = useMemo(() => {
    const ids = new Set(orders.map((order) => order.dbOrderId).filter(Boolean));
    const paid = payments?.filter((payment) => payment.status === "Paid" && ids.has(payment.orderId) && inReportRange(payment.createdAt, range));
    const money = paid
      ? bucketSeries(range, paid, (p) => p.createdAt, (p) => ({ received: p.amount }), ["received"] as const)
      : bucketSeries(range, filteredOrders, (o) => o.createdAt || o.date, (o) => ({ received: Math.max(0, o.paidAmount ?? (o.payment === "Paid" ? o.amount : 0)) }), ["received"] as const);
    const live = filteredOrders.filter(isLiveOrder);
    const sales = bucketSeries(range, live, (o) => o.createdAt || o.date, (o) => ({ sales: o.amount, orders: 1 }), ["sales", "orders"] as const);
    const buyers = new Map<number, Set<string>>();
    for (const order of live) {
      const at = Date.parse(order.createdAt || order.date);
      const bucket = [...sales].reverse().find((row) => row.key <= at);
      if (!bucket) continue;
      const set = buyers.get(bucket.key) ?? new Set<string>();
      set.add(order.customerId || order.email || order.customer);
      buyers.set(bucket.key, set);
    }
    return money.map((row, index) => ({
      period: row.label,
      received: row.received,
      sales: sales[index]?.sales ?? 0,
      orders: sales[index]?.orders ?? 0,
      customers: buyers.get(row.key)?.size ?? 0,
    }));
  }, [orders, payments, range, filteredOrders]);

  const categoryData = useMemo(() => categoryShare(orders, range), [orders, range]);
  const topProducts = useMemo(() => productSales(orders, range), [orders, range]);

  const units = useMemo(() => filteredOrders.filter(isLiveOrder).reduce((sum, order) => sum + order.items
    .filter((item) => shippedVendorLine(order, item.vendorId))
    .reduce((itemSum, item) => itemSum + item.qty, 0), 0), [filteredOrders]);

  const vendorRows = useMemo(
    () =>
      vendors
        .map((v) => {
          const vOrders = filteredOrders.filter((o) => o.items.some((i) => i.vendorId === v.id));
          const revenue = getVendorPaidSales(vOrders, v.id);
          // No rate set (or the company's own products): no commission, rather than a made-up 8%.
          const rate = v.id === HOUSE_SELLER_ID || v.commission === undefined || v.commission === null ? null : Number(v.commission);
          return {
            v,
            orders: vOrders.filter(isLiveOrder).length,
            revenue,
            rate,
            commission: rate === null ? null : Math.round(revenue * rate) / 100,
          };
        })
        .filter((row) => row.orders > 0 || row.revenue > 0)
        .sort((a, b) => b.revenue - a.revenue),
    [filteredOrders, vendors],
  );

  const seriesKey = reportType === "Money received" ? "received" : reportType === "Sales" ? "sales" : reportType === "Orders" ? "orders" : "customers";
  const moneySeries = reportType === "Money received" || reportType === "Sales";
  const fileTag = `${range.fromDay}_to_${range.toDay}`;

  const handleExportMainReport = () => {
    downloadCSV(
      `Report_${fileTag}`,
      ["Period", "Money received (INR)", "Sales incl. GST (INR)", "Orders (not cancelled)", "Customers"],
      [
        ...reportSeries.map((s) => [s.period, s.received, s.sales, s.orders, s.customers]),
        ["Total", summary.received, summary.salesValue, summary.ordersLive, summary.customers],
      ],
    );
  };

  const handleExportOrdersVsCustomers = () => {
    downloadCSV(
      `Orders_vs_Customers_${fileTag}`,
      ["Period", "Orders (not cancelled)", "Customers", "Sales incl. GST (INR)"],
      reportSeries.map((s) => [s.period, s.orders, s.customers, s.sales]),
    );
  };

  const handleExportTopProducts = () => {
    downloadCSV(
      `Product_Sales_${fileTag}`,
      ["Product Name", "SKU", "Category", "Units Sold", "Orders", "Average Price (INR)", "Sales incl. GST (INR)"],
      [
        ...topProducts.map((p) => [p.name, p.sku, p.category, p.qty, p.orders, p.averagePrice, p.value]),
        ["Total", "", "", topProducts.reduce((sum, p) => sum + p.qty, 0), "", "", topProducts.reduce((sum, p) => Math.round((sum + p.value) * 100) / 100, 0)],
      ],
    );
  };

  const handleExportVendorPerformance = () => {
    downloadCSV(
      `Vendor_Performance_${fileTag}`,
      [
        "Vendor Business Name",
        "Location / City",
        "Orders (not cancelled)",
        "Paid Sales (INR)",
        "Commission Rate",
        "Commission (INR)",
      ],
      vendorRows.map((r) => [
        r.v.business,
        r.v.city,
        r.orders,
        r.revenue,
        r.rate === null ? "" : `${r.rate}%`,
        r.commission ?? "",
      ]),
    );
  };

  return (
    <PanelLayout
      items={adminNav}
      tone="admin"
      title="Reports & Analytics"
      subtitle="Marketplace performance intelligence"
    >
      <ReportFilterBar
        state={periodState}
        summary={`${summary.ordersPlaced} orders placed (${summary.cancelled} cancelled) · ${inr(summary.salesValue)} sales · ${inr(summary.received)} received`}
      />
      <div className="mb-6 flex flex-wrap items-center gap-3">
        <Select value={reportType} onValueChange={(value) => setReportType(value as ReportType)}>
          <SelectTrigger className="w-[200px]" aria-label="What the trend chart shows">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {(["Money received", "Sales", "Orders", "Customers"] as ReportType[]).map((r) => (
              <SelectItem key={r} value={r}>
                {r}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button className="bg-navy text-white hover:bg-navy/90" onClick={handleExportMainReport} disabled={!range.valid}>
          <Download className="mr-1 h-4 w-4" /> Export Report
        </Button>
      </div>

      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          link={{ to: "/admin/payments" }}
          label="Money Received"
          value={inr(summary.received)}
          icon={IndianRupee}
          description={payments
            ? `Payments recorded in this period${summary.receivedByMethod.length ? `: ${summary.receivedByMethod.map((row) => `${row.method} ${inr(row.amount)}`).join(" · ")}` : ""}${summary.refunded ? ` · ${inr(summary.refunded)} refunded` : ""}`
            : "Paid on orders placed in this period"}
          highlight
        />
        <StatCard
          link={{ to: "/admin/orders", search: { ...rangeSearch, status: NOT_CANCELLED } }}
          label="Sales (incl. GST)"
          value={inr(summary.salesValue)}
          icon={FileBarChart}
          description={`GST ${inr(summary.gst)} · before GST ${inr(summary.salesBeforeGst)}${summary.delivery ? ` · delivery ${inr(summary.delivery)}` : ""}`}
        />
        <StatCard
          link={{ to: "/admin/orders", search: { ...rangeSearch, status: NOT_CANCELLED } }}
          label="Average Order Value"
          value={inr(summary.averageOrder)}
          icon={ShoppingCart}
          description={`Sales ÷ ${summary.ordersLive} orders not cancelled`}
        />
        <StatCard link={{ to: "/admin/orders", search: { ...rangeSearch, status: NOT_CANCELLED } }} label="Units Shipped" value={String(units)} icon={Package} description="Dispatched, out for delivery or delivered" />
      </div>

      <div className="mb-6 grid gap-6 xl:grid-cols-[1.6fr_1fr]">
        <Panel title={`${reportType} — ${range.label}`}>
          <div className="h-[300px] w-full">
            {range.valid ? (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={reportSeries}>
                  <defs>
                    <linearGradient id="repGold" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#C99A2E" stopOpacity={0.5} />
                      <stop offset="95%" stopColor="#C99A2E" stopOpacity={0.03} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E6E3DC" />
                  <XAxis dataKey="period" stroke="#857A6B" fontSize={12} />
                  <YAxis
                    stroke="#857A6B"
                    fontSize={12}
                    width={56}
                    allowDecimals={false}
                    tickFormatter={(v: number) => (moneySeries ? compactInr(v) : String(v))}
                  />
                  <Tooltip formatter={(v: number) => (moneySeries ? inr(v) : String(v))} />
                  <Area type="monotone" dataKey={seriesKey} name={reportType} stroke="#1F4D3A" strokeWidth={2} fill="url(#repGold)" />
                </AreaChart>
              </ResponsiveContainer>
            ) : (
              <div className="grid h-full place-items-center text-sm text-slate">Choose a start date and an end date on or after it.</div>
            )}
          </div>
        </Panel>

        <Panel title="Category Share (sales, not cancelled)">
          <div className="h-[300px] w-full">
            {categoryData.length ? (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={categoryData} dataKey="value" nameKey="name" innerRadius={55} outerRadius={95} paddingAngle={2}>
                    {categoryData.map((_, i) => (
                      <Cell key={i} fill={PIE_COLORS[i % PIE_COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip formatter={(v: number, name: string) => `${inr(v)} (${categoryData.find((row) => row.name === name)?.percent ?? 0}%)`} />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                </PieChart>
              </ResponsiveContainer>
            ) : (
              <div className="grid h-full place-items-center text-sm text-slate">No sales in this period.</div>
            )}
          </div>
        </Panel>
      </div>

      <div className="mb-6 grid gap-6 xl:grid-cols-2">
        <Panel
          title="Orders vs Customers"
          action={
            <Button variant="outline" size="sm" onClick={handleExportOrdersVsCustomers} disabled={!range.valid}>
              <Download className="mr-1 h-3.5 w-3.5" /> CSV
            </Button>
          }
        >
          <div className="h-[280px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={reportSeries}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E6E3DC" />
                <XAxis dataKey="period" stroke="#857A6B" fontSize={12} />
                <YAxis stroke="#857A6B" fontSize={12} allowDecimals={false} />
                <Tooltip />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Bar dataKey="orders" name="Orders" fill="#1F4D3A" radius={[4, 4, 0, 0]} />
                <Bar dataKey="customers" name="Customers" fill="#C99A2E" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Panel>

        <Panel
          title="Product Sales (what each line sold for)"
          action={
            <Button variant="outline" size="sm" onClick={handleExportTopProducts} disabled={!range.valid}>
              <Download className="mr-1 h-3.5 w-3.5" /> CSV
            </Button>
          }
        >
          <div className="max-h-[22rem] overflow-auto">
            <DataTable
              columns={["Product", "SKU", "Units", "Avg. price", "Sales"]}
              rows={topProducts.map((p) => [
                <span className="font-semibold text-navy">{p.name}</span>,
                <span className="text-xs text-slate">{p.sku || products.find((product) => product.id === p.productId)?.sku || ""}</span>,
                String(p.qty),
                inr(p.averagePrice),
                <span className="font-semibold text-navy">{inr(p.value)}</span>,
              ])}
            />
          </div>
        </Panel>
      </div>

      <Panel
        title="Vendor Performance (paid sales)"
        action={
          <Button variant="outline" size="sm" onClick={handleExportVendorPerformance} disabled={!range.valid}>
            <Download className="mr-1 h-3.5 w-3.5" /> CSV
          </Button>
        }
      >
        <DataTable
          columns={["Vendor", "City", "Orders", "Paid sales", "Commission", "Rate"]}
          rows={vendorRows.map((r) => [
            <span className="font-semibold text-navy">{r.v.business}</span>,
            r.v.city,
            String(r.orders),
            <span className="font-semibold text-navy">{inr(r.revenue)}</span>,
            r.commission === null ? "—" : inr(r.commission),
            r.rate === null ? "—" : `${r.rate}%`,
          ])}
        />
      </Panel>

      <div className="mt-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          link={{ to: "/admin/vendors", search: { status: APPROVED_VENDORS } }}
          label="Active Vendors"
          value={String(vendors.filter((v) => v.status === "active" || v.status === "approved").length)}
          icon={Users}
          description="All time"
        />
        <StatCard link={{ to: "/admin/customers" }} label="Registered Customers" value={String(customers.length)} icon={Users} description="All time" />
        <StatCard link={{ to: "/admin/products" }} label="Catalogue Size" value={String(products.length)} icon={Package} description="Products now" />
        <StatCard link={{ to: "/admin/orders", search: { ...rangeSearch, status: "Delivered" } }} label="Delivered Orders" value={String(summary.delivered)} icon={ShoppingCart} description={`of ${summary.ordersPlaced} placed in this period`} />
      </div>
    </PanelLayout>
  );
}
