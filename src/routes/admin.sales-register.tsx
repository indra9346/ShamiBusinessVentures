import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useZohoLive } from "@/hooks/use-zoho-live";
import { Download, IndianRupee, Percent, ReceiptText, Search, Wallet } from "lucide-react";
import { toast } from "sonner";
import { PanelLayout } from "@/components/panel/PanelLayout";
import { Panel, StatCard, scrollToSection } from "@/components/panel/widgets";
import {
  PeriodPicker, ShowBySwitch, SyncBar, TotalsTable, btnGhost, dmy, inputCls, inr, syncedText, td, tdR, th, thR, totalsCsv, usePeriodPick, type ShowBy,
} from "@/components/reports/RegisterParts";
import { adminNav } from "@/lib/panel-nav";
import { downloadCSV } from "@/lib/export-utils";
import { loadGstState, syncGstNow, type GstSyncState } from "@/lib/gst-data";
import type { GstDoc } from "@/lib/gst";
import { groupTotals } from "@/lib/period-buckets";
import type { PaymentReceived, ZohoContactLite } from "@/lib/purchase-orders";
import { loadContacts, loadPaymentsReceived, loadSalesDocs } from "@/lib/registers-data";
import { SALES_HEADERS, salesCells, salesRows, salesTotals, type SalesFilter } from "@/lib/registers";
import { cn } from "@/lib/utils";

/*
 * Admin › Reports › Sales register (client, 14 Dec 2026, from the office's sheet: "Date, Customer Name, Mob No, Inv No,
 * GST No & GST Treatment, Order amount without GST, Order amount total with GST, location"). Every Zoho Books sales
 * invoice (website and direct) and sales return of a day, week, month, quarter or year, with totals by day, week or
 * month. Reads the server's copy of Zoho Books (no Zoho call to open).
 */
export const Route = createFileRoute("/admin/sales-register")({
  head: () => ({ meta: [{ title: "Sales register | Shami Admin" }, { name: "robots", content: "noindex" }] }),
  component: SalesRegister,
});

const PAGE = 100;
const SUM_KEYS = ["withoutGst", "gst", "withGst", "balance"] as const;
const SUM_COLUMNS = [
  { key: "withoutGst" as const, label: "Amount without GST" },
  { key: "gst" as const, label: "GST" },
  { key: "withGst" as const, label: "Total with GST" },
  { key: "balance" as const, label: "Balance due" },
];

