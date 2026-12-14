import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, CalendarRange, Download, Eye, EyeOff, FileSpreadsheet, Filter, GripVertical, Info, Pencil, Plus, Search, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { supabase } from "@/integrations/supabase/client";
import { STATIC_DATA_MODE } from "@/lib/demo-mode";
import { registerExportHost, type ExportRequest } from "@/lib/export-host";
import { saveCSV } from "@/lib/export-utils";
import { downloadXlsx } from "@/lib/xlsx";
import { istToday } from "@/lib/preorder";
import { cn } from "@/lib/utils";
import {
  OPS, PERIOD_PRESETS, activeFilterCount, buildExport, choiceColumns, columnKind, deleteTemplate, exportKind, isPiiColumn, kindTitle,
  presetRange, readTemplateStore, saveTemplate, templateFields, templateProblem,
  type ColumnKind, type Condition, type ExportChoices, type ExportTemplate, type TemplateField, type TemplateStore,
} from "@/lib/export-template";

/*
 * The admin export dialog (client, 14 Dec 2026, from Zoho Books' "Export" and "Edit Export Template"): every admin
 * table download comes here first. Templates are kept in the database setting "export_templates", so every admin sees
 * the same ones on any device; the last choices per export are remembered on this device.
 */
const SETTING_KEY = "export_templates";
const LOCAL_TEMPLATES = "gb-export-templates";
const LOCAL_LAST = "gb-export-last";

type Format = "csv" | "xlsx";
type Last = { template: string; format: Format; includePii: boolean };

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

/** Mounted once in the admin layout: opens whenever an admin page downloads a table. */
export function ExportDialogHost() {
  const [request, setRequest] = useState<ExportRequest | null>(null);
  useEffect(() => registerExportHost((next) => setRequest(next)), []);
  if (!request) return null;
  return <ExportDialog key={`${request.filename}-${request.rows.length}`} request={request} onClose={() => setRequest(null)} />;
}

