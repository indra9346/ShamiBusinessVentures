/*
 * Date filters for the admin dashboards and reports (2 Dec 2026, client: "filter for reports need properly").
 *
 * Every period is an Indian calendar period (IST, UTC+05:30, no daylight saving), whatever time zone the computer or
 * the server is set to, so "Today" on an office PC, a phone or the Hostinger server (UTC) is the same day. Both ends
 * are inclusive: `end` is the last millisecond of the last day. Pure, so the node tests load it.
 */

export const IST_OFFSET_MS = 330 * 60_000;
const DAY_MS = 86_400_000;

export const REPORT_PERIODS = [
  "Today",
  "Yesterday",
  "This Week",
  "Last Week",
  "This Month",
  "Last Month",
  "This Year",
  "Financial Year",
  "Last 7 days",
  "Last 30 days",
  "Custom Range",
] as const;

export type ReportPeriod = (typeof REPORT_PERIODS)[number];

export type ReportRange = {
  period: ReportPeriod;
  /** First millisecond of the first day (UTC instant). */
  start: Date;
  /** Last millisecond of the last day (UTC instant). */
  end: Date;
  /** First and last day as YYYY-MM-DD (Indian dates). */
  fromDay: string;
  toDay: string;
  label: string;
  /** False only for a custom range with a missing or reversed date. */
  valid: boolean;
  /** Whole Indian days in the range (0 when not valid). */
  days: number;
};

type Parts = { y: number; m: number; d: number };

/** The Indian calendar date of an instant. */
export function istParts(at: Date | number): Parts & { weekday: number } {
  const shifted = new Date((typeof at === "number" ? at : at.getTime()) + IST_OFFSET_MS);
  return { y: shifted.getUTCFullYear(), m: shifted.getUTCMonth(), d: shifted.getUTCDate(), weekday: shifted.getUTCDay() };
}

/** Midnight IST at the start of the given Indian date, as a UTC instant (months and days may overflow, like Date.UTC). */
export function istDayStart(y: number, m: number, d: number): number {
  return Date.UTC(y, m, d) - IST_OFFSET_MS;
}

