import { createFileRoute } from "@tanstack/react-router";
import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { useZohoLive } from "@/hooks/use-zoho-live";
import { ChevronDown, ChevronRight, Download, IndianRupee, Link2, Repeat, Search, TrendingUp, Truck } from "lucide-react";
import { toast } from "sonner";
import { PanelLayout } from "@/components/panel/PanelLayout";
import { Panel, StatCard, scrollToSection } from "@/components/panel/widgets";
import { usePaged } from "@/components/panel/pager";
import {
  PeriodPicker, ShowBySwitch, SyncBar, TotalsTable, btnGhost, btnPrimary, dmy, inputCls, inr, syncedText, td, tdR, th, thR, totalsCsv, usePeriodPick, type ShowBy,
} from "@/components/reports/RegisterParts";
import { adminNav } from "@/lib/panel-nav";
import { downloadCSV } from "@/lib/export-utils";
import type { GstDoc } from "@/lib/gst";
import { addDays, dmyText, groupTotals } from "@/lib/period-buckets";
import type { BillCopy, PaymentReceived, PurchaseOrder } from "@/lib/purchase-orders";
import {
  loadBills, loadLorryLinks, loadPaymentsReceived, loadPurchaseOrders, loadPurchaseState, loadSalesDocs, purchaseSyncMessage, saveLorryLink,
  syncPurchasesNow, type PurchaseSyncState,
} from "@/lib/registers-data";
import { LORRY_HEADERS, lorryCells, lorryReport, paymentText, poSeries, type LorryLinks, type LorryRow } from "@/lib/registers";
import { cn } from "@/lib/utils";

/*
 * Admin › Reports › Lorry ledger (client, 14 Dec 2026, with the office's book: "the same invoice number represents the
 * purchase order and the sales order … this like reports are maintained in office in ledger now the admin need this
 * daywise report accurately"). One line per lorry (purchase order): PO-1111260151 is bought, sold on INV-1111260151
 * (sales order SO-11112600151), paid to the vendor (PM-216, cash, 11/11), paid by the customer (₹19,02,654 +
 * ₹35,964 on 16/11 with ₹1,940 TDS kept back): start 11/11, due 16/11, end 16/11, profit 0 = rotation (T.O.T).
 * Totals by day, week or month, "total lorries − T.O.T = lorries with profit", and the file with dates and times.
 */
export const Route = createFileRoute("/admin/lorry-ledger")({
  head: () => ({ meta: [{ title: "Lorry ledger | Shami Admin" }, { name: "robots", content: "noindex" }] }),
  component: LorryLedger,
});

