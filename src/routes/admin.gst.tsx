import { createFileRoute, Link } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, ArrowLeftRight, CalendarClock, CheckCircle2, Download, FileSpreadsheet, IndianRupee, Percent, RefreshCw, Search, Wallet } from "lucide-react";
import { toast } from "sonner";
import { PanelLayout } from "@/components/panel/PanelLayout";
import { Panel, StatCard } from "@/components/panel/widgets";
import { adminNav } from "@/lib/panel-nav";
import { istToday } from "@/lib/preorder";
import { downloadXlsx } from "@/lib/xlsx";
import { cn } from "@/lib/utils";
import {
  docsIn, documentsIssued, dayText, fyLabel, fyStartOf, gstChecks, gstFileName, gstWorkbook, gstr3b, hsnSummary, isB2B, isB2CL, monthName,
  monthSummary, partySummary, paymentStatus, pendingIn, rateSummary, reconcile, signOf, stateText, totalsOf, type GstDoc, type GstFilter, type SiteOrderLite,
} from "@/lib/gst";
import { loadGstDocs, loadGstState, loadSiteOrders, syncGstNow, type GstSyncState } from "@/lib/gst-data";

/*
 * Admin › GST reports (client, 14 Dec 2026, with the CA's "Sales 26 27" GST sheet: "need the 2-way sync all this from
 * zoho and our adminportal ... the best business logic and performance accurately"). Every Zoho Books sales invoice
 * and credit note, with Zoho's own GST split, for any period: the CA's Sales / Sum / Povt sheets, GSTR-1 tables,
 * checks before filing, and the website ↔ Zoho check. Reads the copy kept by the server (no Zoho call to open).
 */
export const Route = createFileRoute("/admin/gst")({
  head: () => ({ meta: [{ title: "GST reports | Shami Admin" }, { name: "robots", content: "noindex" }] }),
  component: AdminGst,
});

