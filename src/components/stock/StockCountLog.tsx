import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Boxes, CheckCheck, ClipboardCheck, Download, RefreshCw, Scale } from "lucide-react";
import { Panel, scrollToSection, StatCard } from "@/components/panel/widgets";
import { usePaged } from "@/components/panel/pager";
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";
import { downloadCSV } from "@/lib/export-utils";
import { indiaTime } from "@/lib/attendance";
import { monthLabel, monthStart } from "@/lib/partners";
import { CountTicks, TickLegend } from "@/components/stock/CountTicks";
import { STOCK_COUNTS_SEEN_EVENT } from "@/hooks/use-stock-count-alerts";
import { COUNT_TICK_TEXT, countTick, stockCountDifference, stockCountReasonLabel, stockDifferenceText, stockNumbersAt, type CountBatch } from "@/lib/stock-counts";
import { cn } from "@/lib/utils";

/*
 * Godown stock counts by godown staff and channel partners: who counted what, against Zoho's stock at that moment.
 * Shared by Admin > Stock Counts (every godown; head office marks counts checked) and the partner panel (the database
 * shows a partner only their godown's counts, read only).
 *
 * Changed 9 Dec 2026 (owner: "it is not for inventory changes, it is to match godown stock and tally stock, and give an
 * option to mark checked in the admin panel"): a count changes nothing; the list shows Zoho's stock, the count and the
 * difference, and head office marks each count checked (one at a time or the ticked ones together). Counts before
 * 9 Dec changed Zoho (the old way) and say so; head office deleted those Zoho adjustments on 9 Dec.
 *
 * Changed 14 Dec 2026 (client: "this should come to know and see the data just by the admin and make it mark … after
 * marked by admin it should become double tick like in WhatsApp … as viewed"): each count shows ✓ sent, ✓✓ seen by head
 * office, blue ✓✓ checked. Counts head office has on screen here are marked seen (the counter's ✓ turns ✓✓), and each
 * count shows the stock no. (batches) of that product at that godown when it was counted.
 */

type StockCount = Database["public"]["Tables"]["stock_counts"]["Row"];
type Show = "all" | "unchecked" | "checked";

const nextMonth = (month: string) => {
  const [year, mon] = month.split("-").map(Number);
  return new Date(Date.UTC(year!, mon!, 1)).toISOString().slice(0, 10);
};
const fmt = (value: number) => (Number.isInteger(value) ? String(value) : value.toFixed(2));
const when = (iso: string) => `${new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" })} ${indiaTime(iso)}`;

