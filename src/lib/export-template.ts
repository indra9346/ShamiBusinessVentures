/*
 * Admin exports the Zoho Books way (client, 14 Dec 2026: "need like that filters in the admin UI's during exporting …
 * so he can target customized way which data need to be"). Before a table is downloaded the admin picks:
 *   - Data from: all rows, or a specific period of one date column;
 *   - Filter by: the values of a short column (status, godown, payment…), and conditions on any column;
 *   - an export template: which fields, in which order, under which column names (Zoho's "Edit Export Template");
 *   - the file format (CSV or XLSX) and whether personal details (phone, email, GSTIN, address…) go in.
 * Kept free of app imports so the node tests can load it.
 *
 * And for every file (client, 14 Dec 2026: "all the exports of the data need filters accurately day, week, monthly …
 * the best way after downloading the csv … with the date and times needed accurately on all exports"):
 *   - a day, a week (Monday–Sunday) or a month picked with ◀ ▶, and more ready periods;
 *   - rows in the file: every row, or totals by day / week / month; an optional Total row;
 *   - amounts written as numbers (₹1,23,456.00 -> 123456), so the spreadsheet adds them up;
 *   - times written on India's clock (2026-11-16T11:20:58Z -> 2026-11-16 16:50), never in UTC.
 */
import { bucketOf, pickRange, stepAnchor, type GroupBy, type PickMode } from "./period-buckets.ts";

export type Cell = string | number | null | undefined;

/** One column of a template: the table's own column ("Field name in Grain Bazar") and its name in the file. */
export type TemplateField = { source: string; label: string };
export type ExportTemplate = { id: string; name: string; fields: TemplateField[]; updatedAt?: string };
/** Saved templates, per kind of export (orders, customers…). */
export type TemplateStore = Record<string, ExportTemplate[]>;

export type ColumnKind = "date" | "number" | "text";
export type FilterOp =
  | "contains" | "not_contains" | "is" | "is_not" | "starts_with" | "empty" | "not_empty"
  | "eq" | "gt" | "gte" | "lt" | "lte" | "between"
  | "on" | "before" | "after";
export type Condition = { column: string; op: FilterOp; value: string; value2?: string };
export type Period = { column: string; from: string; to: string };
export type ExportChoices = {
  /** null = all rows (Zoho: "All"); else rows whose date column falls in from..to (either end may be open). */
  period: Period | null;
  /** Column -> the values kept (an empty list keeps nothing; a missing column keeps everything). */
  values: Record<string, string[]>;
  conditions: Condition[];
  /** Rows containing this text in any cell. */
  search: string;
  /** null = every column as the page made it. */
  fields: TemplateField[] | null;
  /** Zoho: "Include Sensitive Personally Identifiable Information (PII) while exporting". */
  includePii: boolean;
};

export const ALL_ROWS: ExportChoices = { period: null, values: {}, conditions: [], search: "", fields: null, includePii: true };

// ---------------------------------------------------------------- reading cells

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
const monthOf = (name: string): number | undefined => MONTHS[name.toLowerCase()] ?? MONTHS[name.slice(0, 3).toLowerCase()];
const pad = (n: number) => String(n).padStart(2, "0");
const validDay = (y: number, m: number, d: number) => {
  if (!(y >= 1900 && y <= 2200 && m >= 1 && m <= 12 && d >= 1 && d <= 31)) return null;
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCMonth() === m - 1 ? `${y}-${pad(m)}-${pad(d)}` : null;
};

/**
 * The day a cell names (YYYY-MM-DD), or null. Reads 2026-12-14, 2026-12-14T10:30:00Z (the day in India),
 * 14/12/2026, 14-12-2026, 14.12.2026 (day first, as India writes it), 14 Dec 2026, Dec 14, 2026 and 14-Dec-2026.
 */
