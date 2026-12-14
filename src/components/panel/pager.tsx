/*
 * Paging for every list of records, with the "per page" choice at the bottom right like Zoho (client, 14 Dec 2026:
 * "need the custom visibility range to be set for the records ... by admin at right bottom corner like zoho at all
 * records pages"). 10, 25, 50, 100 or 200 a page, or any number from 1 to 1,000 typed in the box. The choice is kept
 * per list on this computer, so each list opens the way it was left.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { Check, ChevronDown, ChevronLeft, ChevronRight, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

export const PAGE_SIZES = [10, 25, 50, 100, 200] as const;
export const MAX_PAGE_SIZE = 1000;
const storeKey = (id: string) => `gb-page-size:${id}`;
const EVENT = "gb-page-size";

/** A whole number from 1 to 1,000, else null. */
export function pageSizeOf(value: unknown): number | null {
  const n = typeof value === "number" ? value : Number(String(value ?? "").trim() || "x");
  return Number.isInteger(n) && n >= 1 && n <= MAX_PAGE_SIZE ? n : null;
}

/** "1 – 25 of 160" (Zoho's wording). */
export function rangeText(page: number, size: number, total: number) {
  if (total <= 0) return "0 records";
  const from = (page - 1) * size + 1;
  return `${from} – ${Math.min(total, page * size)} of ${total}`;
}

/** How many records a page shows on this list, remembered on this computer. */
export function usePageSize(id: string, fallback: number): [number, (next: number) => void] {
  const [size, setSize] = useState(fallback);
  useEffect(() => {
    const read = () => {
      let saved: number | null = null;
      try { saved = pageSizeOf(window.localStorage.getItem(storeKey(id))); } catch { /* private mode */ }
      setSize(saved ?? fallback);
    };
    read();
    // Two pagers for one list (or two tabs of one page) follow each other.
    const on = (e: Event) => { if ((e as CustomEvent<string>).detail === id) read(); };
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, [id, fallback]);
  const choose = useCallback((next: number) => {
    const n = pageSizeOf(next);
    if (n === null) return;
    setSize(n);
    try { window.localStorage.setItem(storeKey(id), String(n)); } catch { /* private mode */ }
    window.dispatchEvent(new CustomEvent(EVENT, { detail: id }));
  }, [id]);
  return [size, choose];
}

/** True while the browser prints the page (Print / Save as PDF), so a paged list prints every row. */
function usePrinting() {
  const [printing, setPrinting] = useState(false);
  useEffect(() => {
    // flushSync: the rows must be on the page before the browser lays out the print copy.
    const on = () => flushSync(() => setPrinting(true));
    const off = () => setPrinting(false);
    window.addEventListener("beforeprint", on);
    window.addEventListener("afterprint", off);
    return () => { window.removeEventListener("beforeprint", on); window.removeEventListener("afterprint", off); };
  }, []);
  return printing;
}

/**
 * One page of `rows`, with its pager. Back to page 1 when the list changes length (a filter or search changed it) or
 * the page size changes; never past the last page. Printing shows every row.
 */
export function usePaged<T>(rows: readonly T[], id: string, fallback = 50) {
  const [size, setSize] = usePageSize(id, fallback);
  const [page, setPage] = useState(1);
  const printing = usePrinting();
  const total = rows.length;
  const pages = Math.max(1, Math.ceil(total / size));
  const current = Math.min(page, pages);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    setPage(1);
  }, [total, size]);
  const pageRows = useMemo(() => (printing ? rows.slice() : rows.slice((current - 1) * size, current * size)), [rows, current, size, printing]);
  const pager = <Pager page={current} pages={pages} onPage={setPage} total={total} size={size} onSize={setSize} />;
  return { rows: pageRows, page: current, pages, size, total, setPage, setSize, pager, offset: printing ? 0 : (current - 1) * size };
}