export function StockCountLog({ godowns, canCheck = false }: { godowns: { id: string; name: string }[]; canCheck?: boolean }) {
  const [month, setMonth] = useState(monthStart());
  const [godownId, setGodownId] = useState("all");
  const [show, setShow] = useState<Show>("all");
  const [differencesOnly, setDifferencesOnly] = useState(false);
  const [rows, setRows] = useState<StockCount[] | null>(null);
  const [error, setError] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [batches, setBatches] = useState<CountBatch[]>([]);

  const load = useCallback(async () => {
    const { data, error: readError } = await supabase.from("stock_counts").select("*")
      .gte("created_at", `${month}T00:00:00+05:30`).lt("created_at", `${nextMonth(month)}T00:00:00+05:30`)
      .order("created_at", { ascending: false }).limit(1000);
    setError(readError ? (/does not exist|schema cache/i.test(readError.message) ? "Stock counts are not set up in the database yet (migration 20261031150000_godown_stock_counts)." : readError.message) : "");
    setRows((data as StockCount[] | null) ?? []);
  }, [month]);
  // The stock no. of each count: the batches of that product at that godown then (a partner may not read batches: none shown).
  useEffect(() => {
    void supabase.from("batches").select("batch_code,product_id,branch_id,created_at,purchase_date,depleted_at").limit(5000).then(({ data }) => {
      setBatches((data ?? []).map((b) => {
        // A batch made from the bill after the goods came in counts from the bill's date.
        const billDay = b.purchase_date ? `${b.purchase_date}T00:00:00+05:30` : "";
        const since = billDay && Date.parse(billDay) < Date.parse(b.created_at) ? billDay : b.created_at;
        return { code: b.batch_code ?? "", productId: b.product_id ?? "", branchId: b.branch_id ?? "", createdAt: since, depletedAt: b.depleted_at };
      }));
    });
  }, []);
  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 60_000);
    return () => clearInterval(timer);
  }, [load]);

  const godownName = useMemo(() => new Map(godowns.map((godown) => [godown.id, godown.name])), [godowns]);
  const all = rows ?? [];
  const shown = all.filter((row) => (godownId === "all" || row.branch_id === godownId)
    && (show === "all" || (show === "checked") === Boolean(row.checked_at))
    && (!differencesOnly || stockCountDifference(row) !== 0));
  const unchecked = all.filter((row) => !row.checked_at).length;
  const differences = all.filter((row) => stockCountDifference(row) !== 0).length;
  const pickable = shown.filter((row) => !row.checked_at);
  const pickedShown = pickable.filter((row) => picked.has(row.id));
  // Zoho-style pages: the admin picks how many counts a page shows (bottom right). Ticking all still ticks every count listed.
  const paged = usePaged(shown, "stock-counts", 50);
  // Head office has these counts on screen: mark them seen, so the counter's ✓ turns ✓✓ (after a moment, not on a flick past).
  const unseenOnScreen = canCheck ? paged.rows.filter((row) => !row.seen_at).map((row) => row.id).join(",") : "";
  useEffect(() => {
    if (!unseenOnScreen) return;
    const timer = setTimeout(() => {
      void supabase.rpc("admin_seen_stock_counts", { _ids: unseenOnScreen.split(",") }).then(({ error: seenError }) => {
        if (seenError) return; // before the 14 Dec 2026 database update: nothing to mark
        void load();
        window.dispatchEvent(new Event(STOCK_COUNTS_SEEN_EVENT));
      });
    }, 1500);
    return () => clearTimeout(timer);
  }, [unseenOnScreen]);
  // The cards count every godown this month, so they open the list without a godown filter.
  const openList = (next: Show, onlyDifferences: boolean) => {
    setGodownId("all");
    setShow(next);
    setDifferencesOnly(onlyDifferences);
    scrollToSection("stock-counts");
  };

  const mark = async (ids: string[], checked: boolean) => {
    if (!ids.length || busy) return;
    setBusy(true);
    try {
      const { data, error: markError } = await supabase.rpc("admin_check_stock_counts", { _ids: ids, _checked: checked, _note: "" });
      if (markError) throw new Error(markError.message);
      toast.success(checked ? `Marked checked: ${Number(data ?? 0)}` : "Marked not checked");
      setPicked(new Set());
      await load();
    } catch (cause) {
      toast.error(checked ? "Could not mark checked" : "Could not undo", { description: cause instanceof Error ? cause.message : undefined });
    } finally {
      setBusy(false);
    }
  };

  const exportCsv = () => downloadCSV(`stock-counts-${month.slice(0, 7)}.csv`,
    ["Date", "Time", "Godown", "Product", "Stock no.", "Zoho stock", "Counted", "Sold, waiting for pickup", "Sold, not counted", "Difference", "Result", "Reason", "Note", "Counted by",
      "Big difference", "Ticks", "Seen by", "Seen at", "Checked", "Checked by", "Checked at", "Check note", "Kind", "Zoho adjustment", "Zoho adjustment deleted"],
    shown.map((row) => {
      const difference = stockCountDifference(row);
      return [new Date(row.created_at).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" }), indiaTime(row.created_at), godownName.get(row.branch_id) ?? row.branch_id,
        row.product_name, stockNumbersAt(batches, row).join(", "), Number(row.zoho_physical_before), Number(row.counted), Number(row.sold_waiting ?? 0), Number(row.sold_not_counted ?? 0), difference, stockDifferenceText(difference),
        stockCountReasonLabel(row.reason), row.note, row.counted_by_name, row.flagged ? "Yes" : "", COUNT_TICK_TEXT[countTick(row)], row.seen_by_name ?? "",
        row.seen_at ? when(row.seen_at) : "", row.checked_at ? "Yes" : "No", row.checked_by_name ?? "",
        row.checked_at ? when(row.checked_at) : "", row.check_note ?? "", row.kind === "adjustment" ? "Old: changed Zoho" : "Check",
        row.zoho_adjustment_id, row.zoho_adjustment_deleted ? "Yes" : ""];
    }));

  return (
    <div className="space-y-6">
      {error && <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard onClick={() => openList("all", false)} label={`Stock counts · ${monthLabel(month)}`} value={String(all.length)} icon={Boxes} />
        <StatCard onClick={() => openList("unchecked", false)} label="Not checked" value={String(unchecked)} icon={ClipboardCheck} description="Match with Zoho, then mark checked" />
        <StatCard onClick={() => openList("all", true)} label="Differences from Zoho" value={String(differences)} icon={Scale} description="Count not the same as Zoho" />
        <StatCard onClick={() => openList("all", false)} label="Godowns counting" value={String(new Set(all.map((row) => row.branch_id)).size)} icon={RefreshCw} />
      </div>
      <Panel id="stock-counts" title={`Stock counts by godowns · ${monthLabel(month)}`} action={
        <>
          <input type="month" value={month.slice(0, 7)} max={monthStart().slice(0, 7)} aria-label="Month"
            onChange={(event) => { if (event.target.value) { setMonth(`${event.target.value}-01`); setPicked(new Set()); } }} className="h-9 rounded-md border border-input bg-white px-2 text-sm" />
          {godowns.length > 1 && (
            <select value={godownId} onChange={(event) => setGodownId(event.target.value)} aria-label="Godown" className="h-9 rounded-md border border-input bg-white px-2 text-sm">
              <option value="all">All godowns</option>
              {godowns.map((godown) => <option key={godown.id} value={godown.id}>{godown.name}</option>)}
            </select>
          )}
          <select value={show} onChange={(event) => setShow(event.target.value as Show)} aria-label="Checked" className="h-9 rounded-md border border-input bg-white px-2 text-sm">
            <option value="all">Checked and not checked</option>
            <option value="unchecked">Not checked</option>
            <option value="checked">Checked</option>
          </select>
          <label className="flex items-center gap-1.5 text-sm text-navy"><input type="checkbox" checked={differencesOnly} onChange={(event) => setDifferencesOnly(event.target.checked)} /> Differences only</label>
          <button type="button" onClick={exportCsv} className="inline-flex h-9 items-center gap-1.5 rounded-md border border-border px-3 text-sm font-semibold text-navy"><Download className="h-4 w-4" /> CSV</button>
        </>
      }>
        <p className="mb-2 text-xs text-slate">Staff and channel partners count the packs on the godown floor. A count does not change stock in Zoho or on the website: match it with Zoho's stock here, then mark it checked. Updates every minute.</p>
        <p className="mb-2 text-xs text-slate">Zoho stock is the godown's stock in Zoho when the count was saved, with bags already sold and waiting for pickup. Sold bags the counter did not count are added to the count before comparing.</p>
        <p className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate" data-tick-legend>
          <span>The counter sees:</span>
          <TickLegend />
          <span>Counts on screen here are marked seen.</span>
        </p>
        <p className="mb-3 text-xs text-slate">Counts before 9 Dec 2026 changed Zoho with an inventory adjustment (the old way). Head office deleted those adjustments in Zoho on 9 Dec 2026.</p>
        {canCheck && pickable.length > 0 && (
          <div className="mb-3 flex flex-wrap items-center gap-2" data-check-bar>
            <label className="flex items-center gap-1.5 text-sm text-navy">
              <input type="checkbox" aria-label="Tick all not checked" checked={pickedShown.length === pickable.length}
                onChange={(event) => setPicked(event.target.checked ? new Set(pickable.map((row) => row.id)) : new Set())} />
              {`Tick all not checked (${pickable.length})`}
            </label>
            <button type="button" disabled={busy || pickedShown.length === 0} onClick={() => void mark(pickedShown.map((row) => row.id), true)}
              className="inline-flex h-9 items-center gap-1.5 rounded-md bg-navy px-3 text-sm font-bold text-white disabled:opacity-50">
              <CheckCheck className="h-4 w-4" /> {`Mark ticked checked (${pickedShown.length})`}
            </button>
          </div>
        )}
        {rows === null ? <p className="flex items-center gap-2 text-sm text-slate"><RefreshCw className="h-4 w-4 animate-spin" /> Loading…</p>
          : shown.length === 0 ? <p className="text-sm text-slate">No stock counts.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[980px] text-sm">
              <thead><tr className="border-b border-border text-left text-xs uppercase tracking-wider text-slate">
                {canCheck && <th className="py-2 pr-2"><span className="sr-only">Tick</span></th>}
                <th className="py-2 pr-3">When</th><th className="py-2 pr-3">Godown</th><th className="py-2 pr-3">Product</th>
                <th className="py-2 pr-3 text-right">Zoho stock</th><th className="py-2 pr-3 text-right">Counted</th><th className="py-2 pr-3 text-right">Difference</th>
                <th className="py-2 pr-3">Reason</th><th className="py-2 pr-3">Counted by</th><th className="py-2">Checked</th>
              </tr></thead>
              <tbody>
                {paged.rows.map((row) => {
                  const difference = stockCountDifference(row);
                  const notCounted = Number(row.sold_not_counted ?? 0);
                  return (
                    <tr key={row.id} data-stock-count={row.id} data-new={!row.seen_at ? "" : undefined}
                      className={cn("border-b border-border/60 last:border-0", !row.seen_at ? "bg-sky-50/80" : !row.checked_at && difference !== 0 && "bg-amber-50/70")}>
                      {canCheck && (
                        <td className="py-2 pr-2">
                          {!row.checked_at && <input type="checkbox" aria-label={`Tick ${row.product_name} ${when(row.created_at)}`} checked={picked.has(row.id)}
                            onChange={(event) => { const next = new Set(picked); if (event.target.checked) next.add(row.id); else next.delete(row.id); setPicked(next); }} />}
                        </td>
                      )}
                      <td className="py-2 pr-3 text-xs text-slate">{when(row.created_at)}</td>
                      <td className="py-2 pr-3">{godownName.get(row.branch_id) ?? row.branch_id}</td>
                      <td className="py-2 pr-3 font-semibold text-charcoal">{row.product_name}
                        {!row.seen_at && <span className="ml-1.5 rounded bg-sky-600 px-1.5 py-0.5 text-[10px] font-bold uppercase text-white" data-new-pill>New</span>}
                        {row.flagged && <span className="ml-1.5 rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-semibold text-amber-900">Big difference</span>}
                        {(() => {
                          const codes = stockNumbersAt(batches, row);
                          return codes.length ? <span className="mt-0.5 block text-[11px] font-semibold text-slate-700" data-count-stock-no>{`Stock no. ${codes.slice(-3).join(", ")}`}</span> : null;
                        })()}
                        {row.kind === "adjustment" && (
                          <span className="mt-0.5 block text-[11px] font-normal text-slate" data-old-way>
                            {row.zoho_adjustment_deleted ? "Old way: changed Zoho · adjustment deleted in Zoho" : "Old way: changed Zoho"}
                          </span>
                        )}
                      </td>
                      <td className="py-2 pr-3 text-right tabular-nums">{fmt(Number(row.zoho_physical_before))}</td>
                      <td className="py-2 pr-3 text-right font-bold tabular-nums text-navy">{fmt(Number(row.counted))}
                        {notCounted > 0 && <span className="block text-[11px] font-semibold text-sky-800">{`+ ${fmt(notCounted)} sold, waiting for pickup (not counted)`}</span>}</td>
                      <td className={cn("py-2 pr-3 text-right text-xs font-semibold", difference === 0 ? "text-emerald-700" : difference < 0 ? "text-red-700" : "text-amber-800")} data-difference>
                        {stockDifferenceText(difference)}
                      </td>
                      <td className="py-2 pr-3 text-xs">{stockCountReasonLabel(row.reason)}{row.note && <span className="block text-slate">{row.note}</span>}</td>
                      <td className="py-2 pr-3 text-xs">{row.counted_by_name}</td>
                      <td className="py-2 text-xs" data-checked={row.checked_at ? "yes" : "no"}>
                        {row.checked_at ? (
                          <span className="flex flex-col gap-0.5">
                            <CountTicks row={row} />
                            <span className="font-semibold text-sky-700">Checked</span>
                            <span className="text-slate">{`${row.checked_by_name} · ${when(row.checked_at)}`}</span>
                            {row.check_note && <span className="text-slate">{row.check_note}</span>}
                            {canCheck && <button type="button" disabled={busy} onClick={() => void mark([row.id], false)} className="self-start text-[11px] font-semibold text-slate underline">Undo</button>}
                          </span>
                        ) : canCheck ? (
                          <span className="flex flex-col items-start gap-1">
                            <CountTicks row={row} label />
                            <button type="button" disabled={busy} onClick={() => void mark([row.id], true)} data-mark-checked
                              className="inline-flex items-center gap-1 rounded-md border border-navy px-2 py-1 text-xs font-bold text-navy disabled:opacity-50">
                              <CheckCheck className="h-3.5 w-3.5" /> Mark checked
                            </button>
                          </span>
                        ) : <CountTicks row={row} label />}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {rows !== null && paged.pager}
      </Panel>
    </div>
  );
}
