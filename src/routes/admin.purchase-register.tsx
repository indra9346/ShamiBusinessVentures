import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useZohoLive } from "@/hooks/use-zoho-live";
import { Download, IndianRupee, Landmark, Percent, ShoppingCart, Search } from "lucide-react";
import { toast } from "sonner";
import { PanelLayout } from "@/components/panel/PanelLayout";
import { Panel, StatCard, scrollToSection } from "@/components/panel/widgets";
import {
  PeriodPicker, ShowBySwitch, SyncBar, TotalsTable, btnGhost, dmy, inputCls, inr, syncedText, td, tdR, th, thR, totalsCsv, usePeriodPick, type ShowBy,
} from "@/components/reports/RegisterParts";
import { adminNav } from "@/lib/panel-nav";
import { downloadCSV } from "@/lib/export-utils";
import { groupTotals } from "@/lib/period-buckets";
import type { BillCopy, PurchaseOrder, ZohoContactLite } from "@/lib/purchase-orders";
import { loadBills, loadContacts, loadPurchaseOrders, loadPurchaseState, purchaseSyncMessage, syncPurchasesNow, type PurchaseSyncState } from "@/lib/registers-data";
import { PURCHASE_HEADERS, paymentText, purchaseCells, purchaseRows, purchaseTotals } from "@/lib/registers";
import { cn } from "@/lib/utils";

/*
 * Admin › Reports › Purchase register (client, 14 Dec 2026: the office's purchase sheet, "Date, name, Mob No, order
 * no, GST No & GST Treatment, amount without GST, total with GST, location"). Every Zoho purchase order of a day,
 * week, month, quarter or year with its GST, the TDS Zoho withheld (paid to the vendor + TDS = the order's value with
 * GST, as on the PO-0912260169 sheet) and its bills. Reads the server's copy of Zoho (no Zoho call to open).
 */
export const Route = createFileRoute("/admin/purchase-register")({
  head: () => ({ meta: [{ title: "Purchase register | Shami Admin" }, { name: "robots", content: "noindex" }] }),
  component: PurchaseRegister,
});

const PAGE = 100;
const SUM_KEYS = ["withoutGst", "gst", "withGst", "tds", "paid"] as const;
const SUM_COLUMNS = [
  { key: "withoutGst" as const, label: "Amount without GST" },
  { key: "gst" as const, label: "GST" },
  { key: "withGst" as const, label: "Total with GST" },
  { key: "tds" as const, label: "TDS withheld" },
  { key: "paid" as const, label: "Paid to vendor" },
];