function ExportDialog({ request, onClose }: { request: ExportRequest; onClose: () => void }) {
  const { filename, headers, rows } = request;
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
  const [values, setValues] = useState<Record<string, string[]>>({});
  const [conditions, setConditions] = useState<Condition[]>([]);
  const [search, setSearch] = useState("");
  const [preview, setPreview] = useState(false);
  const [editing, setEditing] = useState<ExportTemplate | null>(null);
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
  const result = useMemo(() => buildExport(headers, rows, exportChoices),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [headers, rows, periodOn, period, values, conditions, search, template, includePii]);
  const filters = activeFilterCount(exportChoices);

  const choosePreset = (id: string) => {
    const range = presetRange(id, istToday());
    if (!range) return;
    setPreset(id);
    setPeriod((p) => ({ ...p, ...range }));
  };

  const doExport = () => {
    if (!result.headers.length) { toast.error("Choose at least one field to export"); return; }
    if (!result.rows.length) { toast.error("No rows match these filters"); return; }
    const stem = filename.replace(/\.(csv|xlsx)$/i, "");
    if (format === "xlsx") {
      downloadXlsx(`${stem}.xlsx`, [{ name: kindTitle(kind).slice(0, 31), rows: [result.headers, ...result.rows], boldRows: [0],
        widths: result.headers.map((h, i) => Math.min(48, Math.max(10, h.length + 2, ...result.rows.slice(0, 200).map((r) => String(r[i] ?? "").length + 2)))) }]);
      toast.success(`${stem}.xlsx downloaded (${fmt(result.rows.length)} rows)`);
    } else {
      saveCSV(`${stem}.csv`, result.headers, result.rows);
    }
    writeLast(kind, { template: templateId, format, includePii });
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
      <DialogContent className="flex max-h-[92vh] w-[calc(100vw-1rem)] max-w-3xl flex-col gap-0 overflow-hidden p-0 [&>button]:hidden" data-export-dialog="">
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
                <span>You can export this list as CSV or XLSX. Choose which rows go in, then which columns and their names with an export template.</span>
              </div>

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
                      <div className="flex flex-wrap gap-1.5">
                        {PERIOD_PRESETS.map((p) => (
                          <button key={p.id} type="button" onClick={() => choosePreset(p.id)}
                            className={cn("rounded-full border px-2.5 py-1 text-[11px] font-semibold", preset === p.id ? "border-navy bg-navy text-white" : "border-border bg-card text-charcoal hover:border-gold")}>
                            {p.label}
                          </button>
                        ))}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate">
                        <input type="date" aria-label="Start date" value={period.from} onChange={(e) => { setPreset(""); setPeriod((p) => ({ ...p, from: e.target.value })); }} className={inputCls} />
                        <span>to</span>
                        <input type="date" aria-label="End date" value={period.to} onChange={(e) => { setPreset(""); setPeriod((p) => ({ ...p, to: e.target.value })); }} className={inputCls} />
                      </div>
                    </div>
                  )}
                </Row>
              )}

              {/* Filter by */}
              <Row label="Filter by" icon={<Filter className="h-3.5 w-3.5" />}>
                <div className="space-y-3">
                  {choices.map(({ column, values: options }) => {
                    const kept = values[column];
                    const on = (value: string) => !kept || kept.includes(value);
                    const toggle = (value: string) => setValues((current) => {
                      const now = current[column] ?? options.map((o) => o.value);
                      const next = now.includes(value) ? now.filter((v) => v !== value) : [...now, value];
                      const copy = { ...current };
                      if (next.length === options.length) delete copy[column]; else copy[column] = next;
                      return copy;
                    });
                    return (
                      <div key={column} data-export-choice={column}>
                        <div className="mb-1 flex items-center gap-2 text-xs font-semibold text-navy">
                          {column}
                          {kept && <button type="button" className="text-[11px] font-semibold text-gold hover:underline" onClick={() => setValues((c) => { const copy = { ...c }; delete copy[column]; return copy; })}>All</button>}
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {options.map((o) => (
                            <button key={o.value} type="button" aria-pressed={on(o.value)} onClick={() => toggle(o.value)}
                              className={cn("rounded-md border px-2 py-1 text-[11px] font-semibold transition-colors",
                                on(o.value) ? "border-emerald-600 bg-emerald-50 text-emerald-800" : "border-border bg-card text-slate line-through decoration-slate/50")}>
                              {o.value || "(blank)"} <span className="font-normal opacity-70">{fmt(o.count)}</span>
                            </button>
                          ))}
                        </div>
                      </div>
                    );
                  })}

                  <div className="space-y-2">
                    {conditions.map((condition, i) => (
                      <ConditionRow key={i} headers={headers} kinds={kinds} condition={condition}
                        onChange={(next) => setConditions((list) => list.map((c, j) => (j === i ? next : c)))}
                        onRemove={() => setConditions((list) => list.filter((_, j) => j !== i))} />
                    ))}
                    <button type="button" onClick={() => setConditions((list) => [...list, { column: headers[0] ?? "", op: OPS[kinds[0] ?? "text"][0]!.op, value: "" }])}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-sky-700 hover:underline" data-add-condition="">
                      <Plus className="h-3.5 w-3.5 rounded-full bg-sky-600 text-white" /> Add a condition
                    </button>
                  </div>

                  <div className="relative">
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate" />
                    <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Only rows containing…" aria-label="Only rows containing"
                      className={cn(inputCls, "w-full pl-8")} />
                  </div>
                </div>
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

              {/* Preview */}
              <div className="mt-4 rounded-md border border-border">
                <button type="button" onClick={() => setPreview((p) => !p)} className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs font-semibold text-navy">
                  <span data-export-count="">
                    {fmt(result.rows.length)} of {fmt(rows.length)} rows · {result.headers.length} columns
                    {filters > 0 && <span className="ml-2 rounded-full bg-gold/20 px-1.5 py-0.5 text-[10px] text-midnight">Filters ({filters})</span>}
                  </span>
                  <span className="inline-flex items-center gap-1 text-sky-700">{preview ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}{preview ? "Hide preview" : "Preview"}</span>
                </button>
                {preview && (
                  <div className="max-h-56 overflow-auto border-t border-border" data-export-preview="">
                    <table className="w-full text-left text-[11px]">
                      <thead className="sticky top-0 bg-ivory"><tr>{result.headers.map((h) => <th key={h} className="whitespace-nowrap px-2 py-1.5 font-semibold uppercase tracking-wide text-slate">{h}</th>)}</tr></thead>
                      <tbody>
                        {result.rows.slice(0, 8).map((row, i) => (
                          <tr key={i} className="border-t border-border">{row.map((cell, j) => <td key={j} className="max-w-[14rem] truncate whitespace-nowrap px-2 py-1">{cell === null || cell === undefined ? "" : String(cell)}</td>)}</tr>
                        ))}
                      </tbody>
                    </table>
                    {result.rows.length === 0 && <p className="px-3 py-3 text-xs text-slate">No rows match these filters.</p>}
                  </div>
                )}
              </div>
              {result.leftOut.length > 0 && <p className="mt-2 text-[11px] text-slate">Left out (personal information): {result.leftOut.join(", ")}</p>}
            </div>

            <div className="flex flex-wrap items-center gap-2 border-t border-border bg-ivory/50 px-5 py-3">
              <button type="button" onClick={doExport} disabled={!result.rows.length || !result.headers.length} data-export-go=""
                className="inline-flex items-center gap-1.5 rounded-md bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
                <Download className="h-4 w-4" /> Export {fmt(result.rows.length)} rows
              </button>
              <button type="button" onClick={onClose} className="rounded-md border border-border bg-card px-4 py-2 text-sm font-semibold text-charcoal hover:border-gold">Cancel</button>
              {filters > 0 && (
                <button type="button" onClick={() => { setPeriodOn(false); setValues({}); setConditions([]); setSearch(""); setPreset(""); }}
                  className="ml-auto text-xs font-semibold text-danger hover:underline">Clear filters</button>
              )}
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

const inputCls = "h-8 rounded-md border border-border bg-card px-2 text-xs text-navy outline-none focus:border-gold focus:ring-1 focus:ring-gold";
const selectCls = "h-8 rounded-md border border-border bg-card px-2 text-xs text-navy outline-none focus:border-gold focus:ring-1 focus:ring-gold";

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

function ConditionRow({ headers, kinds, condition, onChange, onRemove }: {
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
