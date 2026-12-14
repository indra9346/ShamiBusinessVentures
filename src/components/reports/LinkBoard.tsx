import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { Check, Link2, RotateCcw, Sparkles, Unlink, X } from "lucide-react";
import { btnGhost, btnPrimary, dmy, inr } from "@/components/reports/RegisterParts";
import type { LorryLinks } from "@/lib/registers";
import type { PurchaseSide, SaleSide, SideRow } from "@/lib/side-by-side";
import type { Suggestion } from "@/lib/side-links";
import { cn } from "@/lib/utils";

/*
 * Link purchase orders to sale invoices by hand (client, 14 Dec 2026: "once tapped either, the other match gets
 * highlighted, and the arrow can be dragged and connected to those two by admin ... and make this connection
 * automatically after the admin taps both records").
 *
 * Purchase orders on the left, sale invoices on the right, an arrow for every link. Three ways to link:
 *   - tap a PO, then tap its invoice (or the other way round): linked at once;
 *   - drag the dot on a PO's edge onto an invoice (or an invoice's dot onto a PO);
 *   - the dashed suggestions: ✓ on one, or "Link all strong matches".
 * Tapping a card lights up what it is linked to (green) and what would match it (amber). × on an arrow takes the link off.
 * Every change saves at once and can be undone from the message.
 */

type Side = "po" | "inv";
type Pick = { side: Side; id: string } | null;
type Line = { po: string; inv: string; kind: "number" | "sales order" | "by hand" | "suggested"; suggestion?: Suggestion };
type Drawn = Line & { d: string; mx: number; my: number };
type Drag = { from: { side: Side; id: string }; x0: number; y0: number; x: number; y: number; over: string };

const up = (n: string) => n.trim().toUpperCase();
const cardKey = (side: Side, id: string) => `${side}:${up(id)}`;
const LINK_LABEL = { number: "Found by number", "sales order": "Found by sales order", "by hand": "Linked by hand" } as const;

