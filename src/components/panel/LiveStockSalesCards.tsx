import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronUp, Layers, PackageCheck, RefreshCw, RotateCcw, Search, ShoppingBag, Sparkles, Truck } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { inr, type Order } from "@/lib/data";
import { lineValue } from "@/lib/admin-report-stats";
import { orderTimestamp } from "@/lib/panel-filters";
import { useApp } from "@/lib/store";
import { loadPurchaseOrders } from "@/lib/registers-data";
import { countsAsPurchase } from "@/lib/purchase-orders";
import { qtyWords } from "@/lib/low-stock-alerts";
import {
  buildBoard, gaugePercent, istDay, sortPulses, type Pulse, type PulseBoard, type PulseOrder, type PulsePo, type Scope, type SortKey,
} from "@/lib/stock-sales-cards";
import { cn } from "@/lib/utils";

/*
 * Live stock & sales cards (client, 15 Dec 2026; figures in src/lib/stock-sales-cards.ts). On the dashboard they cover all
 * products, a category or chosen products for the dashboard's period; on Orders, only the orders the filters list. Sales
 * and stock follow every order as it is saved (the app's live orders); today's figures roll over at midnight. Tap a card
 * (or "Purchases") to turn it over: what was bought in the same period.
 */
const STORE_KEY = (mode: string) => `gb-live-cards-${mode}`;
type Saved = { open: boolean; sort: SortKey };

/** "6 bags", "1 unit": a product with no unit counts in units. */
const qty = (n: number, unit: string) => qtyWords(n, unit || "unit");
/** "This month (1 Dec – 15 Dec 2026)" → "This month" on the cards; the full period is in the heading. */
const shortPeriod = (label: string) => label.replace(/\s*\(.*\)\s*$/, "") || label;
/** A tap on the card turns it, unless it was on a button, link or field inside it. */
const tapTurns = (flip: () => void) => (e: React.MouseEvent) => {
  if ((e.target as HTMLElement).closest("button, a, input, select, label")) return;
  flip();
};

const toPulseOrder = (o: Order): PulseOrder => ({
  id: o.id, status: o.status, createdAt: orderTimestamp(o).toISOString(),
  items: o.items.map((i) => ({ productId: i.product.id, name: i.product.name, qty: Number(i.qty) || 0, value: lineValue(i) })),
});

function useReducedMotion() {
  const [reduce, setReduce] = useState(false);
  useEffect(() => {
    const query = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    if (!query) return;
    setReduce(query.matches);
    const on = () => setReduce(query.matches);
    query.addEventListener?.("change", on);
    return () => query.removeEventListener?.("change", on);
  }, []);
  return reduce;
}

/** A number that rolls to its new value (at once when motion is reduced, and on the first show). */
function useCountUp(target: number, reduce: boolean, ms = 750) {
  const [shown, setShown] = useState(target);
  const from = useRef(target);
  useEffect(() => {
    if (reduce || from.current === target) { from.current = target; setShown(target); return; }
    const start = performance.now();
    const a = from.current;
    let raf = 0;
    const step = (t: number) => {
      const k = Math.min(1, (t - start) / ms);
      setShown(a + (target - a) * (1 - Math.pow(1 - k, 3)));
      if (k < 1) raf = requestAnimationFrame(step);
      else from.current = target;
    };
    raf = requestAnimationFrame(step);
    return () => { cancelAnimationFrame(raf); from.current = target; };
  }, [target, reduce, ms]);
  return shown;
}

function Money({ value, reduce, className }: { value: number; reduce: boolean; className?: string }) {
  const shown = useCountUp(value, reduce);
  return <span className={cn("tabular-nums", className)} data-value={value}>{inr(Math.round(shown * 100) / 100)}</span>;
}

/** True for a moment after the value goes up (a new sale came in). */
function useRise(value: number) {
  const [rise, setRise] = useState(false);
  const last = useRef(value);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (value > last.current) {
      setRise(true);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setRise(false), 1800);
    }
    last.current = value;
  }, [value]);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return rise;
}