export function parseDay(cell: Cell): string | null {
  if (cell === null || cell === undefined) return null;
  const text = String(cell).trim();
  if (!text || text.length > 40) return null;
  let m = /^(\d{4})-(\d{2})-(\d{2})(?:$|[T ](\d{2}):(\d{2}))/.exec(text);
  if (m) {
    if (m[4] !== undefined && /(Z|[+-]\d{2}:?\d{2})$/.test(text)) {
      const at = new Date(text);
      if (!Number.isNaN(at.getTime())) return new Date(at.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10);
    }
    return validDay(Number(m[1]), Number(m[2]), Number(m[3]));
  }
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})(?:[ ,].*)?$/.exec(text);
  if (m) return validDay(Number(m[3]), Number(m[2]), Number(m[1]));
  m = /^(\d{1,2})[ -]([A-Za-z]{3,9})[ ,-]*(\d{4})(?:[ ,].*)?$/.exec(text);
  if (m && monthOf(m[2] ?? "")) return validDay(Number(m[3]), monthOf(m[2] ?? "")!, Number(m[1]));
  m = /^([A-Za-z]{3,9}) (\d{1,2}),? (\d{4})(?:[ ,].*)?$/.exec(text);
  if (m && monthOf(m[1] ?? "")) return validDay(Number(m[3]), monthOf(m[1] ?? "")!, Number(m[2]));
  return null;
}

/** A number in a cell: 1234, -12.5, ₹1,23,456.78, 18%, "12 bags" is not one. */
export function parseNumber(cell: Cell): number | null {
  if (typeof cell === "number") return Number.isFinite(cell) ? cell : null;
  if (cell === null || cell === undefined) return null;
  const text = String(cell).trim().replace(/^₹\s?|^Rs\.?\s?|^INR\s?/i, "").replace(/%$/, "").replace(/,/g, "");
  if (!/^-?\d+(\.\d+)?$/.test(text)) return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}

const filled = (cell: Cell) => cell !== null && cell !== undefined && String(cell).trim() !== "";
const lower = (cell: Cell) => (cell === null || cell === undefined ? "" : String(cell)).trim().toLowerCase();

