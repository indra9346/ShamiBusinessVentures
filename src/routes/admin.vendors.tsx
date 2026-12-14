import { createFileRoute, Link, Outlet, useRouterState } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Building2, CheckCircle2, Download, IndianRupee, XCircle } from "lucide-react";
import { PanelLayout } from "@/components/panel/PanelLayout";
import { DataTable, FilterNote, Panel, scrollToSection, StatCard, StatusBadge } from "@/components/panel/widgets";
import { Pager, usePageSize } from "@/components/panel/pager";
import { adminNav } from "@/lib/panel-nav";
import { getVendorPaidSales, inr } from "@/lib/data";
import { APPROVED_VENDORS, matchesVendorStatus, vendorStatusFilter } from "@/lib/panel-filters";
import { useApp } from "@/lib/store";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { downloadCSV } from "@/lib/export-utils";
import { supabase } from "@/integrations/supabase/client";
import { MarketplaceSwitch } from "@/components/panel/MarketplaceSwitch";
import { useZohoContactNumbers } from "@/hooks/use-zoho-contact-numbers";
import { vendorNumberOf } from "@/lib/zoho-contact-numbers";
import { Textarea } from "@/components/ui/textarea";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";

export const Route = createFileRoute("/admin/vendors")({
  validateSearch: (search: Record<string, unknown>) => (typeof search["status"] === "string" ? { status: search["status"] } : {}),
  head: () => ({
    meta: [
      { title: "Vendors | Shami Business Ventures Admin" },
      { name: "description", content: "Approve, suspend and manage every vendor on the Shami marketplace." },
      { property: "og:title", content: "Vendor Management | Shami Admin" },
      { property: "og:description", content: "Vendor onboarding, performance and status control." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: AdminVendors,
});

const PAGE_SIZE = 10;

function AdminVendors() {
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  if (pathname !== "/admin/vendors" && pathname !== "/admin/vendors/") {
    return <Outlet />;
  }
  return <AdminVendorsPanel />;
}

function AdminVendorsPanel() {
  const { vendors, setVendorStatus, products, orders, reviews, user } = useApp();
  // Zoho's vendor number of each vendor, when Zoho has given one.
  const numbers = useZohoContactNumbers(user?.id);
  const routeSearch = Route.useSearch();
  const [applications, setApplications] = useState<Array<{ id: string; applicant_id: string; business_name: string; owner_name: string; email: string; phone: string; gstin: string; city: string; address: string; status: string; admin_notes: string | null; created_at: string }>>([]);
  const [applicationNotes, setApplicationNotes] = useState<Record<string, string>>({});
  const [reviewingApplication, setReviewingApplication] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [status, setStatus] = useState(() => vendorStatusFilter(routeSearch.status));
  const [sort, setSort] = useState("sales-desc");
  const [page, setPage] = useState(1);
  // A link can change the filter while this list stays open (the sidebar's Vendors).
  useEffect(() => {
    setStatus(vendorStatusFilter(routeSearch.status));
    setPage(1);
  }, [routeSearch.status]);
  const openList = (next: string) => {
    setQ("");
    setStatus(next);
    setPage(1);
    scrollToSection("all-vendors");
  };

  useEffect(() => {
    let active = true;
    let revision = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let connectedOnce = false;
    const load = async () => {
      const requestRevision = ++revision;
      const { data, error } = await supabase.from("vendor_applications").select("id,applicant_id,business_name,owner_name,email,phone,gstin,city,address,status,admin_notes,created_at").order("created_at", { ascending: false });
      if (!active || requestRevision !== revision) return;
      if (error) toast.error("Could not load vendor applications", { description: error.message });
      else setApplications(data ?? []);
    };
    const refreshSoon = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void load(), 100);
    };
    void load();
    const channel = supabase.channel("admin-vendor-applications")
      .on("postgres_changes", { event: "*", schema: "public", table: "vendor_applications" }, refreshSoon)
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

  const reviewApplication = async (applicationId: string, status: "Approved" | "Rejected") => {
    setReviewingApplication(applicationId);
    const { data, error } = await supabase.rpc("admin_review_vendor_application", { _id: applicationId, _status: status, _notes: applicationNotes[applicationId] ?? "" });
    setReviewingApplication(null);
    if (error || !data) { toast.error("Could not review this application", { description: error?.message ?? "Application not found." }); return; }
    setApplications((items) => items.map((item) => item.id === applicationId ? { ...item, status, admin_notes: applicationNotes[applicationId]?.trim() || null } : item));
    toast.success(status === "Approved" ? "Vendor application approved; vendor role provisioned" : "Vendor application rejected");
  };

  const enrichedVendors = useMemo(() => vendors.map((vendor) => {
    const productsForVendor = products.filter((product) => product.vendorId === vendor.id);
    const ordersForVendor = orders.filter((order) => order.items.some((item) => item.vendorId === vendor.id));
    const reviewsForVendor = reviews.filter((review) => review.vendorId === vendor.id && review.status === "Published");
    return {
      ...vendor,
      products: productsForVendor.length,
      orders: ordersForVendor.length,
      sales: getVendorPaidSales(ordersForVendor, vendor.id),
      rating: reviewsForVendor.length ? reviewsForVendor.reduce((sum, review) => sum + review.rating, 0) / reviewsForVendor.length : 0,
    };
  }), [vendors, products, orders, reviews]);

  const filtered = useMemo(() => {
    let list = enrichedVendors.filter((v) => {
      const s = q.trim().toLowerCase();
      const matchesQ = !s || v.business.toLowerCase().includes(s) || v.owner.toLowerCase().includes(s) || v.email.toLowerCase().includes(s)
        || (vendorNumberOf(numbers, v.id) ?? "").toLowerCase().includes(s);
      return matchesQ && matchesVendorStatus(v.status, status);
    });
    list = [...list].sort((a, b) => {
      if (sort === "sales-desc") return b.sales - a.sales;
      if (sort === "orders-desc") return b.orders - a.orders;
      if (sort === "rating-desc") return b.rating - a.rating;
      return 0;
    });
    return list;
  }, [enrichedVendors, numbers, q, status, sort]);

  // Records per page: the admin picks it at the bottom right (kept on this computer).

  const [pageSize, setPageSize] = usePageSize("admin-vendors", PAGE_SIZE);

  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const pageSafe = Math.min(page, pages);
  const rows = filtered.slice((pageSafe - 1) * pageSize, pageSafe * pageSize);

  const approved = vendors.filter((v) => v.status === "approved" || v.status === "active").length;
  const pending = vendors.filter((v) => v.status === "pending").length;
  const totalSales = enrichedVendors.reduce((s, v) => s + v.sales, 0);

  const handleExportVendors = () => {
    downloadCSV(
      "Vendors_List",
      ["Vendor ID", "Vendor No.", "Business Name", "Owner", "Email", "Phone", "City", "GSTIN", "Products Count", "Orders Count", "Sales (INR)", "Commission Rate", "Rating", "Status", "Joined Date"],
      filtered.map((v) => [
        v.id,
        vendorNumberOf(numbers, v.id) ?? "",
        v.business,
        v.owner,
        v.email,
        v.phone,
        v.city,
        v.gst,
        v.products,
        v.orders,
        v.sales,
        `${v.commission}%`,
        v.rating,
        v.status,
        v.joined,
      ])
    );
  };

  return (
    <PanelLayout items={adminNav} tone="admin" title="Vendors" subtitle="Marketplace seller network">
      <MarketplaceSwitch />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard onClick={() => openList("all")} label="Total Vendors" value={String(vendors.length)} icon={Building2} highlight />
        <StatCard onClick={() => openList(APPROVED_VENDORS)} label="Approved" value={String(approved)} icon={CheckCircle2} />
        <StatCard onClick={() => openList("pending")} label="Pending Approval" value={String(pending)} icon={XCircle} />
        <StatCard onClick={() => { setSort("sales-desc"); openList("all"); }} label="Total Sales" value={inr(totalSales)} icon={IndianRupee} />
      </div>

      <Panel title={`Vendor Applications (${applications.filter((application) => application.status === "Pending").length} pending)`} className="mt-6">
        {applications.length === 0 ? <p className="py-6 text-sm text-slate">No vendor applications have been submitted.</p> : <div className="space-y-4">
          {applications.map((application) => <div key={application.id} className="rounded-lg border border-border p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div><p className="font-semibold text-navy">{application.business_name}</p><p className="text-sm text-charcoal">{application.owner_name} · {application.city}</p><p className="text-xs text-slate">{application.email} · {application.phone}{application.gstin ? ` · GSTIN ${application.gstin}` : ""}</p></div>
              <StatusBadge status={application.status} />
            </div>
            <p className="mt-2 text-sm text-slate">{application.address}</p>
            {application.admin_notes && <p className="mt-2 text-sm text-charcoal">Previous note: {application.admin_notes}</p>}
            {application.status === "Pending" && <>
              <Textarea className="mt-3" rows={2} maxLength={2000} placeholder="Optional review note" value={applicationNotes[application.id] ?? ""} onChange={(event) => setApplicationNotes((notes) => ({ ...notes, [application.id]: event.target.value }))} />
              <div className="mt-3 flex gap-2"><Button className="bg-navy text-white" disabled={reviewingApplication === application.id} onClick={() => void reviewApplication(application.id, "Approved")}>{reviewingApplication === application.id ? "Saving…" : "Approve and provision vendor"}</Button><Button variant="destructive" disabled={reviewingApplication === application.id} onClick={() => void reviewApplication(application.id, "Rejected")}>Reject</Button></div>
            </>}
          </div>)}
        </div>}
      </Panel>

      <Panel
        id="all-vendors"
        title="All Vendors"
        className="mt-6"
        action={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={handleExportVendors}
              className="h-9 hover:border-gold hover:text-gold transition-colors"
            >
              <Download className="mr-1.5 h-3.5 w-3.5" /> Export CSV
            </Button>
            <Input placeholder="Search business, owner, email, vendor no." value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} className="h-9 w-56" />
            <Select value={status} onValueChange={(v) => { setStatus(v); setPage(1); }}>
              <SelectTrigger className="h-9 w-36"><SelectValue placeholder="Status" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Status</SelectItem>
                <SelectItem value={APPROVED_VENDORS}>Approved or active</SelectItem>
                <SelectItem value="approved">Approved</SelectItem>
                <SelectItem value="active">Active</SelectItem>
                <SelectItem value="pending">Pending</SelectItem>
                <SelectItem value="suspended">Suspended</SelectItem>
              </SelectContent>
            </Select>
            <Select value={sort} onValueChange={setSort}>
              <SelectTrigger className="h-9 w-40"><SelectValue placeholder="Sort" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="sales-desc">Sales: High to Low</SelectItem>
                <SelectItem value="orders-desc">Orders: High to Low</SelectItem>
                <SelectItem value="rating-desc">Rating: High to Low</SelectItem>
              </SelectContent>
            </Select>
          </div>
        }
      >
        {(status === APPROVED_VENDORS || status === "pending") && (
          <FilterNote label={status === "pending" ? "Pending Approval" : "Approved or active"} onClear={() => { setStatus("all"); setPage(1); }} />
        )}
        <DataTable
          paged={false}
          columns={["Vendor", "Owner", "Contact", "City", "GST", "Products", "Orders", "Revenue", "Commission", "Rating", "Joined", "Status", "Actions"]}
          rows={rows.map((v) => [
            <div className="flex items-center gap-3">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-navy/10 text-xs font-bold text-navy">
                {v.business.split(" ").map((w) => w[0]).slice(0, 2).join("")}
              </span>
              <div className="min-w-0">
                <span className="font-medium text-navy">{v.business}</span>
                {vendorNumberOf(numbers, v.id) && (
                  <p className="text-xs text-slate">
                    <span>Vendor No.</span> <span data-no-translate className="font-mono font-semibold text-navy">{vendorNumberOf(numbers, v.id)}</span>
                  </p>
                )}
              </div>
            </div>,
            v.owner,
            <div><p className="text-charcoal">{v.email}</p><p className="text-xs text-slate">{v.phone}</p></div>,
            v.city,
            v.gst,
            v.products,
            v.orders,
            inr(v.sales),
            `${v.commission}%`,
            `${v.rating}★`,
            v.joined,
            <StatusBadge status={v.status} />,
            <div className="flex flex-wrap items-center gap-1.5">
              <Link to="/admin/vendors/$id" params={{ id: v.id }}>
                <Button variant="outline" size="sm">View</Button>
              </Link>
              <Button
                variant="outline"
                size="sm"
                disabled={v.status === "approved" || v.status === "active"}
                onClick={() => { void setVendorStatus(v.id, "approved").then((ok) => { if (ok) toast.success(`${v.business} approved`); }); }}
              >
                Approve
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={v.status === "pending"}
                onClick={() => { void setVendorStatus(v.id, "pending").then((ok) => { if (ok) toast.success(`${v.business} moved to pending review`); }); }}
              >
                Mark Pending
              </Button>
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button variant="outline" size="sm" disabled={v.status === "suspended"}>Suspend</Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Suspend {v.business}?</AlertDialogTitle>
                    <AlertDialogDescription>This vendor's listings will be hidden until reinstated.</AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Cancel</AlertDialogCancel>
                    <AlertDialogAction onClick={() => { void setVendorStatus(v.id, "suspended").then((ok) => { if (ok) toast.success(`${v.business} suspended`); }); }}>
                      Suspend
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            </div>,
          ])}
        />
        <Pager page={pageSafe} pages={pages} onPage={setPage} total={filtered.length} size={pageSize} onSize={(n) => { setPageSize(n); setPage(1); }} />
      </Panel>
    </PanelLayout>
  );
}
