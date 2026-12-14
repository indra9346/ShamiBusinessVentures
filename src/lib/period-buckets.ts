/*
 * Day, week and month periods for reports and exports (client, 14 Dec 2026: "all the exports of the data need filters
 * accurately day, week, monthly"). All dates are Indian calendar days written YYYY-MM-DD; a week runs Monday to
 * Sunday, a quarter and the financial year follow the Indian financial year (1 April to 31 March). Pure, so the node
 * tests load it.
 */

export type PickMode = "day" | "week" | "month" | "quarter" | "fy" | "custom";
export type GroupBy = "day" | "week" | "month";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pad = (n: number) => String(n).padStart(2, "0");
const DAY_MS = 86_400_000;
const ms = (day: string) => Date.parse(`${day}T00:00:00Z`);
const iso = (at: number) => new Date(at).toISOString().slice(0, 10);

export const isDay = (text: string) => /^\d{4}-\d{2}-\d{2}$/.test(text) && iso(ms(text)) === text;
export const addDays = (day: string, days: number) => iso(ms(day) + days * DAY_MS);
/** Whole days from one day to another (negative when `to` is earlier). */
export const daysBetween = (from: string, to: string) => Math.round((ms(to) - ms(from)) / DAY_MS);
/** Monday of the day's week. */
export const weekStart = (day: string) => addDays(day, -((new Date(ms(day)).getUTCDay() + 6) % 7));
export const monthStart = (day: string) => `${day.slice(0, 7)}-01`;
export const monthEnd = (day: string) => {
  const y = Number(day.slice(0, 4)), m = Number(day.slice(5, 7));
  return iso(Date.UTC(y, m, 0));
};
/** The financial year a day falls in, by its starting year (14 Dec 2026 -> 2026, 14 Feb 2027 -> 2026). */
export const fyOf = (day: string) => (Number(day.slice(5, 7)) >= 4 ? Number(day.slice(0, 4)) : Number(day.slice(0, 4)) - 1);
export const fyText = (start: number) => `${start}-${String((start + 1) % 100).padStart(2, "0")}`;

/** "14 Dec 2026" (year left out when `short`). */
export function dayLabel(day: string, short = false) {
  if (!isDay(day)) return day;
  const d = Number(day.slice(8, 10)), m = Number(day.slice(5, 7)), y = day.slice(0, 4);
  return short ? `${d} ${MONTHS[m - 1]}` : `${d} ${MONTHS[m - 1]} ${y}`;
}
/** "8–14 Dec 2026", "29 Dec 2026 – 4 Jan 2027". */
export function spanLabel(from: string, to: string) {
  if (from === to) return dayLabel(from);
  if (from.slice(0, 7) === to.slice(0, 7)) return `${Number(from.slice(8, 10))}–${dayLabel(to)}`;
  if (from.slice(0, 4) === to.slice(0, 4)) return `${dayLabel(from, true)} – ${dayLabel(to)}`;
  return `${dayLabel(from)} – ${dayLabel(to)}`;
}
export const monthLabel = (day: string) => `${MONTHS[Number(day.slice(5, 7)) - 1]} ${day.slice(0, 4)}`;

/** The first day of the financial-year quarter a day is in (Apr, Jul, Oct, Jan). */
export function quarterStart(day: string) {
  const y = Number(day.slice(0, 4)), m = Number(day.slice(5, 7));
  const qm = m >= 4 ? Math.floor((m - 4) / 3) * 3 + 4 : 1;
  return `${y}-${pad(qm)}-01`;
}

/** The days a picked period covers, around a day in it. */
export function pickRange(mode: PickMode, anchor: string, custom?: { from: string; to: string }): { from: string; to: string; label: string } {
  switch (mode) {
    case "day": return { from: anchor, to: anchor, label: dayLabel(anchor) };
    case "week": { const from = weekStart(anchor); const to = addDays(from, 6); return { from, to, label: `Week ${spanLabel(from, to)}` }; }
    case "month": return { from: monthStart(anchor), to: monthEnd(anchor), label: monthLabel(anchor) };
    case "quarter": {
      const from = quarterStart(anchor);
      const to = monthEnd(addDays(monthEnd(addDays(monthEnd(from), 1)), 1));
      const q = Math.floor(((Number(from.slice(5, 7)) + 8) % 12) / 3) + 1;
      return { from, to, label: `Q${q} FY ${fyText(fyOf(from))} (${MONTHS[Number(from.slice(5, 7)) - 1]}–${monthLabel(to)})` };
    }
    case "fy": { const y = fyOf(anchor); return { from: `${y}-04-01`, to: `${y + 1}-03-31`, label: `FY ${fyText(y)}` }; }
    case "custom": {
      const from = custom?.from ?? anchor, to = custom?.to ?? anchor;
      return { from, to, label: isDay(from) && isDay(to) ? spanLabel(from, to) : "Choose the dates" };
    }
  }
}

/** The same kind of period one step earlier (-1) or later (+1). */
export function stepAnchor(mode: PickMode, anchor: string, step: number) {
  switch (mode) {
    case "day": return addDays(anchor, step);
    case "week": return addDays(weekStart(anchor), 7 * step);
    case "month": case "quarter": {
      const months = mode === "month" ? step : 3 * step;
      const y = Number(anchor.slice(0, 4)), m = Number(anchor.slice(5, 7)) - 1 + months;
      return iso(Date.UTC(y, m, 1));
    }
    case "fy": return `${fyOf(anchor) + step}-04-01`;
    case "custom": return anchor;
  }
}

export type Bucket = { key: string; label: string; from: string; to: string };