export function LinkBoard({ rows, links, suggestions, strong, busy, onConnect, onDisconnect, onReset, onAcceptAll }: {
  rows: SideRow[];
  links: LorryLinks;
  suggestions: Suggestion[];
  /** The strong suggestions "Link all" would make. */
  strong: Suggestion[];
  busy: boolean;
  onConnect: (po: string, invoice: string) => void;
  onDisconnect: (po: string, invoice: string) => void;
  onReset: (po: string) => void;
  onAcceptAll: () => void;
}) {
  const [pick, setPick] = useState<Pick>(null);
  const [onlyOpen, setOnlyOpen] = useState(false);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [drawn, setDrawn] = useState<Drawn[]>([]);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const box = useRef<HTMLDivElement>(null);

  const shown = useMemo(() => (onlyOpen ? rows.filter((r) => !r.purchase || !r.sales.some((s) => s.kind === "invoice")) : rows), [rows, onlyOpen]);
  const lines = useMemo<Line[]>(() => {
    const out: Line[] = [];
    for (const r of shown) {
      if (!r.purchase) continue;
      for (const s of r.sales) if (s.kind === "invoice" && r.link && r.link !== "none") out.push({ po: r.purchase.number, inv: s.number, kind: r.link });
    }
    for (const m of suggestions) out.push({ po: m.po, inv: m.invoice, kind: "suggested", suggestion: m });
    return out;
  }, [shown, suggestions]);

  // What a picked card is linked to, and what would match it.
  const lit = useMemo(() => {
    const linked = new Set<string>(), maybe = new Set<string>();
    if (!pick) return { linked, maybe };
    for (const l of lines) {
      const mine = pick.side === "po" ? up(l.po) === up(pick.id) : up(l.inv) === up(pick.id);
      if (!mine) continue;
      const other = pick.side === "po" ? cardKey("inv", l.inv) : cardKey("po", l.po);
      (l.kind === "suggested" ? maybe : linked).add(other);
    }
    return { linked, maybe };
  }, [pick, lines]);

  // Arrow positions from where the cards are on screen.
  const measure = useCallback(() => {
    const el = box.current;
    if (!el) return;
    const at = el.getBoundingClientRect();
    const card = (side: Side, id: string) => el.querySelector<HTMLElement>(`[data-link-card="${CSS.escape(cardKey(side, id))}"]`);
    const next: Drawn[] = [];
    for (const l of lines) {
      const a = card("po", l.po), b = card("inv", l.inv);
      if (!a || !b) continue;
      const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
      const x1 = ra.right - at.left, y1 = ra.top + ra.height / 2 - at.top, x2 = rb.left - at.left, y2 = rb.top + rb.height / 2 - at.top;
      const dx = Math.max(16, (x2 - x1) / 2);
      next.push({ ...l, d: `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`, mx: (x1 + x2) / 2, my: (y1 + y2) / 2 });
    }
    setSize((s) => (s.w === el.scrollWidth && s.h === el.scrollHeight ? s : { w: el.scrollWidth, h: el.scrollHeight }));
    setDrawn((prev) => (JSON.stringify(prev.map((p) => [p.po, p.inv, p.kind, p.d])) === JSON.stringify(next.map((p) => [p.po, p.inv, p.kind, p.d])) ? prev : next));
  }, [lines]);
  useLayoutEffect(() => { measure(); }, [measure, shown, pick]);
  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(() => measure());
    watch.observe(el);
    window.addEventListener("resize", measure);
    return () => { watch.disconnect(); window.removeEventListener("resize", measure); };
  }, [measure]);
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => { if (e.key === "Escape") setPick(null); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const connect = (po: string, inv: string) => {
    const already = lines.some((l) => l.kind !== "suggested" && up(l.po) === up(po) && up(l.inv) === up(inv));
    setPick(null);
    if (!already) onConnect(po, inv);
  };
  const tap = (side: Side, id: string) => {
    if (busy) return;
    if (pick && pick.side !== side) {
      connect(side === "po" ? id : pick.id, side === "inv" ? id : pick.id);
      return;
    }
    setPick(pick && pick.side === side && up(pick.id) === up(id) ? null : { side, id });
  };
  const keyTap = (side: Side, id: string) => (e: KeyboardEvent) => {
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); tap(side, id); }
  };

  // Drag from a card's dot to a card on the other side.
  const dropAt = (x: number, y: number) => {
    const target = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-link-drop]");
    return target?.getAttribute("data-link-drop") ?? "";
  };
  const startDrag = (side: Side, id: string) => (e: ReactPointerEvent<HTMLElement>) => {
    if (busy || !box.current) return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    const at = box.current.getBoundingClientRect(), dot = e.currentTarget.getBoundingClientRect();
    const x0 = dot.left + dot.width / 2 - at.left, y0 = dot.top + dot.height / 2 - at.top;
    setPick({ side, id });
    setDrag({ from: { side, id }, x0, y0, x: x0, y: y0, over: "" });
  };
  const moveDrag = (e: ReactPointerEvent<HTMLElement>) => {
    if (!drag || !box.current) return;
    const at = box.current.getBoundingClientRect();
    // Near the top or bottom of the window: scroll, so a card further away can be reached.
    if (e.clientY > window.innerHeight - 48) window.scrollBy(0, 14);
    else if (e.clientY < 48) window.scrollBy(0, -14);
    setDrag({ ...drag, x: e.clientX - at.left, y: e.clientY - at.top, over: dropAt(e.clientX, e.clientY) });
  };
  const endDrag = (e: ReactPointerEvent<HTMLElement>) => {
    if (!drag) return;
    const target = dropAt(e.clientX, e.clientY);
    const from = drag.from;
    setDrag(null);
    const [side, ...rest] = target.split(":");
    const id = rest.join(":");
    if (!id || side === from.side) return; // dropped nowhere, or on its own side: the card stays picked
    connect(from.side === "po" ? from.id : id, from.side === "inv" ? from.id : id);
  };

  const linkedCount = shown.filter((r) => r.purchase && r.sales.some((s) => s.kind === "invoice")).length;
  const openPos = shown.filter((r) => r.purchase && !r.sales.some((s) => s.kind === "invoice")).length;
  const openInvoices = shown.filter((r) => !r.purchase).flatMap((r) => r.sales.filter((s) => s.kind === "invoice")).length;
  const hint = pick
    ? pick.side === "po" ? `${pick.id} picked: tap its sale invoice (green = linked now, amber = would match), or drag its dot onto one.`
      : `${pick.id} picked: tap its purchase order (green = linked now, amber = would match), or drag its dot onto one.`
    : "Tap a purchase order and then its sale invoice to link them, or drag the dot on a card's edge onto the other. × on an arrow removes it.";

  return (
    <div data-link-board="">
      <div className="mb-2 flex flex-wrap items-center gap-2 rounded-lg border border-gold/40 bg-amber-50/60 px-3 py-2">
        <Link2 className="h-4 w-4 shrink-0 text-gold" />
        <p className="min-w-0 flex-1 text-xs text-charcoal" data-link-hint="">{hint}</p>
        {pick && <button type="button" className={btnGhost} onClick={() => setPick(null)} data-link-cancel=""><X className="h-4 w-4" />Cancel</button>}
      </div>
      <div className="mb-3 flex flex-wrap items-center gap-2 text-xs">
        <span className="rounded-full bg-emerald-50 px-2.5 py-1 font-semibold text-emerald-800" data-link-count="linked">{`${linkedCount} linked`}</span>
        <span className="rounded-full bg-sky-50 px-2.5 py-1 font-semibold text-sky-900" data-link-count="po">{`${openPos} PO${openPos === 1 ? "" : "s"} without a sale`}</span>
        <span className="rounded-full bg-slate-100 px-2.5 py-1 font-semibold text-slate-700" data-link-count="inv">{`${openInvoices} invoice${openInvoices === 1 ? "" : "s"} without a PO`}</span>
        <label className="ml-auto inline-flex items-center gap-1.5 font-semibold text-charcoal">
          <input type="checkbox" checked={onlyOpen} onChange={(e) => setOnlyOpen(e.target.checked)} className="h-3.5 w-3.5 accent-navy" data-link-only-open="" />
          Only the ones not linked
        </label>
        {suggestions.length > 0 && (
          <button type="button" className={cn(btnPrimary, "py-1.5 text-xs")} disabled={busy || !strong.length} onClick={onAcceptAll} data-link-accept-all=""
            title={strong.length ? "Links every strong match (same quantity and amount within 3%)" : "No strong matches: check the dashed ones and tick the right ones"}>
            <Sparkles className="h-4 w-4" />{strong.length ? `Link ${strong.length} strong match${strong.length === 1 ? "" : "es"}` : `${suggestions.length} suggested (check each)`}
          </button>
        )}
      </div>
      <p className="mb-2 flex flex-wrap gap-x-3 gap-y-1 px-1 text-[11px] text-slate">
        <span className="inline-flex items-center gap-1"><span className="h-0.5 w-5 bg-navy" />Found by number or sales order</span>
        <span className="inline-flex items-center gap-1"><span className="h-0.5 w-5 bg-gold" />Linked by hand</span>
        <span className="inline-flex items-center gap-1"><span className="h-0 w-5 border-t-2 border-dashed border-amber-500" />Suggested (not linked yet)</span>
      </p>

      <div ref={box} className={cn("relative select-none", busy && "pointer-events-none opacity-70")} data-link-canvas="">
        <div className="mb-1 grid grid-cols-[minmax(0,1fr)_2.75rem_minmax(0,1fr)] text-[10.5px] font-semibold uppercase tracking-wide text-slate sm:grid-cols-[minmax(0,1fr)_5rem_minmax(0,1fr)]">
          <span className="rounded-t-md bg-sky-50 px-2 py-1 text-sky-900">Purchase order</span><span />
          <span className="rounded-t-md bg-emerald-50 px-2 py-1 text-emerald-900">Sale invoice</span>
        </div>
        {shown.length === 0 && <p className="px-3 py-6 text-sm text-slate">Every purchase order here is linked to its sale.</p>}
        <div className="grid gap-y-2">
          {shown.map((r) => {
            const invoices = r.sales.filter((s) => s.kind === "invoice");
            return (
              <div key={r.key} className="grid grid-cols-[minmax(0,1fr)_2.75rem_minmax(0,1fr)] items-center sm:grid-cols-[minmax(0,1fr)_5rem_minmax(0,1fr)]" data-link-row={r.key}>
                <div className="min-w-0">
                  {r.purchase ? (
                    <PoCard r={r} p={r.purchase} handLinked={r.purchase.number in links} state={stateOf("po", r.purchase.number)}
                      onTap={() => tap("po", r.purchase!.number)} onKey={keyTap("po", r.purchase.number)} onReset={() => onReset(r.purchase!.number)}
                      handle={{ onPointerDown: startDrag("po", r.purchase.number), onPointerMove: moveDrag, onPointerUp: endDrag, onPointerCancel: () => setDrag(null) }} />
                  ) : (
                    <Empty text="No purchase order" drop={invoices[0] ? `inv:${invoices[0].number}` : ""}
                      onTap={invoices[0] && pick?.side === "po" ? () => connect(pick.id, invoices[0]!.number) : undefined} />
                  )}
                </div>
                <span />
                {/* One shrinkable column, so a long name is cut short instead of widening the page on a phone. */}
                <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-1.5">
                  {invoices.length ? invoices.map((s) => (
                    <InvCard key={s.id} s={s} state={stateOf("inv", s.number)} onTap={() => tap("inv", s.number)} onKey={keyTap("inv", s.number)}
                      handle={{ onPointerDown: startDrag("inv", s.number), onPointerMove: moveDrag, onPointerUp: endDrag, onPointerCancel: () => setDrag(null) }} />
                  )) : (
                    <Empty text={r.purchase && r.purchase.number in links ? "No sale invoice (marked by hand)" : "Not sold yet"} drop={r.purchase ? `po:${r.purchase.number}` : ""}
                      onTap={r.purchase && pick?.side === "inv" ? () => connect(r.purchase!.number, pick.id) : undefined} />
                  )}
                </div>
              </div>
            );
          })}
        </div>

        <svg className="pointer-events-none absolute left-0 top-0" width={size.w} height={size.h} aria-hidden="true" data-link-arrows="">
          <defs>
            {(["navy", "gold", "amber", "green"] as const).map((c) => (
              <marker key={c} id={`gb-arrow-${c}`} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                <path d="M0,0 L8,4 L0,8 z" fill={c === "navy" ? "#0f2a4a" : c === "gold" ? "#c9952b" : c === "amber" ? "#f59e0b" : "#059669"} />
              </marker>
            ))}
          </defs>
          {drawn.map((l) => {
            const hot = !!pick && (pick.side === "po" ? up(l.po) === up(pick.id) : up(l.inv) === up(pick.id));
            const color = l.kind === "suggested" ? "amber" : hot ? "green" : l.kind === "by hand" ? "gold" : "navy";
            const stroke = { navy: "#0f2a4a", gold: "#c9952b", amber: "#f59e0b", green: "#059669" }[color];
            return (
              <path key={`${l.kind}:${l.po}:${l.inv}`} d={l.d} fill="none" stroke={stroke} strokeWidth={hot ? 3 : 2} strokeDasharray={l.kind === "suggested" ? "6 5" : undefined}
                markerEnd={`url(#gb-arrow-${color})`} opacity={pick && !hot ? 0.35 : 1} data-link-arrow={`${l.po}>${l.inv}`} data-link-kind={l.kind} />
            );
          })}
          {drag && <path d={`M ${drag.x0} ${drag.y0} L ${drag.x} ${drag.y}`} stroke="#059669" strokeWidth={2.5} strokeDasharray="4 4" fill="none" markerEnd="url(#gb-arrow-green)" data-link-dragging="" />}
        </svg>
        {/* Buttons on the arrows: × takes a link off; ✓ makes a suggested one. */}
        {drawn.map((l) => (
          <button key={`b:${l.kind}:${l.po}:${l.inv}`} type="button" style={{ left: l.mx, top: l.my }}
            className={cn("absolute z-[2] grid h-6 w-6 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border bg-white shadow-sm transition-transform hover:scale-110",
              l.kind === "suggested" ? "border-amber-400 text-amber-700" : "border-border text-danger")}
            onClick={() => (l.kind === "suggested" ? connect(l.po, l.inv) : onDisconnect(l.po, l.inv))}
            title={l.kind === "suggested" ? `Link ${l.po} to ${l.inv}: ${l.suggestion?.reasons.join(", ")}` : `Remove the link ${l.po} → ${l.inv} (${LINK_LABEL[l.kind]})`}
            aria-label={l.kind === "suggested" ? `Link ${l.po} to ${l.inv}` : `Remove the link ${l.po} to ${l.inv}`}
            data-link-accept={l.kind === "suggested" ? `${l.po}>${l.inv}` : undefined} data-link-remove={l.kind === "suggested" ? undefined : `${l.po}>${l.inv}`}>
            {l.kind === "suggested" ? <Check className="h-3.5 w-3.5" /> : <Unlink className="h-3 w-3" />}
          </button>
        ))}
      </div>
    </div>
  );

  function stateOf(side: Side, id: string): CardState {
    const key = cardKey(side, id);
    if (pick && pick.side === side && up(pick.id) === up(id)) return "picked";
    if (drag?.over === `${side}:${id}` && drag.from.side !== side) return "over";
    if (lit.linked.has(key)) return "linked";
    if (lit.maybe.has(key)) return "maybe";
    return pick ? "dim" : "";
  }
}