/** What a column holds, from its filled cells: dates, numbers (but not phone-like ids), or text. */
export function columnKind(rows: Cell[][], index: number, header = ""): ColumnKind {
  const cells = rows.map((row) => row[index]).filter(filled).slice(0, 400);
  if (!cells.length) return "text";
  if (cells.filter((cell) => parseDay(cell) !== null).length >= cells.length * 0.8) return "date";
  // Phone numbers, PINs, GSTINs and order numbers are words, however many digits they have.
  if (/phone|mobile|pin\b|pincode|gstin|utr|order\s*(no|#|number)|invoice\s*(no|#|number)|id\b|code|sku|account/i.test(header)) return "text";
  if (cells.filter((cell) => parseNumber(cell) !== null).length >= cells.length * 0.8) return "number";
  return "text";
}

/** Columns with a few distinct values (status, godown, payment…): offered as tick boxes, like Zoho's "Filter by". */
export function choiceColumns(headers: string[], rows: Cell[][], max = 12): { column: string; values: { value: string; count: number }[] }[] {
  const result: { column: string; values: { value: string; count: number }[] }[] = [];
  headers.forEach((header, index) => {
    const kind = columnKind(rows, index, header);
    if (kind !== "text" || isPiiColumn(header)) return;
    const counts = new Map<string, number>();
    for (const row of rows) {
      const value = row[index] === null || row[index] === undefined ? "" : String(row[index]).trim();
      counts.set(value, (counts.get(value) ?? 0) + 1);
      if (counts.size > max) return;
    }
    // A column where every row differs (names) or all are the same says nothing; long texts (payment lines) make poor tick boxes.
    if (counts.size < 2 || counts.size > max || counts.size === rows.length) return;
    if ([...counts.keys()].some((value) => value.length > 40)) return;
    result.push({ column: header, values: [...counts].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count || a.value.localeCompare(b.value)) });
  });
  return result;
}

/** Personal details (Zoho's PII): left out unless the admin ticks "Include sensitive personal information". */
export function isPiiColumn(header: string) {
  return /phone|mobile|whats\s?app|e-?mail|gstin|\bgst\s*(no|number)|\bpan\b|aadhaar|address|street|landmark|\bupi\b|utr|bank\s*account|account\s*(no|number)|ifsc/i.test(header);
}

// ---------------------------------------------------------------- conditions

export const OPS: Record<ColumnKind, { op: FilterOp; label: string; values: 0 | 1 | 2 }[]> = {
  text: [
    { op: "contains", label: "contains", values: 1 },
    { op: "not_contains", label: "does not contain", values: 1 },
    { op: "is", label: "is", values: 1 },
    { op: "is_not", label: "is not", values: 1 },
    { op: "starts_with", label: "starts with", values: 1 },
    { op: "empty", label: "is empty", values: 0 },
    { op: "not_empty", label: "is not empty", values: 0 },
  ],
  number: [
    { op: "eq", label: "=", values: 1 },
    { op: "gt", label: ">", values: 1 },
    { op: "gte", label: "≥", values: 1 },
    { op: "lt", label: "<", values: 1 },
    { op: "lte", label: "≤", values: 1 },
    { op: "between", label: "between", values: 2 },
    { op: "empty", label: "is empty", values: 0 },
    { op: "not_empty", label: "is not empty", values: 0 },
  ],
  date: [
    { op: "on", label: "on", values: 1 },
    { op: "before", label: "before", values: 1 },
    { op: "after", label: "after", values: 1 },
    { op: "between", label: "between", values: 2 },
    { op: "empty", label: "is empty", values: 0 },
    { op: "not_empty", label: "is not empty", values: 0 },
  ],
};

/** Whether a cell passes one condition. A condition still being typed (no value yet) passes everything. */
export function cellMatches(cell: Cell, kind: ColumnKind, condition: Condition): boolean {
  const { op } = condition;
  if (op === "empty") return !filled(cell);
  if (op === "not_empty") return filled(cell);
  const want = condition.value.trim();
  const want2 = (condition.value2 ?? "").trim();
  if (!want && !(op === "between" && want2)) return true;
  if (kind === "number") {
    const value = parseNumber(cell);
    const a = parseNumber(want);
    const b = parseNumber(want2);
    if (value === null) return false;
    if (op === "eq") return a === null || Math.abs(value - a) < 1e-9;
    if (op === "gt") return a === null || value > a;
    if (op === "gte") return a === null || value >= a;
    if (op === "lt") return a === null || value < a;
    if (op === "lte") return a === null || value <= a;
    if (op === "between") return (a === null || value >= Math.min(a, b ?? a)) && (b === null || value <= Math.max(a ?? b, b));
  }
  if (kind === "date") {
    const day = parseDay(cell);
    const a = parseDay(want);
    const b = parseDay(want2);
    if (!day) return false;
    if (op === "on") return a === null || day === a;
    if (op === "before") return a === null || day < a;
    if (op === "after") return a === null || day > a;
    if (op === "between") return (a === null || day >= a) && (b === null || day <= b);
  }
  const text = lower(cell);
  const needle = want.toLowerCase();
  if (op === "contains") return text.includes(needle);
  if (op === "not_contains") return !text.includes(needle);
  if (op === "is" || op === "eq" || op === "on") return text === needle;
  if (op === "is_not") return text !== needle;
  if (op === "starts_with") return text.startsWith(needle);
  return true;
}

// ---------------------------------------------------------------- periods

export type PeriodPreset = { id: string; label: string };
export const PERIOD_PRESETS: PeriodPreset[] = [
  { id: "today", label: "Today" },
  { id: "yesterday", label: "Yesterday" },
  { id: "last_7_days", label: "Last 7 days" },
  { id: "this_week", label: "This week" },
  { id: "last_week", label: "Last week" },
  { id: "last_30_days", label: "Last 30 days" },
  { id: "this_month", label: "This month" },
  { id: "last_month", label: "Last month" },
  { id: "this_quarter", label: "This quarter" },
  { id: "last_quarter", label: "Last quarter" },
  { id: "this_fy", label: "This financial year" },
  { id: "last_fy", label: "Last financial year" },
];

const shift = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86400_000).toISOString().slice(0, 10);

