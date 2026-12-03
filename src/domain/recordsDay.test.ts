/**
 * Responsibility: Pins which daily jobs an hourly tick runs: once per
 *   records date at the records zone's local hour, across daylight-saving
 *   days, odd offsets, a skipped tick, deploy day and a zone change.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/domain/recordsDay.ts, src/domain/recordsTimeZone.ts,
 *   src/domain/forecast.ts.
 */
import { describe, expect, it } from "vitest";
import { addDays } from "./forecast";
import { dateInZone, hourInZone } from "./recordsTimeZone";
import {
  ALERT_DIGEST_LOCAL_HOUR,
  dueJobs,
  FAA_CHECK_LOCAL_HOUR,
  jobTimeText,
  RECORDS_DAY_JOBS,
  RETIRED_CRON_UTC_HOURS,
  type RecordsDayJob,
} from "./recordsDay";

const CHICAGO = "America/Chicago";
const LOS_ANGELES = "America/Los_Angeles";
const KOLKATA = "Asia/Kolkata";
const CHATHAM = "Pacific/Chatham";

type Last = Partial<Record<RecordsDayJob, string>>;

// Runs ticks in order from `last`, each in its own zone, threading the dates
// they record, and returns the jobs each one ran.
function ticks(
  last: Last,
  steps: readonly (readonly [string, string])[],
): RecordsDayJob[][] {
  let current: Last = last;
  return steps.map(([zone, at]) => {
    const plan = dueJobs(current, zone, Date.parse(at));
    current = plan.lastDates;
    return plan.run;
  });
}

const both = (date: string): Last => ({ faaCheck: date, digest: date });

describe("the values", () => {
  it("runs the FAA check at 05:00 and the digest at 08:00 local", () => {
    expect(RECORDS_DAY_JOBS).toEqual(["faaCheck", "digest"]);
    expect(FAA_CHECK_LOCAL_HOUR).toBe(5);
    expect(ALERT_DIGEST_LOCAL_HOUR).toBe(8);
    expect(RETIRED_CRON_UTC_HOURS).toEqual({ faaCheck: 10, digest: 13 });
  });
});