type CardState = "" | "picked" | "linked" | "maybe" | "over" | "dim";
type Handle = {
  onPointerDown: (e: ReactPointerEvent<HTMLElement>) => void; onPointerMove: (e: ReactPointerEvent<HTMLElement>) => void;
  onPointerUp: (e: ReactPointerEvent<HTMLElement>) => void; onPointerCancel: () => void;
};
const ring: Record<CardState, string> = {
  "": "border-border",
  picked: "border-navy ring-2 ring-navy/40 shadow-md",
  linked: "border-emerald-500 ring-2 ring-emerald-400/60 bg-emerald-50",
  maybe: "border-amber-400 ring-2 ring-amber-300/70 bg-amber-50 animate-pulse",
  over: "border-emerald-600 ring-4 ring-emerald-400/70 bg-emerald-50",
  dim: "border-border opacity-60",
};

function Dot({ side, handle }: { side: Side; handle: Handle }) {
  return (
    <span {...handle} onClick={(e) => e.stopPropagation()} role="presentation" title="Drag onto the other side to link"
      className={cn("absolute top-1/2 z-[3] grid h-6 w-6 -translate-y-1/2 cursor-grab touch-none place-items-center rounded-full active:cursor-grabbing",
        side === "po" ? "-right-3" : "-left-3")}
      data-link-handle={side}>
      <span className={cn("h-3 w-3 rounded-full border-2 border-white shadow", side === "po" ? "bg-sky-600" : "bg-emerald-600")} />
    </span>
  );
}