/** The days of a preset, counted from today in India (weeks start on Monday, the financial year on 1 April). */
export function presetRange(id: string, todayIst: string): { from: string; to: string } | null {
  const [y = 2026, m = 1] = todayIst.split("-").map(Number);
  const monthStart = (yy: number, mm: number) => `${yy}-${pad(mm)}-01`;
  const monthEnd = (yy: number, mm: number) => shift(mm === 12 ? `${yy + 1}-01-01` : monthStart(yy, mm + 1), -1);
  const fyStart = m >= 4 ? y : y - 1;
  switch (id) {
    case "today": return { from: todayIst, to: todayIst };
    case "yesterday": { const d = shift(todayIst, -1); return { from: d, to: d }; }
    case "last_7_days": return { from: shift(todayIst, -6), to: todayIst };
    case "last_30_days": return { from: shift(todayIst, -29), to: todayIst };
    case "this_week": { const weekday = (new Date(`${todayIst}T00:00:00Z`).getUTCDay() + 6) % 7; return { from: shift(todayIst, -weekday), to: todayIst }; }
    case "last_week": { const weekday = (new Date(`${todayIst}T00:00:00Z`).getUTCDay() + 6) % 7; const monday = shift(todayIst, -weekday - 7); return { from: monday, to: shift(monday, 6) }; }
    case "this_month": return { from: monthStart(y, m), to: todayIst };
    case "last_month": { const yy = m === 1 ? y - 1 : y; const mm = m === 1 ? 12 : m - 1; return { from: monthStart(yy, mm), to: monthEnd(yy, mm) }; }
    case "this_quarter": { const q = Math.floor((m - 1) / 3) * 3 + 1; return { from: monthStart(y, q), to: todayIst }; }
    case "last_quarter": {
      const q = Math.floor((m - 1) / 3) * 3 + 1;
      const yy = q === 1 ? y - 1 : y;
      const qq = q === 1 ? 10 : q - 3;
      return { from: monthStart(yy, qq), to: monthEnd(yy, qq + 2) };
    }
    case "this_fy": return { from: `${fyStart}-04-01`, to: todayIst };
    case "last_fy": return { from: `${fyStart - 1}-04-01`, to: `${fyStart}-03-31` };
    default: return null;
  }
}

// ---------------------------------------------------------------- the export

/** The fields a template exports, in its order, keeping only columns this table has. No template: every column. */
export function templateFields(headers: string[], template: ExportTemplate | null | undefined): TemplateField[] {
  if (!template) return headers.map((source) => ({ source, label: source }));
  return template.fields.filter((field) => headers.includes(field.source));
}

/** What is wrong with a template before it can be saved (Zoho checks the same), or null. */
export function templateProblem(name: string, fields: TemplateField[]): string | null {
  if (!name.trim()) return "Enter a template name";
  const chosen = fields.filter((field) => field.source);
  if (!chosen.length) return "Add at least one field";
  const sources = new Set<string>();
  const labels = new Set<string>();
  for (const field of chosen) {
    if (sources.has(field.source)) return `${field.source} is added twice`;
    sources.add(field.source);
    const label = field.label.trim();
    if (!label) return `Enter the column name for ${field.source}`;
    if (labels.has(label.toLowerCase())) return `Two columns are named ${label}`;
    labels.add(label.toLowerCase());
  }
  return null;
}

/** Rows kept by the period, the value ticks, the conditions and the search. */
export function filterRows(headers: string[], rows: Cell[][], choices: Pick<ExportChoices, "period" | "values" | "conditions" | "search">): Cell[][] {
  const index = new Map(headers.map((header, i) => [header, i]));
  const kinds = new Map<string, ColumnKind>();
  const kindOf = (column: string) => {
    if (!kinds.has(column)) kinds.set(column, columnKind(rows, index.get(column) ?? -1, column));
    return kinds.get(column)!;
  };
  const period = choices.period && index.has(choices.period.column) ? choices.period : null;
  const values = Object.entries(choices.values).filter(([column]) => index.has(column))
    .map(([column, kept]) => [index.get(column)!, new Set(kept)] as const);
  const conditions = choices.conditions.filter((condition) => index.has(condition.column));
  const search = choices.search.trim().toLowerCase();
  return rows.filter((row) => {
    if (period) {
      const day = parseDay(row[index.get(period.column)!]);
      if (period.from && (!day || day < period.from)) return false;
      if (period.to && (!day || day > period.to)) return false;
    }
    for (const [i, kept] of values) {
      const value = row[i] === null || row[i] === undefined ? "" : String(row[i]).trim();
      if (!kept.has(value)) return false;
    }
    for (const condition of conditions) {
      if (!cellMatches(row[index.get(condition.column)!], kindOf(condition.column), condition)) return false;
    }
    if (search && !row.some((cell) => lower(cell).includes(search))) return false;
    return true;
  });
}

