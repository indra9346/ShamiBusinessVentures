import { useMemo, useState, type ReactNode } from "react";
import { CalendarDays, ChevronLeft, ChevronRight, RefreshCw } from "lucide-react";
import { istToday } from "@/lib/preorder";
import type { ZohoLive } from "@/hooks/use-zoho-live";
import { PERIOD_PRESETS, isDay, pickRange, presetOf, presetPick, stepAnchor, type GroupBy, type GroupRow, type PickMode, type PresetKey } from "@/lib/period-buckets";
import { cn } from "@/lib/utils";

/*
 * Pieces shared by Admin › Sales register, Purchase register and Lorry profit (client, 14 Dec 2026: "filters
 * accurately day, week, monthly"): the period picker (a day, a Monday–Sunday week, a month, a financial-year quarter,
 * the financial year, or any dates), the "Show totals by" switch and the Zoho sync bar.
 */

export const inr = (n: number | null | undefined) =>
  n === null || n === undefined ? "—" : `${n < 0 ? "−" : ""}₹${Math.abs(n).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const inr0 = (n: number | null | undefined) =>
  n === null || n === undefined ? "—" : `${n < 0 ? "−" : ""}₹${Math.abs(Math.round(n)).toLocaleString("en-IN")}`;
export const dmy = (day: string) => (isDay(day) ? `${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}` : day || "—");

export const th = "px-2.5 py-2 text-left text-[11px] font-semibold uppercase tracking-wide text-slate whitespace-nowrap";
export const thR = cn(th, "text-right");
export const td = "px-2.5 py-2 whitespace-nowrap";
export const tdR = cn(td, "text-right tabular-nums");
export const inputCls = "h-9 min-w-0 max-w-full rounded-md border border-border bg-card px-2.5 text-sm text-navy outline-none focus:border-gold focus:ring-1 focus:ring-gold";
export const btnPrimary = "inline-flex items-center gap-1.5 rounded-md bg-navy px-3.5 py-2 text-sm font-semibold text-white hover:bg-midnight disabled:opacity-50";
export const btnGhost = "inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-3 py-2 text-sm font-semibold text-navy hover:border-gold disabled:opacity-50";

/** One line that slides sideways on a phone; wraps as before on a wider screen. */
export const phoneStrip = "-mx-3 flex items-center overflow-x-auto px-3 scrollbar-none sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0";

const MODES: { mode: PickMode; label: string }[] = [
  { mode: "day", label: "Day" },
  { mode: "week", label: "Week" },
  { mode: "month", label: "Month" },
  { mode: "quarter", label: "Quarter" },
  { mode: "fy", label: "Financial year" },
  { mode: "custom", label: "Custom dates" },
];
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** The period a register shows: a kind of period and a day inside it (or any two dates). */
export function usePeriodPick(initial: PickMode = "month") {
  const today = istToday();
  const [mode, setMode] = useState<PickMode>(initial);
  const [anchor, setAnchor] = useState(today);
  const [custom, setCustom] = useState({ from: `${today.slice(0, 7)}-01`, to: today });
  const range = useMemo(() => pickRange(mode, anchor, custom), [mode, anchor, custom]);
  const valid = isDay(range.from) && isDay(range.to) && range.from <= range.to;
  /** A quick pick (Today, Last month …). */
  const applyPreset = (key: PresetKey) => {
    const next = presetPick(key, today);
    if (next.custom) setCustom(next.custom);
    setAnchor(next.anchor);
    setMode(next.mode);
  };
  /** Another kind of period; "Custom dates" starts from the dates shown now. */
  const chooseMode = (next: PickMode) => {
    if (next === "custom" && valid) setCustom({ from: range.from, to: range.to });
    setMode(next);
  };
  /** Any two dates (from a day-by-day table row, say). */
  const showDates = (from: string, to: string) => {
    if (from === to) { setAnchor(from); setMode("day"); return; }
    setCustom({ from, to });
    setMode("custom");
  };
  return { mode, setMode, chooseMode, anchor, setAnchor, custom, setCustom, range, valid, today, applyPreset, showDates };
}
export type PeriodPick = ReturnType<typeof usePeriodPick>;

export function PeriodPicker({ pick, children }: { pick: PeriodPick; children?: ReactNode }) {
  const { mode, chooseMode, anchor, setAnchor, custom, setCustom, range, valid, today, applyPreset } = pick;
  const year = Number(anchor.slice(0, 4));
  const chosenPreset = valid ? presetOf(range, today) : "";
  const years = Array.from({ length: 6 }, (_, i) => Number(today.slice(0, 4)) + 1 - i);
  return (
    <div className="mb-4 space-y-3 rounded-lg border border-border bg-card p-3 shadow-card" data-period-picker="">
      {/* Phones (29 Dec 2026, client: "filters also in short, too many on page"): the kind of period is a menu beside the dates,
          and the quick picks are one line that slides. */}
      <div className="hidden flex-wrap items-center gap-1.5 sm:flex" role="group" aria-label="Period">
        <CalendarDays className="mr-1 h-4 w-4 text-gold" aria-hidden="true" />
        {MODES.map((m) => (
          <button key={m.mode} type="button" aria-pressed={mode === m.mode} data-period-mode={m.mode}
            onClick={() => chooseMode(m.mode)}
            className={cn("rounded-full border px-3 py-1 text-xs font-semibold transition-colors",
              mode === m.mode ? "border-navy bg-navy text-white" : "border-border bg-card text-charcoal hover:border-gold")}>
            {m.label}
          </button>
        ))}
      </div>
      <div className={cn(phoneStrip, "gap-1")} role="group" aria-label="Quick picks" data-period-presets="">
        {PERIOD_PRESETS.map((p) => (
          <button key={p.key} type="button" aria-pressed={chosenPreset === p.key} data-period-preset={p.key} onClick={() => applyPreset(p.key)}
            className={cn("shrink-0 whitespace-nowrap rounded-md border px-2 py-1 text-xs font-semibold sm:py-0.5 sm:text-[11px]",
              chosenPreset === p.key ? "border-gold bg-gold/15 text-midnight" : "border-border sm:border-transparent text-sky-700 hover:border-border hover:bg-ivory")}>
            {p.label}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label="Kind of period" value={mode} onChange={(e) => chooseMode(e.target.value as PickMode)} className={cn(inputCls, "grow basis-[60%] sm:hidden")} data-period-mode-menu="">
          {MODES.map((m) => <option key={m.mode} value={m.mode}>{m.label}</option>)}
        </select>
        {mode !== "custom" && (
          <button type="button" className="rounded-md border border-border p-2 text-navy hover:border-gold max-sm:order-1 sm:p-1.5" aria-label="Previous period" data-period-prev=""
            onClick={() => setAnchor(stepAnchor(mode, anchor, -1))}><ChevronLeft className="h-4 w-4" /></button>
        )}
        {(mode === "day" || mode === "week") && (
          <input type="date" aria-label={mode === "day" ? "Day" : "A day in the week"} value={anchor} max="2100-12-31"
            onChange={(e) => { if (isDay(e.target.value)) setAnchor(e.target.value); }} className={cn(inputCls, "max-sm:order-2 max-sm:grow max-sm:basis-[40%]")} />
        )}
        {mode === "month" && (
          <>
            <select aria-label="Month" value={Number(anchor.slice(5, 7))} className={cn(inputCls, "max-sm:order-2 max-sm:grow max-sm:basis-[40%]")}
              onChange={(e) => setAnchor(`${anchor.slice(0, 4)}-${String(e.target.value).padStart(2, "0")}-01`)}>
              {MONTH_NAMES.map((name, i) => <option key={name} value={i + 1}>{name}</option>)}
            </select>
            <select aria-label="Year" value={year} className={cn(inputCls, "max-sm:order-2 max-sm:grow max-sm:basis-[40%]")} onChange={(e) => setAnchor(`${e.target.value}-${anchor.slice(5, 7)}-01`)}>
              {[...new Set([...years, year])].sort((a, b) => b - a).map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
          </>
        )}
        {mode === "custom" && (
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate">
            <input type="date" aria-label="Start date" value={custom.from} max={custom.to || undefined} onChange={(e) => setCustom((c) => ({ ...c, from: e.target.value }))} className={inputCls} />
            <span>to</span>
            <input type="date" aria-label="End date" value={custom.to} min={custom.from || undefined} onChange={(e) => setCustom((c) => ({ ...c, to: e.target.value }))} className={inputCls} />
          </div>
        )}
        {mode !== "custom" && (
          <button type="button" className="rounded-md border border-border p-2 text-navy hover:border-gold max-sm:order-1 sm:p-1.5" aria-label="Next period" data-period-next=""
            onClick={() => setAnchor(stepAnchor(mode, anchor, 1))}><ChevronRight className="h-4 w-4" /></button>
        )}
        {mode !== "custom" && (
          <button type="button" className="hidden rounded-md px-2 py-1 text-xs font-semibold text-sky-700 hover:underline sm:block" onClick={() => setAnchor(today)}>
            {mode === "day" ? "Today" : mode === "week" ? "This week" : mode === "month" ? "This month" : mode === "quarter" ? "This quarter" : "This year"}
          </button>
        )}
        <span className={cn("text-sm font-semibold max-sm:order-3 max-sm:basis-full", valid ? "text-navy" : "text-danger")} aria-live="polite" data-period-label="">
          {valid ? `${range.label} · ${dmy(range.from)} to ${dmy(range.to)}` : "The start date is after the end date"}
        </span>
      </div>
      {children}
    </div>
  );
}

export type ShowBy = "" | GroupBy;
export function ShowBySwitch({ value, onChange }: { value: ShowBy; onChange: (next: ShowBy) => void }) {
  const options: { value: ShowBy; label: string }[] = [
    { value: "", label: "Every entry" },
    { value: "day", label: "Totals by day" },
    { value: "week", label: "Totals by week" },
    { value: "month", label: "Totals by month" },
  ];
  return (
    <div className={cn(phoneStrip, "gap-1.5")} role="group" aria-label="Show">
      <span className="mr-1 shrink-0 text-xs font-semibold text-slate">Show</span>
      {options.map((o) => (
        <button key={o.value || "rows"} type="button" aria-pressed={value === o.value} data-show-by={o.value || "rows"} onClick={() => onChange(o.value)}
          className={cn("shrink-0 whitespace-nowrap rounded-md border px-2.5 py-1 text-xs font-semibold", value === o.value ? "border-emerald-600 bg-emerald-50 text-emerald-800" : "border-border bg-card text-charcoal hover:border-gold")}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** A totals-by-period table: one row per day / week / month, then the total. */
export function TotalsTable<K extends string>({ groups, columns, countLabel }: {
  groups: GroupRow<K>[]; columns: { key: K; label: string; money?: boolean }[]; countLabel: string;
}) {
  const total = (k: K) => Math.round(groups.reduce((a, g) => a + g.sums[k], 0) * 100) / 100;
  return (
    <div className="overflow-x-auto" data-totals-table="">
      <table className="w-full text-sm">
        <thead className="bg-ivory"><tr><th className={th}>Period</th><th className={thR}>{countLabel}</th>{columns.map((c) => <th key={c.key} className={thR}>{c.label}</th>)}</tr></thead>
        <tbody>
          {groups.map((g) => (
            <tr key={g.key} className={cn("border-t border-border", g.count === 0 && "text-slate")}>
              <td className={cn(td, "font-semibold text-navy")}>{g.label}</td>
              <td className={tdR}>{g.count}</td>
              {columns.map((c) => <td key={c.key} className={tdR}>{c.money === false ? g.sums[c.key].toLocaleString("en-IN") : inr(g.sums[c.key])}</td>)}
            </tr>
          ))}
          <tr className="border-t-2 border-navy bg-ivory font-bold text-navy">
            <td className={td}>Total</td>
            <td className={tdR}>{groups.reduce((a, g) => a + g.count, 0)}</td>
            {columns.map((c) => <td key={c.key} className={tdR}>{c.money === false ? total(c.key).toLocaleString("en-IN") : inr(total(c.key))}</td>)}
          </tr>
        </tbody>
      </table>
    </div>
  );
}

/** The CSV of a totals table (numbers as numbers, so the spreadsheet adds them up). */
export function totalsCsv<K extends string>(groups: GroupRow<K>[], columns: { key: K; label: string }[], countLabel: string) {
  const headers = ["Period", "From", "To", countLabel, ...columns.map((c) => c.label)];
  const rows: (string | number)[][] = groups.map((g) => [g.label, g.from, g.to, g.count, ...columns.map((c) => g.sums[c.key])]);
  rows.push(["Total", groups[0]?.from ?? "", groups[groups.length - 1]?.to ?? "", groups.reduce((a, g) => a + g.count, 0),
    ...columns.map((c) => Math.round(groups.reduce((a, g) => a + g.sums[c.key], 0) * 100) / 100)]);
  return { headers, rows };
}

export function SyncBar({ text, problem, syncing, onSync, onFull, live }: {
  text: string; problem?: string | undefined; syncing: boolean; onSync: () => void; onFull?: (() => void) | undefined; live?: ZohoLive | undefined;
}) {
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-border bg-card px-3 py-2.5 shadow-card" data-register-sync="">
      <RefreshCw className={cn("hidden h-4 w-4 text-gold sm:block", (syncing || live?.reading) && "animate-spin")} />
      {/* On a phone the words take the whole line and the buttons go under them. */}
      <p className="min-w-0 basis-full text-xs text-slate sm:flex-1 sm:basis-0">
        {live && (
          <span className={cn("mr-2 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold",
            live.connected ? "bg-emerald-50 text-emerald-800" : "bg-amber-50 text-amber-800")} data-zoho-live={live.connected ? "on" : "off"}
            title={live.connected ? "Changes made in Zoho show here by themselves (webhook, or a check every 5 minutes)" : "Not connected for live changes: figures refresh when the page opens or Sync is pressed"}>
            <span className={cn("h-1.5 w-1.5 rounded-full", live.connected ? "animate-pulse bg-emerald-600" : "bg-amber-600")} />
            {live.reading ? "Reading a Zoho change…" : live.connected ? (live.changedAt ? `Live with Zoho · updated ${live.changedAt}` : "Live with Zoho") : "Live off"}
          </span>
        )}
        {text}
        {problem ? <span className="block text-danger">{`Last problem: ${problem}`}</span> : null}
      </p>
      <button type="button" className={btnPrimary} onClick={onSync} disabled={syncing} data-register-sync-now="">
        <RefreshCw className="h-4 w-4" />{syncing ? "Syncing…" : "Sync with Zoho"}
      </button>
      {onFull && <button type="button" className={btnGhost} onClick={onFull} disabled={syncing} title="Lists every Zoho document again (finds ones deleted in Zoho)">Full check</button>}
    </div>
  );
}

/** Sales come with the GST copy (every 15 minutes); purchase orders, bills and payments with the purchase copy (every 30). */
export const syncedText = (at: string, by: string, what: string, everyMinutes: 15 | 30 = 15) => at
  ? `Copied from Zoho · last sync ${new Date(at).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" })} (${by}) · fetched again each time this page opens and every ${everyMinutes} minutes`
  : `${what} not copied from Zoho yet: press Sync with Zoho.`;
