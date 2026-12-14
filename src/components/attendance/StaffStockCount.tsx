import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, Boxes, CheckCircle2, PackageCheck, RefreshCw, Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";
import { indiaTime } from "@/lib/attendance";
import {
  STOCK_COUNT_REASONS, dailyCountStatus, indiaDayStartIso, stockCountDifference, stockCountProblem, stockCountReasonLabel,
  stockDifferenceText, type SoldWaitingOrder, type StockCountReason,
} from "@/lib/stock-counts";
import { cn } from "@/lib/utils";
import { CountTicks, TickLegend } from "@/components/stock/CountTicks";

/*
 * The staff app's "Godown stock": every active employee counts the packs on their godown's floor
 * and enters the number. The server corrects Zoho first and only then the website (submitStockCount),
 * so the stock admin and customers see is the stock Zoho has.
 * Changed 7 Dec 2026 (owner: "channel partner need option to update physical stock every day"): the godown's channel
 * partner counts here too (partner app, Count stock), and the list says what is counted today and what is left.
 * Changed 8 Dec 2026 (owner: Challakere counted 53 bags of Sugar S1 and the website showed 0): bags already sold and
 * waiting for pickup are listed when counting, and the counter says for each order whether they were counted. Each item
 * shows what the website can sell, and the sold bags waiting.
 * Changed 9 Dec 2026 (owner: "it is not for inventory changes, it is to match godown stock and tally stock"): a count
 * changes nothing in Zoho or on the website. It is saved next to Zoho's stock for head office, who marks it checked;
 * the counter sees the difference after saving and whether head office has checked it.
 * Changed 14 Dec 2026 (client: "after marked by admin it should become double tick like in WhatsApp"): each count shows
 * ✓ sent, ✓✓ seen by head office, blue ✓✓ checked by head office.
 */
type TodayCount = { product_id: string; created_at: string; counted: number; counted_by_name: string; seen_at?: string | null; seen_by_name?: string; checked_at?: string | null; checked_by_name?: string };

type StockCount = Database["public"]["Tables"]["stock_counts"]["Row"];
type Item = { id: string; name: string; category: string; sku: string; size: string; stock: number };
type Waiting = Record<string, { bags: number; orders: number }>;

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