function PurchaseRegister() {
  const pick = usePeriodPick("month");
  const { range, valid } = pick;
  const [pos, setPos] = useState<PurchaseOrder[] | null>(null);
  const [contacts, setContacts] = useState<Map<string, ZohoContactLite>>(new Map());
  const [bills, setBills] = useState<BillCopy[]>([]);
  const [state, setState] = useState<PurchaseSyncState | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [location, setLocation] = useState("");
  const [search, setSearch] = useState("");
  const [showBy, setShowBy] = useState<ShowBy>("");
  const [limit, setLimit] = useState(PAGE);

  const load = useCallback(async () => {
    if (!valid) return;
    try {
      const [p, c, s, b] = await Promise.all([loadPurchaseOrders(range.from, range.to), loadContacts(), loadPurchaseState(), loadBills(range.from)]);
      setPos(p); setContacts(c); setState(s); setBills(b); setFailed(null);
    } catch (cause) {
      setFailed(cause instanceof Error ? cause.message : "could not read");
      setPos([]);
    }
  }, [range.from, range.to, valid]);
  // Zoho changes show by themselves (client, 14 Dec 2026: "2-way sync accurately in realtime").
  const live = useZohoLive(load);
  useEffect(() => { setPos(null); setLimit(PAGE); void load(); }, [load]);
  const [opened, setOpened] = useState(false);
  useEffect(() => {
    if (opened) return;
    setOpened(true);
    void syncPurchasesNow(false, true).then((r) => { if ((r.purchases?.changed ?? 0) + (r.purchases?.read ?? 0) + (r.purchases?.bills?.changed ?? 0) > 0) void load(); }).catch(() => undefined);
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
  const rows = useMemo(() => purchaseRows(all, contacts, { from: range.from, to: range.to, location, search }, bills), [all, contacts, range.from, range.to, location, search, bills]);
  const totals = purchaseTotals(rows);
  const locations = [...new Set(all.map((p) => p.location).filter(Boolean))].sort();
  const groups = useMemo(() => (showBy ? groupTotals(rows, (r) => r.date, showBy, SUM_KEYS,
    (r) => ({ withoutGst: r.withoutGst, gst: r.gst, withGst: r.withGst ?? r.paid, tds: r.tds, paid: r.paid }), { from: range.from, to: range.to }) : []),
  [rows, showBy, range.from, range.to]);
  const slug = `${range.from}-to-${range.to}`;

  const download = () => {
    if (!rows.length) { toast.error("No purchases in this period"); return; }
    downloadCSV(`purchase-register-${slug}.csv`, PURCHASE_HEADERS, rows.map(purchaseCells));
  };
  const downloadTotals = () => {
    if (!showBy) return;
    const { headers, rows: cells } = totalsCsv(groups, SUM_COLUMNS, "Purchase orders");
    downloadCSV(`purchase-register-by-${showBy}-${slug}.csv`, headers, cells);
  };

  return (
    <PanelLayout items={adminNav} tone="admin" title="Purchase register" subtitle="Every Zoho purchase order, by day, week or month, with GST, TDS withheld and the vendor's details">
      {failed && <p role="alert" className="mb-4 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">{`Purchase copy could not be read (${failed}).`}</p>}
      <SyncBar live={live} text={syncedText(state?.lastRunAt ?? "", state?.lastRunBy ?? "", "Purchase orders", 30)} problem={state?.lastError} syncing={syncing}
        onSync={() => void sync(false)} onFull={() => void sync(true)} />

      <PeriodPicker pick={pick}>
        <div className="flex flex-wrap items-center gap-2">
          <select aria-label="Location" value={location} onChange={(e) => setLocation(e.target.value)} className={inputCls}>
            <option value="">All locations</option>
            {locations.map((l) => <option key={l} value={l}>{l}</option>)}
          </select>
          <div className="relative min-w-[14rem] flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Vendor, PO no., bill no., mobile, GSTIN" aria-label="Search purchases" className={cn(inputCls, "w-full pl-8")} />
          </div>
        </div>
        <ShowBySwitch value={showBy} onChange={setShowBy} />
      </PeriodPicker>

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard onClick={() => scrollToSection("purchase-rows")} label="Purchase orders" value={String(totals.orders)} icon={ShoppingCart} highlight
          description={`${totals.quantity.toLocaleString("en-IN")} quantity · ${range.label}`} />
        <StatCard onClick={() => scrollToSection("purchase-rows")} label="Purchases without GST" value={inr(totals.withoutGst)} icon={IndianRupee} description="Taxable value" />
        <StatCard onClick={() => scrollToSection("purchase-rows")} label="GST on purchases" value={inr(totals.gst)} icon={Percent} description={`With GST ${inr(totals.withGst)}`} />
        <StatCard onClick={() => scrollToSection("purchase-rows")} label="TDS withheld" value={inr(totals.tds)} icon={Landmark} description={`Paid to vendors ${inr(totals.paid)}`} />
      </div>
      {totals.unread > 0 && <p className="mb-3 text-xs font-semibold text-amber-800">{`${totals.unread} purchase orders are still being read from Zoho (GST and TDS show "—"). Press Sync with Zoho.`}</p>}

      {showBy && (
        <Panel id="purchase-totals" title={`Purchases by ${showBy}`} action={<button type="button" className={btnGhost} onClick={downloadTotals} data-download-totals=""><Download className="h-4 w-4" />Download totals</button>}>
          <TotalsTable groups={groups} columns={SUM_COLUMNS} countLabel="Orders" />
        </Panel>
      )}

      <Panel id="purchase-rows" title={`Purchase register${pos ? ` (${rows.length})` : ""}`}
        action={<button type="button" className={btnGhost} onClick={download} data-download-register=""><Download className="h-4 w-4" />Download</button>}>
        {pos === null ? <p className="px-3 py-6 text-sm text-slate">Loading…</p> : rows.length === 0 ? <p className="px-3 py-6 text-sm text-slate">No purchase orders in this period.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm" data-purchase-register="">
              <thead className="bg-ivory">
                <tr>
                  <th className={th}>Date</th><th className={th}>Vendor</th><th className={th}>Mobile</th><th className={th}>PO no.</th>
                  <th className={th}>GSTIN</th><th className={th}>GST treatment</th><th className={thR}>Without GST</th><th className={thR}>GST</th>
                  <th className={thR}>With GST</th><th className={thR}>TDS</th><th className={thR}>Paid to vendor</th><th className={th}>Location</th>
                  <th className={th}>Bill</th><th className={th}>Payment made</th>
                </tr>
              </thead>
              <tbody>
                {rows.slice(0, limit).map((r) => (
                  <tr key={r.id} className="border-t border-border" data-purchase-row={r.number}>
                    <td className={td}>{dmy(r.date)}{r.createdAt && <span className="block text-[10px] text-slate">{`made ${r.createdAt.slice(11)}`}</span>}</td>
                    <td className={cn(td, "max-w-[16rem] truncate font-semibold text-navy")} title={r.vendor}>{r.vendor}</td>
                    <td className={td}>{r.mobile || "—"}</td>
                    <td className={td}>{r.number}</td>
                    <td className={cn(td, "font-mono text-xs")}>{r.gstin || "—"}</td>
                    <td className={cn(td, "text-xs")}>{r.gstTreatment || "—"}</td>
                    <td className={tdR}>{inr(r.withoutGst)}</td>
                    <td className={tdR}>{inr(r.gst)}</td>
                    <td className={cn(tdR, "font-semibold")}>{inr(r.withGst)}</td>
                    <td className={tdR}>{r.tds ? inr(r.tds) : r.tds === null ? "—" : "₹0.00"}</td>
                    <td className={tdR}>{inr(r.paid)}</td>
                    <td className={td}>{r.location}</td>
                    <td className={cn(td, "text-xs")}>{r.bills ? `${r.bills} · ${r.billStatus}` : r.billStatus || "—"}</td>
                    <td className={cn(td, "text-xs")}>{r.payments.length ? r.payments.map((x) => <span key={x.id || x.number} className="block">{paymentText(x)}</span>) : "—"}</td>
                  </tr>
                ))}
                <tr className="border-t-2 border-navy bg-ivory font-bold text-navy">
                  <td className={td} colSpan={6}>{`Total · ${totals.orders} purchase orders`}</td>
                  <td className={tdR}>{inr(totals.withoutGst)}</td><td className={tdR}>{inr(totals.gst)}</td><td className={tdR}>{inr(totals.withGst)}</td>
                  <td className={tdR}>{inr(totals.tds)}</td><td className={tdR}>{inr(totals.paid)}</td><td className={td} colSpan={3} />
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
