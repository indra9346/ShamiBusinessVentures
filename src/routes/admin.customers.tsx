import { createFileRoute, Link, Outlet, useRouterState } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Ban, CheckCircle2, Download, IndianRupee, Mail, ShieldCheck, Smartphone, Users, UserX } from "lucide-react";
import { PanelLayout } from "@/components/panel/PanelLayout";
import { DataTable, FilterNote, Panel, scrollToSection, StatCard, StatusBadge } from "@/components/panel/widgets";
import { Pager, usePageSize } from "@/components/panel/pager";
import { adminNav } from "@/lib/panel-nav";
import { inr } from "@/lib/data";
import { useApp } from "@/lib/store";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { downloadCSV } from "@/lib/export-utils";
import { CustomerDataLog } from "@/components/customers/CustomerDataPanel";
import { useZohoContactNumbers } from "@/hooks/use-zoho-contact-numbers";
import { OrderControlsPanel, OrderLimitCard, OrderingBadge, RestrictOrderingDialog, StorePauseCard, allowAgain, useOrderControls, type Person } from "@/components/customers/OrderControls";
import { AppInstallsPanel, useAppInstalls } from "@/components/customers/AppInstalls";
import { DailyLimitsPanel } from "@/components/customers/DailyLimitsPanel";
import { blockActive } from "@/lib/order-control-rules";