function PoCard({ r, p, handLinked, state, onTap, onKey, onReset, handle }: {
  r: SideRow; p: PurchaseSide; handLinked: boolean; state: CardState; onTap: () => void; onKey: (e: KeyboardEvent) => void; onReset: () => void; handle: Handle;
}) {
  return (
    <div role="button" tabIndex={0} aria-pressed={state === "picked"} onClick={onTap} onKeyDown={onKey}
      className={cn("relative cursor-pointer rounded-lg border bg-sky-50/60 px-2.5 py-2 text-left transition-shadow hover:shadow-md", ring[state])}
      data-link-card={cardKey("po", p.number)} data-link-drop={`po:${p.number}`} data-link-state={state}>
      <div className="flex flex-wrap items-center gap-1">
        <span className="min-w-0 truncate text-[13px] font-bold text-navy">{p.number}</span>
        {r.stockNo && <span className="rounded bg-navy px-1.5 text-[10px] font-semibold text-white" title="Stock no. (Batches page)">{r.stockNo}</span>}
      </div>
      <p className="truncate text-[11.5px] text-charcoal" title={p.vendor}>{`${dmy(p.date)} · ${p.vendor}`}</p>
      <p className="truncate text-[11.5px] text-slate">{[p.quantity ? `${p.quantity.toLocaleString("en-IN")}${p.unit ? ` ${p.unit}` : ""}` : "", p.items].filter(Boolean).join(" · ")}</p>
      <p className="text-[12.5px] font-semibold tabular-nums text-navy">{inr(p.withGst ?? p.paid)}</p>
      {handLinked && (
        <button type="button" onClick={(e) => { e.stopPropagation(); onReset(); }} className="mt-1 inline-flex items-center gap-1 rounded border border-border bg-white px-1.5 py-0.5 text-[10.5px] font-semibold text-navy hover:bg-ivory"
          title="Forget the links made by hand and find the sale invoice by number again" data-link-reset={p.number}>
          <RotateCcw className="h-3 w-3" />Automatic
        </button>
      )}
      <Dot side="po" handle={handle} />
    </div>
  );
}

