import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Search, X } from "lucide-react";
import { dmy, inputCls, inr } from "@/components/reports/RegisterParts";
import { Hl, Marker } from "@/components/reports/Marks";
import { lorryMatches, type LorryRow } from "@/lib/registers";
import { cn } from "@/lib/utils";

const MAIN_FIELDS = new Set(["Stock no.", "PO", "Invoice", "Vendor", "Customer", "Product"]);

/*
 * The lorry ledger's search (client, 14 Dec 2026: "at search need the dropdown interactively realtime"). The table
 * narrows as you type, and a list under the box shows the lorries found with the words marked and where they were
 * found (a UTR, a PM/PR number …). Pick one to open its ledger page. ↑ ↓ choose, Enter opens, Esc closes.
 */
export function LorrySearch({ rows, value, onChange, onPick }: {
  rows: readonly LorryRow[]; value: string; onChange: (value: string) => void; onPick: (row: LorryRow) => void;
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const listId = useId();
  const typed = value.trim();
  const found = useMemo(() => (typed ? rows.map((r) => ({ r, where: lorryMatches(r, typed) })).filter((m) => m.where.length > 0) : []), [rows, typed]);
  const shown = found.slice(0, 8);
  useEffect(() => setActive(0), [typed]);
  useEffect(() => {
    const close = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);
  const pick = (r: LorryRow) => { onPick(r); setOpen(false); };
  const listOpen = open && typed !== "";

  return (
    <div ref={box} className="relative min-w-[14rem] flex-1" data-lorry-search="">
      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate" />
      <input
        role="combobox" aria-expanded={listOpen} aria-controls={listId} aria-autocomplete="list" aria-label="Search lorries"
        aria-activedescendant={listOpen && shown[active] ? `${listId}-${active}` : undefined}
        value={value} placeholder="Stock no., PO, invoice, product, vendor, customer, UTR" autoComplete="off"
        onChange={(e) => { onChange(e.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { e.preventDefault(); setOpen(true); setActive((a) => Math.min(a + 1, Math.max(shown.length - 1, 0))); }
          else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
          else if (e.key === "Enter" && listOpen && shown[active]) { e.preventDefault(); pick(shown[active].r); }
          else if (e.key === "Escape") setOpen(false);
        }}
        className={cn(inputCls, "w-full pl-8 pr-8")}
      />
      {value && (
        <button type="button" aria-label="Clear search" data-lorry-search-clear="" onClick={() => { onChange(""); setOpen(false); }}
          className="absolute right-1.5 top-1/2 grid h-6 w-6 -translate-y-1/2 place-items-center rounded text-slate hover:bg-ivory hover:text-navy">
          <X className="h-3.5 w-3.5" />
        </button>
      )}
      {listOpen && (
        <div id={listId} role="listbox" aria-label="Lorries found" data-lorry-search-list=""
          className="absolute left-0 right-0 top-full z-30 mt-1 max-h-[24rem] overflow-y-auto rounded-md border border-border bg-card shadow-lg">
          <p className="border-b border-border px-3 py-1.5 text-[11px] font-semibold text-slate" data-lorry-search-count="">
            {found.length === 0 ? "No lorry in this period has these words" : found.length === 1 ? "1 lorry found · the table shows it" : `${found.length} lorries found · the table shows them`}
          </p>
          {shown.map(({ r, where }, k) => {
            const other = where.find((w) => !MAIN_FIELDS.has(w.field));
            const late = (r.daysLate ?? 0) > 0;
            return (
              <button type="button" role="option" id={`${listId}-${k}`} aria-selected={k === active} key={r.poId} data-lorry-search-option={r.poNumber}
                onMouseEnter={() => setActive(k)} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(r)}
                className={cn("block w-full border-b border-border/60 px-3 py-2 text-left text-xs last:border-b-0", k === active ? "bg-sky-50" : "hover:bg-ivory/60")}>
                <span className="flex flex-wrap items-baseline gap-x-2">
                  {r.stockNo
                    ? <span className="text-[13px] font-bold text-slate-900"><Hl text={r.stockNo} q={typed} /></span>
                    : <span className="text-[13px] font-bold text-slate-600">{`Lorry ${r.seq}`}</span>}
                  <span className="font-semibold text-slate-800"><Hl text={r.poNumber} q={typed} /></span>
                  <span className="text-slate-700"><Hl text={r.invoices.map((i) => i.number).join(", ") || "No sale invoice"} q={typed} /></span>
                  <span className="ml-auto tabular-nums text-slate">{dmy(r.start)}</span>
                </span>
                <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-slate-700">
                  <span><Hl text={r.vendor} q={typed} />{" → "}<Hl text={r.customer || "—"} q={typed} /></span>
                  {r.items && <span>· <Hl text={r.items} q={typed} /></span>}
                  {late && <Marker tone="red" className="font-semibold text-red-800">{`${r.daysLate} days late`}</Marker>}
                  {r.profit !== null && (
                    <Marker tone={r.tot ? "sky" : r.profit < 0 ? "red" : "green"} className="font-semibold tabular-nums text-slate-900">{r.tot ? "T.O.T" : inr(r.profit)}</Marker>
                  )}
                </span>
                {other && <span className="mt-0.5 block text-[11px] text-slate">{`${other.field}: `}<Hl text={other.text} q={typed} /></span>}
              </button>
            );
          })}
          {found.length > shown.length && <p className="px-3 py-1.5 text-[11px] text-slate">{`${found.length - shown.length} more in the table below`}</p>}
        </div>
      )}
    </div>
  );
}
