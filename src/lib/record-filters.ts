/*
 * Advanced filters on the admin lists themselves (client, 15 Dec 2026, on Orders: "during exporting the filters show
 * custom day ranges, but we need to see the records too by filtering them … need the best controls and advanced").
 * The list gets the export dialog's controls, so what the admin sees is what goes in the file:
 *   - a period: ready ones (today, this week, this month, this financial year…), a day / week / month with ◀ ▶, or
 *     any two dates;
 *   - tick boxes for short columns, several values at once (Paid and Pending; Accepted and Delivered…);
 *   - conditions on any column (Total between ₹10,000 and ₹50,000, Customer contains "traders", Products contains…);
 *   - each active filter shown as a chip that removes it, and "Clear all";
 *   - saved views: the whole set of filters under a name, shared by every admin.
 * And in the export dialog, the records themselves: a sortable table of the matching rows, a tick on each row to leave
 * one out, and the totals of the amount columns.
 * Kept free of app imports so the node tests can load it.
 */
import { OPS, PERIOD_PRESETS, filterRows, parseDay, parseNumber, presetRange, type Cell, type ColumnKind, type Condition } from "./export-template.ts";

/** Tick boxes and conditions (the period and the quick selects are kept apart, as the list shows them apart). */
export type RecordFilter = { values: Record<string, string[]>; conditions: Condition[] };
export const NO_FILTER: RecordFilter = { values: {}, conditions: [] };

/** A condition still being typed does not count (and passes every row). */
export const conditionReady = (c: Condition) =>
  c.op === "empty" || c.op === "not_empty" || Boolean(c.value.trim() || (c.value2 ?? "").trim());

export function activeCount(filter: RecordFilter) {
  return Object.keys(filter.values).length + filter.conditions.filter(conditionReady).length;
}

/** The items whose row passes the ticks and the conditions, in the same order. */
export function keepItems<T>(items: T[], headers: string[], rowOf: (item: T) => Cell[], filter: RecordFilter): T[] {
  if (!activeCount(filter)) return items;
  const rows = items.map(rowOf);
  const kept = new Set(filterRows(headers, rows, { period: null, values: filter.values, conditions: filter.conditions, search: "" }));
  return items.filter((_, i) => kept.has(rows[i]!));
}

