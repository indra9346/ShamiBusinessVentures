import { useEffect, useState } from "react";
import { Bookmark, CalendarRange, ChevronDown, ChevronLeft, ChevronRight, Plus, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { supabase } from "@/integrations/supabase/client";
import { STATIC_DATA_MODE } from "@/lib/demo-mode";
import { OPS, PERIOD_PRESETS, stepPeriod, type ColumnKind, type Condition, type StepKind } from "@/lib/export-template";
import { deleteView, periodDays, periodLabel, readViewStore, saveView, viewProblem, type ListPeriod, type SavedView, type ViewStore } from "@/lib/record-filters";
import { cn } from "@/lib/utils";

/*
 * The controls of the advanced filters (client, 15 Dec 2026): shared by the admin lists and the export dialog, so a
 * list is narrowed exactly the way its export is. Rules in src/lib/record-filters.ts and src/lib/export-template.ts.
 */

export const inputCls = "h-8 rounded-md border border-border bg-card px-2 text-xs text-navy outline-none focus:border-gold focus:ring-1 focus:ring-gold";
export const selectCls = inputCls;
const fmt = (n: number) => n.toLocaleString("en-IN");

// ---------------------------------------------------------------- the period

/** A button with the period ("This month (1 Dec – 15 Dec 2026)"); its menu: all dates, a day/week/month with ◀ ▶,
 * the ready periods, or any two dates. */
export function PeriodPicker({ value, onChange, todayIst, noun = "Date" }: {
  value: ListPeriod; onChange: (next: ListPeriod) => void; todayIst: string; noun?: string;
}) {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<{ kind: StepKind | ""; anchor: string }>({ kind: "", anchor: todayIst });
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  useEffect(() => {
    if (!open) return;
    const days = periodDays(value, todayIst);
    setFrom(days.from);
    setTo(days.to);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const active = Boolean(value.preset || value.from || value.to);
  const chooseStep = (kind: StepKind, move = 0) => {
    const anchor = step.kind === kind ? step.anchor : (periodDays(value, todayIst).from || todayIst);
    const next = stepPeriod(kind, anchor, step.kind === kind ? move : 0);
    setStep({ kind, anchor: next.anchor });
    onChange({ preset: "", from: next.from, to: next.to });
  };
  const choose = (next: ListPeriod) => {
    setStep((s) => ({ ...s, kind: "" }));
    onChange(next);
    setOpen(false);
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" data-period-picker="" aria-label={`${noun}: ${periodLabel(value, todayIst)}`}
          className={cn("inline-flex h-9 min-w-0 max-w-full items-center gap-1.5 rounded-md border px-2.5 text-[13px] transition-colors sm:max-w-[15rem]",
            active ? "border-navy bg-navy/5 font-semibold text-navy" : "border-border bg-card text-charcoal hover:border-gold")}>
          <CalendarRange className="h-4 w-4 shrink-0" />
          <span className="truncate" data-period-label="">{active ? periodLabel(value, todayIst) : `All dates`}</span>
          <ChevronDown className="h-3.5 w-3.5 shrink-0 opacity-60" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[min(27rem,calc(100vw-1.5rem))] space-y-3 p-3" data-period-menu="">
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs font-semibold text-navy">{noun}</p>
          <button type="button" onClick={() => choose({ preset: "", from: "", to: "" })} data-period-all=""
            className={cn("rounded-md border px-2.5 py-1 text-[11px] font-semibold", !active ? "border-navy bg-navy text-white" : "border-border bg-card text-charcoal hover:border-gold")}>
            All dates
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {(["day", "week", "month"] as const).map((k) => (
            <button key={k} type="button" onClick={() => chooseStep(k)} aria-pressed={step.kind === k} data-period-step={k}
              className={cn("rounded-md border px-2.5 py-1 text-[11px] font-semibold", step.kind === k ? "border-navy bg-navy text-white" : "border-border bg-card text-charcoal hover:border-gold")}>
              {k === "day" ? "A day" : k === "week" ? "A week" : "A month"}
            </button>
          ))}
          {step.kind && (
            <span className="ml-1 inline-flex items-center gap-1">
              <button type="button" aria-label="Previous" onClick={() => chooseStep(step.kind as StepKind, -1)} className="rounded border border-border p-0.5 hover:border-gold" data-period-prev=""><ChevronLeft className="h-3.5 w-3.5" /></button>
              <span className="min-w-[7rem] text-center text-xs font-semibold text-navy" data-period-step-label="">{stepPeriod(step.kind, step.anchor).label}</span>
              <button type="button" aria-label="Next" onClick={() => chooseStep(step.kind as StepKind, 1)} className="rounded border border-border p-0.5 hover:border-gold" data-period-next=""><ChevronRight className="h-3.5 w-3.5" /></button>
            </span>
          )}
        </div>
        <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
          {PERIOD_PRESETS.map((p) => (
            <button key={p.id} type="button" onClick={() => choose({ preset: p.id, from: "", to: "" })} data-period-preset={p.id}
              className={cn("rounded-md border px-2 py-1.5 text-left text-[11px] font-semibold", value.preset === p.id ? "border-navy bg-navy text-white" : "border-border bg-card text-charcoal hover:border-gold")}>
              {p.label}
            </button>
          ))}
        </div>
        <div className="border-t border-border pt-3">
          <p className="mb-1.5 text-[11px] font-semibold text-slate">Custom dates (either end may stay empty)</p>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate">
            <input type="date" aria-label="From date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} className={inputCls} />
            <span>to</span>
            <input type="date" aria-label="To date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} className={inputCls} />
            <button type="button" data-period-apply="" disabled={!from && !to}
              onClick={() => choose({ preset: "", from: from && to && from > to ? to : from, to: from && to && from > to ? from : to })}
              className="rounded-md bg-navy px-3 py-1.5 text-xs font-semibold text-white hover:bg-navy/90 disabled:opacity-40">Apply</button>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}

// ---------------------------------------------------------------- tick boxes and conditions

export type ChoiceGroup = { column: string; values: { value: string; count: number }[] };

/** Each short column's values as tick buttons with their counts: untick to leave those rows out. */
export function ValueTicks({ choices, values, onChange, dataAttr = "data-export-choice" }: {
  choices: ChoiceGroup[]; values: Record<string, string[]>; onChange: (next: Record<string, string[]>) => void; dataAttr?: string;
}) {
  return (
    <div className="space-y-3">
      {choices.map(({ column, values: options }) => {
        const kept = values[column];
        const on = (value: string) => !kept || kept.includes(value);
        const set = (next: string[]) => {
          const copy = { ...values };
          if (next.length === options.length) delete copy[column]; else copy[column] = next;
          onChange(copy);
        };
        const toggle = (value: string) => {
          const now = kept ?? options.map((o) => o.value);
          set(now.includes(value) ? now.filter((v) => v !== value) : [...now, value]);
        };
        return (
          <div key={column} {...{ [dataAttr]: column }}>
            <div className="mb-1 flex flex-wrap items-center gap-2 text-xs font-semibold text-navy">
              {column}
              {kept && <button type="button" className="text-[11px] font-semibold text-gold hover:underline" onClick={() => set(options.map((o) => o.value))}>All</button>}
              <button type="button" className="text-[11px] font-semibold text-slate hover:underline" onClick={() => set([])} data-only-none="">None</button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {options.map((o) => (
                <button key={o.value} type="button" aria-pressed={on(o.value)} onClick={() => toggle(o.value)}
                  onDoubleClick={() => set([o.value])} title="Click: tick or untick · Double-click: only this one"
                  className={cn("rounded-md border px-2 py-1 text-[11px] font-semibold transition-colors",
                    on(o.value) ? "border-emerald-600 bg-emerald-50 text-emerald-800" : "border-border bg-card text-slate line-through decoration-slate/50")}>
                  {o.value || "(blank)"} <span className="font-normal opacity-70">{fmt(o.count)}</span>
                </button>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** The conditions, each "column · condition · value(s)", and "Add a condition". */
export function ConditionList({ headers, kinds, conditions, onChange }: {
  headers: string[]; kinds: ColumnKind[]; conditions: Condition[]; onChange: (next: Condition[]) => void;
}) {
  return (
    <div className="space-y-2">
      {conditions.map((condition, i) => (
        <ConditionRow key={i} headers={headers} kinds={kinds} condition={condition}
          onChange={(next) => onChange(conditions.map((c, j) => (j === i ? next : c)))}
          onRemove={() => onChange(conditions.filter((_, j) => j !== i))} />
      ))}
      <button type="button" onClick={() => onChange([...conditions, { column: headers[0] ?? "", op: OPS[kinds[0] ?? "text"][0]!.op, value: "" }])}
        className="inline-flex items-center gap-1 text-xs font-semibold text-sky-700 hover:underline" data-add-condition="">
        <Plus className="h-3.5 w-3.5 rounded-full bg-sky-600 text-white" /> Add a condition
      </button>
    </div>
  );
}

export function ConditionRow({ headers, kinds, condition, onChange, onRemove }: {
  headers: string[]; kinds: ColumnKind[]; condition: Condition; onChange: (next: Condition) => void; onRemove: () => void;
}) {
  const kind = kinds[headers.indexOf(condition.column)] ?? "text";
  const ops = OPS[kind];
  const op = ops.find((o) => o.op === condition.op) ?? ops[0]!;
  const type = kind === "date" ? "date" : kind === "number" ? "number" : "text";
  return (
    <div className="flex flex-wrap items-center gap-1.5" data-export-condition="">
      <select aria-label="Column" value={condition.column} className={cn(selectCls, "max-w-[12rem]")}
        onChange={(e) => { const k = kinds[headers.indexOf(e.target.value)] ?? "text"; onChange({ column: e.target.value, op: OPS[k][0]!.op, value: "" }); }}>
        {headers.map((h) => <option key={h} value={h}>{h}</option>)}
      </select>
      <select aria-label="Condition" value={op.op} className={selectCls} onChange={(e) => onChange({ ...condition, op: e.target.value as Condition["op"] })}>
        {ops.map((o) => <option key={o.op} value={o.op}>{o.label}</option>)}
      </select>
      {op.values >= 1 && <input aria-label="Value" type={type} value={condition.value} onChange={(e) => onChange({ ...condition, value: e.target.value })} className={cn(inputCls, "w-36")} />}
      {op.values === 2 && <><span className="text-xs text-slate">and</span><input aria-label="Second value" type={type} value={condition.value2 ?? ""} onChange={(e) => onChange({ ...condition, value2: e.target.value })} className={cn(inputCls, "w-36")} /></>}
      <button type="button" onClick={onRemove} aria-label="Remove condition" className="rounded p-1 text-danger hover:bg-red-50"><X className="h-3.5 w-3.5" /></button>
    </div>
  );
}

// ---------------------------------------------------------------- the active filters

export type ActiveChip = { key: string; label: string; onRemove: () => void };

/** Every filter in force as a chip with ×, then "Clear all". */
export function ActiveFilterChips({ chips, onClearAll }: { chips: ActiveChip[]; onClearAll: () => void }) {
  if (!chips.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5" data-active-filters="">
      <span className="text-[11px] font-semibold uppercase tracking-wide text-slate">Showing only</span>
      {chips.map((chip) => (
        <span key={chip.key} data-filter-chip={chip.key}
          className="inline-flex max-w-full items-center gap-1 rounded-full border border-navy/20 bg-navy/5 py-0.5 pl-2.5 pr-1 text-[11px] font-semibold text-navy">
          <span className="truncate">{chip.label}</span>
          <button type="button" onClick={chip.onRemove} aria-label={`Remove filter ${chip.label}`} className="rounded-full p-0.5 text-slate hover:bg-red-50 hover:text-danger">
            <X className="h-3 w-3" />
          </button>
        </span>
      ))}
      <button type="button" onClick={onClearAll} className="ml-1 text-[11px] font-semibold text-danger hover:underline" data-clear-filters="">Clear all</button>
    </div>
  );
}

// ---------------------------------------------------------------- saved views

const VIEWS_KEY = "admin_saved_views";
const LOCAL_VIEWS = "gb-saved-views";

async function loadViews(): Promise<ViewStore> {
  if (STATIC_DATA_MODE) {
    try { return readViewStore(JSON.parse(localStorage.getItem(LOCAL_VIEWS) ?? "{}")); } catch { return {}; }
  }
  const { data } = await supabase.from("settings").select("value").eq("key", VIEWS_KEY).maybeSingle();
  return readViewStore(data?.value);
}

async function storeViews(change: (store: ViewStore) => ViewStore): Promise<ViewStore | null> {
  // Read again first: another admin may have saved a view since this list opened.
  const next = change(await loadViews());
  if (STATIC_DATA_MODE) {
    localStorage.setItem(LOCAL_VIEWS, JSON.stringify(next));
    return next;
  }
  const { error } = await supabase.from("settings").upsert(
    { key: VIEWS_KEY, value: next as never, is_public: false, updated_at: new Date().toISOString() }, { onConflict: "key" });
  if (error) {
    toast.error("Could not save the view. Check your connection and try again.");
    return null;
  }
  return next;
}

/** "Saved views": pick one to put all its filters back; save the filters in force under a name (every admin sees it). */
export function SavedViewsMenu({ kind, current, onApply, canSave }: {
  kind: string; current: () => Omit<SavedView, "id" | "name">; onApply: (view: SavedView) => void; canSave: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [store, setStore] = useState<ViewStore>({});
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    void loadViews().then((loaded) => { if (live) setStore(loaded); }).catch(() => {});
    return () => { live = false; };
  }, []);
  const views = store[kind] ?? [];
  const same = views.find((v) => v.name.toLowerCase() === name.trim().toLowerCase());

  const save = async () => {
    const id = same?.id ?? `v${Date.now().toString(36)}`;
    const problem = viewProblem(name, views, id);
    if (problem) { toast.error(problem); return; }
    if (same && !window.confirm(`Replace the saved view "${same.name}" with the filters in force now?`)) return;
    setBusy(true);
    try {
      const next = await storeViews((s) => saveView(s, kind, { ...current(), id, name: name.trim(), updatedAt: new Date().toISOString() }));
      if (!next) return;
      setStore(next);
      setName("");
      toast.success(`View "${name.trim()}" saved`);
    } finally { setBusy(false); }
  };
  const remove = async (view: SavedView) => {
    if (!window.confirm(`Delete the saved view "${view.name}"? The orders are not touched.`)) return;
    const next = await storeViews((s) => deleteView(s, kind, view.id));
    if (next) { setStore(next); toast.success(`View "${view.name}" deleted`); }
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" data-saved-views="" className="inline-flex h-9 items-center gap-1.5 rounded-md border border-border bg-card px-2.5 text-[13px] text-charcoal hover:border-gold">
          <Bookmark className="h-4 w-4" /> Saved views{views.length ? <span className="rounded-full bg-gold/20 px-1.5 text-[11px] font-semibold text-midnight">{views.length}</span> : null}
          <ChevronDown className="h-3.5 w-3.5 opacity-60" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[min(22rem,calc(100vw-1.5rem))] p-0" data-saved-views-menu="">
        <div className="max-h-64 overflow-y-auto py-1">
          {views.length === 0 && <p className="px-3 py-3 text-xs text-slate">No saved views yet. Set the filters, then save them here under a name.</p>}
          {views.map((view) => (
            <div key={view.id} className="group flex items-center gap-1 px-1">
              <button type="button" data-saved-view={view.name} onClick={() => { onApply(view); setOpen(false); toast.success(`View "${view.name}"`); }}
                className="min-w-0 flex-1 truncate rounded px-2 py-1.5 text-left text-sm text-navy hover:bg-ivory">
                {view.name}
              </button>
              <button type="button" aria-label={`Delete view ${view.name}`} onClick={() => void remove(view)} className="rounded p-1 text-slate hover:bg-red-50 hover:text-danger">
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
        <div className="border-t border-border p-3">
          <p className="mb-1.5 text-[11px] font-semibold text-slate">{canSave ? "Save the filters in force now" : "Set some filters first, then save them here"}</p>
          <div className="flex gap-2">
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Paid this month" aria-label="View name" disabled={!canSave}
              onKeyDown={(e) => { if (e.key === "Enter") void save(); }} className={cn(inputCls, "h-9 min-w-0 flex-1 text-sm")} />
            <button type="button" onClick={() => void save()} disabled={!canSave || busy || !name.trim()} data-save-view=""
              className="rounded-md bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-40">
              {same ? "Replace" : "Save"}
            </button>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