/** The file's columns and rows: filtered rows, the template's fields in its order and names, personal details only when asked. */
export function buildExport(headers: string[], rows: Cell[][], choices: ExportChoices): { headers: string[]; rows: Cell[][]; leftOut: string[] } {
  const kept = filterRows(headers, rows, choices);
  const fields = (choices.fields ?? headers.map((source) => ({ source, label: source }))).filter((field) => headers.includes(field.source));
  const leftOut = choices.includePii ? [] : fields.filter((field) => isPiiColumn(field.source)).map((field) => field.label);
  const shown = choices.includePii ? fields : fields.filter((field) => !isPiiColumn(field.source));
  const at = shown.map((field) => headers.indexOf(field.source));
  return { headers: shown.map((field) => field.label.trim() || field.source), rows: kept.map((row) => at.map((i) => row[i])), leftOut };
}

/** The kind of export a file is (its name without dates, numbers and extension): templates are saved per kind. */
export function exportKind(filename: string): string {
  const kind = filename.toLowerCase().replace(/\.(csv|xlsx)$/, "")
    .replace(/\d{4}-\d{2}(-\d{2})?/g, "").replace(/\d+/g, "").replace(/[^a-z]+/g, "-")
    // "Orders_Export" and "…-2026-12-01-to-2026-12-14" name the same kind as "orders" and "…".
    .split("-").filter((word) => word && word !== "to" && word !== "export").join("-");
  return kind || "export";
}

/** A readable title for an export kind: "godown-report-sales" -> "Godown report sales". */
export const kindTitle = (kind: string) => (kind.charAt(0).toUpperCase() + kind.slice(1)).replace(/-/g, " ");

/** Saved templates read defensively (from the database setting or this browser). */
export function readTemplateStore(value: unknown): TemplateStore {
  const store: TemplateStore = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return store;
  for (const [kind, list] of Object.entries(value as Record<string, unknown>)) {
    if (!Array.isArray(list)) continue;
    const templates: ExportTemplate[] = [];
    for (const raw of list) {
      if (!raw || typeof raw !== "object") continue;
      const t = raw as { id?: unknown; name?: unknown; fields?: unknown; updatedAt?: unknown };
      const fields = Array.isArray(t.fields)
        ? t.fields.flatMap((f) => (f && typeof f === "object" && typeof (f as TemplateField).source === "string"
          ? [{ source: String((f as TemplateField).source).slice(0, 200), label: String((f as TemplateField).label ?? (f as TemplateField).source).slice(0, 200) }] : []))
        : [];
      if (typeof t.id !== "string" || typeof t.name !== "string" || !fields.length) continue;
      templates.push({ id: t.id.slice(0, 60), name: t.name.slice(0, 80), fields, ...(typeof t.updatedAt === "string" ? { updatedAt: t.updatedAt } : {}) });
    }
    if (templates.length) store[kind.slice(0, 80)] = templates.slice(0, 50);
  }
  return store;
}

/** The store after saving (adding or replacing by id) or deleting a template of one kind. */
export function saveTemplate(store: TemplateStore, kind: string, template: ExportTemplate): TemplateStore {
  const list = store[kind] ?? [];
  const next = list.some((t) => t.id === template.id) ? list.map((t) => (t.id === template.id ? template : t)) : [...list, template];
  return { ...store, [kind]: next.sort((a, b) => a.name.localeCompare(b.name)) };
}
export function deleteTemplate(store: TemplateStore, kind: string, id: string): TemplateStore {
  const list = (store[kind] ?? []).filter((t) => t.id !== id);
  const next = { ...store, [kind]: list };
  if (!list.length) delete next[kind];
  return next;
}

/** How many choices narrow the rows (for the "Filters (3)" badge). */
export function activeFilterCount(choices: Pick<ExportChoices, "period" | "values" | "conditions" | "search">) {
  return (choices.period && (choices.period.from || choices.period.to) ? 1 : 0)
    + Object.keys(choices.values).length
    + choices.conditions.filter((c) => c.op === "empty" || c.op === "not_empty" || c.value.trim() || (c.value2 ?? "").trim()).length
    + (choices.search.trim() ? 1 : 0);
}

// ---------------------------------------------------------------- one day, week or month with ◀ ▶

export type StepKind = Extract<PickMode, "day" | "week" | "month">;
/** The day, week (Monday–Sunday) or month around `anchor`, and the one before or after (step −1 / +1). */
export function stepPeriod(kind: StepKind, anchor: string, step = 0) {
  const day = step ? stepAnchor(kind, anchor, step) : anchor;
  const range = pickRange(kind, day);
  return { anchor: day, from: range.from, to: range.to, label: range.label };
}

