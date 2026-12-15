import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown, CalendarRange, ChevronLeft, ChevronRight, Download, Eye, EyeOff, FileSpreadsheet, Filter, GripVertical, Info, ListChecks, Pencil, Plus, Rows3, Search, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { supabase } from "@/integrations/supabase/client";
import { STATIC_DATA_MODE } from "@/lib/demo-mode";
import { registerExportHost, type ExportRequest } from "@/lib/export-host";
import { saveCSV } from "@/lib/export-utils";
import { downloadXlsx, type XlsxCell } from "@/lib/xlsx";
import type { GroupBy } from "@/lib/period-buckets";
import { istToday } from "@/lib/preorder";
import { cn } from "@/lib/utils";
import {
  PERIOD_PRESETS, activeFilterCount, buildExport, choiceColumns, cleanCells, columnKind, deleteTemplate, exportKind, filterRows, groupRows, isPiiColumn, kindTitle,
  parseNumber, presetRange, readTemplateStore, saveTemplate, stepPeriod, summableColumns, templateFields, templateProblem, withTotalRow,
  type Cell, type Condition, type ExportChoices, type ExportTemplate, type StepKind, type TemplateField, type TemplateStore,
} from "@/lib/export-template";
import { pageOf, sortRows, type SortDir } from "@/lib/record-filters";
import { ConditionList, ValueTicks, inputCls, selectCls } from "@/components/panel/RecordFilters";

/*
 * The admin export dialog (client, 14 Dec 2026, from Zoho Books' "Export" and "Edit Export Template"): every admin
 * table download comes here first. Templates are kept in the database setting "export_templates", so every admin sees
 * the same ones on any device; the last choices per export are remembered on this device.
 */
const SETTING_KEY = "export_templates";
const LOCAL_TEMPLATES = "gb-export-templates";
const LOCAL_LAST = "gb-export-last";

type Format = "csv" | "xlsx";
type Last = { template: string; format: Format; includePii: boolean; rowsMode?: "" | GroupBy; totalRow?: boolean };

async function loadTemplates(): Promise<TemplateStore> {
  if (STATIC_DATA_MODE) {
    try { return readTemplateStore(JSON.parse(localStorage.getItem(LOCAL_TEMPLATES) ?? "{}")); } catch { return {}; }
  }
  const { data } = await supabase.from("settings").select("value").eq("key", SETTING_KEY).maybeSingle();
  return readTemplateStore(data?.value);
}

async function storeTemplates(change: (store: TemplateStore) => TemplateStore): Promise<TemplateStore | null> {
  // Read again first: another admin may have saved a template since this dialog opened.
  const next = change(await loadTemplates());
  if (STATIC_DATA_MODE) {
    localStorage.setItem(LOCAL_TEMPLATES, JSON.stringify(next));
    return next;
  }
  const { error } = await supabase.from("settings").upsert(
    { key: SETTING_KEY, value: next as never, is_public: false, updated_at: new Date().toISOString() }, { onConflict: "key" });
  if (error) {
    toast.error("Could not save the template. Check your connection and try again.");
    return null;
  }
  return next;
}

const readLast = (kind: string): Partial<Last> => {
  try { return (JSON.parse(localStorage.getItem(LOCAL_LAST) ?? "{}") as Record<string, Last>)[kind] ?? {}; } catch { return {}; }
};
const writeLast = (kind: string, last: Last) => {
  try {
    const all = JSON.parse(localStorage.getItem(LOCAL_LAST) ?? "{}") as Record<string, Last>;
    localStorage.setItem(LOCAL_LAST, JSON.stringify({ ...all, [kind]: last }));
  } catch { /* private mode: nothing remembered */ }
};

const fmt = (n: number) => n.toLocaleString("en-IN");
const istNowStamp = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 16).replace("T", " ");
/** XLSX: days and "day time" cells of date columns become real Excel dates (sortable, filterable, shown dd-mmm-yyyy). */
function xlsxRows(headers: string[], rows: Cell[][]): XlsxCell[][] {
  const dates = headers.map((h, i) => columnKind(rows, i, h) === "date");
  return rows.map((row) => row.map((cell, i) => {
    const m = dates[i] && typeof cell === "string" ? /^(\d{4}-\d{2}-\d{2})(?: (\d{2}:\d{2}))?$/.exec(cell.trim()) : null;
    return m ? { date: m[1]!, ...(m[2] ? { time: m[2] } : {}) } : cell;
  }));
}

/** Mounted once in the admin layout: opens whenever an admin page downloads a table. */
export function ExportDialogHost() {
  const [request, setRequest] = useState<ExportRequest | null>(null);
  useEffect(() => registerExportHost((next) => setRequest(next)), []);
  if (!request) return null;
  return <ExportDialog key={`${request.filename}-${request.rows.length}`} request={request} onClose={() => setRequest(null)} />;
}