/** YYYY-MM-DD of the Indian date of an instant. */
export function istDayKey(at: Date | number): string {
  const { y, m, d } = istParts(at);
  return `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** Today's Indian date as YYYY-MM-DD (for date inputs: `toISOString()` gives yesterday before 05:30 IST). */
export const istTodayKey = (now: Date | number = Date.now()) => istDayKey(now);

function parseDay(value: string): Parts | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const y = Number(match[1]), m = Number(match[2]) - 1, d = Number(match[3]);
  const check = new Date(Date.UTC(y, m, d));
  return check.getUTCFullYear() === y && check.getUTCMonth() === m && check.getUTCDate() === d ? { y, m, d } : null;
}

const fmtDay = (at: number) =>
  new Date(at + IST_OFFSET_MS).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

function build(period: ReportPeriod, startMs: number, endExclusiveMs: number, name: string): ReportRange {
  const end = new Date(endExclusiveMs - 1);
  const days = Math.round((endExclusiveMs - startMs) / DAY_MS);
  const from = fmtDay(startMs), to = fmtDay(endExclusiveMs - 1);
  return {
    period,
    start: new Date(startMs),
    end,
    fromDay: istDayKey(startMs),
    toDay: istDayKey(end),
    label: from === to ? `${name} (${from})` : `${name} (${from} – ${to})`,
    valid: true,
    days,
  };
}

/**
 * The range a period stands for. `custom` is used for "Custom Range" only (YYYY-MM-DD, Indian dates, both included).
 * "This Week" / "Last Week" run Monday to Sunday; "Financial Year" is the Indian April–March year containing today.
 */
export function reportRange(period: ReportPeriod, now: Date | number = Date.now(), custom?: { from?: string; to?: string }): ReportRange {
  const today = istParts(now);
  const { y, m, d } = today;
  switch (period) {
    case "Today":
      return build(period, istDayStart(y, m, d), istDayStart(y, m, d + 1), "Today");
    case "Yesterday":
      return build(period, istDayStart(y, m, d - 1), istDayStart(y, m, d), "Yesterday");
    case "This Week": {
      const monday = d - ((today.weekday + 6) % 7);
      return build(period, istDayStart(y, m, monday), istDayStart(y, m, monday + 7), "This Week");
    }
    case "Last Week": {
      const monday = d - ((today.weekday + 6) % 7) - 7;
      return build(period, istDayStart(y, m, monday), istDayStart(y, m, monday + 7), "Last Week");
    }
    case "This Month":
      return build(period, istDayStart(y, m, 1), istDayStart(y, m + 1, 1), "This Month");
    case "Last Month":
      return build(period, istDayStart(y, m - 1, 1), istDayStart(y, m, 1), "Last Month");
    case "This Year":
      return build(period, istDayStart(y, 0, 1), istDayStart(y + 1, 0, 1), "This Year");
    case "Financial Year": {
      const fyStart = m >= 3 ? y : y - 1;
      const range = build(period, istDayStart(fyStart, 3, 1), istDayStart(fyStart + 1, 3, 1), "Financial Year");
      return { ...range, label: `Financial Year ${fyStart}-${String((fyStart + 1) % 100).padStart(2, "0")} (${fmtDay(range.start.getTime())} – ${fmtDay(range.end.getTime())})` };
    }
    case "Last 7 days":
      return build(period, istDayStart(y, m, d - 6), istDayStart(y, m, d + 1), "Last 7 days");
    case "Last 30 days":
      return build(period, istDayStart(y, m, d - 29), istDayStart(y, m, d + 1), "Last 30 days");
    case "Custom Range": {
      const from = parseDay(custom?.from ?? "");
      const to = parseDay(custom?.to ?? "");
      if (!from || !to || istDayStart(from.y, from.m, from.d) > istDayStart(to.y, to.m, to.d)) {
        return {
          period, start: new Date(Number.NaN), end: new Date(Number.NaN), fromDay: custom?.from ?? "", toDay: custom?.to ?? "",
          label: !from || !to ? "Custom Range: choose both dates" : "Custom Range: the end date is before the start date",
          valid: false, days: 0,
        };
      }
      return build(period, istDayStart(from.y, from.m, from.d), istDayStart(to.y, to.m, to.d + 1), "Custom Range");
    }
  }
}

/** Is the instant (ISO text, Date or ms) inside the range? Unreadable times and invalid ranges are never inside. */
export function inReportRange(at: string | number | Date | null | undefined, range: Pick<ReportRange, "start" | "end" | "valid">): boolean {
  if (!range.valid || at === null || at === undefined || at === "") return false;
  const ms = typeof at === "number" ? at : typeof at === "string" ? Date.parse(at) : at.getTime();
  return Number.isFinite(ms) && ms >= range.start.getTime() && ms <= range.end.getTime();
}

export type ChartBucketMode = "hour" | "day" | "week" | "month" | "year";

/** How a chart over the range is grouped: hours for one day, days up to a month, then weeks, months, years. */
export function chartModeFor(range: Pick<ReportRange, "days">): ChartBucketMode {
  if (range.days <= 1) return "hour";
  if (range.days <= 31) return "day";
  if (range.days <= 120) return "week";
  if (range.days <= 800) return "month";
  return "year";
}

/** Start (UTC instant, ms) of the IST bucket holding `at`. Weeks start on Monday. */
export function bucketStart(at: number, mode: ChartBucketMode): number {
  const p = istParts(at);
  if (mode === "hour") return at - ((at + IST_OFFSET_MS) % 3_600_000 + 3_600_000) % 3_600_000;
  if (mode === "day") return istDayStart(p.y, p.m, p.d);
  if (mode === "week") return istDayStart(p.y, p.m, p.d - ((p.weekday + 6) % 7));
  if (mode === "month") return istDayStart(p.y, p.m, 1);
  return istDayStart(p.y, 0, 1);
}

function nextBucket(start: number, mode: ChartBucketMode): number {
  const p = istParts(start);
  if (mode === "hour") return start + 3_600_000;
  if (mode === "day") return istDayStart(p.y, p.m, p.d + 1);
  if (mode === "week") return istDayStart(p.y, p.m, p.d + 7);
  if (mode === "month") return istDayStart(p.y, p.m + 1, 1);
  return istDayStart(p.y + 1, 0, 1);
}

function bucketLabel(start: number, mode: ChartBucketMode): string {
  const shifted = new Date(start + IST_OFFSET_MS);
  const opts = (o: Intl.DateTimeFormatOptions) => shifted.toLocaleString("en-IN", { ...o, timeZone: "UTC" });
  if (mode === "hour") return opts({ hour: "numeric", hour12: true });
  if (mode === "day") return opts({ day: "numeric", month: "short" });
  if (mode === "week") {
    const last = new Date(nextBucket(start, mode) - 1 + IST_OFFSET_MS);
    return `${opts({ day: "numeric", month: "short" })} – ${last.toLocaleString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" })}`;
  }
  if (mode === "month") return opts({ month: "short", year: "2-digit" });
  return String(shifted.getUTCFullYear());
}