// ---------------------------------------------------------------- the file's cells

/** An ISO time with a zone (UTC "…Z" or "+05:30"/"+0530") on India's clock, "YYYY-MM-DD HH:mm"; null when the cell is not one. */
export function istTimeCell(cell: Cell): string | null {
  if (typeof cell !== "string") return null;
  const text = cell.trim();
  if (!/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/.test(text)) return null;
  const at = Date.parse(text.replace(" ", "T").replace(/([+-]\d{2})(\d{2})$/, "$1:$2"));
  if (!Number.isFinite(at)) return null;
  return new Date(at + 5.5 * 3600_000).toISOString().slice(0, 16).replace("T", " ");
}

/** Columns that are numbers but must not be added up (rates, prices, percentages, running totals, ids). */
export const notSummable = (header: string) =>
  /rate|price|mrp|%|percent|average|\bavg\b|running|on hand|in stock|serial|^s\.?\s?no\b|lorry no|\bno\.?$|number|\byear\b|\bpin\b|phone|mobile/i.test(header);

/**
 * The file's cells written the best way for a spreadsheet: amounts in number columns as plain numbers (₹1,23,456.78
 * -> 123456.78; a cell with % is left as written), and times with a zone on India's clock. Phone numbers, GSTINs,
 * order and invoice numbers stay text (their columns are never number columns).
 */
export function cleanCells(headers: string[], rows: Cell[][]): Cell[][] {
  const kinds = headers.map((header, i) => columnKind(rows, i, header));
  return rows.map((row) => row.map((cell, i) => {
    const time = istTimeCell(cell);
    if (time) return time;
    if (kinds[i] === "number" && typeof cell === "string" && !cell.includes("%")) {
      const value = parseNumber(cell);
      return value === null ? cell : value;
    }
    return cell;
  }));
}

/** The columns whose numbers are added up in totals. */
export function summableColumns(headers: string[], rows: Cell[][]) {
  return headers.map((header, i) => i).filter((i) => columnKind(rows, i, headers[i]) === "number" && !notSummable(headers[i] ?? ""));
}

const add = (a: number, b: Cell) => {
  const value = typeof b === "number" ? b : parseNumber(b);
  return value === null ? a : Math.round((a + value) * 100) / 100;
};

/** The rows with a Total row after them: the sum of each number column that adds up ("Total (12 rows)" in the first other column). */
export function withTotalRow(headers: string[], rows: Cell[][]): Cell[][] {
  if (!rows.length) return rows;
  const sums = new Set(summableColumns(headers, rows));
  const labelAt = headers.findIndex((_, i) => !sums.has(i));
  const total: Cell[] = headers.map((_, i) => (sums.has(i) ? rows.reduce((a, row) => add(a, row[i]), 0) : null));
  if (labelAt >= 0) total[labelAt] = `Total (${rows.length} row${rows.length === 1 ? "" : "s"})`;
  return [...rows, total];
}

/**
 * Totals by day, week or month of one date column: Period, From, To, Rows, then the sum of every number column that
 * adds up. Rows without a date in that column are left out (and counted in `undated`).
 */
export function groupRows(headers: string[], rows: Cell[][], dateColumn: string, by: GroupBy) {
  const at = headers.indexOf(dateColumn);
  const sums = summableColumns(headers, rows);
  const groups = new Map<string, { label: string; from: string; to: string; count: number; values: number[] }>();
  let undated = 0;
  for (const row of rows) {
    const day = at >= 0 ? parseDay(row[at]) : null;
    if (!day) { undated += 1; continue; }
    const b = bucketOf(day, by);
    const g = groups.get(b.key) ?? { label: b.label, from: b.from, to: b.to, count: 0, values: sums.map(() => 0) };
    g.count += 1;
    sums.forEach((i, k) => { g.values[k] = add(g.values[k] ?? 0, row[i]); });
    groups.set(b.key, g);
  }
  const ordered = [...groups.values()].sort((a, b) => a.from.localeCompare(b.from));
  return {
    headers: [by === "day" ? "Day" : by === "week" ? "Week" : "Month", "From", "To", "Rows", ...sums.map((i) => headers[i] ?? "")],
    rows: ordered.map((g): Cell[] => [g.label, g.from, g.to, g.count, ...g.values]),
    undated,
  };
}
