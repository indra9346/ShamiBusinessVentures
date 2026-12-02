/*
 * The staff home page's wording and calendar (2 Dec 2026 redesign: the owner found the page unclear: a red warning on
 * top, a grey button with no reason, no picture of the month). Pure, so the node tests load it.
 */
import { formatDuration, workedMinutes, type RegisterMark } from "./attendance.ts";

export type TodayTone = "waiting" | "good" | "late" | "done" | "off" | "warn";
export type TodayStatus = { tone: TodayTone; title: string; detail: string };

type DayLike = { check_in_at: string; check_out_at: string | null; late_minutes: number; early_leave_minutes?: number | null; status: string };

/**
 * One line that says where the employee stands today, and a second with the times. Holiday, weekly off and leave come
 * first when nothing is marked; a marked day tells its own story (late, checked out, worked hours).
 */
export function todayStatus(input: {
  row: DayLike | null;
  onLeave: boolean;
  holiday: string;
  weeklyOff: boolean;
  timeOf: (iso: string) => string;
}): TodayStatus {
  const { row, timeOf } = input;
  if (!row) {
    if (input.holiday) return { tone: "off", title: `Holiday: ${input.holiday}`, detail: "No attendance needed today." };
    if (input.weeklyOff) return { tone: "off", title: "Weekly off", detail: "No attendance needed today." };
    if (input.onLeave) return { tone: "off", title: "On approved leave", detail: "No attendance needed today." };
    return { tone: "waiting", title: "Not marked yet", detail: "Mark your attendance when you reach the godown." };
  }
  if (row.status === "pending") return { tone: "warn", title: "Waiting for approval", detail: `Checked in at ${timeOf(row.check_in_at)}` };
  if (row.status === "rejected") return { tone: "warn", title: "Not accepted", detail: `Check-in at ${timeOf(row.check_in_at)} was not accepted. Ask head office.` };
  if (row.check_out_at) {
    const worked = formatDuration(workedMinutes(row.check_in_at, row.check_out_at));
    const early = (row.early_leave_minutes ?? 0) > 0 ? ` · left ${formatDuration(row.early_leave_minutes ?? 0)} early` : "";
    return { tone: "done", title: `Day complete · worked ${worked}`, detail: `In ${timeOf(row.check_in_at)} · out ${timeOf(row.check_out_at)}${early}` };
  }
  if (row.late_minutes > 0) return { tone: "late", title: `Present · ${formatDuration(row.late_minutes)} late`, detail: `Checked in at ${timeOf(row.check_in_at)} · check out when you leave` };
  return { tone: "good", title: "Present · on time", detail: `Checked in at ${timeOf(row.check_in_at)} · check out when you leave` };
}

/** Why the attendance button is off on this phone, in plain words (null when it is on). */
export function deviceNote(input: { deviceOk: boolean; deviceGodown: string | null; myGodown: string }): { title: string; body: string } | null {
  if (input.deviceOk) return null;
  if (input.deviceGodown) {
    return { title: `This is ${input.deviceGodown}'s attendance phone`, body: `Mark your attendance on ${input.myGodown}'s attendance phone or tablet. You can still see your days and leave here.` };
  }
  return { title: "Attendance is marked on the godown's phone", body: `For your safety and the godown's rules, attendance is marked only on ${input.myGodown}'s registered phone or tablet. You can still see your days and request leave here.` };
}

export type CalendarCell = { date: string; day: number; mark: RegisterMark; today: boolean } | null;

/** The month as weeks Monday to Sunday: empty cells before the 1st and after the last day. */
export function calendarWeeks(dates: string[], marks: readonly string[], today: string): CalendarCell[][] {
  if (!dates.length) return [];
  const first = new Date(`${dates[0]}T12:00:00Z`).getUTCDay(); // 0 = Sunday
  const lead = (first + 6) % 7;
  const cells: CalendarCell[] = Array.from({ length: lead }, () => null);
  dates.forEach((date, index) => cells.push({ date, day: Number(date.slice(8, 10)), mark: (marks[index] ?? "") as RegisterMark, today: date === today }));
  while (cells.length % 7) cells.push(null);
  const weeks: CalendarCell[][] = [];
  for (let at = 0; at < cells.length; at += 7) weeks.push(cells.slice(at, at + 7));
  return weeks;
}

/** Colours of each mark on the calendar (and its legend). */
export const MARK_STYLE: Record<RegisterMark, string> = {
  P: "bg-emerald-100 text-emerald-900 border-emerald-200",
  L: "bg-amber-100 text-amber-900 border-amber-200",
  HD: "bg-orange-100 text-orange-900 border-orange-200",
  LV: "bg-sky-100 text-sky-900 border-sky-200",
  WO: "bg-slate-100 text-slate-600 border-slate-200",
  H: "bg-violet-100 text-violet-900 border-violet-200",
  "?": "bg-yellow-50 text-yellow-900 border-yellow-200",
  X: "bg-red-100 text-red-800 border-red-200",
  A: "bg-red-50 text-red-700 border-red-200",
  "": "bg-white text-slate-400 border-border",
};

/** An India date (yyyy-mm-dd) in words, the same on any computer clock. */
export function dayInWords(date: string, options: Intl.DateTimeFormatOptions = { weekday: "short", day: "numeric", month: "short" }) {
  return new Date(`${date}T12:00:00Z`).toLocaleDateString("en-IN", { ...options, timeZone: "Asia/Kolkata" });
}