const COMPANY = "Shami Business Ventures Private Limited";
type Tab = "sales" | "months" | "parties" | "hsn" | "gstr1" | "checks" | "recon";
const TABS: { key: Tab; label: string }[] = [
  { key: "sales", label: "Sales register" },
  { key: "months", label: "Month-wise" },
  { key: "parties", label: "Party-wise" },
  { key: "hsn", label: "HSN summary" },
  { key: "gstr1", label: "GSTR-1 & 3B" },
  { key: "checks", label: "Checks" },
  { key: "recon", label: "Website ↔ Zoho" },
];
type Span = "this_month" | "last_month" | "q1" | "q2" | "q3" | "q4" | "fy" | "custom";
const inr = (n: number) => `${n < 0 ? "−" : ""}₹${Math.abs(n).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const inputCls = "h-9 rounded-md border border-border bg-card px-2.5 text-sm text-navy outline-none focus:border-gold focus:ring-1 focus:ring-gold";
const btnPrimary = "inline-flex items-center gap-1.5 rounded-md bg-navy px-3.5 py-2 text-sm font-semibold text-white hover:bg-midnight disabled:opacity-50";
const btnGhost = "inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-3 py-2 text-sm font-semibold text-navy hover:border-gold disabled:opacity-50";
const th = "px-2.5 py-2 text-left text-[11px] font-semibold uppercase tracking-wide text-slate whitespace-nowrap";
const td = "px-2.5 py-2 whitespace-nowrap";
const tdR = cn(td, "text-right tabular-nums");
const PAGE = 100;

function rangeOf(span: Span, fy: number, today: string, custom: { from: string; to: string }) {
  const pad = (n: number) => String(n).padStart(2, "0");
  const end = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  const y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7));
  switch (span) {
    case "this_month": return { from: `${y}-${pad(m)}-01`, to: end(y, m) };
    case "last_month": { const yy = m === 1 ? y - 1 : y, mm = m === 1 ? 12 : m - 1; return { from: `${yy}-${pad(mm)}-01`, to: end(yy, mm) }; }
    case "q1": return { from: `${fy}-04-01`, to: `${fy}-06-30` };
    case "q2": return { from: `${fy}-07-01`, to: `${fy}-09-30` };
    case "q3": return { from: `${fy}-10-01`, to: `${fy}-12-31` };
    case "q4": return { from: `${fy + 1}-01-01`, to: `${fy + 1}-03-31` };
    case "fy": return { from: `${fy}-04-01`, to: `${fy + 1}-03-31` };
    case "custom": return custom;
  }
}

function AdminGst() {
  const today = istToday();
  const [fy, setFy] = useState(fyStartOf(today));
  const [span, setSpan] = useState<Span>("this_month");
  const [custom, setCustom] = useState({ from: `${today.slice(0, 7)}-01`, to: today });
  const [location, setLocation] = useState("");
  const [b2b, setB2b] = useState<"" | "b2b" | "b2c">("");
  const [search, setSearch] = useState("");
  const [tab, setTab] = useState<Tab>("sales");
  const [docs, setDocs] = useState<GstDoc[] | null>(null);
  const [orders, setOrders] = useState<SiteOrderLite[]>([]);
  const [state, setState] = useState<GstSyncState | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const range = rangeOf(span, fy, today, custom);
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(range.from) && /^\d{4}-\d{2}-\d{2}$/.test(range.to) && range.from <= range.to;
  const periodText = span === "fy" ? `FY ${fyLabel(fy)} (01/04/${fy} – 31/03/${fy + 1})` : `${dayText(range.from)} – ${dayText(range.to)}`;

  const load = useCallback(async () => {
    if (!valid) return;
    try {
      const [d, o, s] = await Promise.all([loadGstDocs(range.from, range.to), loadSiteOrders(range.from, range.to), loadGstState()]);
      setDocs(d); setOrders(o); setState(s); setFailed(null);
    } catch (cause) {
      setFailed(cause instanceof Error ? cause.message : "could not read");
      setDocs([]);
    }
  }, [range.from, range.to, valid]);
  useEffect(() => { setDocs(null); void load(); }, [load]);
  // Hyper-active (client, 14 Dec 2026): opening the page first fetches what changed in Zoho since the last look
  // (about 2 Zoho calls), then shows it; the 15-minute job and Zoho's invoice webhooks keep it current in between.
  const [opened, setOpened] = useState(false);
  useEffect(() => {
    if (opened) return;
    setOpened(true);
    void syncGstNow(false).then((r) => { if (!r.skipped && ((r.changed ?? 0) > 0 || (r.read ?? 0) > 0)) void load(); }).catch(() => undefined);
  }, [opened, load]);

  const sync = async (full: boolean) => {
    setSyncing(true);
    try {
      const r = await syncGstNow(full);
      if (r.skipped) toast.message(r.skipped);
      else if (r.errors?.length) toast.error(`Zoho: ${r.errors[0]}`);
      else toast.success(`Synced with Zoho: ${r.changed ?? 0} new or changed, ${r.read ?? 0} read in full${r.pending ? `, ${r.pending} still to read (press again)` : ""}${r.gone ? `, ${r.gone} deleted in Zoho` : ""}`);
      await load();
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "Zoho could not be reached");
    } finally {
      setSyncing(false);
    }
  };

  const filter: GstFilter = { from: range.from, to: range.to, ...(location ? { location } : {}), ...(b2b ? { b2b } : {}), ...(search ? { search } : {}) };
  const all = docs ?? [];
  const shown = useMemo(() => docsIn(all, filter), [all, filter.from, filter.to, location, b2b, search]); // eslint-disable-line react-hooks/exhaustive-deps
  const pending = useMemo(() => pendingIn(all, filter), [all, filter.from, filter.to]); // eslint-disable-line react-hooks/exhaustive-deps
  const totals = totalsOf(shown);
  const locations = [...new Set(all.map((d) => d.location).filter(Boolean))].sort();
  const checks = useMemo(() => gstChecks(all, filter), [all, filter.from, filter.to]); // eslint-disable-line react-hooks/exhaustive-deps
  const recon = useMemo(() => reconcile(orders, all, range.from, range.to), [orders, all, range.from, range.to]);
  const errors = checks.filter((c) => c.level === "error").length;
  const fys = Array.from({ length: 4 }, (_, i) => fyStartOf(today) - i);

  const download = () => {
    if (!shown.length) { toast.error("No invoices in this period"); return; }
    const slug = span === "fy" ? `FY-${fyLabel(fy)}` : `${range.from}-to-${range.to}`;
    downloadXlsx(gstFileName(slug), gstWorkbook(all, filter, COMPANY, periodText, today));
    toast.success(pending.length ? `Downloaded, but ${pending.length} invoices are not read yet: sync first for full GST` : "GST report downloaded");
  };

  return (
    <PanelLayout items={adminNav} tone="admin" title="GST reports" subtitle="Every Zoho Books sales invoice and credit note with its GST, in the CA's format, kept in step with Zoho">
      {failed && <p role="alert" className="mb-4 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">{`GST copy could not be read (${failed}).`}</p>}

      {/* Sync */}
      <div className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-border bg-card px-3 py-2.5 shadow-card" data-gst-sync="">
        <RefreshCw className={cn("h-4 w-4 text-gold", syncing && "animate-spin")} />
        <p className="min-w-0 flex-1 text-xs text-slate">
          {state?.lastRunAt
            ? `Copied from Zoho Books · last sync ${new Date(state.lastRunAt).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })} (${state.lastRunBy}) · fetched again each time this page opens, every 15 minutes, and when an invoice changes in Zoho`
            : "Not copied from Zoho yet: press Sync with Zoho (the first copy reads a few hundred invoices, about 2 minutes per press)."}
          {state?.lastError ? <span className="block text-danger">{`Last problem: ${state.lastError}`}</span> : null}
        </p>
        <button type="button" className={btnPrimary} onClick={() => void sync(false)} disabled={syncing} data-gst-sync-now="">
          <RefreshCw className="h-4 w-4" />{syncing ? "Syncing…" : "Sync with Zoho"}
        </button>
        <button type="button" className={btnGhost} onClick={() => void sync(true)} disabled={syncing} title="Also finds invoices deleted in Zoho">Full check</button>
      </div>

      {/* Period and filters */}
      <div className="mb-4 flex flex-wrap items-end gap-2 rounded-lg border border-border bg-card px-3 py-2.5 shadow-card" data-gst-period="">
        <CalendarClock className="mb-2 h-4 w-4 text-gold" />
        <label className="grid gap-1 text-[11px] font-semibold text-slate">Financial year
          <select className={inputCls} value={fy} onChange={(e) => setFy(Number(e.target.value))} aria-label="Financial year">
            {fys.map((y) => <option key={y} value={y}>{`FY ${fyLabel(y)}`}</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-[11px] font-semibold text-slate">Period
          <select className={inputCls} value={span} onChange={(e) => setSpan(e.target.value as Span)} aria-label="Period">
            <option value="this_month">This month</option>
            <option value="last_month">Last month</option>
            <option value="q1">Q1 (Apr–Jun)</option>
            <option value="q2">Q2 (Jul–Sep)</option>
            <option value="q3">Q3 (Oct–Dec)</option>
            <option value="q4">Q4 (Jan–Mar)</option>
            <option value="fy">Whole financial year</option>
            <option value="custom">Choose dates</option>
          </select>
        </label>
        {span === "custom" && (
          <>
            <label className="grid gap-1 text-[11px] font-semibold text-slate">From<input type="date" className={inputCls} value={custom.from} max={custom.to} onChange={(e) => setCustom({ ...custom, from: e.target.value })} aria-label="From date" /></label>
            <label className="grid gap-1 text-[11px] font-semibold text-slate">To<input type="date" className={inputCls} value={custom.to} min={custom.from} onChange={(e) => setCustom({ ...custom, to: e.target.value })} aria-label="To date" /></label>
          </>
        )}
        <label className="grid gap-1 text-[11px] font-semibold text-slate">Location
          <select className={inputCls} value={location} onChange={(e) => setLocation(e.target.value)} aria-label="Location">
            <option value="">All locations</option>
            {locations.map((l) => <option key={l} value={l}>{l}</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-[11px] font-semibold text-slate">Buyers
          <select className={inputCls} value={b2b} onChange={(e) => setB2b(e.target.value as typeof b2b)} aria-label="Buyers">
            <option value="">B2B and B2C</option>
            <option value="b2b">B2B (with GSTIN)</option>
            <option value="b2c">B2C (no GSTIN)</option>
          </select>
        </label>
        <label className="relative grid min-w-[180px] flex-1 gap-1 text-[11px] font-semibold text-slate">Search
          <Search className="pointer-events-none absolute bottom-2.5 left-2.5 h-4 w-4 text-slate" />
          <input className={cn(inputCls, "pl-8")} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Party, invoice, GSTIN, order" aria-label="Search invoices" />
        </label>
        <button type="button" className={btnPrimary} onClick={download} disabled={!docs} data-gst-download=""><Download className="h-4 w-4" />Download Excel (CA format)</button>
      </div>
      {!valid && <p role="alert" className="mb-3 text-sm font-semibold text-danger">Choose a start date on or before the end date.</p>}
      {pending.length > 0 && (
        <p role="status" className="mb-3 flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900" data-gst-pending="">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          {`${pending.length} invoice${pending.length === 1 ? " is" : "s are"} not read from Zoho yet, so ${pending.length === 1 ? "its" : "their"} GST is not in the totals below. Press Sync with Zoho.`}
        </p>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" data-gst-totals="">
        <StatCard compact label="Sales (with GST)" value={inr(totals.total)} description={`${shown.filter((d) => d.kind === "invoice").length} invoices · ${shown.filter((d) => d.kind === "credit_note").length} credit notes`} icon={IndianRupee} onClick={() => setTab("sales")} />
        <StatCard compact label="Gross (taxable)" value={inr(totals.taxable)} description={periodText} icon={FileSpreadsheet} onClick={() => setTab("months")} />
        <StatCard compact label="GST" value={inr(totals.gst)} description={`IGST ${inr(totals.igst)} · CGST ${inr(totals.cgst)} · SGST ${inr(totals.sgst)}`} icon={Percent} onClick={() => setTab("gstr1")} />
        <StatCard compact highlight={totals.balance > 0} label="Still to receive" value={inr(totals.balance)} description={`${inr(totals.received)} received`} icon={Wallet} onClick={() => setTab("parties")} />
      </div>

      <div className="mt-5 flex gap-1 overflow-x-auto border-b border-border" role="tablist">
        {TABS.map((t) => (
          <button key={t.key} role="tab" aria-selected={tab === t.key} type="button" onClick={() => setTab(t.key)} data-gst-tab={t.key}
            className={cn("shrink-0 border-b-2 px-3.5 py-2 text-sm font-semibold", tab === t.key ? "border-gold text-navy" : "border-transparent text-slate hover:text-navy")}>
            {t.label}
            {t.key === "checks" && errors > 0 && <span className="ml-1.5 rounded-full bg-danger px-1.5 text-[10px] text-white">{errors}</span>}
            {t.key === "recon" && recon.length > 0 && <span className="ml-1.5 rounded-full bg-amber-500 px-1.5 text-[10px] text-white">{recon.length}</span>}
          </button>
        ))}
      </div>

      <div className="mt-4">
        {docs === null ? <p className="text-sm text-slate">Loading GST copy…</p>
          : tab === "sales" ? <SalesTab docs={shown} today={today} />
          : tab === "months" ? <MonthsTab docs={shown} from={range.from} to={range.to} />
          : tab === "parties" ? <PartiesTab docs={shown} />
          : tab === "hsn" ? <HsnTab docs={shown} />
          : tab === "gstr1" ? <Gstr1Tab docs={shown} all={all} from={range.from} to={range.to} />
          : tab === "checks" ? <ChecksTab checks={checks} />
          : <ReconTab rows={recon} orders={orders.length} />}
      </div>
    </PanelLayout>
  );
}

function SalesTab({ docs, today }: { docs: GstDoc[]; today: string }) {
  const [page, setPage] = useState(0);
  useEffect(() => setPage(0), [docs.length]);
  const pages = Math.max(1, Math.ceil(docs.length / PAGE));
  const rows = docs.slice(page * PAGE, page * PAGE + PAGE);
  if (!docs.length) return <Panel title="Sales register"><p className="text-sm text-slate">No invoices in this period.</p></Panel>;
  return (
    <Panel title={`Sales register (${docs.length})`}>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[1100px] text-sm" data-gst-sales="">
          <thead><tr>
            {["Date", "Invoice No.", "Party Name", "GSTIN", "State code", "Location", "Gross", "IGST", "CGST", "SGST", "Total", "Balance", "Status"].map((h, i) =>
              <th key={h} className={cn(th, i >= 6 && i <= 11 && "text-right")}>{h}</th>)}
          </tr></thead>
          <tbody>
            {rows.map((d) => {
              const s = signOf(d);
              const status = paymentStatus(d, today);
              return (
                <tr key={d.id} className={cn("border-t border-border", !d.hasDetail && "bg-amber-50/60")}>
                  <td className={td}>{dayText(d.date)}</td>
                  <td className={cn(td, "font-semibold text-navy")}>{d.number}{d.kind === "credit_note" && <span className="ml-1 rounded bg-rose-100 px-1 text-[10px] text-rose-800">Return</span>}{d.salesOrder && <span className="block text-[11px] font-normal text-slate">{d.salesOrder}</span>}</td>
                  <td className={cn(td, "max-w-[240px] truncate")} title={d.customerName}>{d.customerName}</td>
                  <td className={td}>{d.gstin || <span className="text-slate">B2C</span>}</td>
                  <td className={td}>{stateText(d.placeOfSupply, d.gstin)}</td>
                  <td className={cn(td, "max-w-[160px] truncate")}>{d.location}</td>
                  <td className={tdR}>{d.hasDetail ? inr(s * d.taxable) : "…"}</td>
                  <td className={tdR}>{d.hasDetail ? inr(s * d.igst) : "…"}</td>
                  <td className={tdR}>{d.hasDetail ? inr(s * d.cgst) : "…"}</td>
                  <td className={tdR}>{d.hasDetail ? inr(s * d.sgst) : "…"}</td>
                  <td className={cn(tdR, "font-semibold text-navy")}>{inr(s * d.total)}</td>
                  <td className={tdR}>{d.kind === "invoice" ? inr(d.balance) : ""}</td>
                  <td className={cn(td, status === "Overdue" ? "font-semibold text-danger" : status === "Paid" ? "text-emerald-700" : "text-slate")}>{status}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {pages > 1 && (
        <div className="mt-3 flex items-center justify-end gap-2 text-sm">
          <button type="button" className={btnGhost} disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</button>
          <span className="text-slate">{`Page ${page + 1} of ${pages}`}</span>
          <button type="button" className={btnGhost} disabled={page >= pages - 1} onClick={() => setPage(page + 1)}>Next</button>
        </div>
      )}
    </Panel>
  );
}

function TotalsTable({ head, rows, foot, hook }: { head: string[]; rows: (string | number)[][]; foot: (string | number)[]; hook: string }) {
  const cell = (v: string | number, i: number) => typeof v === "number" ? <td key={i} className={tdR}>{Number.isInteger(v) && i > 0 && head[i]?.match(/Invoices|Docs|notes|Total number|Cancelled|Net/) ? v : inr(v)}</td> : <td key={i} className={td}>{v}</td>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[720px] text-sm" {...{ [hook]: "" }}>
        <thead><tr>{head.map((h, i) => <th key={h} className={cn(th, i > 0 && "text-right")}>{h}</th>)}</tr></thead>
        <tbody>{rows.map((r, i) => <tr key={i} className="border-t border-border">{r.map(cell)}</tr>)}</tbody>
        <tfoot><tr className="border-t-2 border-border font-bold text-navy">{foot.map(cell)}</tr></tfoot>
      </table>
    </div>
  );
}

function MonthsTab({ docs, from, to }: { docs: GstDoc[]; from: string; to: string }) {
  const months = monthSummary(docs, from, to);
  const t = totalsOf(docs);
  return (
    <Panel title="Month-wise (the CA's GST 1 sum)">
      <TotalsTable hook="data-gst-months" head={["Month", "Gross", "IGST", "CGST", "SGST", "Cess", "Total", "Invoices"]}
        rows={months.map((m) => [monthName(`${m.month}-01`), m.taxable, m.igst, m.cgst, m.sgst, m.cess, m.total, m.invoices])}
        foot={["Total", t.taxable, t.igst, t.cgst, t.sgst, t.cess, t.total, months.reduce((a, m) => a + m.invoices, 0)]} />
    </Panel>
  );
}

function PartiesTab({ docs }: { docs: GstDoc[] }) {
  const parties = partySummary(docs);
  const t = totalsOf(docs);
  return (
    <Panel title={`Party-wise (${parties.length})`}>
      <TotalsTable hook="data-gst-parties" head={["Party", "GSTIN", "Invoices", "Gross", "GST", "Total", "Received", "Balance"]}
        rows={parties.map((p) => [p.name, p.gstin || "B2C", p.count, p.taxable, p.gst, p.total, p.received, p.balance])}
        foot={["Total", "", t.count, t.taxable, t.gst, t.total, t.received, t.balance]} />
    </Panel>
  );
}

function HsnTab({ docs }: { docs: GstDoc[] }) {
  const rows = hsnSummary(docs);
  const sum = (k: "taxable" | "igst" | "cgst" | "sgst" | "value") => rows.reduce((a, r) => a + r[k], 0);
  return (
    <Panel title="HSN summary (GSTR-1 table 12, B2B and B2C apart)">
      <TotalsTable hook="data-gst-hsn" head={["Supply", "HSN", "Description", "UQC", "Quantity", "Rate %", "Taxable", "IGST", "CGST", "SGST", "Value"]}
        rows={rows.map((r) => [r.supply, r.hsn || "—", r.description, r.uqc, String(r.qty), `${r.rate}%`, r.taxable, r.igst, r.cgst, r.sgst, r.value])}
        foot={["Total", "", "", "", "", "", sum("taxable"), sum("igst"), sum("cgst"), sum("sgst"), sum("value")]} />
    </Panel>
  );
}

function Gstr1Tab({ docs, all, from, to }: { docs: GstDoc[]; all: GstDoc[]; from: string; to: string }) {
  const b2b = totalsOf(docs.filter((d) => d.kind === "invoice" && isB2B(d)));
  const b2cl = totalsOf(docs.filter(isB2CL));
  const b2cs = totalsOf(docs.filter((d) => d.kind === "invoice" && !isB2B(d) && !isB2CL(d)));
  const notes = totalsOf(docs.filter((d) => d.kind === "credit_note").map((d) => ({ ...d, kind: "invoice" as const })));
  const r3b = gstr3b(docs);
  const series = documentsIssued(all, from, to);
  const rates = rateSummary(docs);
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Panel title="GSTR-1 tables">
        <TotalsTable hook="data-gst-gstr1" head={["Table", "Docs", "Taxable", "IGST", "CGST", "SGST", "Total"]}
          rows={[["4A B2B", b2b.count, b2b.taxable, b2b.igst, b2b.cgst, b2b.sgst, b2b.total], ["5 B2C large", b2cl.count, b2cl.taxable, b2cl.igst, b2cl.cgst, b2cl.sgst, b2cl.total],
            ["7 B2C small", b2cs.count, b2cs.taxable, b2cs.igst, b2cs.cgst, b2cs.sgst, b2cs.total], ["9B Credit notes", notes.count, -notes.taxable, -notes.igst, -notes.cgst, -notes.sgst, -notes.total]]}
          foot={["Net", docs.length, b2b.taxable + b2cl.taxable + b2cs.taxable - notes.taxable, b2b.igst + b2cl.igst + b2cs.igst - notes.igst, b2b.cgst + b2cl.cgst + b2cs.cgst - notes.cgst, b2b.sgst + b2cl.sgst + b2cs.sgst - notes.sgst, b2b.total + b2cl.total + b2cs.total - notes.total]} />
      </Panel>
      <Panel title="GSTR-3B 3.1">
        <TotalsTable hook="data-gst-3b" head={["", "Taxable", "IGST", "CGST", "SGST", "Cess"]}
          rows={[["(a) Outward taxable", r3b.taxable, r3b.igst, r3b.cgst, r3b.sgst, r3b.cess], ["(c) Nil rated / exempt", r3b.nilExempt, 0, 0, 0, 0]]}
          foot={["Tax payable", r3b.taxable, r3b.igst, r3b.cgst, r3b.sgst, r3b.cess]} />
        <p className="mt-2 text-xs text-slate">{`By rate: ${rates.map((r) => `${r.rate}% on ${inr(r.taxable)}`).join(" · ") || "none"}`}</p>
      </Panel>
      <Panel title="Documents issued (table 13)" className="lg:col-span-2">
        <TotalsTable hook="data-gst-docs" head={["Nature", "Series", "From", "To", "Total number", "Cancelled", "Net issued"]}
          rows={series.map((s) => [s.nature, s.series, s.from, s.to, s.total, s.cancelled, s.net])}
          foot={["Total", "", "", "", series.reduce((a, s) => a + s.total, 0), series.reduce((a, s) => a + s.cancelled, 0), series.reduce((a, s) => a + s.net, 0)]} />
      </Panel>
    </div>
  );
}

function ChecksTab({ checks }: { checks: ReturnType<typeof gstChecks> }) {
  return (
    <Panel title="Checks before filing">
      {checks.length === 0 ? (
        <p className="flex items-center gap-2 text-sm font-semibold text-emerald-700" data-gst-checks=""><CheckCircle2 className="h-4 w-4" />No problems found: ready for the CA.</p>
      ) : (
        <ul className="grid gap-2" data-gst-checks="">
          {checks.map((c) => (
            <li key={c.text} className={cn("rounded-md border px-3 py-2 text-sm", c.level === "error" ? "border-rose-200 bg-rose-50 text-rose-900" : "border-amber-200 bg-amber-50 text-amber-900")}>
              <p className="font-semibold">{`${c.level === "error" ? "Fix" : "Look"}: ${c.text} (${c.docs.length})`}</p>
              <p className="mt-0.5 text-xs">{c.docs.slice(0, 20).join(", ")}{c.docs.length > 20 ? ` … +${c.docs.length - 20}` : ""}</p>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-3 text-xs text-slate">Fix these in Zoho Books (the record), then press Sync with Zoho: the copy and this list follow.</p>
    </Panel>
  );
}

function ReconTab({ rows, orders }: { rows: ReturnType<typeof reconcile>; orders: number }) {
  return (
    <Panel title="Website ↔ Zoho">
      <p className="mb-3 flex items-start gap-2 text-xs text-slate"><ArrowLeftRight className="mt-0.5 h-4 w-4 shrink-0 text-gold" />
        {`${orders} website orders in this period checked both ways: each dispatched or delivered order has its Zoho invoice, of the same amount and not void; and each Zoho invoice made from a website sales order is linked back. Sales billed only in Zoho (Head Office, counters) are not problems.`}</p>
      {rows.length === 0 ? <p className="flex items-center gap-2 text-sm font-semibold text-emerald-700" data-gst-recon=""><CheckCircle2 className="h-4 w-4" />Website and Zoho agree.</p> : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-sm" data-gst-recon="">
            <thead><tr>{["Date", "Website order", "Zoho invoice", "Website ₹", "Zoho ₹", "What is wrong"].map((h, i) => <th key={h} className={cn(th, (i === 3 || i === 4) && "text-right")}>{h}</th>)}</tr></thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i} className="border-t border-border">
                  <td className={td}>{dayText(r.date)}</td>
                  <td className={td}>{r.orderNo ? <Link to="/admin/orders" search={{ q: r.orderNo } as never} className="font-semibold text-navy underline">{r.orderNo}</Link> : "—"}</td>
                  <td className={td}>{r.invoice || "—"}</td>
                  <td className={tdR}>{r.site ? inr(r.site) : ""}</td>
                  <td className={tdR}>{r.zoho ? inr(r.zoho) : ""}</td>
                  <td className={cn(td, "whitespace-normal text-danger")}>{r.text}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

