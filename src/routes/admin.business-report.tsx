import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, Building2, FileSpreadsheet, IndianRupee, Landmark, ReceiptText, RefreshCw, Wallet } from "lucide-react";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { PanelLayout } from "@/components/panel/PanelLayout";
import { DataTable, Panel, StatCard, scrollToSection } from "@/components/panel/widgets";
import { ReportFilterBar, useReportPeriod } from "@/components/panel/ReportFilterBar";
import { adminNav } from "@/lib/panel-nav";
import { compactInr, inr } from "@/lib/data";
import { STATIC_DATA_MODE } from "@/lib/demo-mode";
import { downloadXlsx } from "@/lib/xlsx";
import { bucketSeries, istTodayKey } from "@/lib/report-range";
import { buildBusinessReport, isOverdue, type BusinessReportFilter, type ZohoInvoiceRow, type ZohoPaymentRow } from "@/lib/zoho-business-report";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/admin/business-report")({
  head: () => ({ meta: [{ title: "Business Report (Zoho Books) | Grain Bazar Admin" }, { name: "robots", content: "noindex" }] }),
  component: BusinessReportPage,
});

type Read = { from: string; to: string; invoices: ZohoInvoiceRow[]; payments: ZohoPaymentRow[] | null; paymentsProblem: string | null; fetchedAt: string; truncated: boolean };

const dayLabel = (date: string) => (date ? new Date(`${date}T06:30:00Z`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }) : "—");

/**
 * Business Report (2 Dec 2026): the whole company from Zoho Books, every location (Head Office, Challakere, Hubli),
 * for any period: invoiced, collected, outstanding and overdue, money received, per location, customer and day, with
 * the unpaid invoices. The website's own reports see website and godown orders only.
 */
