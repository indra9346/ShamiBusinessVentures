import { test } from "node:test";
import assert from "node:assert/strict";
import {
  REPORT_PERIODS,
  bucketSeries,
  chartModeFor,
  inReportRange,
  istDayKey,
  istTodayKey,
  reportRange,
} from "../src/lib/report-range.ts";

// 2 Dec 2026, 01:15 IST = 1 Dec 2026, 19:45 UTC: the hour where UTC-based code still says "1 Dec".
const EARLY_MORNING = Date.parse("2026-12-01T19:45:00Z");
// 2 Dec 2026, 17:30 IST (a Wednesday).
const AFTERNOON = Date.parse("2026-12-02T12:00:00Z");

const iso = (d: Date) => d.toISOString();

test("Today is the Indian day, even between midnight and 05:30 IST", () => {
  const r = reportRange("Today", EARLY_MORNING);
  assert.equal(r.fromDay, "2026-12-02");
  assert.equal(r.toDay, "2026-12-02");
  assert.equal(iso(r.start), "2026-12-01T18:30:00.000Z");
  assert.equal(iso(r.end), "2026-12-02T18:29:59.999Z");
  assert.equal(r.days, 1);
  assert.equal(istTodayKey(EARLY_MORNING), "2026-12-02");
});

test("Yesterday is the whole previous Indian day, both ends included", () => {
  const r = reportRange("Yesterday", AFTERNOON);
  assert.equal(r.fromDay, "2026-12-01");
  assert.equal(r.toDay, "2026-12-01");
  assert.ok(inReportRange("2026-11-30T18:30:00.000Z", r), "00:00 IST on 1 Dec counts");
  assert.ok(inReportRange("2026-12-01T18:29:59.999Z", r), "23:59:59.999 IST on 1 Dec counts");
  assert.ok(!inReportRange("2026-12-01T18:30:00.000Z", r), "00:00 IST on 2 Dec does not");
});

test("weeks run Monday to Sunday; last week is the one before", () => {
  const week = reportRange("This Week", AFTERNOON);
  assert.equal(week.fromDay, "2026-11-30");
  assert.equal(week.toDay, "2026-12-06");
  const last = reportRange("Last Week", AFTERNOON);
  assert.equal(last.fromDay, "2026-11-23");
  assert.equal(last.toDay, "2026-11-29");
  // A Sunday belongs to the week that started six days before.
  const sunday = reportRange("This Week", Date.parse("2026-12-06T10:00:00Z"));
  assert.equal(sunday.fromDay, "2026-11-30");
});

test("months, last month across a year end, leap February", () => {
  assert.deepEqual([reportRange("This Month", AFTERNOON).fromDay, reportRange("This Month", AFTERNOON).toDay], ["2026-12-01", "2026-12-31"]);
  assert.deepEqual([reportRange("Last Month", AFTERNOON).fromDay, reportRange("Last Month", AFTERNOON).toDay], ["2026-11-01", "2026-11-30"]);
  const jan = Date.parse("2027-01-10T06:00:00Z");
  assert.deepEqual([reportRange("Last Month", jan).fromDay, reportRange("Last Month", jan).toDay], ["2026-12-01", "2026-12-31"]);
  const mar2028 = Date.parse("2028-03-05T06:00:00Z");
  assert.equal(reportRange("Last Month", mar2028).toDay, "2028-02-29");
  assert.equal(reportRange("Last Month", mar2028).days, 29);
});

test("calendar year and Indian financial year (April to March)", () => {
  const year = reportRange("This Year", AFTERNOON);
  assert.deepEqual([year.fromDay, year.toDay, year.days], ["2026-01-01", "2026-12-31", 365]);
  const fy = reportRange("Financial Year", AFTERNOON);
  assert.deepEqual([fy.fromDay, fy.toDay], ["2026-04-01", "2027-03-31"]);
  assert.match(fy.label, /^Financial Year 2026-27/);
  const feb = reportRange("Financial Year", Date.parse("2027-02-01T06:00:00Z"));
  assert.deepEqual([feb.fromDay, feb.toDay], ["2026-04-01", "2027-03-31"]);
  const april1 = reportRange("Financial Year", Date.parse("2027-03-31T19:00:00Z")); // 1 Apr 2027, 00:30 IST
  assert.equal(april1.fromDay, "2027-04-01");
});