function Spark({ series, tone = "gold" }: { series: Pulse["series"]; tone?: "gold" | "emerald" }) {
  const max = Math.max(0, ...series.map((b) => b.value));
  if (!series.length) return null;
  return (
    <div className="flex h-10 items-end gap-[2px]" aria-hidden data-live-spark="">
      {series.map((b) => (
        <span key={b.key} title={`${b.label}: ${inr(b.value)} · ${b.units} units`}
          className={cn("min-w-[2px] flex-1 rounded-t-sm transition-[height] duration-500 motion-reduce:transition-none",
            b.value > 0 ? (tone === "gold" ? "bg-gradient-to-t from-gold to-gold-light" : "bg-gradient-to-t from-emerald-500 to-emerald-300") : "bg-border/70")}
          style={{ height: max > 0 ? `${Math.max(6, Math.round((b.value / max) * 100))}%` : "6%" }} />
      ))}
    </div>
  );
}

function Gauge({ free, level, unit }: { free: number; level: number; unit: string }) {
  const pct = gaugePercent(free, level);
  const low = level > 0 && free <= level;
  return (
    <div>
      <div className="relative h-2 overflow-hidden rounded-full bg-border/60">
        <span className={cn("absolute inset-y-0 left-0 rounded-full transition-[width] duration-700 motion-reduce:transition-none",
          free <= 0 ? "bg-danger" : low ? "bg-gradient-to-r from-danger to-amber-400" : "bg-gradient-to-r from-emerald-500 to-emerald-300")}
          style={{ width: `${pct}%` }} />
        {level > 0 && <span className="absolute inset-y-0 w-0.5 bg-charcoal/50" style={{ left: "33.3%" }} title={`Alert level ${qtyWords(level, unit)}`} />}
      </div>
    </div>
  );
}

const Face = ({ back, flipped, children, className, onTap }: { back?: boolean; flipped: boolean; children: React.ReactNode; className?: string; onTap?: () => void }) => (
  <div aria-hidden={back ? !flipped : flipped} data-live-face={back ? "back" : "front"} onClick={onTap ? tapTurns(onTap) : undefined}
    className={cn("col-start-1 row-start-1 flex min-w-0 flex-col rounded-xl border p-4 [backface-visibility:hidden]", onTap && "cursor-pointer", back && "[transform:rotateY(180deg)]", className)}>
    {children}
  </div>
);

function PurchasesFace({ p, period, onFlip, flipped, title }: { p: Pulse; period: string; onFlip: () => void; flipped: boolean; title: string }) {
  const b = p.purchases;
  const bought = b.byUnit.find((u) => u.unit.toLowerCase() === (p.unit || "").toLowerCase())?.qty ?? 0;
  const soldVsBought = bought > 0 ? Math.min(100, Math.round((p.sales.units / bought) * 100)) : null;
  return (
    <Face back flipped={flipped} onTap={onFlip} className="border-navy/20 bg-gradient-to-br from-sky-50 via-white to-ivory">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-navy/70">Purchases · {shortPeriod(period)}</p>
          <p className="truncate text-sm font-bold text-charcoal" title={title}>{title}</p>
        </div>
        <button type="button" onClick={onFlip} tabIndex={flipped ? 0 : -1} data-live-flip-back=""
          className="inline-flex shrink-0 items-center gap-1 rounded-full border border-navy/20 bg-white px-2 py-1 text-[11px] font-semibold text-navy hover:border-gold">
          <RotateCcw className="h-3 w-3" /> Sales
        </button>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
        <div className="rounded-lg bg-white/80 p-2 ring-1 ring-border">
          <p className="text-slate">Purchase orders</p>
          <p className="text-lg font-bold text-navy" data-live-pos="">{b.pos}</p>
        </div>
        <div className="rounded-lg bg-white/80 p-2 ring-1 ring-border">
          <p className="text-slate">Bought</p>
          <p className="font-bold text-navy" data-live-bought="">{b.byUnit.length ? b.byUnit.map((u) => qty(u.qty, u.unit)).join(" · ") : "—"}</p>
        </div>
        <div className="col-span-2 rounded-lg bg-white/80 p-2 ring-1 ring-border">
          <p className="text-slate">Value</p>
          <p className="font-bold text-charcoal" data-live-bought-value="">{inr(b.taxable)} <span className="font-normal text-slate">before GST</span></p>
          <p className="text-slate">{inr(b.withTax)} with GST{bought > 0 && b.taxable > 0 && b.byUnit.length === 1 ? ` · avg ${inr(b.taxable / bought)} a ${p.unit || "unit"}` : ""}</p>
        </div>
      </div>
      {b.last && <p className="mt-2 truncate text-[11px] text-slate" title={`${b.last.number} · ${b.last.vendor}`}>Last: {b.last.date.split("-").reverse().join("-")} · {b.last.vendor} · {b.last.number}</p>}
      {b.batches.count > 0 && (
        <p className="mt-1 text-[11px] text-slate" data-live-batches="">Website stock nos.: {b.batches.count} · {qty(b.batches.qty, p.unit)} · {inr(b.batches.cost)} cost</p>
      )}
      {p.id === "all" && b.lines.length > 0 && (
        <ul className="mt-2 space-y-0.5 text-[11px]">
          {b.lines.slice(0, 4).map((l) => (
            <li key={`${l.name}|${l.unit}`} className="flex justify-between gap-2"><span className="truncate">{l.name}</span><span className="shrink-0 tabular-nums text-slate">{qty(l.qty, l.unit)} · {inr(l.taxable)}</span></li>
          ))}
        </ul>
      )}
      {soldVsBought !== null && (
        <div className="mt-auto pt-3">
          <div className="flex justify-between text-[11px] text-slate"><span>Sold vs bought</span><span>{soldVsBought}%</span></div>
          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-border/60"><span className="block h-full rounded-full bg-navy" style={{ width: `${soldVsBought}%` }} /></div>
        </div>
      )}
      {!b.pos && !b.batches.count && <p className="mt-3 text-xs text-slate">Nothing bought in this period{p.id === "all" ? "" : " under this name"}.</p>}
    </Face>
  );
}