function SalesRegister() {
  const pick = usePeriodPick("month");
  const { range, valid, today } = pick;
  const [docs, setDocs] = useState<GstDoc[] | null>(null);
  const [contacts, setContacts] = useState<Map<string, ZohoContactLite>>(new Map());
  const [payments, setPayments] = useState<PaymentReceived[]>([]);
  const [state, setState] = useState<GstSyncState | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [location, setLocation] = useState("");
  const [show, setShow] = useState<SalesFilter["show"]>("all");
  const [status, setStatus] = useState("");
  const [search, setSearch] = useState("");
  const [showBy, setShowBy] = useState<ShowBy>("");
  const [limit, setLimit] = useState(PAGE);

  const load = useCallback(async () => {
    if (!valid) return;
    try {
      // Payments received give the TDS a customer kept back while the invoice copy has none yet.
      const [d, c, s, m] = await Promise.all([loadSalesDocs(range.from, range.to), loadContacts(), loadGstState(), loadPaymentsReceived(range.from)]);
      setDocs(d); setContacts(c); setState(s); setPayments(m); setFailed(null);
    } catch (cause) {
      setFailed(cause instanceof Error ? cause.message : "could not read");
      setDocs([]);
    }
  }, [range.from, range.to, valid]);
  // Zoho changes show by themselves (client, 14 Dec 2026: "2-way sync accurately in realtime").
  const live = useZohoLive(load);
  useEffect(() => { setDocs(null); setLimit(PAGE); void load(); }, [load]);
  // Opening the page first fetches what changed in Zoho since the last look (about 2 Zoho calls).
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
      else toast.success(`Synced with Zoho: ${r.changed ?? 0} new or changed, ${r.read ?? 0} read in full${r.pending ? `, ${r.pending} still to read (press again)` : ""}`);
      await load();
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "Zoho could not be reached");
    } finally {
      setSyncing(false);
    }
  };

  const all = docs ?? [];
  const filter: SalesFilter = { from: range.from, to: range.to, location, search, show, status };
  const rows = useMemo(() => salesRows(all, contacts, filter, today, payments), // eslint-disable-next-line react-hooks/exhaustive-deps
    [all, contacts, range.from, range.to, location, search, show, status, today, payments]);
  const totals = salesTotals(rows);
  const locations = [...new Set(all.map((d) => d.location).filter(Boolean))].sort();
  const groups = useMemo(() => (showBy ? groupTotals(rows, (r) => r.date, showBy, SUM_KEYS,
    (r) => ({ withoutGst: r.withoutGst, gst: r.gst, withGst: r.withGst, balance: r.kind === "invoice" ? r.balance : 0 }), { from: range.from, to: range.to }) : []),
  [rows, showBy, range.from, range.to]);
  const slug = `${range.from}-to-${range.to}`;

  const download = () => {
    if (!rows.length) { toast.error("No sales in this period"); return; }
    downloadCSV(`sales-register-${slug}.csv`, SALES_HEADERS, rows.map(salesCells));
  };
  const downloadTotals = () => {
    if (!showBy) return;
    const { headers, rows: cells } = totalsCsv(groups, SUM_COLUMNS, "Invoices");
    downloadCSV(`sales-register-by-${showBy}-${slug}.csv`, headers, cells);
  };

  return (
    <PanelLayout items={adminNav} tone="admin" title="Sales register" subtitle="Every Zoho Books sales invoice and sales return, by day, week or month, with GST and the customer's details">
      {failed && <p role="alert" className="mb-4 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">{`Sales copy could not be read (${failed}).`}</p>}
      <SyncBar live={live} text={syncedText(state?.lastRunAt ?? "", state?.lastRunBy ?? "", "Sales invoices")} problem={state?.lastError} syncing={syncing}
        onSync={() => void sync(false)} onFull={() => void sync(true)} />

      <PeriodPicker pick={pick}>
        <div className="flex flex-wrap items-center gap-2">
          <select aria-label="Location" value={location} onChange={(e) => setLocation(e.target.value)} className={inputCls}>
            <option value="">All locations</option>
            {locations.map((l) => <option key={l} value={l}>{l}</option>)}
          </select>
          <select aria-label="Invoices or returns" value={show} onChange={(e) => setShow(e.target.value as SalesFilter["show"])} className={inputCls}>
            <option value="all">Invoices and returns</option>
            <option value="invoices">Invoices only</option>
            <option value="returns">Sales returns only</option>
          </select>
          <select aria-label="Payment" value={status} onChange={(e) => setStatus(e.target.value)} className={inputCls}>
            <option value="">Any payment</option>
            <option value="Paid">Paid</option>
            <option value="Partly paid">Partly paid</option>
            <option value="Unpaid">Unpaid</option>
            <option value="Overdue">Overdue</option>
          </select>
          <div className="relative min-w-[14rem] flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Customer, invoice no., mobile, GSTIN" aria-label="Search sales" className={cn(inputCls, "w-full pl-8")} />
          </div>
        </div>
        <ShowBySwitch value={showBy} onChange={setShowBy} />
      </PeriodPicker>

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard onClick={() => scrollToSection("sales-rows")} label="Invoices" value={String(totals.invoices)} icon={ReceiptText} highlight
          description={totals.returns ? `${totals.returns} sales return${totals.returns === 1 ? "" : "s"} taken off` : range.label} />
        <StatCard onClick={() => scrollToSection("sales-rows")} label="Sales without GST" value={inr(totals.withoutGst)} icon={IndianRupee} description="Taxable value" />
        <StatCard onClick={() => scrollToSection("sales-rows")} label="GST on sales" value={inr(totals.gst)} icon={Percent} description="CGST + SGST + IGST" />
        <StatCard onClick={() => { setStatus("Unpaid"); scrollToSection("sales-rows"); }} label="Sales with GST" value={inr(totals.withGst)} icon={Wallet}
          description={`${inr(totals.balance)} still to collect`} />
      </div>
      {totals.unread > 0 && <p className="mb-3 text-xs font-semibold text-amber-800">{`${totals.unread} invoices are still being read from Zoho: their amount without GST shows "—". Press Sync with Zoho.`}</p>}

      {showBy && (
        <Panel id="sales-totals" title={`Sales by ${showBy}`} action={<button type="button" className={btnGhost} onClick={downloadTotals} data-download-totals=""><Download className="h-4 w-4" />Download totals</button>}>
          <TotalsTable groups={groups} columns={SUM_COLUMNS} countLabel="Invoices" />
        </Panel>
      )}

      <Panel id="sales-rows" title={`Sales register${docs ? ` (${rows.length})` : ""}`}
        action={<button type="button" className={btnGhost} onClick={download} data-download-register=""><Download className="h-4 w-4" />Download</button>}>
        {docs === null ? <p className="px-3 py-6 text-sm text-slate">Loading…</p> : rows.length === 0 ? <p className="px-3 py-6 text-sm text-slate">No sales in this period.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm" data-sales-register="">
              <thead className="bg-ivory">
                <tr>
                  <th className={th}>Date</th><th className={th}>Customer</th><th className={th}>Mobile</th><th className={th}>Invoice no.</th>
                  <th className={th}>GSTIN</th><th className={th}>GST treatment</th><th className={thR}>Without GST</th><th className={thR}>GST</th>
                  <th className={thR}>With GST</th><th className={th}>Location</th><th className={th}>Payment</th><th className={th}>Paid on</th>
                </tr>
              </thead>
              <tbody>
                {rows.slice(0, limit).map((r) => (
                  <tr key={r.id} className={cn("border-t border-border", r.kind === "credit_note" && "bg-rose-50/60")} data-sales-row={r.number}>
                    <td className={td}>{dmy(r.date)}{r.createdAt && <span className="block text-[10px] text-slate">{`made ${r.createdAt.slice(11)}`}</span>}</td>
                    <td className={cn(td, "max-w-[16rem] truncate font-semibold text-navy")} title={r.customer}>{r.customer}</td>
                    <td className={td}>{r.mobile || "—"}</td>
                    <td className={td}>{r.number}{r.salesOrder && <span className="block text-[10px] text-slate">{r.salesOrder}</span>}</td>
                    <td className={cn(td, "font-mono text-xs")}>{r.gstin || "—"}</td>
                    <td className={cn(td, "text-xs")}>{r.gstTreatment || "—"}</td>
                    <td className={tdR}>{inr(r.withoutGst)}</td>
                    <td className={tdR}>{inr(r.gst)}</td>
                    <td className={cn(tdR, "font-semibold")}>{inr(r.withGst)}{r.tds > 0 && <span className="block text-[10px] font-normal text-slate">{`TDS ${inr(r.tds)}`}</span>}</td>
                    <td className={td}>{r.location}</td>
                    <td className={cn(td, r.status === "Overdue" && "font-semibold text-danger", r.status === "Paid" && "text-emerald-700")}>{r.status}</td>
                    <td className={td}>{r.paidOn ? dmy(r.paidOn) : "—"}</td>
                  </tr>
                ))}
                <tr className="border-t-2 border-navy bg-ivory font-bold text-navy">
                  <td className={td} colSpan={6}>{`Total · ${totals.invoices} invoices${totals.returns ? `, ${totals.returns} returns` : ""}`}</td>
                  <td className={tdR}>{inr(totals.withoutGst)}</td><td className={tdR}>{inr(totals.gst)}</td><td className={tdR}>{inr(totals.withGst)}</td>
                  <td className={td} colSpan={3}>{`Balance due ${inr(totals.balance)}`}</td>
                </tr>
              </tbody>
            </table>
            {rows.length > limit && (
              <button type="button" className="m-3 text-sm font-semibold text-sky-700 hover:underline" onClick={() => setLimit((n) => n + PAGE)}>
                {`Show ${Math.min(PAGE, rows.length - limit)} more of ${rows.length - limit}`}
              </button>
            )}
          </div>
        )}
      </Panel>
    </PanelLayout>
  );
}