export const Route = createFileRoute("/admin/customers")({
  head: () => ({
    meta: [
      { title: "Customers | Shami Business Ventures Admin" },
      { name: "description", content: "Manage every registered customer on the Shami marketplace." },
      { property: "og:title", content: "Customer Management | Shami Admin" },
      { property: "og:description", content: "Search, filter and manage customer accounts." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: AdminCustomers,
});

const PAGE_SIZE = 12;
const MAX_BCC_RECIPIENTS = 25;

const hasEmailAddress = (email: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());

function AdminCustomers() {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  if (pathname !== "/admin/customers" && pathname !== "/admin/customers/") {
    return <Outlet />;
  }
  return <AdminCustomersPanel />;
}

function AdminCustomersPanel() {
  const { customers, setCustomerStatus, user } = useApp();
  // Zoho's customer number of each customer, when Zoho has given one.
  const numbers = useZohoContactNumbers(user?.id);
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("all");
  const [city, setCity] = useState("all");
  const [sort, setSort] = useState("spend-desc");
  const [page, setPage] = useState(1);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  // Who may order (owner, 5 Dec 2026): restrict or allow one customer or many ticked at once, and pause the store.
  const controls = useOrderControls();
  const installs = useAppInstalls();
  const [restricting, setRestricting] = useState<Person[] | null>(null);
  const byName = user?.name ?? "Admin";
  const openList = (next: string) => {
    setQ("");
    setCity("all");
    setStatus(next);
    setPage(1);
    scrollToSection("all-customers");
  };

  const cities = useMemo(() => Array.from(new Set(customers.map((c) => c.city))), [customers]);

  const filtered = useMemo(() => {
    let list = customers.filter((c) => {
      const s = q.trim().toLowerCase();
      const matchesQ = !s || c.name.toLowerCase().includes(s) || c.email.toLowerCase().includes(s) || c.phone.includes(s)
        || (numbers.customers.get(c.id) ?? "").toLowerCase().includes(s);
      const matchesStatus = status === "all" || c.status === status;
      const matchesCity = city === "all" || c.city === city;
      return matchesQ && matchesStatus && matchesCity;
    });
    list = [...list].sort((a, b) => {
      if (sort === "spend-desc") return b.spend - a.spend;
      if (sort === "orders-desc") return b.orders - a.orders;
      if (sort === "joined-desc") return b.joined.localeCompare(a.joined);
      return 0;
    });
    return list;
  }, [customers, numbers, q, status, city, sort]);

  // Records per page: the admin picks it at the bottom right (kept on this computer).

  const [pageSize, setPageSize] = usePageSize("admin-customers", PAGE_SIZE);

  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const pageSafe = Math.min(page, pages);
  const rows = filtered.slice((pageSafe - 1) * pageSize, pageSafe * pageSize);
  const selectedCustomers = customers.filter((customer) => selectedIds.has(customer.id));
  const selectedEmails = Array.from(
    new Map(
      selectedCustomers
        .map((customer) => customer.email.trim())
        .filter(hasEmailAddress)
        .map((email) => [email.toLowerCase(), email] as const),
    ).values(),
  );
  const allPageSelected = rows.length > 0 && rows.every((customer) => selectedIds.has(customer.id));
  const allShownSelected = filtered.length > 0 && filtered.every((customer) => selectedIds.has(customer.id));

  const togglePageSelection = () => {
    setSelectedIds((current) => {
      const next = new Set(current);
      rows.forEach((customer) => (allPageSelected ? next.delete(customer.id) : next.add(customer.id)));
      return next;
    });
  };

  /** Everyone the search and filters show, on every page: for restricting or allowing many in one go. */
  const selectAllShown = () => setSelectedIds(new Set(filtered.map((customer) => customer.id)));

  const toggleCustomerSelection = (customerId: string, checked: boolean) => {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (checked) next.add(customerId);
      else next.delete(customerId);
      return next;
    });
  };

  const selectedPeople: Person[] = selectedCustomers.map((customer) => ({ id: customer.id, name: customer.name }));
  const people = useMemo(() => new Map(customers.map((customer) => [customer.id, { id: customer.id, name: customer.name }])), [customers]);
  const restrictedNow = controls.blocks.filter((block) => blockActive(block, Date.now())).length;

  const draftBulkEmail = () => {
    if (selectedEmails.length < 2) {
      toast.error("Select at least two customers with valid email addresses.");
      return;
    }
    if (selectedEmails.length > MAX_BCC_RECIPIENTS) {
      toast.error(`Select no more than ${MAX_BCC_RECIPIENTS} customers for one email draft.`);
      return;
    }

    // BCC keeps recipients' addresses private. Sending still happens in the admin's email app.
    window.location.href = `mailto:?bcc=${encodeURIComponent(selectedEmails.join(","))}`;
  };

  const active = customers.filter((c) => c.status === "active").length;
  const blocked = customers.filter((c) => c.status === "blocked").length;
  const totalSpend = customers.reduce((s, c) => s + c.spend, 0);

  const handleExportCustomers = () => {
    downloadCSV(
      "Customers_List",
      ["Customer ID", "Customer No.", "Name", "Email", "Phone", "City", "State", "GSTIN", "Total Orders", "Lifetime Spend (INR)", "Status", "Joined Date"],
      filtered.map((c) => [
        c.id,
        numbers.customers.get(c.id) ?? "",
        c.name,
        c.email,
        c.phone,
        c.city,
        c.state,
        c.gst,
        c.orders,
        c.spend,
        c.status,
        c.joined,
      ])
    );
  };

  return (
    <PanelLayout items={adminNav} tone="admin" title="Customers" subtitle="Every buyer registered on the platform">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-6">
        <StatCard onClick={() => openList("all")} label="Total Customers" value={String(customers.length)} icon={Users} highlight />
        <StatCard onClick={() => openList("active")} label="Active" value={String(active)} icon={ShieldCheck} />
        <StatCard onClick={() => openList("blocked")} label="Blocked" value={String(blocked)} icon={UserX} />
        <StatCard onClick={() => { setSort("spend-desc"); openList("all"); }} label="Lifetime Spend" value={inr(totalSpend)} description="Invoiced orders only" icon={IndianRupee} />
        <StatCard onClick={() => scrollToSection("order-controls")} label="Ordering restricted" value={String(restrictedNow)} description={controls.pause.paused ? "All new orders are paused" : "Can browse, cannot order"} icon={Ban} highlight={controls.pause.paused} />
        <StatCard onClick={() => scrollToSection("app-installs")} label="App installs" value={installs.data ? String(installs.data.devices) : "…"}
          description={installs.data ? `${installs.data.customers} signed-in customer${installs.data.customers === 1 ? "" : "s"}` : installs.problem ? "Could not be read" : "Loading"} icon={Smartphone} />
      </div>

      <div className="mt-6 grid gap-4 lg:grid-cols-2">
        <StorePauseCard pause={controls.pause} byName={byName} />
        <OrderLimitCard limit={controls.burst} byName={byName} />
        {controls.problem && (
          <p role="alert" className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 lg:col-span-2">
            {`Ordering controls could not be read (${controls.problem}). If this is new, the database change for them has not been applied yet.`}
          </p>
        )}
      </div>

      <Panel
        id="all-customers"
        title="All Customers"
        className="mt-6"
        action={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={handleExportCustomers}
              className="h-9 hover:border-gold hover:text-gold transition-colors"
            >
              <Download className="mr-1.5 h-3.5 w-3.5" /> Export CSV
            </Button>
            <Input placeholder="Search name, email, phone, customer no." value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} className="h-9 w-56" />
            <Select value={status} onValueChange={(v) => { setStatus(v); setPage(1); }}>
              <SelectTrigger className="h-9 w-32"><SelectValue placeholder="Status" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Status</SelectItem>
                <SelectItem value="active">Active</SelectItem>
                <SelectItem value="blocked">Blocked</SelectItem>
              </SelectContent>
            </Select>
            <Select value={city} onValueChange={(v) => { setCity(v); setPage(1); }}>
              <SelectTrigger className="h-9 w-40"><SelectValue placeholder="City" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Cities</SelectItem>
                {cities.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
              </SelectContent>
            </Select>
            <Select value={sort} onValueChange={setSort}>
              <SelectTrigger className="h-9 w-40"><SelectValue placeholder="Sort" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="spend-desc">Spend: High to Low</SelectItem>
                <SelectItem value="orders-desc">Orders: High to Low</SelectItem>
                <SelectItem value="joined-desc">Newest Joined</SelectItem>
              </SelectContent>
            </Select>
          </div>
        }
      >
        {status !== "all" && <FilterNote label={status === "active" ? "Active" : "Blocked"} onClear={() => { setStatus("all"); setPage(1); }} />}
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-ivory/70 p-3">
          <div className="min-w-0">
            <p className="text-sm font-semibold text-navy">
              {selectedIds.size === 1 ? "1 customer selected" : `${selectedIds.size} customers selected`}
            </p>
            <p className="mt-1 text-xs text-slate">
              {`Tick customers, then restrict or allow their ordering in one go. Bulk email opens your email app with recipients in BCC (up to ${MAX_BCC_RECIPIENTS} with an email address).`}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" onClick={togglePageSelection} disabled={!rows.length}>
              {allPageSelected ? "Clear page selection" : `Select this page (${rows.length})`}
            </Button>
            <Button variant="outline" size="sm" onClick={selectAllShown} disabled={!filtered.length || allShownSelected}>
              {`Select all shown (${filtered.length})`}
            </Button>
            <Button variant="outline" size="sm" onClick={() => setSelectedIds(new Set())} disabled={!selectedIds.size}>
              Clear all
            </Button>
            <Button size="sm" variant="destructive" onClick={() => setRestricting(selectedPeople)} disabled={!selectedIds.size}>
              <Ban className="mr-1.5 h-4 w-4" /> Restrict ordering
            </Button>
            <Button size="sm" variant="outline" onClick={() => void allowAgain(selectedPeople, byName)} disabled={!selectedIds.size} className="border-emerald-600/40 text-emerald-800">
              <CheckCircle2 className="mr-1.5 h-4 w-4" /> Allow ordering
            </Button>
            <Button size="sm" onClick={draftBulkEmail} disabled={selectedEmails.length < 2 || selectedEmails.length > MAX_BCC_RECIPIENTS}>
              <Mail className="mr-1.5 h-4 w-4" /> Draft email (BCC)
            </Button>
          </div>
        </div>
        <DataTable
          paged={false}
          columns={["Select", "Customer", "Contact", "Location", "Joined", "Orders", "Spend", "Last Order", "Status", "Ordering", "Actions"]}
          rows={rows.map((c) => [
            <Checkbox
              checked={selectedIds.has(c.id)}
              onCheckedChange={(checked) => toggleCustomerSelection(c.id, checked === true)}
              aria-label={`Select ${c.name}`}
            />,
            <div className="flex items-center gap-3">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-navy/10 text-xs font-bold text-navy">{c.avatar}</span>
              <div className="min-w-0">
                <Link to="/admin/customers/$id" params={{ id: c.id }} className="font-medium text-navy hover:text-gold">{c.name}</Link>
                {numbers.customers.get(c.id) && (
                  <p className="text-xs text-slate">
                    <span>Customer No.</span> <span data-no-translate className="font-mono font-semibold text-navy">{numbers.customers.get(c.id)}</span>
                  </p>
                )}
              </div>
            </div>,
            <div><p className="text-charcoal">{c.email}</p><p className="text-xs text-slate">{c.phone}</p></div>,
            `${c.city}, ${c.state}`,
            c.joined,
            c.orders,
            inr(c.spend),
            c.lastOrder,
            <StatusBadge status={c.status} />,
            <OrderingBadge block={controls.byUser.get(c.id)} />,
            <div className="flex flex-wrap items-center gap-1.5">
              <Link to="/admin/customers/$id" params={{ id: c.id }}>
                <Button variant="outline" size="sm">View</Button>
              </Link>
              {c.status !== "deleted" && <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  const next = c.status === "blocked" ? "active" : "blocked";
                  void setCustomerStatus(c.id, next).then((ok) => { if (ok) toast.success(`${c.name} ${next === "blocked" ? "blocked" : "unblocked"}`); });
                }}
              >
                {c.status === "blocked" ? "Unblock" : "Block"}
              </Button>}
              {c.status !== "deleted" && (() => {
                const block = controls.byUser.get(c.id);
                return block && blockActive(block, Date.now())
                  ? <Button variant="outline" size="sm" onClick={() => void allowAgain([{ id: c.id, name: c.name }], byName)}>Allow ordering</Button>
                  : <Button variant="outline" size="sm" onClick={() => setRestricting([{ id: c.id, name: c.name }])}>Restrict ordering</Button>;
              })()}
              <Button variant="outline" size="sm" onClick={() => { window.location.href = `mailto:${encodeURIComponent(c.email)}`; }}>Email</Button>
            </div>,
          ])}
        />
        <Pager page={pageSafe} pages={pages} onPage={setPage} total={filtered.length} size={pageSize} onSize={(n) => { setPageSize(n); setPage(1); }} />
      </Panel>

      <OrderControlsPanel blocks={controls.blocks} log={controls.log} people={people} byName={byName} />
      <DailyLimitsPanel chosen={selectedPeople} people={people} />
      {restricting && (
        <RestrictOrderingDialog people={restricting} byName={byName} onClose={() => setRestricting(null)} onDone={() => setSelectedIds(new Set())} />
      )}

      <AppInstallsPanel installs={installs.data} problem={installs.problem} />

      <Panel title="Information Requests" className="mt-6">
        <CustomerDataLog />
      </Panel>
    </PanelLayout>
  );
}