test("rolling 7 and 30 days include today", () => {
  const seven = reportRange("Last 7 days", AFTERNOON);
  assert.deepEqual([seven.fromDay, seven.toDay, seven.days], ["2026-11-26", "2026-12-02", 7]);
  const thirty = reportRange("Last 30 days", AFTERNOON);
  assert.deepEqual([thirty.fromDay, thirty.toDay, thirty.days], ["2026-11-03", "2026-12-02", 30]);
});

test("custom range includes the whole end day; reversed or missing dates are not a range", () => {
  const r = reportRange("Custom Range", AFTERNOON, { from: "2026-11-01", to: "2026-11-30" });
  assert.ok(r.valid);
  assert.equal(r.days, 30);
  assert.ok(inReportRange("2026-11-30T18:29:00Z", r), "11:59 pm IST on the end date counts");
  assert.ok(!inReportRange("2026-10-31T18:29:59Z", r), "11:59 pm IST the day before the start does not");
  const one = reportRange("Custom Range", AFTERNOON, { from: "2026-12-02", to: "2026-12-02" });
  assert.equal(one.days, 1);
  const reversed = reportRange("Custom Range", AFTERNOON, { from: "2026-12-02", to: "2026-12-01" });
  assert.equal(reversed.valid, false);
  assert.match(reversed.label, /before the start/);
  assert.equal(inReportRange("2026-12-01T10:00:00Z", reversed), false);
  assert.equal(reportRange("Custom Range", AFTERNOON, { from: "2026-12-01" }).valid, false);
  assert.equal(reportRange("Custom Range", AFTERNOON, { from: "2026-02-30", to: "2026-03-01" }).valid, false);
});

test("every period gives a valid, ordered range", () => {
  for (const period of REPORT_PERIODS) {
    if (period === "Custom Range") continue;
    const r = reportRange(period, AFTERNOON);
    assert.ok(r.valid, period);
    assert.ok(r.start.getTime() <= AFTERNOON || period === "Today", period);
    assert.ok(r.start < r.end, period);
    assert.ok(r.days >= 1, period);
  }
});

test("charts: buckets run oldest first with empty days kept", () => {
  const r = reportRange("Last 7 days", AFTERNOON);
  const orders = [
    { at: "2026-12-02T05:00:00Z", amount: 100 }, // newest first, as the order list is sorted
    { at: "2026-11-30T05:00:00Z", amount: 50.5 },
    { at: "2026-11-30T17:00:00Z", amount: 25.25 }, // 22:30 IST, still 30 Nov
    { at: "2026-11-30T19:00:00Z", amount: 7 }, // 00:30 IST on 1 Dec
    { at: "2026-11-20T05:00:00Z", amount: 999 }, // outside
  ];
  const series = bucketSeries(r, orders, (o) => o.at, (o) => ({ amount: o.amount, orders: 1 }), ["amount", "orders"] as const);
  assert.equal(series.length, 7);
  assert.deepEqual(series.map((row) => row.key), [...series.map((row) => row.key)].sort((a, b) => a - b));
  assert.deepEqual(series.map((row) => row.amount), [0, 0, 0, 0, 75.75, 7, 100]);
  assert.deepEqual(series.map((row) => row.orders), [0, 0, 0, 0, 2, 1, 1]);
  assert.equal(series[0]!.label, "26 Nov");
  assert.equal(istDayKey(series[6]!.key), "2026-12-02");
});

test("chart grouping follows the length of the range", () => {
  assert.equal(chartModeFor(reportRange("Today", AFTERNOON)), "hour");
  assert.equal(chartModeFor(reportRange("This Month", AFTERNOON)), "day");
  assert.equal(chartModeFor(reportRange("This Year", AFTERNOON)), "month");
  const today = bucketSeries(reportRange("Today", AFTERNOON), [{ at: "2026-12-02T04:45:00Z" }], (o) => o.at, () => ({ n: 1 }), ["n"] as const);
  assert.equal(today.length, 24);
  assert.equal(today[10]!.n, 1, "10:15 IST is in the 10 am bucket");
  const year = bucketSeries(reportRange("This Year", AFTERNOON), [], () => null, () => ({ n: 0 }), ["n"] as const);
  assert.equal(year.length, 12);
});
