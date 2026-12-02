import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { calendarWeeks, dayInWords, deviceNote, todayStatus } from "../src/lib/staff-home.ts";
import { monthDays } from "../src/lib/attendance.ts";

const time = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
const day = (over: Partial<{ check_in_at: string; check_out_at: string | null; late_minutes: number; early_leave_minutes: number; status: string }> = {}) => ({
  check_in_at: "2026-12-02T04:00:00Z", check_out_at: null, late_minutes: 0, early_leave_minutes: 0, status: "present", ...over,
});

test("today: one clear line for every situation", () => {
  const base = { onLeave: false, holiday: "", weeklyOff: false, timeOf: time };
  assert.deepEqual(todayStatus({ ...base, row: null }).title, "Not marked yet");
  assert.equal(todayStatus({ ...base, row: null, holiday: "Kannada Rajyotsava" }).title, "Holiday: Kannada Rajyotsava");
  assert.equal(todayStatus({ ...base, row: null, weeklyOff: true }).title, "Weekly off");
  assert.equal(todayStatus({ ...base, row: null, onLeave: true }).title, "On approved leave");
  assert.equal(todayStatus({ ...base, row: day() }).title, "Present · on time");
  assert.equal(todayStatus({ ...base, row: day() }).tone, "good");
  const late = todayStatus({ ...base, row: day({ late_minutes: 12 }) });
  assert.equal(late.title, "Present · 12 min late");
  assert.equal(late.tone, "late");
  assert.match(late.detail, /^Checked in at 9:30 am · check out when you leave$/);
  const done = todayStatus({ ...base, row: day({ check_out_at: "2026-12-02T12:35:00Z" }) });
  assert.equal(done.title, "Day complete · worked 8 hr 35 min");
  assert.equal(done.detail, "In 9:30 am · out 6:05 pm");
  assert.equal(todayStatus({ ...base, row: day({ check_out_at: "2026-12-02T10:00:00Z", early_leave_minutes: 30 }) }).detail, "In 9:30 am · out 3:30 pm · left 30 min early");
  assert.equal(todayStatus({ ...base, row: day({ status: "pending" }) }).title, "Waiting for approval");
  assert.equal(todayStatus({ ...base, row: day({ status: "rejected" }) }).tone, "warn");
  // A marked day beats a holiday: the work done is what shows.
  assert.equal(todayStatus({ ...base, holiday: "Diwali", row: day() }).title, "Present · on time");
});

test("device: a plain reason when attendance can't be marked on this phone", () => {
  assert.equal(deviceNote({ deviceOk: true, deviceGodown: null, myGodown: "Hubli" }), null);
  assert.match(deviceNote({ deviceOk: false, deviceGodown: null, myGodown: "Grain Bazar Hubli Godown" })!.body, /only on Grain Bazar Hubli Godown's registered phone or tablet/);
  assert.equal(deviceNote({ deviceOk: false, deviceGodown: "Challakere", myGodown: "Hubli" })!.title, "This is Challakere's attendance phone");
});

test("calendar: weeks run Monday to Sunday with the 1st under its own weekday", () => {
  const dates = monthDays("2026-12-01"); // 1 Dec 2026 is a Tuesday
  const marks = dates.map((date) => (date < "2026-12-03" ? "P" : date === "2026-12-03" ? "L" : ""));
  const weeks = calendarWeeks(dates, marks, "2026-12-03");
  assert.equal(weeks.length, 5);
  assert.equal(weeks[0]![0], null, "Monday 30 Nov is blank");
  assert.equal(weeks[0]![1]!.day, 1);
  assert.equal(weeks[0]![1]!.mark, "P");
  assert.equal(weeks[0]![3]!.mark, "L");
  assert.equal(weeks[0]![3]!.today, true);
  assert.ok(weeks.every((week) => week.length === 7));
  assert.equal(weeks.flat().filter(Boolean).length, 31);
  const feb = calendarWeeks(monthDays("2027-02-01"), [], "2027-02-10"); // 1 Feb 2027 is a Monday
  assert.equal(feb[0]![0]!.day, 1);
  assert.equal(feb.length, 4);
});

test("dates in words don't depend on the computer's clock", () => {
  assert.equal(dayInWords("2026-12-02", { weekday: "long", day: "numeric", month: "long" }), "Wednesday, 2 December");
  assert.equal(dayInWords("2026-12-01", { month: "long", year: "numeric" }), "December 2026");
});

test("the staff page uses the new layout (source checks)", () => {
  const src = readFileSync(new URL("../src/routes/staff.index.tsx", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  assert.ok(!src.includes("function DeviceWarning("), "no red banner on top any more");
  assert.match(src, /deviceNote\(\{ deviceOk: canMark,/);
  assert.match(src, /<MonthCalendar dates=\{monthDays\(month\)\} marks=\{monthRegister\.marks\}/);
  assert.match(src, /lg:grid-cols-2/, "two columns on a big screen");
  assert.ok(!/truncate text-xs text-slate">\{godown\?\.name/.test(src), "the godown name is never cut off");
});
