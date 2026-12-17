import { EndedCheckouts } from "@/components/panel/EndedCheckouts";
import { CancelOrderButton } from "@/components/panel/CancelOrderDialog";
import { CustomersPayingNow } from "@/components/panel/CustomersPayingNow";
import { AdminNewOrderDialog } from "@/components/orders/AdminNewOrder";
import { createFileRoute, Link, Outlet, useRouterState } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import {
  Download,
  IndianRupee,
  PackageCheck,
  PackageX,
  RefreshCw,
  Search,
  ShoppingCart,
  ChevronDown,
  SlidersHorizontal,
  Zap,
} from "lucide-react";
import { toast } from "sonner";
import { PanelLayout } from "@/components/panel/PanelLayout";
import { DataTable, Panel, scrollToSection, StatCard, StatusBadge } from "@/components/panel/widgets";
import { cn } from "@/lib/utils";
import { Pager, usePageSize } from "@/components/panel/pager";
import { adminNav } from "@/lib/panel-nav";
import { inr, orderStages, type OrderStatus } from "@/lib/data";
import { compareOrdersByDate, inOrderRange, matchesOrderStatus, NOT_CANCELLED, OPEN_ORDERS, orderListSearch, orderStatusFilter } from "@/lib/panel-filters";
import { useWaitingOrders } from "@/components/batches/OrderItemBatches";
import { istToday } from "@/lib/preorder";
import { STOCK_FILTERS, matchesStockFilter, orderStock } from "@/lib/order-stock-state";
import { useOrderStockStates } from "@/hooks/use-order-stock-states";
import { StockChip, StockStateBulk, StockStateSelect } from "@/components/orders/OrderStock";

/** The status filter's own value for orders waiting for pre-order goods (14 Nov 2026). */
const WAITING_FOR_GOODS = "waiting_goods";
import { orderToneClass } from "@/lib/order-status-tone";
import { useApp } from "@/lib/store";
import { STATIC_DATA_MODE } from "@/lib/demo-mode";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { downloadCSV } from "@/lib/export-utils";
import { choiceColumns, columnKind, type Cell } from "@/lib/export-template";
import {
  ALL_DATES, NO_FILTER, activeCount, boundsDays, filterChips, istBounds, keepItems, periodDays, periodLabel, removeChip, shownPeriod, type ListPeriod, type RecordFilter, type SavedView,
} from "@/lib/record-filters";
import { ActiveFilterChips, ConditionList, PeriodPicker, SavedViewsMenu, ValueTicks, type ActiveChip } from "@/components/panel/RecordFilters";
import { LiveStockSalesCards } from "@/components/panel/LiveStockSalesCards";
import { InvoicePreviewButton } from "@/components/site/InvoicePreviewDialog";
import { useZohoContactNumbers } from "@/hooks/use-zoho-contact-numbers";
import { useZohoNumbers } from "@/hooks/use-zoho-numbers";
import { closedInZoho, zohoClosedLabel, zohoNumberParts } from "@/lib/zoho-numbers";