// ---------------------------------------------------------------- words for people

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** 2026-12-15 -> "15 Dec 2026" (as written in India). */
export function dayLabel(day: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1] ?? m[2]} ${m[1]}` : day;
}

const amount = (text: string) => {
  const value = parseNumber(text);
  return value === null ? `"${text}"` : value.toLocaleString("en-IN", { maximumFractionDigits: 2 });
};

/** "Total (INR) between 10,000 and 50,000", "Customer contains "traders"", "Date on 15 Dec 2026", "Email is empty". */
export function conditionLabel(condition: Condition, kind: ColumnKind): string {
  const op = OPS[kind].find((o) => o.op === condition.op) ?? OPS.text.find((o) => o.op === condition.op) ?? OPS[kind][0]!;
  const word = (text: string) => {
    const t = text.trim();
    if (!t) return "…";
    if (kind === "date") return parseDay(t) ? dayLabel(parseDay(t)!) : `"${t}"`;
    if (kind === "number") return amount(t);
    return `"${t}"`;
  };
  if (op.values === 0) return `${condition.column} ${op.label}`;
  if (op.values === 2) return `${condition.column} between ${word(condition.value)} and ${word(condition.value2 ?? "")}`;
  return `${condition.column} ${op.label} ${word(condition.value)}`;
}

export type FilterChip = { key: string; label: string };

/** One chip per active filter: "Payment Status: Paid, Pending", "Total (INR) > 10,000". */
export function filterChips(filter: RecordFilter, kinds: Record<string, ColumnKind>): FilterChip[] {
  const chips: FilterChip[] = Object.entries(filter.values).map(([column, kept]) => ({
    key: `v:${column}`,
    label: `${column}: ${kept.length ? kept.map((v) => v || "(blank)").join(", ") : "none"}`,
  }));
  filter.conditions.forEach((condition, i) => {
    if (conditionReady(condition)) chips.push({ key: `c:${i}`, label: conditionLabel(condition, kinds[condition.column] ?? "text") });
  });
  return chips;
}

/** The filter without the chip's part. */
export function removeChip(filter: RecordFilter, key: string): RecordFilter {
  if (key.startsWith("v:")) {
    const values = { ...filter.values };
    delete values[key.slice(2)];
    return { ...filter, values };
  }
  if (key.startsWith("c:")) {
    const at = Number(key.slice(2));
    return { ...filter, conditions: filter.conditions.filter((_, i) => i !== at) };
  }
  return filter;
}

// ---------------------------------------------------------------- the period

/** preset: a ready period (moves with the calendar: "this month" is always this month) or "" for fixed days.
 * from / to: days (YYYY-MM-DD); both "" = all dates; either may be "" for an open end. */
export type ListPeriod = { preset: string; from: string; to: string };
export const ALL_DATES: ListPeriod = { preset: "", from: "", to: "" };

/** The days a period covers today (a ready period is worked out from today in India). */
export function periodDays(period: ListPeriod, todayIst: string): { from: string; to: string } {
  const ready = period.preset ? presetRange(period.preset, todayIst) : null;
  return ready ?? { from: period.from, to: period.to };
}

/** "This month (1 Dec – 15 Dec 2026)", "15 Dec 2026", "1 Dec 2026 – 10 Jan 2027", "From 1 Dec 2026", "All dates". */
export function periodLabel(period: ListPeriod, todayIst: string): string {
  const { from, to } = periodDays(period, todayIst);
  const name = period.preset ? PERIOD_PRESETS.find((p) => p.id === period.preset)?.label : undefined;
  let days = "All dates";
  if (from && to) {
    if (from === to) days = dayLabel(from);
    else if (from.slice(0, 4) === to.slice(0, 4)) days = `${dayLabel(from).replace(/ \d{4}$/, "")} – ${dayLabel(to)}`;
    else days = `${dayLabel(from)} – ${dayLabel(to)}`;
  } else if (from) days = `From ${dayLabel(from)}`;
  else if (to) days = `Up to ${dayLabel(to)}`;
  return name ? `${name} (${days})` : days;
}

const OPEN_FROM = "1970-01-01";
const OPEN_TO = "2999-12-31";

/** The list's link holds the period as two times on India's clock (?from=…&to=…, both needed): an open end goes far away. */
export function istBounds(from: string, to: string): { from: string; to: string } {
  return { from: `${from || OPEN_FROM}T00:00:00.000+05:30`, to: `${to || OPEN_TO}T23:59:59.999+05:30` };
}

/** Back from the link's two times to days in India ("" for a far-away end). */
export function boundsDays(fromIso: string, toIso: string): { from: string; to: string } {
  const day = (iso: string) => {
    const at = Date.parse(iso);
    return Number.isFinite(at) ? new Date(at + 5.5 * 3600_000).toISOString().slice(0, 10) : "";
  };
  const from = day(fromIso);
  const to = day(toIso);
  return { from: from && from > "1971-01-01" ? from : "", to: to && to < "2998-12-31" ? to : "" };
}

/** The period the list shows: the ready one picked, while its days are still the link's days; else the link's days. */
export function shownPeriod(preset: string, days: { from: string; to: string } | null, todayIst: string): ListPeriod {
  if (!days || (!days.from && !days.to)) return ALL_DATES;
  const ready = preset ? presetRange(preset, todayIst) : null;
  if (ready && ready.from === days.from && ready.to === days.to) return { preset, ...days };
  return { preset: "", ...days };
}

// ---------------------------------------------------------------- saved views

/** A list's whole set of filters under a name. quick: the list's own selects (status, method, stock, search). */
export type SavedView = { id: string; name: string; period: ListPeriod; filter: RecordFilter; quick: Record<string, string>; updatedAt?: string };
/** Saved views per list (orders…). */
export type ViewStore = Record<string, SavedView[]>;

const isText = (value: unknown): value is string => typeof value === "string";
const OP_NAMES = new Set(Object.values(OPS).flat().map((o) => o.op));

function readFilter(value: unknown): RecordFilter {
  const raw = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const values: Record<string, string[]> = {};
  if (raw["values"] && typeof raw["values"] === "object") {
    for (const [column, kept] of Object.entries(raw["values"] as Record<string, unknown>)) {
      if (Array.isArray(kept)) values[column] = kept.filter(isText);
    }
  }
  const conditions = (Array.isArray(raw["conditions"]) ? raw["conditions"] : []).flatMap((c): Condition[] => {
    const r = (c && typeof c === "object" ? c : {}) as Record<string, unknown>;
    if (!isText(r["column"]) || !isText(r["op"]) || !OP_NAMES.has(r["op"] as Condition["op"])) return [];
    return [{ column: r["column"], op: r["op"] as Condition["op"], value: isText(r["value"]) ? r["value"] : "", ...(isText(r["value2"]) ? { value2: r["value2"] } : {}) }];
  });
  return { values, conditions };
}

/** Saved views from the setting, keeping only well-formed ones. */
export function readViewStore(value: unknown): ViewStore {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const store: ViewStore = {};
  for (const [kind, list] of Object.entries(value as Record<string, unknown>)) {
    if (!Array.isArray(list)) continue;
    const views = list.flatMap((v): SavedView[] => {
      const r = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
      if (!isText(r["id"]) || !r["id"] || !isText(r["name"]) || !r["name"].trim()) return [];
      const p = (r["period"] && typeof r["period"] === "object" ? r["period"] : {}) as Record<string, unknown>;
      const quick: Record<string, string> = {};
      if (r["quick"] && typeof r["quick"] === "object") {
        for (const [k, q] of Object.entries(r["quick"] as Record<string, unknown>)) if (isText(q)) quick[k] = q;
      }
      return [{
        id: r["id"], name: r["name"].trim(),
        period: { preset: isText(p["preset"]) ? p["preset"] : "", from: isText(p["from"]) ? p["from"] : "", to: isText(p["to"]) ? p["to"] : "" },
        filter: readFilter(r["filter"]), quick,
        ...(isText(r["updatedAt"]) ? { updatedAt: r["updatedAt"] } : {}),
      }];
    });
    if (views.length) store[kind] = views;
  }
  return store;
}

/** What is wrong with a view's name, or null. A name already used by another view is refused (pick it to change it). */
export function viewProblem(name: string, views: SavedView[], id: string): string | null {
  const n = name.trim();
  if (!n) return "Enter a name for this view";
  if (n.length > 60) return "Keep the name under 60 letters";
  if (views.some((v) => v.id !== id && v.name.toLowerCase() === n.toLowerCase())) return `A view named "${n}" is already saved`;
  return null;
}

/** The store with the view added, or put in place of the one with its id; views sorted by name. */
export function saveView(store: ViewStore, kind: string, view: SavedView): ViewStore {
  const others = (store[kind] ?? []).filter((v) => v.id !== view.id);
  return { ...store, [kind]: [...others, view].sort((a, b) => a.name.localeCompare(b.name)) };
}

export function deleteView(store: ViewStore, kind: string, id: string): ViewStore {
  const next = { ...store, [kind]: (store[kind] ?? []).filter((v) => v.id !== id) };
  if (!next[kind]!.length) delete next[kind];
  return next;
}

// ---------------------------------------------------------------- the records in the export dialog

export type SortDir = "asc" | "desc";

/** The rows sorted by one column: amounts as numbers, dates (and their times) in time order, words A–Z; blanks last. */
export function sortRows(rows: Cell[][], index: number, kind: ColumnKind, dir: SortDir): Cell[][] {
  const key = (cell: Cell): number | string | null => {
    if (cell === null || cell === undefined || String(cell).trim() === "") return null;
    if (kind === "number") return typeof cell === "number" ? cell : parseNumber(cell);
    if (kind === "date") {
      const day = parseDay(cell);
      if (!day) return null;
      const time = /(\d{1,2}):(\d{2})/.exec(String(cell));
      return `${day} ${time ? `${time[1]!.padStart(2, "0")}:${time[2]}` : "00:00"}`;
    }
    return String(cell).trim();
  };
  const sign = dir === "asc" ? 1 : -1;
  return rows
    .map((row, i) => ({ row, i, k: key(row[index]) }))
    .sort((a, b) => {
      if (a.k === null || b.k === null) return a.k === b.k ? a.i - b.i : a.k === null ? 1 : -1;
      const order = typeof a.k === "number" && typeof b.k === "number" ? a.k - b.k : String(a.k).localeCompare(String(b.k), "en-IN", { numeric: true, sensitivity: "base" });
      return order ? order * sign : a.i - b.i;
    })
    .map((x) => x.row);
}

/** The rows of one page of the records table (page counted from 1, kept within the pages there are). */
export function pageOf<T>(rows: T[], page: number, size: number): { rows: T[]; page: number; pages: number; first: number; last: number } {
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const at = Math.min(Math.max(1, page), pages);
  const slice = rows.slice((at - 1) * size, at * size);
  return { rows: slice, page: at, pages, first: rows.length ? (at - 1) * size + 1 : 0, last: (at - 1) * size + slice.length };
}