const SUM_KEYS = ["purchase", "tds", "sales", "customerTds", "received", "profit"] as const;
const SUM_COLUMNS = [
  { key: "purchase" as const, label: "Purchase (paid + TDS)" },
  { key: "tds" as const, label: "TDS by us" },
  { key: "sales" as const, label: "Sales" },
  { key: "customerTds" as const, label: "TDS by customer" },
  { key: "received" as const, label: "Received" },
  { key: "profit" as const, label: "Profit" },
];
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
  const [links, setLinks] = useState<LorryLinks>({});
  const [state, setState] = useState<PurchaseSyncState | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [series, setSeries] = useState("PO-");
  const [location, setLocation] = useState("");
  const [search, setSearch] = useState("");
  const [showBy, setShowBy] = useState<ShowBy>("");
  const [open, setOpen] = useState<Set<string>>(new Set());

  const load = useCallback(async () => {
    if (!valid) return;
    try {
      // A lorry's sale, bill and payments come on or after its order (sold up to 60 days later).
      const salesTo = addDays(range.to, 60) < today ? addDays(range.to, 60) : today;
      const [p, d, b, m, l, s] = await Promise.all([
        loadPurchaseOrders(range.from, range.to), loadSalesDocs(addDays(range.from, -7), salesTo > range.to ? salesTo : range.to),
        loadBills(addDays(range.from, -7)), loadPaymentsReceived(addDays(range.from, -7)), loadLorryLinks(), loadPurchaseState(),
      ]);
      setPos(p); setDocs(d); setBills(b); setPayments(m); setLinks(l); setState(s); setFailed(null);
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
  const report = useMemo(() => lorryReport(all, docs, links, { from: range.from, to: range.to, series, location, search }, today, { bills, payments }),
    [all, docs, links, range.from, range.to, series, location, search, today, bills, payments]);
  const { rows, totals } = report;
  // Zoho-style pages: the admin picks how many lorries a page shows (bottom right).
  const paged = usePaged(rows, "lorry-ledger", 100);
  const seriesList = [...new Set(all.map((p) => poSeries(p.number)).filter(Boolean))].sort();
  const locations = [...new Set(all.map((p) => p.location).filter(Boolean))].sort();
  const groups = useMemo(() => (showBy ? groupTotals(rows, (r) => r.start, showBy, SUM_KEYS,
    (r) => ({ purchase: r.purchase, tds: r.tds, sales: r.sales ?? 0, customerTds: r.customerTds, received: r.received, profit: r.profit ?? 0 }),
    { from: range.from, to: range.to }) : []), [rows, showBy, range.from, range.to]);
  const slug = `${range.from}-to-${range.to}`;
  const toggle = (id: string) => setOpen((now) => { const next = new Set(now); if (next.has(id)) next.delete(id); else next.add(id); return next; });

  const download = () => {
    if (!rows.length) { toast.error("No lorries in this period"); return; }
    downloadCSV(`lorry-ledger-${slug}.csv`, LORRY_HEADERS, rows.map(lorryCells));
  };
  const downloadTotals = () => {
    if (!showBy) return;
    const { headers, rows: cells } = totalsCsv(groups, SUM_COLUMNS, "Lorries");
    downloadCSV(`lorry-ledger-by-${showBy}-${slug}.csv`, headers, cells);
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
    <PanelLayout items={adminNav} tone="admin" title="Lorry ledger" subtitle="Each lorry from purchase order to sale, payments made and received, TDS, days and profit, as the office's book keeps it">
      {failed && <p role="alert" className="mb-4 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">{`Lorry ledger could not be read (${failed}).`}</p>}
      <SyncBar live={live} text={syncedText(state?.lastRunAt ?? "", state?.lastRunBy ?? "", "Purchase orders", 30)} problem={state?.lastError} syncing={syncing}
        onSync={() => void sync(false)} onFull={() => void sync(true)} />

      <PeriodPicker pick={pick}>
        <div className="flex flex-wrap items-center gap-2">
          <select aria-label="Purchase order series" value={series} onChange={(e) => setSeries(e.target.value)} className={inputCls}>
            <option value="">All purchase orders</option>
            {[...new Set(["PO-", ...seriesList])].map((s) => <option key={s} value={s}>{`${s}… (lorries)`}</option>)}
          </select>
          <select aria-label="Location" value={location} onChange={(e) => setLocation(e.target.value)} className={inputCls}>
            <option value="">All locations</option>
            {locations.map((l) => <option key={l} value={l}>{l}</option>)}
          </select>
          <div className="relative min-w-[14rem] flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="PO, invoice, PM/PR no., UTR, vendor, customer" aria-label="Search lorries" className={cn(inputCls, "w-full pl-8")} />
          </div>
        </div>
        <ShowBySwitch value={showBy} onChange={setShowBy} />
      </PeriodPicker>

      <div className="mb-3 rounded-lg border border-navy/20 bg-ivory px-4 py-3 text-sm text-navy" data-lorry-count="">
        <span className="font-semibold">{`Total lorries ${totals.lorries}`}</span>
        <span>{` − ${totals.tot} rotation (T.O.T)`}</span>
        <span>{` = ${totals.withProfit} lorries with profit`}</span>
        {totals.waiting > 0 && <span className="text-slate">{` · ${totals.waiting} not sold yet`}</span>}
        {totals.open > 0 && <span className="text-amber-800">{` · ${totals.open} money still due`}</span>}
        {totals.late > 0 && <span className="text-danger">{` · ${totals.late} paid late`}</span>}
      </div>

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard onClick={() => scrollToSection("lorry-rows")} label="Lorries" value={String(totals.lorries)} icon={Truck} highlight
          description={`${totals.sold} sold · ${totals.tot} T.O.T · ${totals.withProfit} with profit`} />
        <StatCard onClick={() => scrollToSection("lorry-rows")} label="Purchase (paid + TDS)" value={inr(totals.purchase)} icon={IndianRupee}
          description={`TDS withheld ${inr(totals.tds)}`} />
        <StatCard onClick={() => scrollToSection("lorry-rows")} label="Sales" value={inr(totals.sales)} icon={Repeat}
          description={`Received ${inr(totals.received)} · customer TDS ${inr(totals.customerTds)}`} />
        <StatCard onClick={() => scrollToSection("lorry-rows")} label="Profit" value={inr(totals.profit)} icon={TrendingUp}
          description={totals.averageDays !== null ? `Money back in ${totals.averageDays} days on average` : "Profit = sales − (paid + TDS)"} />
      </div>

      {showBy && (
        <Panel id="lorry-totals" title={`Lorries by ${showBy}`} action={<button type="button" className={btnGhost} onClick={downloadTotals} data-download-totals=""><Download className="h-4 w-4" />Download totals</button>}>
          <TotalsTable groups={groups} columns={SUM_COLUMNS} countLabel="Lorries" />
        </Panel>
      )}

      <Panel id="lorry-rows" title={`Lorry ledger${pos ? ` (${rows.length})` : ""}`}
        action={<button type="button" className={btnGhost} onClick={download} data-download-register=""><Download className="h-4 w-4" />Download</button>}>
        {pos === null ? <p className="px-3 py-6 text-sm text-slate">Loading…</p> : rows.length === 0 ? <p className="px-3 py-6 text-sm text-slate">No lorries (purchase orders) in this period.</p> : (
          // The wide table scrolls sideways; a lorry's ledger page stays the width of the box and in view (container units).
          <div className="@container overflow-x-auto">
            <table className="w-full text-sm" data-lorry-ledger="">
              <thead className="bg-ivory">
                <tr>
                  <th className={th} aria-label="Open" /><th className={th}>Lorry</th><th className={th}>PO date (start)</th><th className={th}>Vendor → customer</th>
                  <th className={thR}>Purchase</th><th className={thR}>Sales</th><th className={th}>Due</th><th className={th}>End (paid)</th>
                  <th className={thR}>Days</th><th className={thR}>Late</th><th className={thR}>Profit</th><th className={thR}>Running</th><th className={th}>Result</th>
                </tr>
              </thead>
              <tbody>
                {paged.rows.map((r) => (
                  <Fragment key={r.poId}>
                    <tr className={cn("cursor-pointer border-t border-border hover:bg-ivory/60", open.has(r.poId) && "bg-ivory/60")} onClick={() => toggle(r.poId)} data-lorry-row={r.poNumber}>
                      <td className={td}>{open.has(r.poId) ? <ChevronDown className="h-4 w-4 text-gold" /> : <ChevronRight className="h-4 w-4 text-slate" />}</td>
                      <td className={td}>
                        <span className="font-semibold text-navy">{r.poNumber}</span>
                        <span className="block text-[11px] text-slate">{r.invoices.length ? r.invoices.map((i) => i.number).join(", ") : "No sale invoice yet"}</span>
                      </td>
                      <td className={td}>{dmy(r.start)}{r.poCreatedAt && <span className="block text-[10px] text-slate">{`made ${dmyText(r.poCreatedAt)}`}</span>}</td>
                      <td className={cn(td, "max-w-[15rem]")}><span className="block truncate">{r.vendor}</span><span className="block truncate text-[11px] text-slate">{r.customer || "—"}</span></td>
                      <td className={tdR}>{inr(r.purchase)}</td>
                      <td className={tdR}>{inr(r.sales)}</td>
                      <td className={td}>{dmy(r.due)}</td>
                      <td className={td}>{r.end ? dmy(r.end) : r.open ? <span className="text-amber-800">Money due</span> : "—"}</td>
                      <td className={tdR}>{r.daysTaken ?? "—"}</td>
                      <td className={cn(tdR, (r.daysLate ?? 0) > 0 && "font-semibold text-danger")}>{r.daysLate ?? "—"}</td>
                      <td className={cn(tdR, "font-semibold", (r.profit ?? 0) < 0 && "text-danger")}>{inr(r.profit)}</td>
                      <td className={tdR}>{inr(r.running)}</td>
                      <td className={td}><span className={cn("rounded-full px-2 py-0.5 text-[11px] font-semibold", resultTone(r))}>{r.result}</span></td>
                    </tr>
                    {open.has(r.poId) && (
                      <tr className="border-t border-border bg-ivory/40">
                        <td colSpan={13} className="px-3 py-3"><div className="sticky left-3 w-[calc(100cqw-1.5rem)]"><LedgerPage row={r} linked={links[r.poNumber]} onRelink={relink} /></div></td>
                      </tr>
                    )}
                  </Fragment>
                ))}
                <tr className="border-t-2 border-navy bg-ivory font-bold text-navy">
                  <td className={td} colSpan={4}>{`Total · ${totals.lorries} lorries − ${totals.tot} T.O.T = ${totals.withProfit}`}</td>
                  <td className={tdR}>{inr(totals.purchase)}</td><td className={tdR}>{inr(totals.sales)}</td><td className={td} colSpan={2} />
                  <td className={tdR}>{totals.daysTaken}</td><td className={tdR}>{totals.daysLate}</td><td className={tdR}>{inr(totals.profit)}</td><td className={td} colSpan={2} />
                </tr>
              </tbody>
            </table>
          </div>
        )}
        {paged.pager}
        <p className="px-3 pb-3 pt-2 text-[11px] text-slate">
          Purchase = paid to the vendor + the TDS withheld. Sales = the sale invoice with GST (the customer's TDS is part of it). Profit = sales − purchase; 0 = rotation (T.O.T).
          The sale invoice is the one with the same number as the purchase order (PO-…0151 → INV-…0151, or sales order SO-…00151); open a lorry to link another.
        </p>
      </Panel>
    </PanelLayout>
  );
}

/** One lorry as the office's book page: purchase and payment made, sale and payments received, the dates and the result. */
function LedgerPage({ row: r, linked, onRelink }: { row: LorryRow; linked: string[] | undefined; onRelink: (po: string, invoices: string[] | null) => Promise<void> }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState((linked ?? r.invoices.map((i) => i.number)).join(", "));
  const invoiceTotal = r.invoices.reduce((a, i) => a + i.total, 0);
  const balance = r.invoices.reduce((a, i) => a + i.balance, 0);
  const matches = r.invoices.length > 0 && Math.abs(invoiceTotal - r.customerTds - r.received - balance) < 1;
  const line = (label: string, value: string, strong = false) => (
    <div className="flex justify-between gap-3 py-0.5"><span className="text-slate">{label}</span><span className={cn("text-right tabular-nums", strong && "font-semibold text-navy")}>{value}</span></div>
  );
  return (
    <div className="space-y-3" data-ledger-page={r.poNumber}>
      <div className="grid gap-3 lg:grid-cols-2">
        <section className="rounded-md border border-border bg-card p-3 text-xs">
          <h4 className="mb-1.5 text-[11px] font-bold uppercase tracking-wide text-gold">Purchase · {r.poNumber}</h4>
          {line("Vendor", r.vendor, true)}
          {line("PO date · made in Zoho", `${dmy(r.start)}${r.poCreatedAt ? ` · ${dmyText(r.poCreatedAt)}` : ""}`)}
          {line("Items", `${r.items || "—"}${r.quantity ? ` · ${r.quantity.toLocaleString("en-IN")}` : ""}${r.rate ? ` × ${inr(r.rate)}` : ""}`)}
          {line("Without GST", inr(r.purchaseWithoutGst))}
          {line("Paid to vendor", inr(r.paidToVendor))}
          {line("TDS withheld by us", inr(r.tds))}
          {line("Purchase (paid + TDS)", inr(r.purchase), true)}
          {line("Vendor bill", r.bills || "—")}
          <div className="mt-1.5 border-t border-border pt-1.5">
            <p className="mb-0.5 font-semibold text-navy">Payments made</p>
            {r.paymentsMade.length ? r.paymentsMade.map((p) => <p key={p.id || p.number} className="tabular-nums">{paymentText(p)}{p.account ? ` · ${p.account}` : ""}</p>)
              : <p className="text-slate">{r.vendorBalance === 0 ? "Paid (payment details still being read from Zoho)" : "None recorded in Zoho yet"}</p>}
          </div>
        </section>
        <section className="rounded-md border border-border bg-card p-3 text-xs">
          <h4 className="mb-1.5 text-[11px] font-bold uppercase tracking-wide text-gold">Sale · {r.invoices.map((i) => i.number).join(", ") || "not linked"}</h4>
          {r.invoices.length ? (
            <>
              {line("Customer", r.customer, true)}
              {r.invoices.map((i) => (
                <Fragment key={i.id}>
                  {line(`${i.number} · ${i.salesOrder || "no sales order"}`, `${dmy(i.date)}${i.createdAt ? ` · made ${dmyText(i.createdAt)}` : ""}`)}
                </Fragment>
              ))}
              {line("Without GST", inr(r.salesWithoutGst))}
              {line("Invoice amount (with GST)", inr(invoiceTotal), true)}
              {r.returns > 0 && line("Sales return", `− ${inr(r.returns)}`)}
              {line("TDS by customer", inr(r.customerTds))}
              {line("Received", inr(r.received))}
              {balance > 0.5 && line("Still due", inr(balance), true)}
              <p className={cn("mt-1 rounded px-2 py-1 tabular-nums", matches ? "bg-emerald-50 text-emerald-800" : "bg-amber-50 text-amber-900")} data-ledger-check="">
                {`${inr(invoiceTotal)} − TDS ${inr(r.customerTds)}${balance > 0.5 ? ` − due ${inr(balance)}` : ""} = ${inr(invoiceTotal - r.customerTds - balance)} · received ${inr(r.received)} ${matches ? "✓" : "(payments still being read from Zoho)"}`}
              </p>
              <div className="mt-1.5 border-t border-border pt-1.5">
                <p className="mb-0.5 font-semibold text-navy">Payments received</p>
                {r.receipts.length ? r.receipts.map((p, k) => <p key={`${p.number}-${k}`} className="tabular-nums">{paymentText(p)}</p>) : <p className="text-slate">None yet</p>}
              </div>
            </>
          ) : <p className="text-slate">No sale invoice with this number yet. Link one below.</p>}
        </section>
      </div>
      <div className="grid grid-cols-2 gap-2 rounded-md border border-navy/20 bg-card p-3 text-xs sm:grid-cols-4 lg:grid-cols-7">
        <Fact label="Start date" value={dmy(r.start)} />
        <Fact label="Due date" value={dmy(r.due)} />
        <Fact label="End date" value={r.end ? dmy(r.end) : r.open ? "Money due" : "—"} />
        <Fact label="Credit days" value={r.creditDays === null ? "—" : String(r.creditDays)} />
        <Fact label="Days taken" value={r.daysTaken === null ? "—" : String(r.daysTaken)} />
        <Fact label="Days late" value={r.daysLate === null ? "—" : String(r.daysLate)} tone={(r.daysLate ?? 0) > 0 ? "text-danger" : undefined} />
        <Fact label={r.tot ? "Rotation (T.O.T)" : "Profit"} value={inr(r.profit)} tone={(r.profit ?? 0) < 0 ? "text-danger" : "text-emerald-700"} />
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

function Fact({ label, value, tone }: { label: string; value: string; tone?: string | undefined }) {
  return (
    <div>
      <p className="text-[10px] font-semibold uppercase tracking-wide text-slate">{label}</p>
      <p className={cn("text-sm font-bold tabular-nums text-navy", tone)}>{value}</p>
    </div>
  );
}