/**
 * Every bucket of the range in time order (oldest first), including empty ones, so a chart never runs backwards or
 * skips quiet days. `values` adds each item's numbers into its bucket.
 */
export function bucketSeries<T, K extends string>(
  range: Pick<ReportRange, "start" | "end" | "valid" | "days">,
  items: readonly T[],
  timeOf: (item: T) => string | number | Date | null | undefined,
  values: (item: T) => Record<K, number>,
  keys: readonly K[],
  mode: ChartBucketMode = chartModeFor(range),
): ({ key: number; label: string } & Record<K, number>)[] {
  if (!range.valid) return [];
  const rows: ({ key: number; label: string } & Record<K, number>)[] = [];
  const index = new Map<number, number>();
  for (let at = bucketStart(range.start.getTime(), mode); at <= range.end.getTime() && rows.length < 5000; at = nextBucket(at, mode)) {
    index.set(at, rows.length);
    const row = { key: at, label: bucketLabel(at, mode) } as { key: number; label: string } & Record<K, number>;
    for (const key of keys) (row as Record<string, number>)[key] = 0;
    rows.push(row);
  }
  for (const item of items) {
    const raw = timeOf(item);
    const ms = typeof raw === "number" ? raw : typeof raw === "string" ? Date.parse(raw) : raw ? raw.getTime() : Number.NaN;
    if (!Number.isFinite(ms) || ms < range.start.getTime() || ms > range.end.getTime()) continue;
    const position = index.get(bucketStart(ms, mode));
    if (position === undefined) continue;
    const add = values(item);
    const row = rows[position] as Record<string, number>;
    for (const key of keys) row[key] = Math.round(((row[key] ?? 0) + (add[key] ?? 0)) * 100) / 100;
  }
  return rows;
}

/**
 * Quick periods for the pages that pick From / To days (Godown Report, Partner Report, My sales report), from today's
 * Indian date. Each runs up to today at most, never into the future.
 */
export function dayPresets(today: string = istTodayKey()): { label: string; from: string; to: string }[] {
  const at = (period: ReportPeriod) => {
    const range = reportRange(period, Date.parse(`${today}T06:30:00Z`));
    return { from: range.fromDay, to: range.toDay < today ? range.toDay : today };
  };
  return [
    { label: "Today", ...at("Today") },
    { label: "Yesterday", ...at("Yesterday") },
    { label: "Last 7 days", ...at("Last 7 days") },
    { label: "This month", ...at("This Month") },
    { label: "Last month", ...at("Last Month") },
    { label: "This year", ...at("This Year") },
    { label: "Financial year", ...at("Financial Year") },
  ];
}