function InvCard({ s, state, onTap, onKey, handle }: { s: SaleSide; state: CardState; onTap: () => void; onKey: (e: KeyboardEvent) => void; handle: Handle }) {
  return (
    <div role="button" tabIndex={0} aria-pressed={state === "picked"} onClick={onTap} onKeyDown={onKey}
      className={cn("relative cursor-pointer rounded-lg border bg-emerald-50/50 px-2.5 py-2 text-left transition-shadow hover:shadow-md", ring[state])}
      data-link-card={cardKey("inv", s.number)} data-link-drop={`inv:${s.number}`} data-link-state={state}>
      <span className="block truncate text-[13px] font-bold text-emerald-900">{s.number}</span>
      <p className="truncate text-[11.5px] text-charcoal" title={s.customer}>{`${dmy(s.date)} · ${s.customer}`}</p>
      <p className="truncate text-[11.5px] text-slate">{[s.quantity !== null ? `${s.quantity.toLocaleString("en-IN")}${s.unit ? ` ${s.unit}` : ""}` : "", s.items, s.salesOrder].filter(Boolean).join(" · ")}</p>
      <p className="text-[12.5px] font-semibold tabular-nums text-emerald-900">
        {inr(s.withGst)}
        <span className={cn("ml-1.5 text-[10.5px] font-semibold", s.balance > 0.5 ? "text-danger" : "text-emerald-700")}>{s.balance > 0.5 ? `due ${inr(s.balance)}` : "paid"}</span>
      </p>
      <Dot side="inv" handle={handle} />
    </div>
  );
}

function Empty({ text, drop, onTap }: { text: string; drop: string; onTap?: (() => void) | undefined }) {
  return (
    <div role={onTap ? "button" : undefined} tabIndex={onTap ? 0 : undefined} onClick={onTap}
      className={cn("rounded-lg border border-dashed border-border px-2.5 py-3 text-center text-[11.5px] italic text-slate", onTap && "cursor-pointer border-emerald-400 bg-emerald-50/40")}
      data-link-drop={drop || undefined} data-link-empty="">
      {text}
    </div>
  );
}