describe("dueJobs", () => {
  it("reports the records date and hour it judged", () => {
    const plan = dueJobs(
      both("2026-12-01"),
      CHICAGO,
      Date.parse("2026-12-02T05:02Z"),
    );
    expect(plan).toEqual({
      date: "2026-12-01",
      hour: 23,
      run: [],
      lastDates: both("2026-12-01"),
    });
  });

  it("sends Chicago's digest once on the spring-forward weekend", () => {
    expect(
      ticks(both("2027-03-12"), [
        [CHICAGO, "2027-03-13T11:02Z"],
        [CHICAGO, "2027-03-13T13:02Z"],
        [CHICAGO, "2027-03-13T14:02Z"],
        [CHICAGO, "2027-03-14T10:02Z"],
        [CHICAGO, "2027-03-14T13:02Z"],
        [CHICAGO, "2027-03-14T14:02Z"],
      ]),
    ).toEqual([["faaCheck"], [], ["digest"], ["faaCheck"], ["digest"], []]);
  });

  it("sends Chicago's digest once on fall-back day", () => {
    expect(
      ticks(both("2026-10-31"), [
        [CHICAGO, "2026-11-01T06:02Z"],
        [CHICAGO, "2026-11-01T07:02Z"],
        [CHICAGO, "2026-11-01T11:02Z"],
        [CHICAGO, "2026-11-01T13:02Z"],
        [CHICAGO, "2026-11-01T14:02Z"],
        [CHICAGO, "2026-11-01T15:02Z"],
      ]),
    ).toEqual([[], [], ["faaCheck"], [], ["digest"], []]);
  });

  it("runs at the first tick at or after the hour at odd offsets", () => {
    expect(
      ticks(both("2026-12-01"), [
        [KOLKATA, "2026-12-02T00:02Z"],
        [KOLKATA, "2026-12-02T02:02Z"],
        [KOLKATA, "2026-12-02T03:02Z"],
      ]),
    ).toEqual([["faaCheck"], [], ["digest"]]);
    expect(
      ticks(both("2026-12-01"), [
        [CHATHAM, "2026-12-01T18:02Z"],
        [CHATHAM, "2026-12-01T19:02Z"],
      ]),
    ).toEqual([["faaCheck"], ["digest"]]);
  });

  it("catches up after a skipped tick", () => {
    expect(
      ticks(both("2026-11-30"), [
        [CHICAGO, "2026-12-01T13:02Z"],
        [CHICAGO, "2026-12-01T15:02Z"],
        [CHICAGO, "2026-12-01T16:02Z"],
      ]),
    ).toEqual([["faaCheck"], ["digest"], []]);
  });

  it("first sight: never repeats the retired digest west of Central", () => {
    expect(
      ticks({}, [
        [LOS_ANGELES, "2026-12-01T14:02Z"],
        [LOS_ANGELES, "2026-12-01T16:02Z"],
        [LOS_ANGELES, "2026-12-02T13:02Z"],
        [LOS_ANGELES, "2026-12-02T16:02Z"],
      ]),
    ).toEqual([[], [], ["faaCheck"], ["digest"]]);
  });

  // A deploy between the retired cron's run and the next tick: that run
  // happened, so the first tick must not run the job again for the date.
  it("first sight: never repeats a digest the retired cron sent minutes before", () => {
    expect(
      ticks({}, [
        [CHICAGO, "2026-12-01T13:02Z"],
        [CHICAGO, "2026-12-01T14:02Z"],
        [CHICAGO, "2026-12-02T14:02Z"],
      ]),
    ).toEqual([[], [], ["faaCheck", "digest"]]);
    expect(
      ticks({}, [
        [LOS_ANGELES, "2026-12-01T13:02Z"],
        [LOS_ANGELES, "2026-12-01T16:02Z"],
      ]),
    ).toEqual([[], []]);
  });

  it("first sight: never repeats an FAA check the retired cron ran minutes before", () => {
    expect(
      ticks({}, [
        [CHICAGO, "2026-12-01T10:02Z"],
        [CHICAGO, "2026-12-01T11:02Z"],
        [CHICAGO, "2026-12-02T11:02Z"],
      ]),
    ).toEqual([[], [], ["faaCheck"]]);
  });

  it("first sight: runs today's jobs when the retired crons last ran the day before", () => {
    expect(
      ticks({}, [
        [CHICAGO, "2026-07-01T05:02Z"],
        [CHICAGO, "2026-07-01T10:02Z"],
        [CHICAGO, "2026-07-01T13:02Z"],
      ]),
    ).toEqual([[], ["faaCheck"], ["digest"]]);
  });

  it("first sight: leaves no 33-hour gap east of UTC", () => {
    expect(dueJobs({}, KOLKATA, Date.parse("2026-12-01T04:02Z")).run).toEqual([
      "faaCheck",
      "digest",
    ]);
  });

  it("first sight: judges only the job with no date yet", () => {
    const plan = dueJobs(
      { faaCheck: "2026-12-01" },
      KOLKATA,
      Date.parse("2026-12-01T04:02Z"),
    );
    expect(plan.run).toEqual(["digest"]);
    expect(plan.lastDates).toEqual(both("2026-12-01"));
  });

  it("runs the next date's jobs once after a change at 23:30 local", () => {
    // Chicago ran 1 Dec's jobs; at 05:30Z (23:30 CST) the zone became UTC,
    // where it is already 2 December.
    expect(
      ticks(both("2026-12-01"), [
        ["UTC", "2026-12-02T06:02Z"],
        ["UTC", "2026-12-02T07:02Z"],
        ["UTC", "2026-12-02T08:02Z"],
        ["UTC", "2026-12-02T09:02Z"],
        ["UTC", "2026-12-02T23:02Z"],
      ]),
    ).toEqual([["faaCheck"], [], ["digest"], [], []]);
  });

  it("waits after a westward change until the new zone reaches a new date", () => {
    expect(
      ticks(both("2026-12-02"), [
        [CHICAGO, "2026-12-02T14:02Z"],
        [CHICAGO, "2026-12-03T11:02Z"],
        [CHICAGO, "2026-12-03T14:02Z"],
      ]),
    ).toEqual([[], ["faaCheck"], ["digest"]]);
  });
});

describe("jobTimeText", () => {
  it("says a job's hour in the records zone, or in words without one", () => {
    expect(jobTimeText("digest", CHICAGO)).toBe(
      "about 08:00 Central Time (America/Chicago)",
    );
    expect(jobTimeText("faaCheck", "UTC")).toBe(
      "about 05:00 Coordinated Universal Time (UTC)",
    );
    expect(jobTimeText("digest")).toBe("about 08:00 in the records time zone");
  });

  // The hour the text states is the hour of the tick that runs the job, so
  // the text cannot drift from the schedule. Each start is the zone's first
  // tick (:02 UTC) of 1 Dec.
  it.each([
    [CHICAGO, "2026-12-01T06:02Z"],
    [KOLKATA, "2026-11-30T19:02Z"],
    [CHATHAM, "2026-11-30T11:02Z"],
  ])("states the hour the job runs in %s", (zone, start) => {
    for (const job of RECORDS_DAY_JOBS) {
      const hour = hourInZone(zone, firstRun(job, zone, Date.parse(start)));
      const time = `${String(hour).padStart(2, "0")}:00`;
      expect(jobTimeText(job, zone)).toMatch(new RegExp(`^about ${time} `));
    }
  });
});

const HOUR_MS = 3_600_000;
const TICKS_PER_DAY = 24;

// The first hourly tick from `start` that runs a job last run the day before.
function firstRun(job: RecordsDayJob, zone: string, start: number): number {
  const yesterday = addDays(dateInZone(zone, start), -1);
  const last = { faaCheck: yesterday, digest: yesterday };
  for (let i = 0; i < TICKS_PER_DAY; i++) {
    const at = start + i * HOUR_MS;
    if (dueJobs(last, zone, at).run.includes(job)) return at;
  }
  throw new Error(`No tick ran ${job} in ${zone}`);
}