function ProductCard({ p, period, reduce, flipAll }: { p: Pulse; period: string; reduce: boolean; flipAll: boolean }) {
  const [own, setOwn] = useState<boolean | null>(null);
  useEffect(() => { setOwn(null); }, [flipAll]);
  const flipped = own ?? flipAll;
  const rise = useRise(p.today.value);
  const flip = () => setOwn(!flipped);
  return (
    <div className="[perspective:1400px]" data-live-card={p.id}>
      <div className={cn("grid h-full transition-transform duration-700 ease-out [transform-style:preserve-3d] motion-reduce:transition-none", flipped && "[transform:rotateY(180deg)]")}
        data-flipped={flipped ? "true" : "false"}>
        <Face flipped={flipped} onTap={flip} className={cn("bg-card shadow-card transition-shadow hover:shadow-lg", p.stock.low ? "border-danger/40" : "border-border", rise && "ring-2 ring-emerald-400 shadow-lg")}>
          <div className="flex items-start gap-3">
            {p.image ? <img src={p.image} alt="" className="h-10 w-10 shrink-0 rounded-lg object-cover ring-1 ring-border" loading="lazy" /> :
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-navy/5 text-navy"><ShoppingBag className="h-5 w-5" /></span>}
            <div className="min-w-0 flex-1">
              <p className="line-clamp-2 text-sm font-bold leading-snug text-charcoal" title={p.name}>{p.name}</p>
              <p className="truncate text-[11px] text-slate">{p.category || "—"}</p>
            </div>
            <button type="button" onClick={flip} aria-pressed={flipped} aria-label={`Purchases of ${p.name}`} title="Turn over: purchases" tabIndex={flipped ? -1 : 0} data-live-flip=""
              className="grid h-7 w-7 shrink-0 place-items-center rounded-full border border-border bg-white text-navy transition-colors hover:border-gold hover:text-gold">
              <Truck className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className={cn("mt-3 flex items-center justify-between gap-2 rounded-lg px-2 py-1 text-xs transition-colors", rise ? "bg-emerald-100" : "bg-emerald-50")} data-live-today="">
            <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-800">
              <span className="relative flex h-2 w-2"><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-70 motion-reduce:hidden" /><span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" /></span>
              Today
            </span>
            <span className="truncate tabular-nums text-emerald-900"><Money value={p.today.value} reduce={reduce} className="font-bold" /> · {qty(p.today.units, p.unit)}</span>
          </div>
          <p className="mt-3 text-[11px] font-semibold uppercase tracking-wide text-slate">Sales · {shortPeriod(period)}</p>
          <Money value={p.sales.value} reduce={reduce} className="block text-xl font-extrabold text-navy" />
          <p className="text-xs text-slate" data-live-sales="">{qty(p.sales.units, p.unit)} · {p.sales.orders} order{p.sales.orders === 1 ? "" : "s"}</p>
          <div className="mt-2"><Spark series={p.series} /></div>
          <div className="mt-3 space-y-1">
            <div className="flex items-baseline justify-between gap-2 text-xs">
              <span className={cn("font-semibold", p.stock.out ? "text-danger" : p.stock.low ? "text-danger" : "text-emerald-700")} data-live-stock="">
                {p.stock.out ? "Out of stock" : `${qty(p.stock.free, p.unit)} free`}
              </span>
              <span className="text-slate">{p.stock.level > 0 ? `alert at ${qtyWords(p.stock.level, "")}` : "no alert level"}</span>
            </div>
            <Gauge free={p.stock.free} level={p.stock.level} unit={p.unit} />
            {p.stock.booked > 0 && <p className="text-[11px] text-slate" data-live-booked="">{qty(p.stock.booked, p.unit)} booked on open orders (already off free stock)</p>}
          </div>
        </Face>
        <PurchasesFace p={p} period={period} onFlip={flip} flipped={flipped} title={p.name} />
      </div>
    </div>
  );
}

function AllCard({ board, period, reduce, flipAll }: { board: PulseBoard; period: string; reduce: boolean; flipAll: boolean }) {
  const a = board.all;
  const [own, setOwn] = useState<boolean | null>(null);
  useEffect(() => { setOwn(null); }, [flipAll]);
  const flipped = own ?? flipAll;
  const rise = useRise(a.today.value);
  const flip = () => setOwn(!flipped);
  const top = useMemo(() => sortPulses(board.items, "sales").filter((p) => p.sales.value > 0).slice(0, 4), [board.items]);
  const topMax = Math.max(1, ...top.map((p) => p.sales.value));
  return (
    <div className="[perspective:1600px] sm:col-span-2" data-live-card="all">
      <div className={cn("grid h-full transition-transform duration-700 ease-out [transform-style:preserve-3d] motion-reduce:transition-none", flipped && "[transform:rotateY(180deg)]")}
        data-flipped={flipped ? "true" : "false"}>
        <Face flipped={flipped} onTap={flip} className={cn("border-gold/50 bg-gradient-to-br from-ivory via-white to-gold/15 shadow-card", rise && "ring-2 ring-emerald-400")}>
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-gold"><Layers className="h-3.5 w-3.5" /> {a.name}</p>
              <p className="text-xs text-slate">{a.products} product{a.products === 1 ? "" : "s"} · {a.productsSold} sold · {shortPeriod(period)}</p>
            </div>
            <button type="button" onClick={flip} aria-pressed={flipped} aria-label="Purchases of all these products" tabIndex={flipped ? -1 : 0} data-live-flip=""
              className="inline-flex shrink-0 items-center gap-1 rounded-full border border-gold/50 bg-white px-2 py-1 text-[11px] font-semibold text-navy hover:border-gold hover:text-gold">
              <Truck className="h-3 w-3" /> Purchases
            </button>
          </div>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <div className={cn("rounded-xl p-3 ring-1 transition-colors", rise ? "bg-emerald-100 ring-emerald-300" : "bg-emerald-50 ring-emerald-200")} data-live-today="">
              <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-emerald-800">
                <span className="relative flex h-2 w-2"><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-70 motion-reduce:hidden" /><span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" /></span>
                Today · live
              </p>
              <Money value={a.today.value} reduce={reduce} className="mt-1 block text-2xl font-extrabold text-emerald-900" />
              <p className="text-xs text-emerald-900/80">{a.today.units} units · {a.today.orders} order{a.today.orders === 1 ? "" : "s"}</p>
            </div>
            <div className="rounded-xl bg-white/80 p-3 ring-1 ring-gold/30">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate">Sales · {shortPeriod(period)}</p>
              <Money value={a.sales.value} reduce={reduce} className="mt-1 block text-2xl font-extrabold text-navy" />
              <p className="text-xs text-slate" data-live-sales="">{a.sales.units} units · {a.sales.orders} order{a.sales.orders === 1 ? "" : "s"}</p>
            </div>
          </div>
          <div className="mt-3"><Spark series={a.series} /></div>
          {top.length > 0 && (
            <ul className="mt-3 space-y-1.5" data-live-top="">
              {top.map((p) => (
                <li key={p.id} className="text-xs">
                  <div className="flex justify-between gap-2"><span className="truncate font-medium text-charcoal">{p.name}</span><span className="shrink-0 tabular-nums text-slate">{inr(p.sales.value)}</span></div>
                  <div className="mt-0.5 h-1 overflow-hidden rounded-full bg-border/50"><span className="block h-full rounded-full bg-gradient-to-r from-gold to-gold-light transition-[width] duration-700 motion-reduce:transition-none" style={{ width: `${Math.round((p.sales.value / topMax) * 100)}%` }} /></div>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-auto grid grid-cols-3 gap-2 pt-3 text-center text-xs">
            <div className="rounded-lg bg-white/80 p-2 ring-1 ring-border"><p className="text-slate">Stock value</p><p className="font-bold text-navy" data-live-stock-value="">{inr(a.stock.value)}</p></div>
            <div className={cn("rounded-lg p-2 ring-1", a.lowCount ? "bg-red-50 ring-danger/30" : "bg-white/80 ring-border")}><p className="text-slate">At alert level</p><p className={cn("font-bold", a.lowCount ? "text-danger" : "text-navy")} data-live-low="">{a.lowCount}</p></div>
            <div className={cn("rounded-lg p-2 ring-1", a.outCount ? "bg-red-50 ring-danger/30" : "bg-white/80 ring-border")}><p className="text-slate">Out of stock</p><p className={cn("font-bold", a.outCount ? "text-danger" : "text-navy")} data-live-out="">{a.outCount}</p></div>
          </div>
          {a.stock.booked > 0 && <p className="mt-2 text-[11px] text-slate">{a.stock.booked} units booked on open orders, already off free stock.</p>}
        </Face>
        <PurchasesFace p={a} period={period} onFlip={flip} flipped={flipped} title={a.name} />
      </div>
    </div>
  );
}

/** The products picker: tick products for "Chosen products". */
function ChooseProducts({ options, chosen, onChange }: { options: { id: string; name: string; category: string }[]; chosen: string[]; onChange: (ids: string[]) => void }) {
  const [q, setQ] = useState("");
  const list = options.filter((o) => `${o.name} ${o.category}`.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <div className="space-y-2" data-live-choose="">
      <div className="relative"><Search className="pointer-events-none absolute top-1/2 left-2 h-3.5 w-3.5 -translate-y-1/2 text-slate" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a product" className="h-8 w-full rounded-md border border-border bg-card pl-7 text-xs" /></div>
      <div className="flex gap-3 text-[11px] font-semibold">
        <button type="button" className="text-navy hover:underline" onClick={() => onChange([...new Set([...chosen, ...list.map((o) => o.id)])])}>Tick all shown</button>
        <button type="button" className="text-slate hover:underline" onClick={() => onChange([])}>None</button>
      </div>
      <ul className="max-h-60 space-y-0.5 overflow-y-auto">
        {list.map((o) => (
          <li key={o.id}>
            <label className="flex cursor-pointer items-center gap-2 rounded px-1 py-1 text-xs hover:bg-muted/50">
              <input type="checkbox" checked={chosen.includes(o.id)} onChange={(e) => onChange(e.target.checked ? [...chosen, o.id] : chosen.filter((id) => id !== o.id))} />
              <span className="min-w-0 flex-1 truncate">{o.name}</span><span className="shrink-0 text-[10px] text-slate">{o.category}</span>
            </label>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function LiveStockSalesCards({ mode, orders, todayOrders, openOrders, fromDay, toDay, periodLabel }: {
  mode: "dashboard" | "orders";
  /** The period's orders (dashboard) or the orders the filters list (Orders). */
  orders: readonly Order[];
  /** Where today's live figures come from (default: `orders`). */
  todayOrders?: readonly Order[];
  /** Orders for the booked units (stock is "now"): normally every order. */
  openOrders?: readonly Order[];
  /** The period as IST days ("" = open end). */
  fromDay: string;
  toDay: string;
  periodLabel: string;
}) {
  const { products, batches } = useApp();
  const reduce = useReducedMotion();
  const [saved, setSaved] = useState<Saved>({ open: true, sort: "sales" });
  useEffect(() => {
    try { const raw = JSON.parse(window.localStorage.getItem(STORE_KEY(mode)) ?? "null") as Partial<Saved> | null; if (raw) setSaved((s) => ({ ...s, ...raw })); } catch { /* defaults */ }
  }, [mode]);
  const keep = (next: Partial<Saved>) => setSaved((s) => {
    const merged = { ...s, ...next };
    try { window.localStorage.setItem(STORE_KEY(mode), JSON.stringify(merged)); } catch { /* this visit */ }
    return merged;
  });
  const [scope, setScope] = useState<Scope>(mode === "orders" ? { kind: "listed" } : { kind: "all" });
  const [flipAll, setFlipAll] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), 30_000); return () => window.clearInterval(t); }, []);
  const todayDay = istDay(new Date(now).toISOString());

  // When the figures last changed (orders arrive live through the app's realtime feed).
  const [updatedAt, setUpdatedAt] = useState(() => Date.now());
  useEffect(() => { setUpdatedAt(Date.now()); }, [orders, products]);

  // Purchase orders for the period, again every five minutes and when the page is shown again.
  const [pos, setPos] = useState<PulsePo[] | null>(null);
  const [posError, setPosError] = useState("");
  const [posAt, setPosAt] = useState(0);
  const from = fromDay || "2020-01-01";
  const to = toDay || todayDay;
  useEffect(() => {
    let live = true;
    const load = () => loadPurchaseOrders(from, to)
      .then((list) => {
        if (!live) return;
        setPos(list.filter(countsAsPurchase).map((po) => ({ id: po.id, number: po.number, date: po.date, vendor: po.vendorName,
          lines: po.lines.map((l) => ({ name: l.name, qty: Number(l.qty) || 0, unit: l.unit, taxable: Number(l.taxable) || 0, tax: Number(l.tax) || 0 })) })));
        setPosError(""); setPosAt(Date.now());
      })
      .catch((cause) => { if (live) setPosError(cause instanceof Error ? cause.message : "Could not read purchase orders"); });
    void load();
    const timer = window.setInterval(load, 300_000);
    const onShow = () => { if (!document.hidden) void load(); };
    document.addEventListener("visibilitychange", onShow);
    return () => { live = false; window.clearInterval(timer); document.removeEventListener("visibilitychange", onShow); };
  }, [from, to]);

  const pulseProducts = useMemo(() => products.map((p) => ({
    id: p.id, name: p.name, category: p.category, unit: p.unit ?? "", image: p.image, stock: Number(p.stock) || 0,
    level: p.minimumStock ?? 30, price: Number(p.price) || 0, active: p.active,
  })), [products]);
  const pulseOrders = useMemo(() => orders.map(toPulseOrder), [orders]);
  const pulseToday = useMemo(() => (todayOrders ? todayOrders.map(toPulseOrder) : undefined), [todayOrders]);
  const pulseOpen = useMemo(() => (openOrders ?? orders).map(toPulseOrder), [openOrders, orders]);
  const pulseBatches = useMemo(() => batches.map((b) => ({ productId: b.productId, quantity: Number(b.quantity) || 0, unitCost: Number(b.costBeforeGst ?? b.unitCost) || 0, purchaseDate: b.purchaseDate })), [batches]);

  const board = useMemo(() => buildBoard({
    products: pulseProducts, orders: pulseOrders, ...(pulseToday ? { todayOrders: pulseToday } : {}), openOrders: pulseOpen,
    batches: pulseBatches, pos: pos ?? [], scope, fromDay, toDay, todayDay,
  }), [pulseProducts, pulseOrders, pulseToday, pulseOpen, pulseBatches, pos, scope, fromDay, toDay, todayDay]);
  const items = useMemo(() => sortPulses(board.items, saved.sort), [board.items, saved.sort]);
  const LIMIT = 6;
  const shown = showAll ? items : items.slice(0, LIMIT);

  const categories = useMemo(() => [...new Set(products.filter((p) => p.active).map((p) => p.category).filter(Boolean))].sort(), [products]);
  const options = useMemo(() => products.filter((p) => p.active).map((p) => ({ id: p.id, name: p.name, category: p.category })).sort((a, b) => a.name.localeCompare(b.name)), [products]);
  const chosen = scope.kind === "products" ? scope.ids : [];
  const pill = (on: boolean) => cn("inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition-colors",
    on ? "border-navy bg-navy text-white" : "border-border bg-card text-charcoal hover:border-gold");
  const time = new Date(updatedAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", second: "2-digit" });

  return (
    <section className={cn("rounded-2xl border border-gold/30 bg-gradient-to-b from-ivory/70 to-white p-3 sm:p-4", mode === "orders" ? "mb-3" : "mt-6")}
      data-live-cards={mode} aria-label="Live stock and sales">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="flex items-center gap-2 text-sm font-bold text-navy">
          <Sparkles className="h-4 w-4 text-gold" /> Live stock & sales
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-800 ring-1 ring-emerald-200" data-live-updated="">
            <span className="relative flex h-1.5 w-1.5"><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-70 motion-reduce:hidden" /><span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-emerald-500" /></span>
            Live · {time}
          </span>
        </h3>
        <span className="text-xs text-slate">{mode === "orders" ? `${orders.length} order${orders.length === 1 ? "" : "s"} as filtered · ${periodLabel}` : periodLabel}</span>
        <button type="button" onClick={() => keep({ open: !saved.open })} aria-expanded={saved.open} data-live-toggle=""
          className="ml-auto inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold text-navy hover:bg-navy/5">
          {saved.open ? <><ChevronUp className="h-3.5 w-3.5" /> Hide cards</> : <><ChevronDown className="h-3.5 w-3.5" /> Show cards</>}
        </button>
      </div>
      {saved.open && (
        <>
          <div className="mt-3 flex flex-wrap items-center gap-2" data-live-scope="">
            {mode === "orders" && <button type="button" className={pill(scope.kind === "listed")} onClick={() => setScope({ kind: "listed" })} data-live-scope-listed="">In these orders</button>}
            <button type="button" className={pill(scope.kind === "all")} onClick={() => setScope({ kind: "all" })} data-live-scope-all="">All products</button>
            <label className={cn(pill(scope.kind === "category"), "pr-1")}>
              <span className="sr-only">Category</span>
              <select value={scope.kind === "category" ? scope.category : ""} data-live-scope-category=""
                onChange={(e) => setScope(e.target.value ? { kind: "category", category: e.target.value } : { kind: mode === "orders" ? "listed" : "all" })}
                className="bg-transparent text-xs font-semibold outline-none [&>option]:text-charcoal">
                <option value="">Category…</option>
                {categories.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </label>
            <Popover>
              <PopoverTrigger asChild>
                <button type="button" className={pill(scope.kind === "products")} data-live-scope-products="">
                  <PackageCheck className="h-3.5 w-3.5" /> {scope.kind === "products" ? `${chosen.length} chosen` : "Choose products"} <ChevronDown className="h-3 w-3 opacity-70" />
                </button>
              </PopoverTrigger>
              <PopoverContent align="start" className="w-72 p-3">
                <ChooseProducts options={options} chosen={chosen} onChange={(ids) => setScope(ids.length ? { kind: "products", ids } : { kind: mode === "orders" ? "listed" : "all" })} />
              </PopoverContent>
            </Popover>
            <span className="mx-1 hidden h-5 w-px bg-border sm:block" />
            <select value={saved.sort} onChange={(e) => keep({ sort: e.target.value as SortKey })} aria-label="Order the cards" data-live-sort=""
              className="h-8 rounded-full border border-border bg-card px-3 text-xs font-semibold text-charcoal">
              <option value="sales">Top sales first</option>
              <option value="stock">Lowest stock first</option>
              <option value="bought">Most bought first</option>
              <option value="name">A–Z</option>
            </select>
            <button type="button" className={pill(flipAll)} onClick={() => setFlipAll((f) => !f)} aria-pressed={flipAll} data-live-flip-all="">
              <RefreshCw className="h-3.5 w-3.5" /> {flipAll ? "Show sales" : "Show purchases"}
            </button>
          </div>
          <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4" data-live-grid="">
            <AllCard board={board} period={periodLabel} reduce={reduce} flipAll={flipAll} />
            {shown.map((p) => <ProductCard key={p.id} p={p} period={periodLabel} reduce={reduce} flipAll={flipAll} />)}
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate">
            {items.length > LIMIT && (
              <button type="button" className="font-semibold text-navy hover:underline" onClick={() => setShowAll((v) => !v)} data-live-show-all="">
                {showAll ? "Show fewer" : `Show all ${items.length} products`}
              </button>
            )}
            {!items.length && <span>No product sold in these orders.</span>}
            <span className="font-semibold text-navy">Tap a card to turn it over for purchases.</span>
            <span>Sales: orders not cancelled, at each line's price. Stock: free to sell now{mode === "orders" ? " (not limited by the filters)" : ""}. Purchases: Zoho purchase orders by item name, and website stock numbers.</span>
            <span data-live-pos-status="">{posError ? `Purchase orders could not be read: ${posError}` : pos === null ? "Reading purchase orders…" : `Purchase orders read ${new Date(posAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}`}</span>
          </div>
        </>
      )}
    </section>
  );
}
