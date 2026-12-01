/**
 * Responsibility: Characterizes the date arithmetic behind due dates (the
 *   forecast's and shelf life's addDays, and MEL deferral expiry) across
 *   month and year ends, leap days and DST changes.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/domain/forecast.ts, src/domain/shelfLife.ts,
 *   src/domain/deferrals.ts.
 *
 * The copies agree on every YYYY-MM-DD date with whole days, but not on
 * other input, so they stay separate; the last test pins that difference.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { deferralExpiry } from "./deferrals";
import { addDays as forecastAddDays } from "./forecast";
import { addDays as shelfLifeAddDays } from "./shelfLife";

// Each zone with its July offset from UTC, in minutes, to show it applied.
// Auckland, east of Greenwich, catches a local-midnight slip that zones west
// of it hide.
const ZONES: [string, number][] = [
  ["UTC", 0],
  ["America/Edmonton", 360],
  ["America/New_York", 240],
  ["Pacific/Auckland", -720],
];
const FIRST_GRID_DAY = Date.UTC(2023, 0, 1);
const GRID_DAYS = 3 * 366;
const MS_PER_DAY = 86_400_000;
const OFFSETS = [1, -1, 28, 29, 30, 31, -31, 365, 366, -366];
const categoryA = (days: number) =>
  ({ type: "mel", melItem: "21-1", category: "A", days, placard: "" }) as const;

// [date, days, expected]: month and year ends, leap days (2100 is not a leap
// year), and the 2026 DST changes, which fall on the same days in both zones.
const CASES: [string, number, string][] = [
  ["2026-01-31", 1, "2026-02-01"],
  ["2026-01-31", 28, "2026-02-28"],
  ["2026-12-31", 1, "2027-01-01"],
  ["2027-01-01", -1, "2026-12-31"],
  ["2028-02-28", 1, "2028-02-29"],
  ["2028-02-29", 365, "2029-02-28"],
  ["2100-02-28", 1, "2100-03-01"],
  ["2000-02-28", 1, "2000-02-29"],
  ["2026-03-07", 1, "2026-03-08"],
  ["2026-03-08", 1, "2026-03-09"],
  ["2026-03-09", -1, "2026-03-08"],
  ["2026-10-31", 1, "2026-11-01"],
  ["2026-11-01", 1, "2026-11-02"],
  ["2026-11-02", -2, "2026-10-31"],
  ["2026-06-15", 0, "2026-06-15"],
];

describe.each(ZONES)("in %s", (zone, julyOffset) => {
  let saved: string | undefined;
  beforeEach(() => {
    saved = process.env.TZ;
    process.env.TZ = zone;
    expect(new Date(2026, 6, 1).getTimezoneOffset()).toBe(julyOffset);
  });
  afterEach(() => {
    process.env.TZ = saved;
  });

  it.each(CASES)("moves %s by %i days to %s", (date, days, expected) => {
    expect(forecastAddDays(date, days)).toBe(expected);
    expect(shelfLifeAddDays(date, days)).toBe(expected);
    if (days > 0) expect(deferralExpiry(categoryA(days), date)).toBe(expected);
  });

  it("agrees between the copies on every day of 2023 to 2025", () => {
    for (let i = 0; i < GRID_DAYS; i++) {
      const date = new Date(FIRST_GRID_DAY + i * MS_PER_DAY)
        .toISOString()
        .slice(0, 10);
      for (const days of OFFSETS)
        expect(shelfLifeAddDays(date, days)).toBe(forecastAddDays(date, days));
    }
  });
});

it("refuses a date-time in the forecast but reads it in shelf life (Characterizes current behaviour)", () => {
  expect(() => forecastAddDays("2026-03-08T00:00:00Z", 1)).toThrow(RangeError);
  expect(shelfLifeAddDays("2026-03-08T00:00:00Z", 1)).toBe("2026-03-09");
});