/** Zoho's per-page menu: a search box (type any number), then 10 / 25 / 50 / 100 / 200 with a tick on the one in use. */
export function PageSizeMenu({ size, onSize, className }: { size: number; onSize: (next: number) => void; className?: string }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const typed = pageSizeOf(text);
  const list = useMemo(() => {
    const q = text.replace(/\D/g, "");
    const sizes: number[] = [...PAGE_SIZES];
    if (!sizes.includes(size)) sizes.push(size);
    return sizes.sort((a, b) => a - b).filter((n) => !q || String(n).includes(q));
  }, [text, size]);
  const pick = (n: number) => { onSize(n); setOpen(false); setText(""); };
  return (
    <Popover open={open} onOpenChange={(v) => { setOpen(v); if (!v) setText(""); }}>
      <PopoverTrigger asChild>
        <button type="button" data-page-size={size} title="How many records a page shows"
          className={cn("inline-flex h-8 items-center gap-1 rounded-md border border-border bg-card px-2.5 text-xs font-semibold text-navy hover:border-gold", className)}>
          {size} per page<ChevronDown className="h-3.5 w-3.5 text-slate" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" side="top" className="w-56 p-1.5" data-page-size-menu="">
        <label className="flex items-center gap-1.5 rounded-md border border-sky-300 px-2 focus-within:ring-1 focus-within:ring-sky-400">
          <Search className="h-3.5 w-3.5 shrink-0 text-slate" />
          <input autoFocus inputMode="numeric" value={text} onChange={(e) => setText(e.target.value)} placeholder="Search or type a number"
            onKeyDown={(e) => { if (e.key === "Enter" && typed !== null) { e.preventDefault(); pick(typed); } }}
            className="h-8 w-full bg-transparent text-sm text-navy outline-none" data-page-size-input="" aria-label="Records per page" />
        </label>
        <ul className="mt-1 max-h-60 overflow-y-auto" aria-label="Records per page">
          {typed !== null && !list.includes(typed) && (
            <li>
              <button type="button" onClick={() => pick(typed)} data-page-size-option={typed}
                className="flex w-full items-center justify-between rounded-md px-2.5 py-2 text-left text-sm font-semibold text-sky-700 hover:bg-ivory">
                {`Show ${typed} per page`}
              </button>
            </li>
          )}
          {list.map((n) => (
            <li key={n}>
              <button type="button" aria-pressed={n === size} onClick={() => pick(n)} data-page-size-option={n}
                className={cn("flex w-full items-center justify-between rounded-md px-2.5 py-2 text-left text-sm",
                  n === size ? "bg-sky-600 font-semibold text-white" : "text-navy hover:bg-ivory")}>
                {`${n} per page`}{n === size && <Check className="h-4 w-4" />}
              </button>
            </li>
          ))}
          {typed === null && text.trim() && !list.length && <li className="px-2.5 py-2 text-xs text-slate">{`Type a number from 1 to ${MAX_PAGE_SIZE}`}</li>}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

/**
 * The pager under a list: "Page 2 of 7 · 160 records" on the left; on the right the per-page menu, "26 – 50 of 160"
 * and the arrows. Hidden when everything fits on the smallest page.
 */
export function Pager({
  page,
  pages,
  onPage,
  total,
  size,
  onSize,
  children,
}: {
  page: number;
  pages: number;
  onPage: (p: number) => void;
  total: number;
  /** With onSize the per-page menu is shown. */
  size?: number;
  onSize?: (next: number) => void;
  /** Anything else for the left side (a note, a button). */
  children?: ReactNode;
}) {
  const perPage = size ?? Math.max(1, Math.ceil(total / Math.max(1, pages)));
  if (pages <= 1 && (!onSize || total <= Math.min(perPage, PAGE_SIZES[0]))) return null;
  return (
    <div className="mt-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-1 print:hidden" data-pager="">
      <p className="text-xs text-slate">
        Page {page} of {pages} · {total} records{children}
      </p>
      <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
        {onSize && <PageSizeMenu size={perPage} onSize={onSize} />}
        <span className="text-xs tabular-nums text-slate" data-pager-range="">{rangeText(page, perPage, total)}</span>
        <Button variant="outline" size="sm" className="h-8 w-8 p-0" disabled={page <= 1} onClick={() => onPage(page - 1)} aria-label="Previous" title="Previous page">
          <ChevronLeft className="h-4 w-4" />
        </Button>
        <Button variant="outline" size="sm" className="h-8 w-8 p-0" disabled={page >= pages} onClick={() => onPage(page + 1)} aria-label="Next" title="Next page">
          <ChevronRight className="h-4 w-4" />
        </Button>
      </div>
    </div>
  );
}
