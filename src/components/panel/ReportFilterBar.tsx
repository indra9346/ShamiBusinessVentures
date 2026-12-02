import { Calendar } from "lucide-react";
import { useMemo, useState } from "react";
import { AdminBranchSelect } from "@/components/panel/AdminBranchSelect";
import { Filters } from "@/components/panel/widgets";
import { istTodayKey, reportRange, type ReportPeriod, type ReportRange } from "@/lib/report-range";

/** The periods the admin dashboard and Reports & Analytics offer, in this order. */
export const ADMIN_REPORT_PERIODS: ReportPeriod[] = [
  "Today",
  "Yesterday",
  "This Week",
  "This Month",
  "Last Month",
  "This Year",
  "Financial Year",
  "Custom Range",
];

/**
 * Period state for a report page. The range is worked out again each minute the page re-renders, and custom dates
 * default to today's Indian date (not the UTC date `toISOString()` gives before 05:30 IST).
 */
export function useReportPeriod(initial: ReportPeriod = "This Month") {
  const today = istTodayKey();
  const [period, setPeriod] = useState<ReportPeriod>(initial);
  const [customFrom, setCustomFrom] = useState(today);
  const [customTo, setCustomTo] = useState(today);
  // The minute is part of the key so "Today" moves on at midnight without a reload.
  const minute = Math.floor(Date.now() / 60_000);
  const range = useMemo(
    () => reportRange(period, Date.now(), { from: customFrom, to: customTo }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [period, customFrom, customTo, minute],
  );
  return { period, setPeriod, customFrom, setCustomFrom, customTo, setCustomTo, range };
}

/** Period buttons, the custom dates and the godown picker, above a report. */
export function ReportFilterBar({
  state,
  periods = ADMIN_REPORT_PERIODS,
  summary,
  showGodown = true,
}: {
  state: ReturnType<typeof useReportPeriod>;
  periods?: ReportPeriod[];
  summary?: string | undefined;
  showGodown?: boolean;
}) {
  const { period, setPeriod, customFrom, setCustomFrom, customTo, setCustomTo, range } = state;
  return (
    <div className="mb-4 flex flex-col gap-3 rounded-lg border border-border bg-card p-3 shadow-xs">
      <div className="flex flex-wrap items-center gap-3">
        {showGodown && (
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-navy">Godown</span>
            <AdminBranchSelect />
          </div>
        )}
        <span className="text-xs font-semibold text-slate" aria-live="polite">{range.label}</span>
      </div>
      <div className="-mb-4">
        <Filters<ReportPeriod> options={periods} value={period} onChange={setPeriod} />
      </div>
      {period === "Custom Range" && (
        <div className="flex flex-wrap items-center gap-3">
          <Calendar className="h-4 w-4 text-gold" aria-hidden="true" />
          <label className="flex items-center gap-2 text-xs font-medium text-slate">
            From
            <input
              type="date"
              aria-label="Report start date"
              value={customFrom}
              max={customTo || undefined}
              onChange={(event) => setCustomFrom(event.target.value)}
              className="h-8 rounded-md border border-border bg-background px-2.5 text-xs font-medium text-navy focus:outline-none focus:ring-1 focus:ring-gold"
            />
          </label>
          <label className="flex items-center gap-2 text-xs font-medium text-slate">
            To
            <input
              type="date"
              aria-label="Report end date"
              value={customTo}
              min={customFrom || undefined}
              onChange={(event) => setCustomTo(event.target.value)}
              className="h-8 rounded-md border border-border bg-background px-2.5 text-xs font-medium text-navy focus:outline-none focus:ring-1 focus:ring-gold"
            />
          </label>
          {!range.valid && <span className="text-xs font-semibold text-red-700" role="alert">{range.label.replace("Custom Range: ", "")}</span>}
        </div>
      )}
      {summary && range.valid && <p className="text-xs font-semibold text-gold">{summary}</p>}
    </div>
  );
}

/** ISO bounds for links from a card to the order list (same range as the card). */
export function rangeSearchOf(range: ReportRange): { from?: string; to?: string } {
  return range.valid ? { from: range.start.toISOString(), to: range.end.toISOString() } : {};
}