function ExportDialog({ request, onClose }: { request: ExportRequest; onClose: () => void }) {
  const { filename, headers, rows, note } = request;
  const kind = useMemo(() => exportKind(filename), [filename]);
  const last = useMemo(() => readLast(kind), [kind]);
  const [store, setStore] = useState<TemplateStore>({});
  const [templateId, setTemplateId] = useState<string>(last.template ?? "");
  const [format, setFormat] = useState<Format>(last.format ?? (filename.toLowerCase().endsWith(".xlsx") ? "xlsx" : "csv"));
  const [includePii, setIncludePii] = useState(last.includePii ?? true);
  const [periodOn, setPeriodOn] = useState(false);
  const kinds = useMemo(() => headers.map((header, i) => columnKind(rows, i, header)), [headers, rows]);
  const dateColumns = headers.filter((_, i) => kinds[i] === "date");
  const [period, setPeriod] = useState({ column: dateColumns[0] ?? "", from: "", to: "" });
  const [preset, setPreset] = useState("");
  const [step, setStep] = useState<{ kind: StepKind | ""; anchor: string }>({ kind: "", anchor: istToday() });
  const [rowsMode, setRowsMode] = useState<"" | GroupBy>(last.rowsMode ?? "");
  const [totalRow, setTotalRow] = useState(last.totalRow ?? false);
  const [values, setValues] = useState<Record<string, string[]>>({});
  const [conditions, setConditions] = useState<Condition[]>([]);
  const [search, setSearch] = useState("");
  const [showRecords, setShowRecords] = useState(true);
  const [editing, setEditing] = useState<ExportTemplate | null>(null);
  // The records (client, 15 Dec 2026: "we need to see the records too by filtering"): sorted by a column, and rows
  // left out by hand (the row itself, unticked in the table).
  const [sort, setSort] = useState<{ column: string; dir: SortDir } | null>(null);
  const [left, setLeft] = useState<ReadonlySet<Cell[]>>(() => new Set());
  const [recordsPage, setRecordsPage] = useState(1);
  const choices = useMemo(() => choiceColumns(headers, rows), [headers, rows]);
  const piiColumns = headers.filter(isPiiColumn);

  useEffect(() => {
    let live = true;
    void loadTemplates().then((loaded) => { if (live) setStore(loaded); }).catch(() => {});
    return () => { live = false; };
  }, []);

  const templates = store[kind] ?? [];
  const template = templates.find((t) => t.id === templateId) ?? null;
  const exportChoices: ExportChoices = {
    period: periodOn && period.column ? period : null,
    values, conditions, search,
    fields: template ? templateFields(headers, template) : null,
    includePii,
  };
  // Rows matching the filters, in the order chosen; the file then leaves out the rows unticked by hand.
  const matching = useMemo(() => filterRows(headers, rows, exportChoices),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [headers, rows, periodOn, period, values, conditions, search]);
  const sorted = useMemo(() => {
    const at = sort ? headers.indexOf(sort.column) : -1;
    return sort && at >= 0 ? sortRows(matching, at, kinds[at] ?? "text", sort.dir) : matching;
  }, [matching, sort, headers, kinds]);
  const kept = useMemo(() => (left.size ? sorted.filter((row) => !left.has(row)) : sorted), [sorted, left]);
  const leftCount = matching.length - kept.length;
  useEffect(() => { setRecordsPage(1); }, [matching]);
  const result = useMemo(() => buildExport(headers, kept, { ...exportChoices, period: null, values: {}, conditions: [], search: "" }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [headers, kept, template, includePii]);
  const filters = activeFilterCount(exportChoices);
  // The table's columns: the template's fields in its order and names (personal details only when ticked).
  const shownFields = (exportChoices.fields ?? headers.map((h) => ({ source: h, label: h })))
    .filter((f) => headers.includes(f.source) && (includePii || !isPiiColumn(f.source)));
  const shownAt = shownFields.map((f) => headers.indexOf(f.source));
  const sums = useMemo(() => {
    const summable = new Set(summableColumns(headers, kept));
    return shownAt.map((i) => (summable.has(i) ? Math.round(kept.reduce((a, row) => a + (typeof row[i] === "number" ? row[i] as number : parseNumber(row[i]) ?? 0), 0) * 100) / 100 : null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [headers, kept, shownAt.join(",")]);
  const recordPage = pageOf(sorted, recordsPage, 25);
  const toggleRow = (row: Cell[]) => setLeft((now) => { const next = new Set(now); if (next.has(row)) next.delete(row); else next.add(row); return next; });
  const pageAllKept = recordPage.rows.every((row) => !left.has(row));
  const togglePage = () => setLeft((now) => {
    const next = new Set(now);
    for (const row of recordPage.rows) { if (pageAllKept) next.add(row); else next.delete(row); }
    return next;
  });
  const sortBy = (column: string) => setSort((now) => (now?.column !== column ? { column, dir: kinds[headers.indexOf(column)] === "text" ? "asc" : "desc" }
    : now.dir === (kinds[headers.indexOf(column)] === "text" ? "asc" : "desc") ? { column, dir: now.dir === "asc" ? "desc" : "asc" } : null));

  const choosePreset = (id: string) => {
    const range = presetRange(id, istToday());
    if (!range) return;
    setPreset(id);
    setStep((s) => ({ ...s, kind: "" }));
    setPeriod((p) => ({ ...p, ...range }));
  };
  // One day, week or month, moved with ◀ ▶.
  const chooseStep = (kind: StepKind, move = 0) => {
    const next = stepPeriod(kind, step.kind === kind ? step.anchor : (period.from || istToday()), step.kind === kind ? move : 0);
    setStep({ kind, anchor: next.anchor });
    setPreset("");
    setPeriod((p) => ({ ...p, from: next.from, to: next.to }));
  };
  const stepLabel = step.kind ? stepPeriod(step.kind, step.anchor).label : "";

  // The file itself: amounts as numbers and times in IST, then totals by day/week/month and the Total row when asked.
  const groupColumn = periodOn && period.column ? period.column : dateColumns[0] ?? "";
  const groupLabel = (exportChoices.fields ?? headers.map((h) => ({ source: h, label: h }))).find((f) => f.source === groupColumn)?.label.trim() || groupColumn;
  const file = useMemo(() => {
    const cleaned = cleanCells(result.headers, result.rows);
    if (rowsMode && groupColumn && result.headers.includes(groupLabel)) {
      const grouped = groupRows(result.headers, cleaned, groupLabel, rowsMode);
      return { headers: grouped.headers, rows: totalRow ? withTotalRow(grouped.headers, grouped.rows) : grouped.rows, grouped: true, undated: grouped.undated };
    }
    return { headers: result.headers, rows: totalRow ? withTotalRow(result.headers, cleaned) : cleaned, grouped: false, undated: 0 };
  }, [result, rowsMode, totalRow, groupColumn, groupLabel]);

  /** "1 week", "4 weeks": the rows of a file of totals. */
  const groupLines = file.rows.length - (file.grouped && totalRow ? 1 : 0);
  const groupCount = `${fmt(groupLines)} ${rowsMode || "row"}${groupLines === 1 ? "" : "s"}`;

  const doExport = () => {
    if (!result.headers.length) { toast.error("Choose at least one field to export"); return; }
    if (!result.rows.length) { toast.error("No rows match these filters"); return; }
    const stem = filename.replace(/\.(csv|xlsx)$/i, "") + (file.grouped ? `-by-${rowsMode}` : "");
    const stamp = istNowStamp();
    if (format === "xlsx") {
      const about: XlsxCell[][] = [
        ["Export", kindTitle(kind)], ["File", `${stem}.xlsx`], ["Exported on (India time)", { date: stamp.slice(0, 10), time: stamp.slice(11) }],
        ["Rows", file.grouped ? `${groupCount} from ${fmt(result.rows.length)} rows` : fmt(result.rows.length)],
        ["Data from", periodOn && period.column ? `${period.column}: ${period.from || "start"} to ${period.to || "today"}` : `All ${fmt(rows.length)} rows`],
        ["Filters", filters ? `${filters} (${[...Object.keys(values), ...conditions.map((c) => c.column), ...(search.trim() ? [`containing "${search.trim()}"`] : [])].join(", ")})` : "None"],
        ...(note ? [["From the list", note] as XlsxCell[]] : []),
        ...(leftCount ? [["Left out by hand", `${fmt(leftCount)} row${leftCount === 1 ? "" : "s"}`] as XlsxCell[]] : []),
        ...(sort ? [["Sorted by", `${sort.column} (${sort.dir === "asc" ? "lowest / oldest / A first" : "highest / newest / Z first"})`] as XlsxCell[]] : []),
        ["Amounts", "Numbers (₹ and commas removed) so they add up; times are India time (IST)"],
      ];
      downloadXlsx(`${stem}.xlsx`, [
        { name: kindTitle(kind).slice(0, 31), rows: [file.headers, ...xlsxRows(file.headers, file.rows)], boldRows: totalRow ? [0, file.rows.length] : [0],
          widths: file.headers.map((h, i) => Math.min(48, Math.max(10, h.length + 2, ...file.rows.slice(0, 200).map((r) => String(r[i] ?? "").length + 2)))) },
        { name: "About this file", rows: about, boldRows: [], widths: [26, 70] },
      ]);
      toast.success(`${stem}.xlsx downloaded (${fmt(file.rows.length)} rows, ${stamp} IST)`);
    } else {
      saveCSV(`${stem}.csv`, file.headers, file.rows);
    }
    writeLast(kind, { template: templateId, format, includePii, rowsMode, totalRow });
    onClose();
  };

  const saveEdited = async (edited: ExportTemplate) => {
    const next = await storeTemplates((s) => saveTemplate(s, kind, { ...edited, updatedAt: new Date().toISOString() }));
    if (!next) return;
    setStore(next);
    setTemplateId(edited.id);
    setEditing(null);
    toast.success(`Template "${edited.name}" saved`);
  };
  const removeEdited = async (id: string) => {
    const next = await storeTemplates((s) => deleteTemplate(s, kind, id));
    if (!next) return;
    setStore(next);
    if (templateId === id) setTemplateId("");
    setEditing(null);
    toast.success("Template deleted");
  };

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="flex max-h-[94vh] w-[calc(100vw-1rem)] max-w-5xl flex-col gap-0 overflow-hidden p-0 [&>button]:hidden" data-export-dialog="">
        {editing ? (
          <TemplateEditor
            headers={headers}
            template={editing}
            isNew={!templates.some((t) => t.id === editing.id)}
            onCancel={() => setEditing(null)}
            onSave={saveEdited}
            onDelete={removeEdited}
          />
        ) : (
          <>
            <div className="flex items-start justify-between gap-3 border-b border-border px-5 py-4">
              <div className="min-w-0">
                <DialogTitle className="text-lg font-semibold text-navy">Export {kindTitle(kind)}</DialogTitle>
                <DialogDescription className="mt-0.5 text-xs text-slate">{filename}</DialogDescription>
              </div>
              <button type="button" onClick={onClose} aria-label="Close" className="rounded p-1 text-danger hover:bg-red-50"><X className="h-4 w-4" /></button>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
              <div className="flex gap-2 rounded-md border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-900">
                <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>You can export this list as CSV or XLSX. Choose which rows go in (the matching records show below as you filter), then which columns and their names with an export template.</span>
              </div>
              {note && (
                <p className="mt-2 rounded-md border border-border bg-ivory/70 px-3 py-2 text-xs text-navy" data-export-note="">
                  <span className="font-semibold">From the list:</span> {note}
                </p>
              )}

              {/* Data from */}
              {dateColumns.length > 0 && (
                <Row label="Data from" icon={<CalendarRange className="h-3.5 w-3.5" />}>
                  <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
                    <Radio name="period" checked={!periodOn} onChange={() => setPeriodOn(false)} label={`All ${fmt(rows.length)} rows`} />
                    <Radio name="period" checked={periodOn} onChange={() => { setPeriodOn(true); if (!period.from && !period.to) choosePreset("this_month"); }} label="Specific period" />
                  </div>
                  {periodOn && (
                    <div className="mt-3 space-y-2.5 rounded-md border border-border bg-ivory/60 p-3" data-export-period="">
                      {dateColumns.length > 1 && (
                        <label className="flex flex-wrap items-center gap-2 text-xs text-slate">
                          Date column
                          <select value={period.column} onChange={(e) => setPeriod((p) => ({ ...p, column: e.target.value }))} className={selectCls}>
                            {dateColumns.map((c) => <option key={c} value={c}>{c}</option>)}
                          </select>
                        </label>
                      )}
                      <div className="flex flex-wrap items-center gap-1.5" data-export-step="">
                        {(["day", "week", "month"] as const).map((k) => (
                          <button key={k} type="button" onClick={() => chooseStep(k)} aria-pressed={step.kind === k} data-export-step-kind={k}
                            className={cn("rounded-md border px-2.5 py-1 text-[11px] font-semibold", step.kind === k ? "border-navy bg-navy text-white" : "border-border bg-card text-charcoal hover:border-gold")}>
                            {k === "day" ? "A day" : k === "week" ? "A week" : "A month"}
                          </button>
                        ))}
                        {step.kind && (
                          <span className="ml-1 inline-flex items-center gap-1">
                            <button type="button" aria-label="Previous" onClick={() => chooseStep(step.kind as StepKind, -1)} className="rounded border border-border p-0.5 hover:border-gold" data-export-step-prev=""><ChevronLeft className="h-3.5 w-3.5" /></button>
                            <span className="min-w-[7rem] text-center text-xs font-semibold text-navy" data-export-step-label="">{stepLabel}</span>
                            <button type="button" aria-label="Next" onClick={() => chooseStep(step.kind as StepKind, 1)} className="rounded border border-border p-0.5 hover:border-gold" data-export-step-next=""><ChevronRight className="h-3.5 w-3.5" /></button>
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {PERIOD_PRESETS.map((p) => (
                          <button key={p.id} type="button" onClick={() => choosePreset(p.id)}
                            className={cn("rounded-full border px-2.5 py-1 text-[11px] font-semibold", preset === p.id ? "border-navy bg-navy text-white" : "border-border bg-card text-charcoal hover:border-gold")}>
                            {p.label}
                          </button>
                        ))}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate">
                        <input type="date" aria-label="Start date" value={period.from} onChange={(e) => { setPreset(""); setStep((s) => ({ ...s, kind: "" })); setPeriod((p) => ({ ...p, from: e.target.value })); }} className={inputCls} />
                        <span>to</span>
                        <input type="date" aria-label="End date" value={period.to} onChange={(e) => { setPreset(""); setStep((s) => ({ ...s, kind: "" })); setPeriod((p) => ({ ...p, to: e.target.value })); }} className={inputCls} />
                      </div>
                    </div>
                  )}
                </Row>
              )}

              {/* Filter by */}
              <Row label="Filter by" icon={<Filter className="h-3.5 w-3.5" />}>
                <div className="space-y-3">
                  <ValueTicks choices={choices} values={values} onChange={setValues} />
                  <ConditionList headers={headers} kinds={kinds} conditions={conditions} onChange={setConditions} />

                  <div className="relative">
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate" />
                    <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Only rows containing…" aria-label="Only rows containing"
                      className={cn(inputCls, "w-full pl-8")} />
                  </div>
                </div>
              </Row>

              {/* The records: every row the filters keep, sortable, a tick to leave one out, the totals. */}
              <section className="mt-4 overflow-hidden rounded-md border border-border" data-export-records="">
                <div className="flex flex-wrap items-center justify-between gap-2 bg-ivory/70 px-3 py-2">
                  <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-semibold text-navy" data-export-count="">
                    <ListChecks className="h-3.5 w-3.5" />
                    {file.grouped ? `${groupCount} from ${fmt(result.rows.length)} of ${fmt(rows.length)} rows` : `${fmt(result.rows.length)} of ${fmt(rows.length)} rows`} · {file.headers.length} columns
                    {filters > 0 && <span className="rounded-full bg-gold/20 px-1.5 py-0.5 text-[10px] text-midnight">Filters ({filters})</span>}
                    {leftCount > 0 && (
                      <span className="rounded-full bg-red-50 px-1.5 py-0.5 text-[10px] text-danger" data-export-left="">
                        {fmt(leftCount)} left out by hand · <button type="button" className="font-semibold underline" onClick={() => setLeft(new Set())}>Put back</button>
                      </span>
                    )}
                    {sort && <span className="rounded-full bg-sky-50 px-1.5 py-0.5 text-[10px] text-sky-800" data-export-sorted="">Sorted by {shownFields.find((f) => f.source === sort.column)?.label || sort.column} {sort.dir === "asc" ? "↑" : "↓"}</span>}
                  </span>
                  <button type="button" onClick={() => setShowRecords((p) => !p)} className="inline-flex items-center gap-1 text-xs font-semibold text-sky-700" data-export-records-toggle="">
                    {showRecords ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}{showRecords ? "Hide records" : "Show records"}
                  </button>
                </div>
                {showRecords && (
                  <>
                    <div className="max-h-[22rem] overflow-auto border-t border-border" data-export-preview="">
                      <table className="w-full text-left text-[11px]">
                        <thead className="sticky top-0 z-10 bg-card shadow-[0_1px_0_var(--color-border)]">
                          <tr>
                            <th className="w-8 px-2 py-1.5">
                              <input type="checkbox" aria-label={pageAllKept ? "Leave out the rows on this page" : "Put back the rows on this page"} checked={recordPage.rows.length > 0 && pageAllKept}
                                onChange={togglePage} disabled={!recordPage.rows.length} className="h-3.5 w-3.5 accent-emerald-600" data-export-tick-page="" />
                            </th>
                            {shownFields.map((f) => (
                              <th key={f.source} className="whitespace-nowrap px-2 py-1.5 font-semibold uppercase tracking-wide text-slate">
                                <button type="button" onClick={() => sortBy(f.source)} className="inline-flex items-center gap-1 uppercase hover:text-navy" data-export-sort={f.source}
                                  title="Sort by this column (again: the other way, a third time: as the list had it)">
                                  {f.label || f.source}
                                  {sort?.column === f.source ? (sort.dir === "asc" ? <ArrowUp className="h-3 w-3 text-navy" /> : <ArrowDown className="h-3 w-3 text-navy" />) : <ArrowUpDown className="h-3 w-3 opacity-30" />}
                                </button>
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {recordPage.rows.map((row, i) => {
                            const out = left.has(row);
                            return (
                              <tr key={`${recordPage.first + i}`} className={cn("border-t border-border", out ? "bg-red-50/40 text-slate line-through decoration-slate/40" : "hover:bg-ivory/60")} data-export-record={out ? "out" : "in"}>
                                <td className="px-2 py-1">
                                  <input type="checkbox" checked={!out} onChange={() => toggleRow(row)} aria-label={out ? "Put this row back" : "Leave this row out"} className="h-3.5 w-3.5 accent-emerald-600" />
                                </td>
                                {shownAt.map((at, j) => (
                                  <td key={j} className="max-w-[16rem] truncate whitespace-nowrap px-2 py-1" title={row[at] === null || row[at] === undefined ? "" : String(row[at])}>
                                    {row[at] === null || row[at] === undefined ? "" : String(row[at])}
                                  </td>
                                ))}
                              </tr>
                            );
                          })}
                        </tbody>
                        {result.rows.length > 0 && sums.some((s) => s !== null) && (
                          <tfoot className="sticky bottom-0 bg-ivory font-semibold text-navy" data-export-sums="">
                            <tr className="border-t-2 border-border">
                              <td />
                              {sums.map((s, j) => (
                                <td key={j} className="whitespace-nowrap px-2 py-1.5">
                                  {s !== null ? s.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : j === sums.findIndex((x) => x === null) ? `Total of ${fmt(result.rows.length)}` : ""}
                                </td>
                              ))}
                            </tr>
                          </tfoot>
                        )}
                      </table>
                      {matching.length === 0 && <p className="px-3 py-3 text-xs text-slate">No rows match these filters.</p>}
                    </div>
                    {recordPage.pages > 1 && (
                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-3 py-1.5 text-[11px] text-slate" data-export-records-pager="">
                        <span>{fmt(recordPage.first)}–{fmt(recordPage.last)} of {fmt(sorted.length)} matching</span>
                        <span className="inline-flex items-center gap-1">
                          <button type="button" aria-label="Previous records" disabled={recordPage.page <= 1} onClick={() => setRecordsPage(recordPage.page - 1)} className="rounded border border-border p-0.5 hover:border-gold disabled:opacity-30"><ChevronLeft className="h-3.5 w-3.5" /></button>
                          <span className="font-semibold text-navy">Page {recordPage.page} of {recordPage.pages}</span>
                          <button type="button" aria-label="Next records" disabled={recordPage.page >= recordPage.pages} onClick={() => setRecordsPage(recordPage.page + 1)} className="rounded border border-border p-0.5 hover:border-gold disabled:opacity-30" data-export-records-next=""><ChevronRight className="h-3.5 w-3.5" /></button>
                        </span>
                      </div>
                    )}
                    {file.grouped && result.rows.length > 0 && (
                      <div className="border-t border-border" data-export-file-preview="">
                        <p className="bg-ivory/70 px-3 py-1.5 text-[11px] font-semibold text-navy">The file: {groupCount}</p>
                        <div className="max-h-48 overflow-auto">
                          <table className="w-full text-left text-[11px]">
                            <thead className="sticky top-0 bg-card"><tr>{file.headers.map((h) => <th key={h} className="whitespace-nowrap px-2 py-1.5 font-semibold uppercase tracking-wide text-slate">{h}</th>)}</tr></thead>
                            <tbody>
                              {(file.rows.length > 8 && totalRow ? [...file.rows.slice(0, 7), file.rows[file.rows.length - 1]!] : file.rows.slice(0, 8)).map((row, i) => (
                                <tr key={i} className="border-t border-border">{row.map((cell, j) => <td key={j} className="whitespace-nowrap px-2 py-1">{cell === null || cell === undefined ? "" : String(cell)}</td>)}</tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}
                  </>
                )}
              </section>

              {/* Rows in the file */}
              <Row label="Rows in the file" icon={<Rows3 className="h-3.5 w-3.5" />}>
                <div className="flex flex-wrap gap-x-5 gap-y-2" data-export-rows="">
                  <Radio name="rows" checked={!rowsMode} onChange={() => setRowsMode("")} label="Every row" />
                  {dateColumns.length > 0 && (["day", "week", "month"] as const).map((k) => (
                    <Radio key={k} name="rows" checked={rowsMode === k} onChange={() => setRowsMode(k)} label={`Totals by ${k}`} />
                  ))}
                </div>
                {rowsMode && (
                  <p className="mt-1.5 text-[11px] text-slate">
                    {result.headers.includes(groupLabel)
                      ? `One row per ${rowsMode} of "${groupColumn}" with the number of rows and the sum of each amount column${file.undated ? ` (${fmt(file.undated)} rows without a date left out)` : ""}.`
                      : `The template leaves out "${groupColumn}": add it to total by ${rowsMode}.`}
                  </p>
                )}
                <label className="mt-2 flex items-center gap-2 text-xs text-charcoal">
                  <input type="checkbox" checked={totalRow} onChange={(e) => setTotalRow(e.target.checked)} className="h-3.5 w-3.5 accent-navy" data-export-total-row="" />
                  Add a Total row at the end (sums of the amount columns)
                </label>
                <p className="mt-1 text-[11px] text-slate">Amounts go in as numbers (no ₹ or commas) so the spreadsheet adds them up; times are India time (IST).</p>
              </Row>

              {/* Export template */}
              <Row label="Export template" icon={<FileSpreadsheet className="h-3.5 w-3.5" />}>
                <div className="flex flex-wrap items-center gap-2">
                  <select value={templateId} onChange={(e) => setTemplateId(e.target.value)} className={cn(selectCls, "min-w-[14rem] flex-1 sm:flex-none")} aria-label="Export template" data-export-template="">
                    <option value="">All fields ({headers.length})</option>
                    {templates.map((t) => <option key={t.id} value={t.id}>{t.name} ({templateFields(headers, t).length} fields)</option>)}
                  </select>
                  {template && (
                    <button type="button" onClick={() => setEditing(template)} className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1.5 text-xs font-semibold text-navy hover:border-gold" aria-label="Edit export template">
                      <Pencil className="h-3.5 w-3.5" /> Edit
                    </button>
                  )}
                  <button type="button" data-new-template=""
                    onClick={() => setEditing({ id: `t${Date.now().toString(36)}`, name: "", fields: (template ? templateFields(headers, template) : headers.map((h) => ({ source: h, label: h }))) })}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-sky-700 hover:underline">
                    <Plus className="h-3.5 w-3.5 rounded-full bg-sky-600 text-white" /> New Template
                  </button>
                </div>
                {template && <p className="mt-1.5 text-[11px] text-slate">{templateFields(headers, template).map((f) => f.label).join(" · ")}</p>}
              </Row>

              {/* File format */}
              <Row label="Export file format">
                <div className="flex flex-wrap gap-x-5 gap-y-2">
                  <Radio name="format" checked={format === "csv"} onChange={() => setFormat("csv")} label="CSV (Comma Separated Value)" />
                  <Radio name="format" checked={format === "xlsx"} onChange={() => setFormat("xlsx")} label="XLSX (Microsoft Excel)" />
                </div>
                {piiColumns.length > 0 && (
                  <label className="mt-3 flex items-start gap-2 text-xs text-charcoal">
                    <input type="checkbox" checked={includePii} onChange={(e) => setIncludePii(e.target.checked)} className="mt-0.5 h-3.5 w-3.5 accent-navy" data-export-pii="" />
                    <span>Include sensitive personal information while exporting <span className="text-slate">({piiColumns.join(", ")})</span></span>
                  </label>
                )}
              </Row>

              {result.leftOut.length > 0 && <p className="mt-2 text-[11px] text-slate">Left out (personal information): {result.leftOut.join(", ")}</p>}
            </div>

            <div className="flex flex-wrap items-center gap-2 border-t border-border bg-ivory/50 px-5 py-3">
              <button type="button" onClick={doExport} disabled={!result.rows.length || !result.headers.length} data-export-go=""
                className="inline-flex items-center gap-1.5 rounded-md bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
                <Download className="h-4 w-4" /> {`Export ${fmt(result.rows.length)} ${result.rows.length === 1 ? "row" : "rows"}`}
              </button>
              <button type="button" onClick={onClose} className="rounded-md border border-border bg-card px-4 py-2 text-sm font-semibold text-charcoal hover:border-gold">Cancel</button>
              {(filters > 0 || leftCount > 0 || sort) && (
                <button type="button" onClick={() => { setPeriodOn(false); setValues({}); setConditions([]); setSearch(""); setPreset(""); setLeft(new Set()); setSort(null); }}
                  className="ml-auto text-xs font-semibold text-danger hover:underline">Clear filters</button>
              )}
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}


function Row({ label, icon, children }: { label: string; icon?: ReactNode; children: ReactNode }) {
  return (
    <section className="mt-4 grid gap-2 border-b border-border/70 pb-4 last:border-0 sm:grid-cols-[9.5rem_1fr] sm:gap-4">
      <h3 className="flex items-center gap-1.5 pt-1 text-xs font-semibold text-charcoal">{icon}{label}</h3>
      <div className="min-w-0">{children}</div>
    </section>
  );
}

function Radio({ name, checked, onChange, label }: { name: string; checked: boolean; onChange: () => void; label: string }) {
  return (
    <label className="flex cursor-pointer items-center gap-2 text-xs text-charcoal">
      <input type="radio" name={name} checked={checked} onChange={onChange} className="h-3.5 w-3.5 accent-sky-600" />
      {label}
    </label>
  );
}

/** Zoho's "Edit Export Template": name, then each field and its name in the file, in order (drag or arrows). */
function TemplateEditor({ headers, template, isNew, onCancel, onSave, onDelete }: {
  headers: string[]; template: ExportTemplate; isNew: boolean;
  onCancel: () => void; onSave: (t: ExportTemplate) => void | Promise<void>; onDelete: (id: string) => void | Promise<void>;
}) {
  const [name, setName] = useState(template.name);
  const [fields, setFields] = useState<TemplateField[]>(template.fields.length ? template.fields : [{ source: "", label: "" }]);
  const [saving, setSaving] = useState(false);
  const dragFrom = useRef<number | null>(null);
  const [dragOver, setDragOver] = useState<number | null>(null);
  const problem = templateProblem(name, fields);

  const move = useCallback((from: number, to: number) => setFields((list) => {
    if (to < 0 || to >= list.length || from === to) return list;
    const next = [...list];
    const [item] = next.splice(from, 1);
    if (item) next.splice(to, 0, item);
    return next;
  }), []);
  const set = (i: number, patch: Partial<TemplateField>) => setFields((list) => list.map((f, j) => (j === i ? { ...f, ...patch } : f)));
  const used = new Set(fields.map((f) => f.source));

  const save = async () => {
    if (problem) { toast.error(problem); return; }
    setSaving(true);
    try { await onSave({ id: template.id, name: name.trim(), fields: fields.filter((f) => f.source).map((f) => ({ source: f.source, label: f.label.trim() })) }); }
    finally { setSaving(false); }
  };

  return (
    <>
      <div className="flex items-start justify-between gap-3 border-b border-border px-5 py-4">
        <DialogTitle className="text-lg font-semibold text-navy">{isNew ? "New Export Template" : "Edit Export Template"}</DialogTitle>
        <DialogDescription className="sr-only">Choose the fields, their order and their names in the export file.</DialogDescription>
        <button type="button" onClick={onCancel} aria-label="Close" className="rounded p-1 text-danger hover:bg-red-50"><X className="h-4 w-4" /></button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4" data-template-editor="">
        <label className="block text-xs font-semibold text-danger">Template Name*</label>
        <input value={name} onChange={(e) => setName(e.target.value)} autoFocus aria-label="Template Name" placeholder="e.g. GST, Daily sales"
          className={cn(inputCls, "mt-1 h-9 w-full max-w-sm text-sm")} />

        <div className="mt-4 overflow-hidden rounded-md border border-border">
          <div className="grid grid-cols-[1.75rem_1fr_1fr_4.5rem] gap-2 bg-ivory px-2 py-2 text-[10px] font-semibold uppercase tracking-wide text-slate">
            <span />
            <span>Field name in Grain Bazar</span>
            <span>Field name in export file</span>
            <span />
          </div>
          {fields.map((field, i) => (
            <div key={i}
              draggable
              onDragStart={() => { dragFrom.current = i; }}
              onDragOver={(e) => { e.preventDefault(); setDragOver(i); }}
              onDragLeave={() => setDragOver(null)}
              onDrop={(e) => { e.preventDefault(); if (dragFrom.current !== null) move(dragFrom.current, i); dragFrom.current = null; setDragOver(null); }}
              onDragEnd={() => { dragFrom.current = null; setDragOver(null); }}
              className={cn("grid grid-cols-[1.75rem_1fr_1fr_4.5rem] items-center gap-2 border-t border-border px-2 py-1.5", dragOver === i && "bg-sky-50")}
              data-template-row="">
              <GripVertical className="h-4 w-4 cursor-grab text-slate" aria-hidden />
              <select aria-label={`Field ${i + 1}`} value={field.source} className={cn(selectCls, "w-full min-w-0")}
                onChange={(e) => set(i, { source: e.target.value, label: !field.label || field.label === field.source ? e.target.value : field.label })}>
                <option value="">Select a field</option>
                {headers.map((h) => <option key={h} value={h} disabled={h !== field.source && used.has(h)}>{h}</option>)}
              </select>
              <input aria-label={`Column name ${i + 1}`} value={field.label} onChange={(e) => set(i, { label: e.target.value })} className={cn(inputCls, "w-full min-w-0")} />
              <span className="flex items-center justify-end gap-0.5">
                <button type="button" aria-label="Move up" disabled={i === 0} onClick={() => move(i, i - 1)} className="rounded p-1 text-slate hover:text-navy disabled:opacity-30"><ArrowUp className="h-3.5 w-3.5" /></button>
                <button type="button" aria-label="Move down" disabled={i === fields.length - 1} onClick={() => move(i, i + 1)} className="rounded p-1 text-slate hover:text-navy disabled:opacity-30"><ArrowDown className="h-3.5 w-3.5" /></button>
                <button type="button" aria-label="Remove field" onClick={() => setFields((list) => list.filter((_, j) => j !== i))} className="rounded p-1 text-danger hover:bg-red-50"><X className="h-3.5 w-3.5" /></button>
              </span>
            </div>
          ))}
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-4">
          <button type="button" onClick={() => setFields((list) => [...list, { source: "", label: "" }])} className="inline-flex items-center gap-1 text-xs font-semibold text-sky-700 hover:underline" data-add-field="">
            <Plus className="h-3.5 w-3.5 rounded-full bg-sky-600 text-white" /> Add a New Field
          </button>
          {headers.some((h) => !used.has(h)) && (
            <button type="button" onClick={() => setFields((list) => [...list.filter((f) => f.source), ...headers.filter((h) => !used.has(h)).map((h) => ({ source: h, label: h }))])}
              className="text-xs font-semibold text-sky-700 hover:underline">Add all remaining fields</button>
          )}
        </div>
        {problem && name.trim() && <p className="mt-2 text-xs text-danger">{problem}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-2 border-t border-border bg-ivory/50 px-5 py-3">
        <button type="button" onClick={() => void save()} disabled={saving} data-template-save=""
          className="rounded-md bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
          Save and Select
        </button>
        <button type="button" onClick={onCancel} className="rounded-md border border-border bg-card px-4 py-2 text-sm font-semibold text-charcoal hover:border-gold">Cancel</button>
        {!isNew && (
          <button type="button" onClick={() => { if (window.confirm(`Delete the template "${template.name}"?`)) void onDelete(template.id); }}
            className="ml-auto inline-flex items-center gap-1 text-xs font-semibold text-danger hover:underline">
            <Trash2 className="h-3.5 w-3.5" /> Delete
          </button>
        )}
      </div>
    </>
  );
}