/** The day, week (Monday–Sunday) or month a day belongs to. */
export function bucketOf(day: string, by: GroupBy): Bucket {
  if (by === "day") return { key: day, label: dayLabel(day), from: day, to: day };
  if (by === "week") { const from = weekStart(day); const to = addDays(from, 6); return { key: from, label: spanLabel(from, to), from, to }; }
  return { key: day.slice(0, 7), label: monthLabel(day), from: monthStart(day), to: monthEnd(day) };
}

export type GroupRow<K extends string> = Bucket & { count: number; sums: Record<K, number> };

/**
 * Totals per day, week or month, in date order. Every period from the first to the last item is listed when
 * `fill` is given (so a day with no sale shows 0, not nothing).
 */
export function groupTotals<T, K extends string>(items: T[], dayOf: (item: T) => string, by: GroupBy, keys: readonly K[],
  valuesOf: (item: T) => Partial<Record<K, number | null | undefined>>, fill?: { from: string; to: string }): GroupRow<K>[] {
  const groups = new Map<string, GroupRow<K>>();
  const zero = () => Object.fromEntries(keys.map((k) => [k, 0])) as Record<K, number>;
  if (fill && isDay(fill.from) && isDay(fill.to) && fill.from <= fill.to && daysBetween(fill.from, fill.to) <= 3700) {
    for (let day = fill.from; day <= fill.to; day = by === "day" ? addDays(day, 1) : by === "week" ? addDays(weekStart(day), 7) : addDays(monthEnd(day), 1)) {
      const b = bucketOf(day, by);
      if (!groups.has(b.key)) groups.set(b.key, { ...b, count: 0, sums: zero() });
    }
  }
  for (const item of items) {
    const day = dayOf(item);
    if (!isDay(day)) continue;
    const b = bucketOf(day, by);
    const row = groups.get(b.key) ?? { ...b, count: 0, sums: zero() };
    row.count += 1;
    const values = valuesOf(item);
    for (const k of keys) {
      const v = values[k];
      if (typeof v === "number" && Number.isFinite(v)) row.sums[k] = Math.round((row.sums[k] + v) * 100) / 100;
    }
    groups.set(b.key, row);
  }
  return [...groups.values()].sort((a, b) => a.from.localeCompare(b.from));
}

/** A Zoho or ISO time on India's clock: "2026-11-11T22:52:51+0530" -> "2026-11-11 22:52" ("" when it cannot be read). */
export function istStamp(text: string | null | undefined) {
  if (!text) return "";
  const at = Date.parse(String(text).trim().replace(/([+-]\d{2})(\d{2})$/, "$1:$2"));
  if (!Number.isFinite(at)) return "";
  return new Date(at + 5.5 * 3600_000).toISOString().slice(0, 16).replace("T", " ");
}
/** "2026-11-11" -> "11/11/2026"; "2026-11-11 22:52" -> "11/11/2026 22:52" (as the office writes dates). */
export function dmyText(text: string | null | undefined) {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?: (\d{2}:\d{2}))?$/.exec(String(text ?? ""));
  return m ? `${m[3]}/${m[2]}/${m[1]}${m[4] ? ` ${m[4]}` : ""}` : String(text ?? "");
}

/** Quick picks shown above every report's period (client, 14 Dec 2026: "fully fledged custom selections"). */
export const PERIOD_PRESETS = [
  { key: "today", label: "Today" },
  { key: "yesterday", label: "Yesterday" },
  { key: "this_week", label: "This week" },
  { key: "last_week", label: "Last week" },
  { key: "last_7", label: "Last 7 days" },
  { key: "this_month", label: "This month" },
  { key: "last_month", label: "Last month" },
  { key: "last_30", label: "Last 30 days" },
  { key: "this_quarter", label: "This quarter" },
  { key: "last_quarter", label: "Last quarter" },
  { key: "this_fy", label: "This financial year" },
  { key: "last_fy", label: "Last financial year" },
] as const;
export type PresetKey = (typeof PERIOD_PRESETS)[number]["key"];

/** What a quick pick sets: a kind of period and a day in it, or (for "last N days") two dates. */
export function presetPick(key: PresetKey, today: string): { mode: PickMode; anchor: string; custom?: { from: string; to: string } } {
  switch (key) {
    case "today": return { mode: "day", anchor: today };
    case "yesterday": return { mode: "day", anchor: addDays(today, -1) };
    case "this_week": return { mode: "week", anchor: today };
    case "last_week": return { mode: "week", anchor: addDays(today, -7) };
    case "last_7": return { mode: "custom", anchor: today, custom: { from: addDays(today, -6), to: today } };
    case "this_month": return { mode: "month", anchor: today };
    case "last_month": return { mode: "month", anchor: stepAnchor("month", today, -1) };
    case "last_30": return { mode: "custom", anchor: today, custom: { from: addDays(today, -29), to: today } };
    case "this_quarter": return { mode: "quarter", anchor: today };
    case "last_quarter": return { mode: "quarter", anchor: stepAnchor("quarter", today, -1) };
    case "this_fy": return { mode: "fy", anchor: today };
    case "last_fy": return { mode: "fy", anchor: stepAnchor("fy", today, -1) };
  }
}

/** The quick pick whose dates are exactly these (so its button shows as chosen), or "". */
export function presetOf(range: { from: string; to: string }, today: string): PresetKey | "" {
  for (const p of PERIOD_PRESETS) {
    const pick = presetPick(p.key, today);
    const r = pickRange(pick.mode, pick.anchor, pick.custom);
    if (r.from === range.from && r.to === range.to) return p.key;
  }
  return "";
}