function BusinessReportPage() {
  const periodState = useReportPeriod("This Month");
  const range = periodState.range;
  const [read, setRead] = useState<Read | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [location, setLocation] = useState("all");
  const [status, setStatus] = useState<NonNullable<BusinessReportFilter["status"]>>("all");
  const [customer, setCustomer] = useState("");
  const today = istTodayKey();

  const load = useCallback(async (fresh = false) => {
    if (!range.valid || STATIC_DATA_MODE) return;
    setLoading(true);
    try {
      const { zohoBusinessReport } = await import("@/lib/zoho-commerce.functions");
      setRead(await zohoBusinessReport({ data: { from: range.fromDay, to: range.toDay, ...(fresh ? { fresh: true } : {}) } }));
      setError("");
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "Zoho Books could not be read";
      setError(message);
      toast.error("Could not read Zoho Books", { description: message });
    } finally {
      setLoading(false);
    }
  }, [range.valid, range.fromDay, range.toDay]);
  useEffect(() => { void load(); }, [load]);

  const report = useMemo(() => (read ? buildBusinessReport({ invoices: read.invoices, payments: read.payments, today, filter: { location, status, customer } }) : null),
    [read, today, location, status, customer]);
  const series = useMemo(() => (report && range.valid
    ? bucketSeries(range, report.invoices, (invoice) => `${invoice.date}T06:30:00Z`, (invoice) => ({ invoiced: invoice.total }), ["invoiced"] as const)
    : []), [report, range]);

  const downloadExcel = () => {
    if (!report || !read) return;
    const head = (title: string) => [[title], [`Period: ${range.label}`, null, null, `Read from Zoho Books ${new Date(read.fetchedAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })} IST`],
      [`Location: ${location === "all" ? "All locations" : location} · Status: ${status} · Amounts in ₹ with GST; void and draft invoices left out`], []];
    const money = (t: { invoices: number; invoiced: number; collected: number; outstanding: number; overdue: number }) => [t.invoices, t.invoiced, t.collected, t.outstanding, t.overdue];
    const cols = ["Invoices", "Invoiced (₹)", "Collected (₹)", "Outstanding (₹)", "Overdue (₹)"];
    const summaryHead = head("Business report · Zoho Books");
    downloadXlsx(`business-report-${range.fromDay}-to-${range.toDay}.xlsx`, [
      { name: "Summary", rows: [...summaryHead, ["Location", ...cols], ...report.locations.map((l) => [l.name, ...money(l)]), ["Total", ...money(report.all)], [],
        ["Money received in the period (₹)", report.received ?? "not available"], ...report.receivedByMode.map((m) => [`  ${m.mode}`, m.amount])],
        boldRows: [0, summaryHead.length, summaryHead.length + report.locations.length + 1], widths: [30, 10, 16, 16, 16, 14] },
      { name: "Customers", rows: [["Customer", ...cols], ...report.customers.map((c) => [c.name, ...money(c)])], boldRows: [0], widths: [40, 10, 16, 16, 16, 14] },
      { name: "Days", rows: [["Date", ...cols], ...report.days.map((d) => [d.date, ...money(d)])], boldRows: [0], widths: [12, 10, 16, 16, 16, 14] },
      { name: "Invoices", rows: [["Date", "Invoice", "Location", "Customer", "Reference", "Status", "Due date", "Total (₹)", "Balance (₹)", "Overdue"],
        ...report.invoices.map((i) => [i.date, i.invoice_number, i.location_name, i.customer_name, i.reference_number, i.status, i.due_date, i.total, i.balance, isOverdue(i, today) ? "Yes" : ""])],
        boldRows: [0], widths: [11, 20, 24, 36, 22, 12, 11, 14, 14, 8] },
      { name: "Unpaid", rows: [["Due date", "Invoice", "Location", "Customer", "Total (₹)", "Balance due (₹)", "Overdue"],
        ...report.unpaid.map((i) => [i.due_date, i.invoice_number, i.location_name, i.customer_name, i.total, i.balance, isOverdue(i, today) ? "Yes" : ""])],
        boldRows: [0], widths: [11, 20, 24, 36, 14, 16, 8] },
    ]);
    toast.success("Business report downloaded", { description: range.label });
  };

  const all = report?.all;
  return (
    <PanelLayout items={adminNav} tone="admin" title="Business Report" subtitle="Whole company from Zoho Books: Head Office and every godown">
      <ReportFilterBar state={periodState} showGodown={false}
        summary={all ? `${all.invoices} invoices · ${inr(all.invoiced)} invoiced · ${inr(all.outstanding)} outstanding` : undefined} />
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <label className="grid gap-1 text-xs font-semibold text-slate">Location
          <select value={location} onChange={(e) => setLocation(e.target.value)} className="h-9 rounded-md border border-input bg-white px-2 text-sm text-charcoal">
            <option value="all">All locations</option>
            {(report?.allLocations ?? []).map((name) => <option key={name} value={name}>{name}</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-xs font-semibold text-slate">Status
          <select value={status} onChange={(e) => setStatus(e.target.value as typeof status)} className="h-9 rounded-md border border-input bg-white px-2 text-sm text-charcoal">
            <option value="all">All invoices</option>
            <option value="paid">Paid in full</option>
            <option value="unpaid">With balance due</option>
            <option value="overdue">Overdue</option>
          </select>
        </label>
        <label className="grid gap-1 text-xs font-semibold text-slate">Customer or invoice
          <Input value={customer} onChange={(e) => setCustomer(e.target.value)} placeholder="Search" className="h-9 w-56" />
        </label>
        <div className="ml-auto flex flex-wrap gap-1.5">
          <Button size="sm" variant="outline" disabled={loading || !range.valid} onClick={() => void load(true)}><RefreshCw className={cn("mr-1.5 h-3.5 w-3.5", loading && "animate-spin")} />Refresh from Zoho</Button>
          <Button size="sm" className="bg-navy text-white hover:bg-navy/90" disabled={!report} onClick={downloadExcel}><FileSpreadsheet className="mr-1.5 h-3.5 w-3.5" />Download Excel</Button>
        </div>
      </div>

      {STATIC_DATA_MODE && <p className="mb-4 rounded-md bg-ivory px-3 py-2 text-sm text-slate">Preview mode: this report reads Zoho Books on the live site only.</p>}
      {error && <p className="mb-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm font-semibold text-red-800" role="alert">Zoho Books could not be read: {error}</p>}
      {read?.truncated && <p className="mb-4 text-xs font-semibold text-red-700">More than 5,000 invoices in this period: choose a shorter period for every invoice.</p>}
      {read && <p className="mb-4 text-xs text-slate">Read from Zoho Books at {new Date(read.fetchedAt).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata" })} IST · amounts with GST · {report?.voidOrDraft ?? 0} void or draft invoices left out · Refresh to read again</p>}

      {all && (
        <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
          <StatCard onClick={() => scrollToSection("business-locations")} label="Invoiced" value={inr(all.invoiced)} icon={ReceiptText} highlight description={`${all.invoices} invoices · ${report!.locations.length} location${report!.locations.length === 1 ? "" : "s"}`} />
          <StatCard onClick={() => scrollToSection("business-invoices")} label="Collected" value={inr(all.collected)} icon={IndianRupee} description="Paid against these invoices" />
          <StatCard onClick={() => { setStatus("unpaid"); scrollToSection("business-unpaid"); }} label="Outstanding" value={inr(all.outstanding)} icon={Wallet} description={`${report!.unpaid.length} invoices with balance due`} />
          <StatCard onClick={() => { setStatus("overdue"); scrollToSection("business-unpaid"); }} label="Overdue" value={inr(all.overdue)} icon={AlertTriangle} highlight={all.overdue > 0} description="Past the due date, still unpaid" />
          <StatCard onClick={() => scrollToSection("business-locations")} label="Money Received" value={report!.received === null ? "—" : inr(report!.received)} icon={Landmark}
            description={report!.received === null ? `Payments not readable: ${read?.paymentsProblem ?? ""}` : report!.receivedByMode.length ? report!.receivedByMode.map((m) => `${m.mode} ${inr(m.amount)}`).join(" · ") : "Customer payments dated in the period"} />
        </div>
      )}

      <div className="mb-6 grid gap-6 xl:grid-cols-[1.4fr_1fr]">
        <Panel title={`Invoiced per ${series.length > 31 ? "period" : "day"} — ${range.label}`}>
          <div className="h-[280px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={series}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E6E3DC" />
                <XAxis dataKey="label" stroke="#857A6B" fontSize={12} />
                <YAxis stroke="#857A6B" fontSize={12} width={60} tickFormatter={(v: number) => compactInr(v)} />
                <Tooltip formatter={(v: number) => inr(v)} />
                <Area type="monotone" dataKey="invoiced" name="Invoiced" stroke="#1F4D3A" strokeWidth={2} fill="#C99A2E" fillOpacity={0.2} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </Panel>
        <Panel id="business-locations" title="By location">
          <DataTable
            columns={["Location", "Invoices", "Invoiced", "Collected", "Outstanding", "Overdue"]}
            rows={[...(report?.locations ?? []).map((l) => [
              <button type="button" className="text-left font-semibold text-navy hover:underline" onClick={() => setLocation(l.name)}><Building2 className="mr-1 inline h-3.5 w-3.5 text-gold" />{l.name}</button>,
              String(l.invoices), inr(l.invoiced), inr(l.collected), inr(l.outstanding), inr(l.overdue),
            ]), ...(all ? [[<span className="font-bold text-navy">Total</span>, <b>{all.invoices}</b>, <b>{inr(all.invoiced)}</b>, <b>{inr(all.collected)}</b>, <b>{inr(all.outstanding)}</b>, <b>{inr(all.overdue)}</b>]] : [])]}
          />
        </Panel>
      </div>

      <div className="mb-6 grid gap-6 xl:grid-cols-2">
        <Panel title="Top customers">
          <div className="max-h-[26rem] overflow-auto">
            <DataTable columns={["Customer", "Invoices", "Invoiced", "Outstanding"]}
              rows={(report?.customers ?? []).slice(0, 50).map((c) => [<span className="font-semibold text-navy">{c.name}</span>, String(c.invoices), inr(c.invoiced), inr(c.outstanding)])} />
          </div>
        </Panel>
        <Panel id="business-unpaid" title={`Unpaid invoices${report ? ` (${report.unpaid.length})` : ""}`}>
          <div className="max-h-[26rem] overflow-auto">
            <DataTable columns={["Due", "Invoice", "Customer", "Location", "Balance"]}
              rowClassNames={(report?.unpaid ?? []).map((i) => (isOverdue(i, today) ? "bg-red-50" : ""))}
              rows={(report?.unpaid ?? []).map((i) => [dayLabel(i.due_date), i.invoice_number, i.customer_name, i.location_name,
                <span className={cn("font-semibold", isOverdue(i, today) ? "text-red-700" : "text-navy")}>{inr(i.balance)}</span>])} />
          </div>
        </Panel>
      </div>

      <Panel id="business-invoices" title={`Invoices${report ? ` (${report.invoices.length})` : ""}`}>
        <div className="max-h-[32rem] overflow-auto">
          <DataTable columns={["Date", "Invoice", "Location", "Customer", "Status", "Total", "Balance"]}
            rows={(report?.invoices ?? []).map((i) => [dayLabel(i.date), i.invoice_number, i.location_name, i.customer_name, i.status, inr(i.total), inr(i.balance)])} />
        </div>
      </Panel>
    </PanelLayout>
  );
}