export function StaffStockCount({ branchId }: { branchId: string }) {
  const [items, setItems] = useState<Item[] | null>(null);
  const [counts, setCounts] = useState<StockCount[]>([]);
  const [today, setToday] = useState<TodayCount[]>([]);
  const [waiting, setWaiting] = useState<Waiting>({});
  const [leftOnly, setLeftOnly] = useState(false);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("All");
  const [open, setOpen] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [products, stock, recent, todays] = await Promise.all([
      supabase.from("catalog_products").select("id,vendor_id,payload"),
      supabase.from("branch_stock").select("product_id,stock").eq("branch_id", branchId),
      supabase.from("stock_counts").select("*").eq("branch_id", branchId).order("created_at", { ascending: false }).limit(10),
      // Today's counts here (India day), by anyone: what is counted today and what is left.
      supabase.from("stock_counts").select("*").eq("branch_id", branchId)
        .gte("created_at", indiaDayStartIso()).order("created_at", { ascending: false }).limit(2000),
    ]);
    setToday(((todays.data ?? []) as TodayCount[]).map((row) => ({ ...row, counted: Number(row.counted) })));
    const stockOf = new Map((stock.data ?? []).map((row) => [row.product_id, Number(row.stock) || 0]));
    setItems((products.data ?? [])
      .filter((row) => !String(row.vendor_id ?? "").startsWith("zoho:"))
      .map((row) => {
        const payload = (row.payload ?? {}) as Record<string, unknown>;
        return {
          id: row.id, name: text(payload["name"]) || row.id, category: text(payload["category"]) || "Other",
          sku: text(payload["sku"]), size: text(payload["weight"]) || text(payload["unit"]), stock: stockOf.get(row.id) ?? 0,
        };
      })
      .sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name)));
    setCounts((recent.data as StockCount[] | null) ?? []);
    // Sold bags waiting for pickup, per item (a hint; the count form reads Zoho for the exact orders).
    try {
      const { getStockCountWaiting } = await import("@/lib/zoho-commerce.functions");
      setWaiting((await getStockCountWaiting({ data: {} })).byProduct);
    } catch {
      setWaiting({});
    }
  }, [branchId]);
  useEffect(() => {
    void load();
    // Every minute: head office's ✓✓ (seen) and blue ✓✓ (checked) show without reloading the page.
    const timer = setInterval(() => void load(), 60_000);
    return () => clearInterval(timer);
  }, [load]);

  const categories = useMemo(() => ["All", ...new Set((items ?? []).map((item) => item.category))], [items]);
  const status = useMemo(() => dailyCountStatus((items ?? []).map((item) => item.id), today), [items, today]);
  const shown = (items ?? []).filter((item) => (category === "All" || item.category === category)
    && (!leftOnly || !status.latest.has(item.id))
    && (!query.trim() || `${item.name} ${item.sku}`.toLowerCase().includes(query.trim().toLowerCase())));

  return (
    <section className="rounded-2xl border border-border bg-card p-4 shadow-sm">
      <h2 className="flex items-center gap-2 text-sm font-bold text-navy"><Boxes className="h-4 w-4" /> Godown stock</h2>
      <p className="mt-1 text-xs text-slate">Count the packs on the godown floor and enter the number. Head office matches your count with Zoho's stock. Your count does not change stock in Zoho or on the website.</p>
      <p className="mt-1 text-xs text-slate">The number on the right is what the website can sell. Bags already sold and waiting for pickup are not in it.</p>
      {items !== null && status.total > 0 && (
        <div className="mt-3 rounded-lg border border-border bg-ivory/60 p-3" role="status" aria-label="Today's count">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <p className="text-sm font-bold text-navy">{`Counted today: ${status.done} of ${status.total} items`}</p>
            {status.left === 0
              ? <p className="text-xs font-semibold text-emerald-700">All items counted today</p>
              : <button type="button" aria-pressed={leftOnly} onClick={() => setLeftOnly(!leftOnly)}
                  className={cn("rounded-full border px-3 py-1 text-xs font-semibold", leftOnly ? "border-amber-600 bg-amber-100 text-amber-900" : "border-amber-300 text-amber-800")}>
                  {`Not counted today (${status.left})`}
                </button>}
          </div>
          <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-200" aria-hidden>
            <div className="h-full rounded-full bg-emerald-600" style={{ width: `${Math.round((status.done / Math.max(1, status.total)) * 100)}%` }} />
          </div>
        </div>
      )}
      <div className="mt-3 flex items-center gap-2 rounded-lg border border-input bg-white px-2">
        <Search className="h-4 w-4 shrink-0 text-slate" />
        <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search products" aria-label="Search products"
          className="h-10 w-full bg-transparent text-sm outline-none" />
      </div>
      <div className="mt-2 flex gap-1.5 overflow-x-auto pb-1">
        {categories.map((name) => (
          <button key={name} type="button" onClick={() => setCategory(name)}
            className={cn("shrink-0 rounded-full border px-3 py-1 text-xs font-semibold", category === name ? "border-navy bg-navy text-white" : "border-border text-navy")}>
            {name}
          </button>
        ))}
      </div>
      {items === null ? (
        <p className="mt-3 flex items-center gap-2 text-sm text-slate"><RefreshCw className="h-4 w-4 animate-spin" /> Loading…</p>
      ) : (
        <ul className="mt-2 divide-y divide-border">
          {shown.length === 0 && <li className="py-3 text-sm text-slate">No products found.</li>}
          {shown.map((item) => {
            const sold = waiting[item.id];
            return (
              <li key={item.id} className="py-2.5" data-count-item={item.id}>
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-charcoal">{item.name}</p>
                    <p className="text-xs text-slate">{[item.size, item.sku].filter(Boolean).join(" · ")}</p>
                    {(() => {
                      const last = status.latest.get(item.id);
                      return last
                        ? <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[11px] font-semibold text-emerald-700" data-counted-today>
                            <CheckCircle2 className="h-3 w-3" />{`Counted today ${indiaTime(last.created_at)} · ${last.counted} · ${last.counted_by_name || "—"}`}
                            <CountTicks row={last} />
                          </p>
                        : <p className="mt-0.5 text-[11px] font-semibold text-amber-800">Not counted today</p>;
                    })()}
                    {sold && sold.bags > 0 && (
                      <p className="mt-0.5 flex items-center gap-1 text-[11px] font-semibold text-sky-800" data-sold-waiting>
                        <PackageCheck className="h-3 w-3" />{`Sold, waiting for pickup: ${sold.bags}`}
                      </p>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="text-right text-xs text-slate"><span className="block text-base font-extrabold text-navy">{item.stock}</span>on website</span>
                    {open !== item.id && (
                      <button type="button" onClick={() => setOpen(item.id)} className="rounded-md border border-navy px-2.5 py-1.5 text-xs font-bold text-navy">Enter count</button>
                    )}
                  </div>
                </div>
                {open === item.id && <CountForm item={item} onClose={() => setOpen(null)} onSaved={async () => { setOpen(null); await load(); }} />}
              </li>
            );
          })}
        </ul>
      )}
      {counts.length > 0 && (
        <div className="mt-4 border-t border-border pt-3">
          <h3 className="mb-1 text-xs font-bold uppercase tracking-wider text-slate">Recent stock counts at this godown</h3>
          <p className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate" data-tick-legend><TickLegend /></p>
          <ul className="space-y-2 text-sm">
            {counts.map((count) => {
              const notCounted = Number(count.sold_not_counted ?? 0);
              const difference = stockCountDifference(count);
              return (
                <li key={count.id} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5" data-recent-count>
                  <span className="font-semibold text-charcoal">{count.product_name}</span>
                  <span className="text-xs text-slate">{`Zoho ${Number(count.zoho_physical_before)} · counted ${Number(count.counted)} · ${count.counted_by_name} · ${new Date(count.created_at).toLocaleDateString("en-IN", { day: "numeric", month: "short" })} ${indiaTime(count.created_at)}`}</span>
                  {notCounted > 0 && <span className="w-full text-[11px] text-sky-800">{`+ ${notCounted} sold, waiting for pickup (not counted)`}</span>}
                  <span className={cn("text-[11px] font-semibold", difference === 0 ? "text-emerald-700" : difference < 0 ? "text-red-700" : "text-amber-800")}>{stockDifferenceText(difference)}</span>
                  <CountTicks row={count} label className="w-full" />
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}

type Saved = { productName: string; counted: number; zohoStock: number; found: number; difference: number; flagged: boolean; soldWaiting: number; soldNotCounted: number };

function CountForm({ item, onClose, onSaved }: { item: Item; onClose: () => void; onSaved: () => Promise<void> }) {
  const [value, setValue] = useState("");
  const [reason, setReason] = useState<StockCountReason>("daily_count");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Saved | null>(null);
  // Sold bags Zoho still has on the floor for this item (read from Zoho), and the counter's answer for each order.
  const [sold, setSold] = useState<SoldWaitingOrder[] | null>(null);
  const [soldError, setSoldError] = useState("");
  const [answers, setAnswers] = useState<Record<string, boolean>>({});

  const loadSold = useCallback(async () => {
    setSold(null);
    setSoldError("");
    try {
      const { getStockCountWaiting } = await import("@/lib/zoho-commerce.functions");
      const read = await getStockCountWaiting({ data: { productId: item.id } });
      setSold(read.orders);
      setAnswers((before) => Object.fromEntries(read.orders.filter((order) => order.orderId in before).map((order) => [order.orderId, before[order.orderId]!])));
    } catch (cause) {
      setSoldError(cause instanceof Error ? cause.message : "Could not read the orders waiting for pickup");
    }
  }, [item.id]);
  useEffect(() => { void loadSold(); }, [loadSold]);

  const answerList = Object.entries(answers).map(([orderId, counted]) => ({ orderId, counted }));
  const counted = value.trim() === "" ? NaN : Number(value);
  const unanswered = (sold ?? []).filter((order) => !(order.orderId in answers)).length;

  const save = async () => {
    const problem = stockCountProblem(counted);
    if (problem) { toast.error(problem); return; }
    if (!sold && !soldError) { toast.error("Wait for the orders waiting for pickup to load"); return; }
    if (unanswered > 0) { toast.error("Say for each order below whether its bags are in your count"); return; }
    setBusy(true);
    try {
      const { submitStockCount } = await import("@/lib/zoho-commerce.functions");
      const saved = await submitStockCount({ data: { productId: item.id, counted, reason, note: note.trim(), sold: answerList } });
      setResult(saved);
      toast.success("Count saved", { description: `${saved.productName}: ${saved.counted}` });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "";
      toast.error("Count was not saved", { description: message || undefined });
      // An order was picked up, paid or placed meanwhile: show the list as it is now.
      if (/waiting for pickup changed/i.test(message)) void loadSold();
    } finally {
      setBusy(false);
    }
  };

  if (result) {
    return (
      <div className={cn("mt-2 rounded-xl border p-3 text-sm", result.difference === 0 ? "border-emerald-200 bg-emerald-50" : "border-amber-200 bg-amber-50")} data-count-result>
        <p className="flex items-center gap-2 font-bold text-navy"><CheckCircle2 className="h-4 w-4" /> Count saved for head office</p>
        <p className="mt-1 text-charcoal">{`Zoho stock at your godown: ${result.zohoStock}`}</p>
        <p className="mt-0.5 text-charcoal">{result.soldNotCounted > 0
          ? `Your count: ${result.counted} + ${result.soldNotCounted} sold, waiting for pickup (not counted) = ${result.found}`
          : `Your count: ${result.counted}`}</p>
        <p className={cn("mt-1 font-bold", result.difference === 0 ? "text-emerald-800" : result.difference < 0 ? "text-red-700" : "text-amber-900")} data-count-difference>{stockDifferenceText(result.difference)}</p>
        <p className="mt-1 text-xs text-slate">Stock in Zoho and on the website did not change.</p>
        {result.flagged && <p className="mt-1 flex items-center gap-1.5 text-amber-800"><AlertTriangle className="h-4 w-4" /> Big difference: head office will check it.</p>}
        <button type="button" onClick={() => void onSaved()} className="mt-2 w-full rounded-lg bg-navy py-2 text-sm font-bold text-white">Done</button>
      </div>
    );
  }

  return (
    <div className="mt-2 space-y-2 rounded-xl border border-border bg-ivory p-3">
      <label className="block">
        <span className="mb-1 block text-xs font-semibold text-charcoal">Counted quantity (packs on the floor)</span>
        <Input autoFocus inputMode="numeric" value={value} onChange={(event) => setValue(event.target.value.replace(/[^\d]/g, ""))} className="h-12 text-lg font-bold" placeholder={String(item.stock)} />
      </label>
      {sold === null && !soldError && <p className="flex items-center gap-2 text-xs text-slate"><RefreshCw className="h-3.5 w-3.5 animate-spin" /> Checking orders waiting for pickup…</p>}
      {soldError && (
        <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-2 py-1.5 text-xs text-red-700">
          {soldError} <button type="button" onClick={() => void loadSold()} className="font-semibold underline">Try again</button>
        </p>
      )}
      {sold && sold.length > 0 && (
        <div className="rounded-lg border border-sky-200 bg-sky-50 p-2.5" data-sold-orders>
          <p className="text-xs font-bold text-sky-900">{`Sold, waiting for pickup: ${sold.reduce((sum, order) => sum + order.bags, 0)}`}</p>
          <p className="mt-0.5 text-[11px] text-sky-900">Zoho still has these bags at your godown until they are handed over. Did your count include them?</p>
          {sold.length > 1 && (
            <div className="mt-1.5 flex gap-1.5">
              <button type="button" onClick={() => setAnswers(Object.fromEntries(sold.map((order) => [order.orderId, true])))} className="rounded-md border border-sky-300 bg-white px-2 py-1 text-[11px] font-semibold text-sky-900">All counted</button>
              <button type="button" onClick={() => setAnswers(Object.fromEntries(sold.map((order) => [order.orderId, false])))} className="rounded-md border border-sky-300 bg-white px-2 py-1 text-[11px] font-semibold text-sky-900">None counted</button>
            </div>
          )}
          <ul className="mt-1.5 space-y-1.5">
            {sold.map((order) => (
              <li key={order.orderId} className="rounded-md bg-white p-2" data-sold-order={order.orderNo}>
                <p className="flex flex-wrap gap-x-2 text-xs font-semibold text-charcoal"><span data-no-translate="">{order.orderNo}</span><span>{`Quantity: ${order.bags}`}</span></p>
                <p className="flex flex-wrap gap-x-2 text-[11px] text-slate">
                  {order.customer && <span data-no-translate="">{order.customer}</span>}
                  <span>{order.paid ? "Paid" : "Not paid yet"}</span>
                  {order.handedOverAt && <span>{`Handed over ${new Date(order.handedOverAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" })} ${indiaTime(order.handedOverAt)}`}</span>}
                </p>
                <div className="mt-1 grid grid-cols-2 gap-1.5">
                  <button type="button" aria-pressed={answers[order.orderId] === true} onClick={() => setAnswers({ ...answers, [order.orderId]: true })}
                    className={cn("rounded-md border px-2 py-1.5 text-[11px] font-semibold", answers[order.orderId] === true ? "border-navy bg-navy text-white" : "border-border bg-white text-navy")}>
                    Counted them
                  </button>
                  <button type="button" aria-pressed={answers[order.orderId] === false} onClick={() => setAnswers({ ...answers, [order.orderId]: false })}
                    className={cn("rounded-md border px-2 py-1.5 text-[11px] font-semibold", answers[order.orderId] === false ? "border-navy bg-navy text-white" : "border-border bg-white text-navy")}>
                    Not counted
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="grid grid-cols-2 gap-1.5">
        {STOCK_COUNT_REASONS.map((option) => (
          <button key={option.value} type="button" onClick={() => setReason(option.value)}
            className={cn("rounded-lg border px-2 py-1.5 text-xs font-semibold", reason === option.value ? "border-navy bg-navy text-white" : "border-border bg-white text-navy")}>
            {stockCountReasonLabel(option.value)}
          </button>
        ))}
      </div>
      <Input value={note} onChange={(event) => setNote(event.target.value)} maxLength={200} placeholder="Note (optional)" />
      <div className="flex gap-2">
        <button type="button" onClick={onClose} className="flex-1 rounded-lg border border-border bg-white py-2.5 text-sm font-semibold text-navy">Cancel</button>
        <button type="button" disabled={busy || (sold === null && !soldError) || unanswered > 0} onClick={() => void save()} className="flex flex-[2] items-center justify-center gap-2 rounded-lg bg-navy py-2.5 text-sm font-bold text-white disabled:opacity-60">
          {busy ? <RefreshCw className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />} {busy ? "Saving…" : "Save count"}
        </button>
      </div>
    </div>
  );
}