export const Route = createFileRoute("/admin/orders")({
  validateSearch: orderListSearch,
  head: () => ({
    meta: [
      { title: "Orders | Shami Business Ventures Admin" },
      {
        name: "description",
        content: "Manage, track and update every order placed on the Shami marketplace.",
      },
      { property: "og:title", content: "Order Management | Shami Admin" },
      { property: "og:description", content: "Full order lifecycle management console." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: AdminOrders,
});

const PAGE_SIZE = 10;
const paymentMethods = ["UPI", "NEFT", "RTGS", "Credit Card", "Debit Card", "Net Banking"];

/** The Orders export's columns (the list's filters read the same cells, so the file holds what the list shows). */
const ORDER_COLUMNS = [
  "Order ID", "Date", "Customer", "Customer No.", "Phone", "Email", "Vendors", "Items Count", "Payment Method", "Payment Status", "Order Status",
  "Stock", "Stock set by", "Subtotal (INR)", "Discount (INR)", "GST (INR)", "Shipping (INR)", "Total (INR)", "Paid (INR)",
];
/** More to filter on (client, 15 Dec 2026): what was bought, how much is still to pay, the UTR, where the order came from. */
const FILTER_COLUMNS = [...ORDER_COLUMNS, "Products", "Quantity", "Balance (INR)", "UTR", "Order source"];

function AdminOrders() {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const { orders, updateOrderStatus, user } = useApp();
  // Zoho's customer number of each order's customer, when Zoho has given one.
  const contactNumbers = useZohoContactNumbers(user?.id);
  const customerNumberOf = (customerId: string) => (customerId ? contactNumbers.customers.get(customerId) ?? "" : "");
  const routeSearch = Route.useSearch();
  const navigate = Route.useNavigate();
  // The router keeps values validateSearch dropped, so only a clean range is used.
  const range = orderListSearch(routeSearch);
  const [q, setQ] = useState("");
  const [status, setStatus] = useState(() => orderStatusFilter(routeSearch.status, [...orderStages, "Cancelled"]));
  const [payment, setPayment] = useState("all");
  const [sort, setSort] = useState("date-desc");
  const [page, setPage] = useState(1);
  // Advanced filters (client, 15 Dec 2026): tick boxes, conditions and the period on the list itself.
  const [advanced, setAdvanced] = useState<RecordFilter>(NO_FILTER);
  const [moreOpen, setMoreOpen] = useState(false);
  const [presetId, setPresetId] = useState("");
  const [newOrderOpen, setNewOrderOpen] = useState(false);
  const [zohoSync, setZohoSync] = useState<"idle" | "pulling" | "linking">("idle");
  // The cards count every order, so they open the list below without any other filter or date range.
  // resetScroll: the page stays here to scroll to the list.
  const showOrders = (next: string) => {
    setQ("");
    setPayment("all");
    setStatus(next);
    setPage(1);
    void navigate({ search: next === "all" ? {} : { status: next }, resetScroll: false });
  };
  const openList = (next: string) => {
    showOrders(next);
    scrollToSection("all-orders");
  };
  // Pull order changes made in Zoho (void, confirm, shipped…) whenever the admin opens Orders.
  const pullZohoChanges = async (announce: boolean) => {
    if (STATIC_DATA_MODE) return;
    setZohoSync("pulling");
    try {
      const { syncZohoOrderChangesNow } = await import("@/lib/zoho-commerce.functions");
      const result = await syncZohoOrderChangesNow();
      if (result.itemsError) toast.error("Zoho item changes could not be read", { description: result.itemsError });
      if (announce) toast.success(`Zoho: ${result.ordersChanged} order and ${result.itemsChanged} product updates applied here`);
    } catch (cause) {
      if (announce) toast.error("Could not read Zoho order changes", { description: cause instanceof Error ? cause.message : undefined });
    } finally {
      setZohoSync("idle");
    }
  };
  useEffect(() => {
    void pullZohoChanges(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const turnOnInstantZohoUpdates = async () => {
    setZohoSync("linking");
    try {
      const { registerZohoOrderWebhook } = await import("@/lib/zoho-commerce.functions");
      const result = await registerZohoOrderWebhook();
      toast.success(result.already ? "Instant Zoho updates are already on" : "Instant Zoho updates turned on");
    } catch {
      // Commerce webhooks need extra Zoho rights; a Books/Inventory Workflow Rule does the same job.
      await showWebhookAddress();
    } finally {
      setZohoSync("idle");
    }
  };
  const [webhookAddress, setWebhookAddress] = useState<string | null>(null);
  const showWebhookAddress = async () => {
    try {
      const { getZohoWebhookAddress } = await import("@/lib/zoho-commerce.functions");
      setWebhookAddress((await getZohoWebhookAddress()).url);
    } catch (cause) {
      toast.error("Could not load the Zoho webhook address", { description: cause instanceof Error ? cause.message : undefined });
    }
  };
  // A link can change the filter while this list stays open (the sidebar's Orders, "Show all").
  useEffect(() => {
    setStatus(orderStatusFilter(routeSearch.status, [...orderStages, "Cancelled"]));
    setPage(1);
  }, [routeSearch.status]);
  useEffect(() => { setPage(1); }, [range.from, range.to]);

  // Orders whose lines hold units of pre-order batches not matched to their bill yet.
  const waitingOrders = useWaitingOrders(String(orders.length));
  // Stock column (client, 15 Dec 2026): Auto from those lots, or the state head office set.
  const stockStates = useOrderStockStates(undefined, String(orders.length));
  const [stockFilter, setStockFilter] = useState("all");
  const today = istToday();
  const stockKeyOf = (o: { id: string; dbOrderId?: string | undefined }) => o.dbOrderId ?? (STATIC_DATA_MODE ? o.id : undefined);
  const stockOf = (o: { id: string; dbOrderId?: string | undefined; status: string }) => {
    const key = stockKeyOf(o);
    return orderStock({ set: key ? stockStates.get(key) : undefined, waitingBy: key && waitingOrders.has(key) ? waitingOrders.get(key) ?? "" : undefined, status: o.status, todayIst: today });
  };
  const paidOf = (o: (typeof orders)[number]) => (o.payment === "Refunded" ? 0 : Math.max(0, o.paidAmount ?? (o.payment === "Paid" ? o.amount : 0)));
  /** One order's cells: the export's columns, then the extra ones the filters read. */
  const orderCells = (o: (typeof orders)[number]): Cell[] => {
    const key = stockKeyOf(o);
    const set = key ? stockStates.get(key) : undefined;
    return [
      o.id, o.date, o.customer, customerNumberOf(o.customerId), o.phone, o.email, Array.from(new Set(o.items.map((i) => i.vendor))).join(", "),
      o.items.length, o.method, o.payment, o.status, stockOf(o).label, set ? set.setByName || "Head office" : "Auto",
      o.subtotal, o.discount, o.tax, o.shipping, o.amount, paidOf(o),
      o.items.map((i) => `${i.product.name}${i.capacity ? ` ${i.capacity}` : ""} × ${i.qty}`).join("; "),
      o.items.reduce((s, i) => s + i.qty, 0),
      Math.max(0, Math.round((o.amount - paidOf(o)) * 100) / 100),
      o.utr ?? "", o.source ?? "",
    ];
  };
  const filterRowsByOrder = useMemo(() => new Map(orders.map((o) => [o, orderCells(o)])),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [orders, contactNumbers, waitingOrders, stockStates, today]);
  const allFilterRows = useMemo(() => [...filterRowsByOrder.values()], [filterRowsByOrder]);
  const filterKinds = useMemo(() => FILTER_COLUMNS.map((h, i) => columnKind(allFilterRows, i, h)), [allFilterRows]);
  const filterChoices = useMemo(() => choiceColumns(FILTER_COLUMNS, allFilterRows), [allFilterRows]);
  const advancedKept = useMemo(() => new Set(keepItems(orders, FILTER_COLUMNS, (o) => filterRowsByOrder.get(o) ?? orderCells(o), advanced)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [orders, filterRowsByOrder, advanced]);
  const filtered = useMemo(() => {
    let list = orders.filter((o) => {
      const s = q.trim().toLowerCase();
      const matchesQ =
        !s ||
        o.id.toLowerCase().includes(s) ||
        o.customer.toLowerCase().includes(s) ||
        o.phone.toLowerCase().includes(s) ||
        (o.customerId ? contactNumbers.customers.get(o.customerId) ?? "" : "").toLowerCase().includes(s);
      const stock = stockOf(o);
      const matchesStatus = status === WAITING_FOR_GOODS ? stock.waiting : matchesOrderStatus(o.status, status);
      const matchesPayment = payment === "all" || o.method === payment;
      return matchesQ && matchesStatus && matchesPayment && matchesStockFilter(stock, stockFilter) && inOrderRange(o, range.from, range.to) && advancedKept.has(o);
    });
    list = [...list].sort((a, b) => {
      if (sort === "date-desc") return compareOrdersByDate(a, b, true);
      if (sort === "date-asc") return compareOrdersByDate(a, b, false);
      if (sort === "amount-desc") return b.amount - a.amount;
      if (sort === "amount-asc") return a.amount - b.amount;
      return 0;
    });
    return list;
  }, [orders, contactNumbers, q, status, payment, sort, range.from, range.to, waitingOrders, stockStates, stockFilter, today, advancedKept]);

  // The period on the list: kept in the link (?from=…&to=…, India's days), as the dashboard's cards open it.
  const period = shownPeriod(presetId, range.from && range.to ? boundsDays(range.from, range.to) : null, today);
  const choosePeriod = (next: ListPeriod) => {
    const days = periodDays(next, today);
    setPresetId(next.preset);
    setPage(1);
    void navigate({ search: { ...(routeSearch.status ? { status: routeSearch.status } : {}), ...(days.from || days.to ? istBounds(days.from, days.to) : {}) }, resetScroll: false });
  };
  const sortWords: Record<string, string> = { "date-asc": "Oldest first", "amount-desc": "Amount: high to low", "amount-asc": "Amount: low to high" };
  const statusWords = (s: string) => (s === OPEN_ORDERS ? "All pending" : s === NOT_CANCELLED ? "All except cancelled" : s);
  const stockWords = (s: string) => STOCK_FILTERS.find((f) => f.value === s)?.label ?? s;
  const kindsByColumn = Object.fromEntries(FILTER_COLUMNS.map((h, i) => [h, filterKinds[i] ?? "text"]));
  const clearAll = () => {
    setQ(""); setStatus("all"); setPayment("all"); setStockFilter("all"); setAdvanced(NO_FILTER); setPresetId(""); setPage(1);
    void navigate({ search: {}, resetScroll: false });
  };
  const chips: ActiveChip[] = [
    ...(period.from || period.to ? [{ key: "period", label: `Placed: ${periodLabel(period, today)}`, onRemove: () => choosePeriod(ALL_DATES) }] : []),
    ...(q.trim() ? [{ key: "q", label: `Search: "${q.trim()}"`, onRemove: () => { setQ(""); setPage(1); } }] : []),
    ...(status !== "all" ? [{ key: "status", label: `Status: ${statusWords(status)}`, onRemove: () => {
      setStatus("all"); setPage(1);
      if (routeSearch.status) void navigate({ search: range.from && range.to ? { from: range.from, to: range.to } : {}, resetScroll: false });
    } }] : []),
    ...(payment !== "all" ? [{ key: "method", label: `Method: ${payment}`, onRemove: () => { setPayment("all"); setPage(1); } }] : []),
    ...(stockFilter !== "all" ? [{ key: "stock", label: `Stock: ${stockWords(stockFilter)}`, onRemove: () => { setStockFilter("all"); setPage(1); } }] : []),
    ...filterChips(advanced, kindsByColumn).map((chip) => ({ ...chip, onRemove: () => { setAdvanced((f) => removeChip(f, chip.key)); setPage(1); } })),
  ];
  const currentView = (): Omit<SavedView, "id" | "name"> => ({
    period, filter: advanced, quick: { q, status, payment, stock: stockFilter, sort },
  });
  const applyView = (view: SavedView) => {
    setQ(view.quick["q"] ?? "");
    setStatus(view.quick["status"] ?? "all");
    setPayment(view.quick["payment"] ?? "all");
    setStockFilter(view.quick["stock"] ?? "all");
    setSort(view.quick["sort"] ?? "date-desc");
    setAdvanced(view.filter);
    choosePeriod(view.period);
  };
  const advancedCount = activeCount(advanced);

  // Records per page: the admin picks it at the bottom right (kept on this computer).

  const [pageSize, setPageSize] = usePageSize("admin-orders", PAGE_SIZE);

  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const pageSafe = Math.min(page, pages);
  const rows = filtered.slice((pageSafe - 1) * pageSize, pageSafe * pageSize);
  // Zoho's sales order and invoice numbers of the orders on this page (17 Nov 2026), not Zoho's internal id. Above the
  // return below: a hook runs on every render.
  const listShown = pathname === "/admin/orders" || pathname === "/admin/orders/";
  const zohoNumbers = useZohoNumbers(listShown ? rows.map((o) => o.id) : []);

  if (!listShown) {
    return <Outlet />;
  }

  // The cards count the same orders as the list's date range (2 Dec 2026: they showed all time while the list showed
  // the dashboard card's range).
  const cardOrders = orders.filter((o) => inOrderRange(o, range.from, range.to));
  const total = cardOrders.length;
  const pending = cardOrders.filter((o) => o.status !== "Delivered" && o.status !== "Cancelled").length;
  const delivered = cardOrders.filter((o) => o.status === "Delivered").length;
  const cancelled = cardOrders.filter((o) => o.status === "Cancelled").length;
  // Money collected on orders that stand; money paid on cancelled orders is owed back, so it is shown apart.
  const revenue = Math.round(cardOrders.filter((o) => o.status !== "Cancelled").reduce((s, o) => s + paidOf(o), 0) * 100) / 100;
  const toRefund = Math.round(cardOrders.filter((o) => o.status === "Cancelled").reduce((s, o) => s + paidOf(o), 0) * 100) / 100;
  const listValue = Math.round(filtered.reduce((s, o) => s + o.amount, 0) * 100) / 100;
  const listPaid = Math.round(filtered.reduce((s, o) => s + paidOf(o), 0) * 100) / 100;
  const periodWords = range.from && range.to ? "placed in this period" : "all time";

  const handleExportOrders = () => {
    downloadCSV(
      "Orders_Export",
      ORDER_COLUMNS,
      filtered.map((o) => (filterRowsByOrder.get(o) ?? orderCells(o)).slice(0, ORDER_COLUMNS.length)),
      chips.length ? `${filtered.length} of ${orders.length} orders, as the list shows them: ${chips.map((c) => c.label).join(" · ")}${sort !== "date-desc" ? ` · ${sortWords[sort]}` : ""}` : undefined,
    );
  };

  return (
    <PanelLayout
      items={adminNav}
      tone="admin"
      title="Orders"
      subtitle="All orders across every vendor"
    >
      <CustomersPayingNow compact />
      <EndedCheckouts compact />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard onClick={() => openList("all")} label="Total Orders" value={String(total)} icon={ShoppingCart} highlight description={`${periodWords}${cancelled ? ` · ${cancelled} cancelled` : ""}`} />
        <StatCard onClick={() => openList(OPEN_ORDERS)} label="Pending" value={String(pending)} icon={PackageX} description={`Not yet delivered · ${periodWords}`} />
        <StatCard onClick={() => openList("Delivered")} label="Delivered" value={String(delivered)} icon={PackageCheck} description={periodWords} />
        <StatCard link={{ to: "/admin/payments", search: { status: "Money received" } }} label="Money Collected" value={inr(revenue)} icon={IndianRupee}
          description={`Paid on orders not cancelled · ${periodWords}${toRefund ? ` · ${inr(toRefund)} paid on cancelled orders, to refund` : ""}`} />
      </div>

      <Panel
        id="all-orders"
        title="All Orders"
        className="mt-6"
        action={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              className="h-9"
              onClick={() => setNewOrderOpen(true)}
              data-new-order-open=""
            >
              + New order
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="h-9"
              disabled={zohoSync !== "idle"}
              onClick={() => void pullZohoChanges(true)}
              title="Bring in order changes made in Zoho (void, confirm, shipped, delivered)"
            >
              <RefreshCw className={`mr-1.5 h-4 w-4 ${zohoSync === "pulling" ? "animate-spin" : ""}`} />
              {zohoSync === "pulling" ? "Checking Zoho…" : "Sync from Zoho"}
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="h-9"
              disabled={zohoSync !== "idle"}
              onClick={() => void turnOnInstantZohoUpdates()}
              title="Ask Zoho Commerce to notify this site the moment a sales order changes"
            >
              <Zap className="mr-1.5 h-4 w-4" />
              {zohoSync === "linking" ? "Turning on…" : "Instant Zoho updates"}
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={handleExportOrders}
              className="h-9 hover:border-gold hover:text-gold transition-colors"
            >
              <Download className="mr-1.5 h-3.5 w-3.5" /> Export CSV
            </Button>
          </div>
        }
      >
        {/* Search and filters first, across the full width: they are used most (client, 13 Dec 2026: "rearrange these in
            proper format, search and filters are used most so keep them handy"). The buttons that do things stay above. */}
        <div className="mb-4 space-y-2" data-orders-toolbar="">
          {/* One row (client, 15 Dec 2026: "make the search bar bit small … all filters fit in one line all including
              search"): search, status, method, stock, sort, period, advanced filters and saved views; wraps on small screens. */}
          <div className="flex flex-wrap items-center gap-2" data-orders-filter-row="">
          <div className="relative min-w-[13.5rem] flex-1 basis-56 sm:max-w-[17rem]">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate" aria-hidden />
            <Input
              type="search"
              placeholder="Order, customer or phone"
              title="Search by order number, customer name or customer no., or phone"
              aria-label="Search orders"
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setPage(1);
              }}
              className="h-9 w-full pl-9 text-[13px]"
            />
          </div>
          <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:flex-wrap">
                <Select
                  value={status}
                  onValueChange={(v) => {
                    setStatus(v);
                    setPage(1);
                  }}
                >
                  <SelectTrigger className="h-9 w-full gap-1.5 px-2.5 text-[13px] sm:w-auto" aria-label="Order status">
                    <SelectValue placeholder="Status" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Status</SelectItem>
                    <SelectItem value={OPEN_ORDERS}>All pending</SelectItem>
                    <SelectItem value={NOT_CANCELLED}>All except cancelled</SelectItem>
                    <SelectItem value={WAITING_FOR_GOODS}>Waiting for goods</SelectItem>
                    {[...orderStages, "Cancelled"].map((s) => (
                      <SelectItem key={s} value={s}>
                        {s}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Select
                  value={payment}
                  onValueChange={(v) => {
                    setPayment(v);
                    setPage(1);
                  }}
                >
                  <SelectTrigger className="h-9 w-full gap-1.5 px-2.5 text-[13px] sm:w-auto" aria-label="Payment method">
                    <SelectValue placeholder="Payment method" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Methods</SelectItem>
                    {paymentMethods.map((m) => (
                      <SelectItem key={m} value={m}>
                        {m}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Select
                  value={stockFilter}
                  onValueChange={(v) => {
                    setStockFilter(v);
                    setPage(1);
                  }}
                >
                  <SelectTrigger className="h-9 w-full gap-1.5 px-2.5 text-[13px] sm:w-auto" aria-label="Stock state" data-stock-filter="">
                    <SelectValue placeholder="Stock" />
                  </SelectTrigger>
                  <SelectContent>
                    {STOCK_FILTERS.map((f) => (
                      <SelectItem key={f.value} value={f.value}>
                        {f.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Select value={sort} onValueChange={setSort}>
                  <SelectTrigger className="h-9 w-full gap-1.5 px-2.5 text-[13px] sm:w-auto" aria-label="Sort orders">
                    <SelectValue placeholder="Sort" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="date-desc">Newest First</SelectItem>
                    <SelectItem value="date-asc">Oldest First</SelectItem>
                    <SelectItem value="amount-desc">Amount: High to Low</SelectItem>
                    <SelectItem value="amount-asc">Amount: Low to High</SelectItem>
                  </SelectContent>
                </Select>
          </div>
          {/* Advanced filters (client, 15 Dec 2026): the period, tick boxes and conditions on the list itself, saved views. */}
          <div className="flex flex-wrap items-center gap-2" data-orders-advanced="">
            <PeriodPicker value={period} onChange={choosePeriod} todayIst={today} noun="Order date" />
            <button type="button" onClick={() => setMoreOpen((o) => !o)} aria-expanded={moreOpen} data-more-filters=""
              className={cn("inline-flex h-9 items-center gap-1.5 rounded-md border px-2.5 text-[13px] transition-colors",
                moreOpen || advancedCount ? "border-navy bg-navy/5 font-semibold text-navy" : "border-border bg-card text-charcoal hover:border-gold")}>
              <SlidersHorizontal className="h-4 w-4" /> Advanced filters
              {advancedCount > 0 && <span className="rounded-full bg-navy px-1.5 text-[11px] font-semibold text-white">{advancedCount}</span>}
              <ChevronDown className={cn("h-3.5 w-3.5 opacity-60 transition-transform", moreOpen && "rotate-180")} />
            </button>
            <SavedViewsMenu kind="orders" current={currentView} onApply={applyView} canSave={chips.length > 0 || sort !== "date-desc"} />
          </div>
          </div>
          {moreOpen && (
            <div className="rounded-lg border border-border bg-ivory/50 p-3 sm:p-4" data-orders-filter-panel="">
              <div className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
                <div>
                  <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate">Tick what to show <span className="font-normal normal-case">(double-click: only that one)</span></p>
                  <ValueTicks choices={filterChoices} values={advanced.values} dataAttr="data-orders-choice"
                    onChange={(values) => { setAdvanced((f) => ({ ...f, values })); setPage(1); }} />
                </div>
                <div>
                  <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate">Conditions <span className="font-normal normal-case">(all must hold)</span></p>
                  <ConditionList headers={FILTER_COLUMNS} kinds={filterKinds} conditions={advanced.conditions}
                    onChange={(conditions) => { setAdvanced((f) => ({ ...f, conditions })); setPage(1); }} />
                  <p className="mt-2 text-[11px] text-slate">e.g. Total (INR) between 10000 and 50000 · Products contains "sona" · Balance (INR) &gt; 0 · Customer contains "traders"</p>
                </div>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-3 border-t border-border pt-3">
                <button type="button" onClick={() => setMoreOpen(false)} className="rounded-md bg-navy px-4 py-1.5 text-xs font-semibold text-white hover:bg-navy/90" data-filters-done="">
                  Show {filtered.length} order{filtered.length === 1 ? "" : "s"}
                </button>
                {advancedCount > 0 && <button type="button" onClick={() => { setAdvanced(NO_FILTER); setPage(1); }} className="text-xs font-semibold text-danger hover:underline">Clear these filters</button>}
              </div>
            </div>
          )}
          <ActiveFilterChips chips={chips} onClearAll={clearAll} />
        </div>
        <p className="mb-2 text-xs font-semibold text-slate" aria-live="polite" data-orders-count="">
          {filtered.length} order{filtered.length === 1 ? "" : "s"} listed · {inr(listValue)} total · {inr(listPaid)} paid
        </p>
        {filtered.length > 0 && chips.length > 0 && (
          <StockStateBulk orderKeys={filtered.map((o) => stockKeyOf(o)).filter((key): key is string => Boolean(key))} actor={user?.name || "Head office"} />
        )}
        {/* Live cards for the orders listed (client, 15 Dec 2026: "for only those filters ranges based data … top of those
            column headings"): sales and today's sales of these orders, stock now, and purchases in the same period. */}
        <LiveStockSalesCards mode="orders" orders={filtered} openOrders={orders}
          fromDay={periodDays(period, today).from} toDay={periodDays(period, today).to} periodLabel={periodLabel(period, today)} />
        <DataTable
          paged={false}
          columns={[
            "Order ID",
            "Date",
            "Customer",
            "Vendor(s)",
            "Items",
            "Payment",
            "Payment Status",
            "Order Status",
            "Stock",
            "Total",
            "Actions",
          ]}
          // Each row tinted by its order status: waiting yellow, confirmed green, cancelled red.
          // 19 Nov 2026 (client): a paid order whose sales order or invoice was voided or deleted in Zoho turns red too.
          rowClassNames={rows.map((o) => orderToneClass(closedInZoho(o, zohoNumbers.get(o.id)) ? "Cancelled" : o.status, "row"))}
          rows={rows.map((o) => {
            const vendorSet = Array.from(new Set(o.items.map((i) => i.vendor)));
            return [
              <div>
                <Link
                  to="/admin/orders/$id"
                  params={{ id: o.id }}
                  search={true}
                  className="font-mono font-bold text-navy hover:text-gold hover:underline transition-colors block"
                >
                  {o.id}
                </Link>
                {o.zohoSalesOrderId ? (
                  <span title={`Zoho sales order id ${o.zohoSalesOrderId}`} className="mt-0.5 inline-flex flex-wrap items-center gap-x-1 rounded bg-emerald-50 border border-emerald-200 px-1.5 py-0.2 text-[10px] font-semibold text-emerald-800">
                    <span data-no-translate>{zohoNumberParts(zohoNumbers.get(o.id)).join(" · ") || "Zoho sales order linked"}</span>
                    {o.zohoOrderStatus && (
                      <span className={["void", "cancelled"].includes(o.zohoOrderStatus) && o.status !== "Cancelled" ? "font-bold text-danger" : ""}>
                        {" · "}{o.zohoOrderStatus}
                      </span>
                    )}
                  </span>
                ) : (
                  <span className="mt-0.5 inline-flex items-center gap-0.5 text-[10px] text-slate/70">
                    Zoho ready
                  </span>
                )}
              </div>,
              o.date,
              <div>
                <p className="font-medium text-navy">{o.customer}</p>
                {customerNumberOf(o.customerId) && (
                  <p className="text-xs text-slate">
                    <span>Customer No.</span> <span data-no-translate className="font-mono font-semibold text-navy">{customerNumberOf(o.customerId)}</span>
                  </p>
                )}
                <p className="text-xs text-slate">{o.phone}</p>
              </div>,
              <span className="text-xs">
                {vendorSet.slice(0, 2).join(", ")}
                {vendorSet.length > 2 ? ` +${vendorSet.length - 2}` : ""}
              </span>,
              o.items.length,
              o.method,
              <StatusBadge status={o.payment} />,
              <div className="grid justify-items-start gap-1">
                <StatusBadge status={o.status} />
                {closedInZoho(o, zohoNumbers.get(o.id)) && o.status !== "Cancelled" && (
                  <span className="rounded-full border border-red-600/45 bg-red-400/30 px-2 py-0.5 text-[10px] font-bold text-red-950">{zohoClosedLabel(o, zohoNumbers.get(o.id))}</span>
                )}
              </div>,
              <div className="grid min-w-[10rem] justify-items-start gap-1" data-stock-cell={o.id}>
                <StockChip stock={stockOf(o)} set={stockKeyOf(o) ? stockStates.get(stockKeyOf(o)!) : undefined} />
                <StockStateSelect orderKey={stockKeyOf(o)} orderNo={o.id} set={stockKeyOf(o) ? stockStates.get(stockKeyOf(o)!) : undefined} actor={user?.name || "Head office"} />
              </div>,
              inr(o.amount),
              <div className="flex flex-wrap items-center gap-1.5">
                <Link to="/admin/orders/$id" params={{ id: o.id }} search={true}>
                  <Button variant="outline" size="sm">
                    View
                  </Button>
                </Link>
                <InvoicePreviewButton order={o} copy="office" size="sm" label="Invoice" />
                <Select
                  value={o.status}
                  disabled={o.status === "Cancelled"}
                  onValueChange={async (v) => {
                    if (await updateOrderStatus(o.id, v as OrderStatus)) toast.success(`Order ${o.id} updated to ${v}`);
                  }}
                >
                  <SelectTrigger className="h-8 w-32 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {[...orderStages, ...(o.status === "Cancelled" ? ["Cancelled" as const] : [])].map((s) => (
                      <SelectItem key={s} value={s}>
                        {s}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <CancelOrderButton order={o} label="Cancel" />
                <Button
                  variant="outline"
                  size="sm"
                  disabled
                  title="Refund processing requires a configured payment provider"
                >
                  Refund provider required
                </Button>
              </div>,
            ];
          })}
        />
        <Pager page={pageSafe} pages={pages} onPage={setPage} total={filtered.length} size={pageSize} onSize={(n) => { setPageSize(n); setPage(1); }} />
      </Panel>
      <AdminNewOrderDialog open={newOrderOpen} onOpenChange={setNewOrderOpen} />

      <Dialog open={!!webhookAddress} onOpenChange={(open) => !open && setWebhookAddress(null)}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Instant updates from Zoho</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-slate">
            Create a Zoho webhook with this address and a Workflow Rule on Sales Orders (when created or
            edited). Zoho then sends every new, edited, confirmed, voided or shipped sales order here at once.
            Keep the address private: it carries the key that lets Zoho in.
          </p>
          <div className="flex gap-2">
            <Input readOnly value={webhookAddress ?? ""} className="font-mono text-xs" onFocus={(e) => e.currentTarget.select()} />
            <Button
              type="button"
              onClick={() => {
                if (!webhookAddress) return;
                void navigator.clipboard.writeText(webhookAddress).then(
                  () => toast.success("Webhook address copied"),
                  () => toast.error("Copy failed; select the address and copy it"),
                );
              }}
            >
              Copy
            </Button>
          </div>
          <ol className="list-decimal space-y-1 pl-5 text-sm text-charcoal">
            <li>Zoho Books → Settings → Workflow Actions → Webhooks → New Webhook.</li>
            <li>Module: Sales Order · Method: POST · URL: paste the address above · Body: Default Payload · Save.</li>
            <li>Settings → Workflow Rules → New Workflow Rule · Module: Sales Order · Event Based · Created or Edited · When any field is updated · Edited each time.</li>
            <li>Actions: Type Webhooks → choose the webhook from step 2 · Save.</li>
          </ol>
        </DialogContent>
      </Dialog>
    </PanelLayout>
  );
}
