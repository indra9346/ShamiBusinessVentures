import { createFileRoute } from "@tanstack/react-router";
import { Fragment, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { useZohoLive } from "@/hooks/use-zoho-live";
import { AlarmClock, ChevronDown, ChevronRight, Download, IndianRupee, Link2, Repeat, TrendingUp, NotebookTabs } from "lucide-react";
import { toast } from "sonner";
import { PanelLayout } from "@/components/panel/PanelLayout";
import { Panel, StatCard, scrollToSection } from "@/components/panel/widgets";
import { usePaged } from "@/components/panel/pager";
import { DelayNoticePanel } from "@/components/reports/DelayNoticePanel";
import { LorrySearch } from "@/components/reports/LorrySearch";
import { Hl, Marker, type MarkTone } from "@/components/reports/Marks";
import {
  PeriodPicker, ShowBySwitch, SyncBar, TotalsTable, btnGhost, btnPrimary, dmy, inputCls, inr, syncedText, td, tdR, th, thR, totalsCsv, usePeriodPick, type ShowBy,
} from "@/components/reports/RegisterParts";
import { adminNav } from "@/lib/panel-nav";
import { downloadCSV } from "@/lib/export-utils";
import type { GstDoc } from "@/lib/gst";
import { addDays, dmyText, groupTotals } from "@/lib/period-buckets";
import type { BillCopy, PaymentReceived, PurchaseOrder } from "@/lib/purchase-orders";
import {
  loadBills, loadLorryLinks, loadPaymentsReceived, loadPurchaseOrders, loadPurchaseState, loadSalesDocs, loadStockBatches, purchaseSyncMessage, saveLorryLink,
  syncPurchasesNow, type PurchaseSyncState,
} from "@/lib/registers-data";
import { LORRY_HEADERS, lorryCells, lorryMatches, lorryReport, lorryTotals, paymentText, poSeries, type LorryLinks, type LorryRow } from "@/lib/registers";
import { stockNumbers, type StockBatchLite } from "@/lib/side-by-side";
import { cn } from "@/lib/utils";

/*
 * Admin › Reports › Stock ledger, at /admin/stock-ledger (renamed 15 Dec 2026, client: "it is not lorry ledger it is stock
 * ledger"; /admin/lorry-ledger still opens it; "Lorry no." is now "Serial no.", the PO's running number). First built as
 * the Lorry ledger (client, 14 Dec 2026, with the office's book: "the same invoice number represents the
 * purchase order and the sales order … this like reports are maintained in office in ledger now the admin need this
 * daywise report accurately"). One line per lorry (purchase order): PO-1111260151 is bought, sold on INV-1111260151
 * (sales order SO-11112600151), paid to the vendor (PM-216, cash, 11/11), paid by the customer (₹19,02,654 +
 * ₹35,964 on 16/11 with ₹1,940 TDS kept back): start 11/11, due 16/11, end 16/11, profit 0 = rotation (T.O.T).
 * Totals by day, week or month, "total lorries − T.O.T = lorries with profit", and the file with dates and times.
 */
export const Route = createFileRoute("/admin/stock-ledger")({
  head: () => ({ meta: [{ title: "Stock ledger | Shami Admin" }, { name: "robots", content: "noindex" }] }),
  component: LorryLedger,
});

const SUM_KEYS = ["purchase", "tds", "sales", "customerTds", "received", "profit", "delayCost"] as const;
const SUM_COLUMNS = [
  { key: "purchase" as const, label: "Purchase (paid + TDS)" },
  { key: "tds" as const, label: "TDS by us" },
  { key: "sales" as const, label: "Sales" },
  { key: "customerTds" as const, label: "TDS by customer" },
  { key: "received" as const, label: "Received" },
  { key: "profit" as const, label: "Profit" },
  { key: "delayCost" as const, label: "Delay cost" },
];
/** dd/mm of a day, for the working under the days (03/12 → 08/12). */
const dm = (day: string) => dmy(day).slice(0, 5);
const resultTone = (r: LorryRow) =>
  r.tot ? "bg-sky-100 text-sky-800" : r.sales === null ? "bg-slate-100 text-slate-700" : r.open ? "bg-amber-100 text-amber-900"
    : (r.profit ?? 0) > 0 ? "bg-emerald-100 text-emerald-800" : "bg-rose-100 text-rose-800";

function LorryLedger() {
  const pick = usePeriodPick("month");
  const { range, valid, today } = pick;
  const [pos, setPos] = useState<PurchaseOrder[] | null>(null);
  const [docs, setDocs] = useState<GstDoc[]>([]);
  const [bills, setBills] = useState<BillCopy[]>([]);
  const [payments, setPayments] = useState<PaymentReceived[]>([]);
  const [batches, setBatches] = useState<StockBatchLite[]>([]);
  const [links, setLinks] = useState<LorryLinks>({});
  const [state, setState] = useState<PurchaseSyncState | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [series, setSeries] = useState("PO-");
  const [location, setLocation] = useState("");
  const [search, setSearch] = useState("");
  const [showBy, setShowBy] = useState<ShowBy>("");
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [lateOnly, setLateOnly] = useState(false);

  const load = useCallback(async () => {
    if (!valid) return;
    try {
      // A lorry's sale, bill and payments come on or after its order (sold up to 60 days later).
      const salesTo = addDays(range.to, 60) < today ? addDays(range.to, 60) : today;
      const [p, d, b, m, l, s, k] = await Promise.all([
        loadPurchaseOrders(range.from, range.to), loadSalesDocs(addDays(range.from, -7), salesTo > range.to ? salesTo : range.to),
        loadBills(addDays(range.from, -7)), loadPaymentsReceived(addDays(range.from, -7)), loadLorryLinks(), loadPurchaseState(),
        loadStockBatches().catch(() => [] as StockBatchLite[]),
      ]);
      setPos(p); setDocs(d); setBills(b); setPayments(m); setLinks(l); setState(s); setBatches(k); setFailed(null);
    } catch (cause) {
      setFailed(cause instanceof Error ? cause.message : "could not read");
      setPos([]);
    }
  }, [range.from, range.to, valid, today]);
  // Zoho changes show by themselves (client, 14 Dec 2026: "2-way sync accurately in realtime").
  const live = useZohoLive(load);
  useEffect(() => { setPos(null); void load(); }, [load]);
  const [opened, setOpened] = useState(false);
  useEffect(() => {
    if (opened) return;
    setOpened(true);
    void syncPurchasesNow(false, true).then((r) => {
      const p = r.purchases ?? {};
      if ((p.changed ?? 0) + (p.read ?? 0) + (p.bills?.changed ?? 0) + (p.payments?.changed ?? 0) + (r.sales?.changed ?? 0) > 0) void load();
    }).catch(() => undefined);
  }, [opened, load]);

  const sync = async (full: boolean) => {
    setSyncing(true);
    try {
      const message = purchaseSyncMessage(await syncPurchasesNow(full));
      if (message.ok) toast.success(message.text); else toast.error(message.text);
      await load();
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "Zoho could not be reached");
    } finally {
      setSyncing(false);
    }
  };

  const all = pos ?? [];
  // Stock no. from the Batches page (client, 14 Dec 2026: "instead of Lorry need Stock").
  const stock = useMemo(() => stockNumbers(all, bills, batches), [all, bills, batches]);
  // Every lorry of the period (the search list picks from these); the table then narrows to the search and "paid late".
  const period = useMemo(() => lorryReport(all, docs, links, { from: range.from, to: range.to, series, location }, today, { bills, payments, stock }).rows,
    [all, docs, links, range.from, range.to, series, location, today, bills, payments, stock]);
  const rows = useMemo(() => period.filter((r) => (!search.trim() || lorryMatches(r, search).length > 0) && (!lateOnly || (r.daysLate ?? 0) > 0)),
    [period, search, lateOnly]);
  const totals = useMemo(() => lorryTotals(rows), [rows]);
  // Zoho-style pages: the admin picks how many lorries a page shows (bottom right).
  const paged = usePaged(rows, "lorry-ledger", 100);
  const seriesList = [...new Set(all.map((p) => poSeries(p.number)).filter(Boolean))].sort();
  const locations = [...new Set(all.map((p) => p.location).filter(Boolean))].sort();
  const groups = useMemo(() => (showBy ? groupTotals(rows, (r) => r.start, showBy, SUM_KEYS,
    (r) => ({ purchase: r.purchase, tds: r.tds, sales: r.sales ?? 0, customerTds: r.customerTds, received: r.received, profit: r.profit ?? 0, delayCost: r.delayCost ?? 0 }),
    { from: range.from, to: range.to }) : []), [rows, showBy, range.from, range.to]);
  const slug = `${range.from}-to-${range.to}`;
  const toggle = (id: string) => setOpen((now) => { const next = new Set(now); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  // Picked in the search list: the table shows that lorry, opened, in view.
  const openFound = (r: LorryRow) => {
    setSearch(r.stockNo || r.poNumber);
    setLateOnly(false);
    setOpen((now) => new Set([...now, r.poId]));
    window.setTimeout(() => document.querySelector(`[data-lorry-row="${r.poNumber}"]`)?.scrollIntoView({ behavior: "smooth", block: "start" }), 80);
  };

  const download = () => {
    if (!rows.length) { toast.error("No stocks in this period"); return; }
    downloadCSV(`stock-ledger-${slug}.csv`, LORRY_HEADERS, rows.map(lorryCells));
  };
  const downloadTotals = () => {
    if (!showBy) return;
    const { headers, rows: cells } = totalsCsv(groups, SUM_COLUMNS, "Stocks");
    downloadCSV(`stock-ledger-by-${showBy}-${slug}.csv`, headers, cells);
  };
  const relink = async (po: string, invoices: string[] | null) => {
    try {
      setLinks(await saveLorryLink(po, invoices));
      toast.success(invoices === null ? `${po}: sale invoice found by number again` : invoices.length ? `${po} linked to ${invoices.join(", ")}` : `${po}: marked as no sale invoice`);
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "Could not save the link");
    }
  };

  return (
    <PanelLayout items={adminNav} tone="admin" title="Stock ledger" subtitle="Each stock from purchase order to sale, payments made and received, TDS, days and profit, as the office's book keeps it">
      {failed && <p role="alert" className="mb-4 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">{`Stock ledger could not be read (${failed}).`}</p>}
      <SyncBar live={live} text={syncedText(state?.lastRunAt ?? "", state?.lastRunBy ?? "", "Purchase orders", 30)} problem={state?.lastError} syncing={syncing}
        onSync={() => void sync(false)} onFull={() => void sync(true)} />

      <PeriodPicker pick={pick}>
        <div className="flex flex-wrap items-center gap-2">
          <select aria-label="Purchase order series" value={series} onChange={(e) => setSeries(e.target.value)} className={inputCls}>
            <option value="">All purchase orders</option>
            {[...new Set(["PO-", ...seriesList])].map((s) => <option key={s} value={s}>{`${s}… (stocks)`}</option>)}
          </select>
          <select aria-label="Location" value={location} onChange={(e) => setLocation(e.target.value)} className={inputCls}>
            <option value="">All locations</option>
            {locations.map((l) => <option key={l} value={l}>{l}</option>)}
          </select>
          <LorrySearch rows={period} value={search} onChange={setSearch} onPick={openFound} />
        </div>
        <ShowBySwitch value={showBy} onChange={setShowBy} />
      </PeriodPicker>

      <div className="mb-3 rounded-lg border border-navy/20 bg-ivory px-4 py-3 text-sm text-navy" data-lorry-count="">
        <span className="font-semibold">{`Total stocks ${totals.lorries}`}</span>
        <span>{` − ${totals.tot} rotation (T.O.T)`}</span>
        <span>{` = ${totals.withProfit} stocks with profit`}</span>
        {totals.waiting > 0 && <span className="text-slate">{` · ${totals.waiting} not sold yet`}</span>}
        {totals.open > 0 && <span className="text-amber-800">{` · ${totals.open} money still due`}</span>}
        {totals.late > 0 && <span className="text-danger">{` · ${totals.late} paid late`}</span>}
        {totals.delayCost > 0 && <span>{" · delay cost "}<Marker tone="red" className="font-semibold text-red-900">{inr(totals.delayCost)}</Marker></span>}
        {lateOnly && (
          <span className="ml-2 inline-flex items-center gap-2 rounded-full bg-red-100 px-2.5 py-0.5 text-xs font-semibold text-red-900" data-late-only="">
            Showing only the stocks paid late
            <button type="button" className="text-sky-700 hover:underline" onClick={() => setLateOnly(false)}>Show all</button>
          </span>
        )}
      </div>

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
        <StatCard onClick={() => scrollToSection("lorry-rows")} label="Stocks" value={String(totals.lorries)} icon={NotebookTabs} highlight
          description={`${totals.sold} sold · ${totals.tot} T.O.T · ${totals.withProfit} with profit`} />
        <StatCard onClick={() => scrollToSection("lorry-rows")} label="Purchase (paid + TDS)" value={inr(totals.purchase)} icon={IndianRupee}
          description={`TDS withheld ${inr(totals.tds)}`} />
        <StatCard onClick={() => scrollToSection("lorry-rows")} label="Sales" value={inr(totals.sales)} icon={Repeat}
          description={`Received ${inr(totals.received)} · customer TDS ${inr(totals.customerTds)}`} />
        <StatCard onClick={() => scrollToSection("lorry-rows")} label="Profit" value={inr(totals.profit)} icon={TrendingUp}
          description={totals.averageDays !== null ? `Money back in ${totals.averageDays} days on average` : "Profit = sales − (paid + TDS)"} />
        <div className="col-span-2 lg:col-span-1">
          <StatCard onClick={() => { setLateOnly(true); scrollToSection("lorry-rows"); }} label="Delay cost (profit missed)" value={inr(totals.delayCost)} icon={AlarmClock}
            description={totals.late ? `${totals.late} paid late · ${totals.daysLate} days late in all · tap to see them` : "Every stock paid on time"} />
        </div>
      </div>

      {showBy && (
        <Panel id="lorry-totals" title={`Stocks by ${showBy}`} action={<button type="button" className={btnGhost} onClick={downloadTotals} data-download-totals=""><Download className="h-4 w-4" />Download totals</button>}>
          <TotalsTable groups={groups} columns={SUM_COLUMNS} countLabel="Stocks" />
        </Panel>
      )}

      <Panel id="lorry-rows" title={`Stock ledger${pos ? ` (${rows.length})` : ""}`}
        action={<button type="button" className={btnGhost} onClick={download} data-download-register=""><Download className="h-4 w-4" />Download</button>}>
        {pos === null ? <p className="px-3 py-6 text-sm text-slate">Loading…</p> : rows.length === 0 ? <p className="px-3 py-6 text-sm text-slate">No stocks (purchase orders) in this period.</p> : (
          // The wide table scrolls sideways; a lorry's ledger page stays the width of the box and in view (container units).
          <div className="@container overflow-x-auto">
            <table className="w-full text-sm" data-lorry-ledger="">
              <thead className="bg-ivory">
                <tr>
                  <th className={th} aria-label="Open" /><th className={th}>Stock</th><th className={th}>PO date (start)</th><th className={th}>Vendor → customer</th>
                  <th className={thR}>Purchase</th><th className={thR}>Sales</th><th className={th}>Due</th><th className={th}>End (paid)</th>
                  <th className={thR}>Days</th><th className={thR}>Late</th><th className={thR} title="Profit a day × days late">Delay cost</th><th className={thR}>Profit</th>
                  <th className={thR}>Running</th><th className={th}>Result</th>
                </tr>
              </thead>
              <tbody>
                {paged.rows.map((r) => (
                  <Fragment key={r.poId}>
                    <tr className={cn("cursor-pointer border-t border-border hover:bg-ivory/60", open.has(r.poId) && "bg-ivory/60")} onClick={() => toggle(r.poId)} data-lorry-row={r.poNumber}>
                      <td className={td}>{open.has(r.poId) ? <ChevronDown className="h-4 w-4 text-gold" /> : <ChevronRight className="h-4 w-4 text-slate" />}</td>
                      <td className={td}>
                        {r.stockNo
                          ? <span className="text-[15px] font-bold text-slate-900"><Hl text={r.stockNo} q={search} /></span>
                          : <span className="text-[15px] font-bold text-slate-600" title="No batch on the Batches page for this stock yet, so its serial no. is shown">{`Serial ${r.seq}`}</span>}
                        <span className="block text-[11px] font-medium text-slate-700">
                          <Hl text={r.poNumber} q={search} />{" · "}<Hl text={r.invoices.length ? r.invoices.map((i) => i.number).join(", ") : "No sale invoice yet"} q={search} />
                        </span>
                      </td>
                      <td className={cn(td, "font-medium text-slate-900")}>{dmy(r.start)}{r.poCreatedAt && <span className="block text-[10px] font-normal text-slate">{`made ${dmyText(r.poCreatedAt)}`}</span>}</td>
                      <td className={cn(td, "max-w-[15rem]")}>
                        <span className="block truncate font-semibold text-slate-900"><Hl text={r.vendor} q={search} /></span>
                        <span className="block truncate text-[11px] font-medium text-slate-700"><Hl text={r.customer || "—"} q={search} /></span>
                      </td>
                      <td className={cn(tdR, "font-semibold text-slate-900")}>{inr(r.purchase)}</td>
                      <td className={cn(tdR, "font-semibold text-slate-900")}>{inr(r.sales)}</td>
                      <td className={cn(td, "font-medium text-slate-900")}>{dmy(r.due)}</td>
                      <td className={cn(td, "font-medium text-slate-900")}>{r.end ? dmy(r.end) : r.open ? <Marker tone="amber" className="font-semibold text-amber-900">Money due</Marker> : "—"}</td>
                      <td className={cn(tdR, "font-medium text-slate-900")}>{r.daysTaken ?? "—"}</td>
                      <td className={cn(tdR, "font-medium text-slate-900")}>{(r.daysLate ?? 0) > 0 ? <Marker tone="red" className="font-bold text-red-900">{r.daysLate}</Marker> : r.daysLate ?? "—"}</td>
                      <td className={cn(tdR, "text-slate-900")} data-delay-cost="">
                        {(r.delayCost ?? 0) > 0 ? <Marker tone="red" className="font-bold text-red-900">{inr(r.delayCost)}</Marker> : r.delayCost === null ? "—" : <span className="text-slate">{inr(0)}</span>}
                      </td>
                      <td className={cn(tdR, "font-bold text-slate-900")}>
                        {r.profit === null ? "—" : <Marker tone={r.tot ? "sky" : r.profit < 0 ? "red" : "green"}>{inr(r.profit)}</Marker>}
                      </td>
                      <td className={cn(tdR, "text-slate-800")}>{inr(r.running)}</td>
                      <td className={td}><span className={cn("rounded-full px-2 py-0.5 text-[11px] font-semibold", resultTone(r))}>{r.result}</span></td>
                    </tr>
                    {open.has(r.poId) && (
                      <tr className="border-t border-border bg-ivory/40">
                        <td colSpan={14} className="px-3 py-3"><div className="sticky left-3 w-[calc(100cqw-1.5rem)]"><LedgerPage row={r} linked={links[r.poNumber]} onRelink={relink} /></div></td>
                      </tr>
                    )}
                  </Fragment>
                ))}
                <tr className="border-t-2 border-navy bg-ivory font-bold text-navy">
                  <td className={td} colSpan={4}>{`Total · ${totals.lorries} stocks − ${totals.tot} T.O.T = ${totals.withProfit}`}</td>
                  <td className={tdR}>{inr(totals.purchase)}</td><td className={tdR}>{inr(totals.sales)}</td><td className={td} colSpan={2} />
                  <td className={tdR}>{totals.daysTaken}</td><td className={tdR}>{totals.daysLate}</td>
                  <td className={cn(tdR, totals.delayCost > 0 && "text-red-800")} data-delay-cost-total="">{inr(totals.delayCost)}</td><td className={tdR}>{inr(totals.profit)}</td><td className={td} colSpan={2} />
                </tr>
              </tbody>
            </table>
          </div>
        )}
        {paged.pager}
        <p className="px-3 pb-3 pt-2 text-[11px] text-slate">
          Purchase = paid to the vendor + the TDS withheld. Sales = the sale invoice with GST (the customer's TDS is part of it). Profit = sales − purchase; 0 = rotation (T.O.T).
          Delay cost = profit ÷ credit days × days late: what the money could still have earned in the late days (₹4,777 ÷ 5 = ₹955.40 a day × 4 days = ₹3,821.60).
          Stock = the stock no. from the Batches page; a stock with no batch there shows its serial no. (the running number of its PO).
          The sale invoice is the one with the same number as the purchase order (PO-…0151 → INV-…0151, or sales order SO-…00151); open a stock to link another.
        </p>
      </Panel>
    </PanelLayout>
  );
}

/** One lorry as the office's book page: the dates and days on top with their working, what a late payment cost, then the
 * purchase and payment made, and the sale and payments received (client, 14 Dec 2026: values bold, closer to their
 * labels, highlighted where it matters). */
function LedgerPage({ row: r, linked, onRelink }: { row: LorryRow; linked: string[] | undefined; onRelink: (po: string, invoices: string[] | null) => Promise<void> }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState((linked ?? r.invoices.map((i) => i.number)).join(", "));
  const invoiceTotal = r.invoices.reduce((a, i) => a + i.total, 0);
  const balance = r.invoices.reduce((a, i) => a + i.balance, 0);
  const matches = r.invoices.length > 0 && Math.abs(invoiceTotal - r.customerTds - r.received - balance) < 1;
  const late = (r.daysLate ?? 0) > 0;
  const until = r.end || (r.open ? "today" : "");
  return (
    <div className="space-y-3 text-[13px]" data-ledger-page={r.poNumber}>
      <DaysStrip r={r} until={until} />
      {late && <DelayNote r={r} />}
      {late && <DelayNoticePanel r={r} />}
      <div className="grid gap-3 lg:grid-cols-2">
        <section className="rounded-md border border-border bg-card p-3">
          <h4 className="mb-2 text-[11px] font-bold uppercase tracking-wide text-gold">Purchase · {r.poNumber}</h4>
          <Lines>
            <Line label="Vendor" value={r.vendor} />
            <Line label="PO date · made in Zoho" value={`${dmy(r.start)}${r.poCreatedAt ? ` · ${dmyText(r.poCreatedAt)}` : ""}`} />
            <Line label="Items" value={`${r.items || "—"}${r.quantity ? ` · ${r.quantity.toLocaleString("en-IN")}` : ""}${r.rate ? ` × ${inr(r.rate)}` : ""}`} />
            <Line label="Without GST" value={inr(r.purchaseWithoutGst)} />
            <Line label="Paid to vendor" value={inr(r.paidToVendor)} />
            <Line label="TDS withheld by us" value={inr(r.tds)} />
            <Line label="Purchase (paid + TDS)" value={inr(r.purchase)} tone="sky" />
            <Line label="Vendor bill" value={r.bills || "—"} />
          </Lines>
          <div className="mt-2 border-t border-border pt-2">
            <p className="mb-0.5 font-semibold text-navy">Payments made</p>
            {r.paymentsMade.length ? r.paymentsMade.map((p) => <p key={p.id || p.number} className="font-medium tabular-nums text-slate-800">{paymentText(p)}{p.account ? ` · ${p.account}` : ""}</p>)
              : <p className="text-slate">{r.vendorBalance === 0 ? "Paid (payment details still being read from Zoho)" : "None recorded in Zoho yet"}</p>}
          </div>
        </section>
        <section className="rounded-md border border-border bg-card p-3">
          <h4 className="mb-2 text-[11px] font-bold uppercase tracking-wide text-gold">Sale · {r.invoices.map((i) => i.number).join(", ") || "not linked"}</h4>
          {r.invoices.length ? (
            <>
              <Lines>
                <Line label="Customer" value={r.customer} />
                {r.invoices.map((i) => (
                  <Line key={i.id} label={`${i.number} · ${i.salesOrder || "no sales order"}`} value={`${dmy(i.date)}${i.createdAt ? ` · made ${dmyText(i.createdAt)}` : ""}`} />
                ))}
                <Line label="Without GST" value={inr(r.salesWithoutGst)} />
                <Line label="Invoice amount (with GST)" value={inr(invoiceTotal)} tone="green" />
                {r.returns > 0 && <Line label="Sales return" value={`− ${inr(r.returns)}`} />}
                <Line label="TDS by customer" value={inr(r.customerTds)} />
                <Line label="Received" value={inr(r.received)} />
                {balance > 0.5 && <Line label="Still due" value={inr(balance)} tone="amber" />}
              </Lines>
              <p className={cn("mt-2 rounded px-2 py-1 font-medium tabular-nums", matches ? "bg-emerald-50 text-emerald-900" : "bg-amber-50 text-amber-900")} data-ledger-check="">
                {`${inr(invoiceTotal)} − TDS ${inr(r.customerTds)}${balance > 0.5 ? ` − due ${inr(balance)}` : ""} = ${inr(invoiceTotal - r.customerTds - balance)} · received ${inr(r.received)} ${matches ? "✓" : "(payments still being read from Zoho)"}`}
              </p>
              <div className="mt-2 border-t border-border pt-2">
                <p className="mb-0.5 font-semibold text-navy">Payments received</p>
                {r.receipts.length ? r.receipts.map((p, k) => <p key={`${p.number}-${k}`} className="font-medium tabular-nums text-slate-800">{paymentText(p)}</p>) : <p className="text-slate">None yet</p>}
              </div>
            </>
          ) : <p className="text-slate">No sale invoice with this number yet. Link one below.</p>}
        </section>
      </div>
      {r.note && <p className="text-xs font-semibold text-amber-800">{r.note}</p>}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <Link2 className="h-3.5 w-3.5 text-slate" />
        <span className="text-slate">{r.link === "by hand" ? "Sale invoice linked by hand" : r.link === "number" ? "Sale invoice found by its number" : r.link === "sales order" ? "Sale found by its sales order number" : "No sale invoice found"}</span>
        {editing ? (
          <>
            <input value={text} onChange={(e) => setText(e.target.value)} placeholder="INV-1111260151, …" aria-label={`Sale invoices for ${r.poNumber}`} className={cn(inputCls, "h-8 min-w-[16rem]")} />
            <button type="button" className={btnPrimary} onClick={() => { void onRelink(r.poNumber, text.split(/[,\s]+/).filter(Boolean)).then(() => setEditing(false)); }}>Save</button>
            <button type="button" className={btnGhost} onClick={() => setEditing(false)}>Cancel</button>
          </>
        ) : (
          <>
            <button type="button" className="font-semibold text-sky-700 hover:underline" onClick={() => setEditing(true)}>Change sale invoice</button>
            {linked && <button type="button" className="font-semibold text-sky-700 hover:underline" onClick={() => void onRelink(r.poNumber, null)}>Find it by number again</button>}
          </>
        )}
      </div>
    </div>
  );
}

/** Label and value side by side, the value right next to it (not across the card): a two-column grid as wide as needed. */
function Lines({ children }: { children: ReactNode }) {
  return <dl className="grid w-fit max-w-full grid-cols-[minmax(0,auto)_minmax(0,auto)] items-baseline gap-x-8 gap-y-1">{children}</dl>;
}
function Line({ label, value, tone }: { label: string; value: string; tone?: MarkTone }) {
  return (
    <>
      <dt className="text-slate-600">{label}</dt>
      <dd className="text-right font-semibold tabular-nums text-slate-900">{tone ? <Marker tone={tone} className="font-bold">{value}</Marker> : value}</dd>
    </>
  );
}

/**
 * The dates and days on top, each with its working (client, 14 Dec 2026: "need 5-days and 8-days calculation at top"):
 * credit days = start → due (03/12 → 08/12 = 5), days taken = start → end (03/12 → 11/12 = 8), days late = 8 − 5 = 3.
 */
function DaysStrip({ r, until }: { r: LorryRow; until: string }) {
  const late = (r.daysLate ?? 0) > 0;
  const endText = r.end ? dmy(r.end) : r.open ? "Money due" : "—";
  const toUntil = until === "today" ? "today" : until ? dm(until) : "";
  return (
    <div className="grid grid-cols-2 gap-x-3 gap-y-2.5 rounded-md border border-navy/25 bg-card p-3 sm:grid-cols-3 lg:grid-cols-9" data-days-strip="">
      <Fact label="Start date" value={dmy(r.start)} how="PO date" />
      <Fact label="Due date" value={dmy(r.due)} how={r.due ? "invoice due date" : "no due date"} />
      <Fact label="End date" value={endText} how={r.end ? "paid in full" : r.open ? "still due" : ""} tone={r.open ? "amber" : undefined} />
      <Fact label="Credit days" value={r.creditDays === null ? "—" : String(r.creditDays)} how={r.due && r.creditDays !== null ? `${dm(r.start)} → ${dm(r.due)}` : r.creditDays !== null ? "payment terms" : ""} />
      <Fact label="Days taken" value={r.daysTaken === null ? "—" : String(r.daysTaken)} how={r.daysTaken !== null && toUntil ? `${dm(r.start)} → ${toUntil}` : ""} />
      <Fact label="Days late" value={r.daysLate === null ? "—" : String(r.daysLate)} tone={late ? "red" : undefined}
        how={r.daysLate === null ? "" : late && r.daysTaken !== null && r.creditDays !== null ? `${r.daysTaken} − ${r.creditDays}${r.open ? " so far" : ""}` : "on time"} />
      <Fact label={r.tot ? "Rotation (T.O.T)" : "Profit"} value={inr(r.profit)} tone={r.profit === null ? undefined : r.tot ? "sky" : r.profit < 0 ? "red" : "green"} how="sale − purchase" />
      <Fact label="Profit a day" value={inr(r.profitPerDay)}
        how={r.profitPerDay === null ? (r.profit === null ? "" : "needs credit days") : (r.profit ?? 0) > 0 ? `${inr(r.profit)} ÷ ${r.creditDays} days` : "no profit"} />
      <Fact label="Delay cost" value={inr(r.delayCost)} tone={(r.delayCost ?? 0) > 0 ? "red" : undefined}
        how={r.delayCost === null ? "" : (r.delayCost ?? 0) > 0 ? `${inr(r.profitPerDay)} × ${r.daysLate} days` : "nothing lost"} />
    </div>
  );
}

function Fact({ label, value, how, tone }: { label: string; value: string; how?: string; tone?: MarkTone | undefined }) {
  return (
    <div className="min-w-0">
      <p className="text-[10px] font-semibold uppercase tracking-wide text-slate">{label}</p>
      <p className="text-[15px] font-bold tabular-nums text-slate-900">{tone ? <Marker tone={tone}>{value}</Marker> : value}</p>
      {how && <p className="text-[11px] font-medium tabular-nums text-slate-600" data-fact-how="">{how}</p>}
    </div>
  );
}

/** A late payment in words: the client's note worked the same way (₹4,777 ÷ 5 days = ₹955.40 a day × 4 days = ₹3,821.60). */
function DelayNote({ r }: { r: LorryRow }) {
  const lateText = r.open ? `Money still due, ${r.daysLate} days late so far.` : `Paid ${r.daysLate} days late.`;
  return (
    <div className="rounded-md border border-red-200 bg-red-50/70 px-3 py-2 text-[13px] text-red-950" data-delay-note="">
      <span className="font-bold">{lateText}</span>{" "}
      {r.delayCost === null ? <span>The delay cost needs the credit days (this sale has no due date).</span>
        : (r.profit ?? 0) <= 0 ? <span>There is no profit on this stock, so the late days cost no profit.</span>
          : (
            <span>
              {`Profit ${inr(r.profit)} ÷ ${r.creditDays} credit days = ${inr(r.profitPerDay)} a day × ${r.daysLate} days late = `}
              <Marker tone="red" className="font-bold">{inr(r.delayCost)}</Marker>
              {` the same money could still have earned${r.open ? " so far" : ""} (delay cost).`}
            </span>
          )}
    </div>
  );
}
