/**
 * Responsibility: Pins date sorting: ISO text only, impossible dates blank,
 *   and the same order in every time zone.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/domain/tableView.ts.
 */
// The node environment, because these tests change process.env.TZ.
// @vitest-environment node
import { afterEach, describe, expect, it } from "vitest";
import { sortRows, type ColumnSort } from "./tableView";

interface Event {
  id: string;
  at: string;
}

const BY_TIME: ColumnSort<Event> = { type: "date", value: (e) => e.at };

// Sydney is ahead of UTC and Los Angeles behind it, so a comparison that
// reads text in the local zone changes order in at least one of them.
const ZONES = ["Australia/Sydney", "America/Los_Angeles", "UTC"];

const MIXED: Event[] = [
  { id: "a", at: "2026-03-01T00:30" },
  { id: "b", at: "2026-03-01" },
  { id: "c", at: "2026-02-28T23:30" },
  { id: "d", at: "2026-03-01T12:00:00+10:00" },
  { id: "e", at: "2026-03-02" },
];

const originalZone = process.env.TZ;

afterEach(() => {
  if (originalZone === undefined) delete process.env.TZ;
  else process.env.TZ = originalZone;
});

describe("date sorting in any time zone", () => {
  it("really runs under different clocks", () => {
    const offsets = ZONES.map((zone) => {
      process.env.TZ = zone;
      return new Date(2026, 2, 1).getTimezoneOffset();
    });
    expect(new Set(offsets).size).toBe(ZONES.length);
  });

  it("sorts date-only and date-time text together by what is written", () => {
    for (const zone of ZONES) {
      process.env.TZ = zone;
      expect(ids(sortRows(MIXED, BY_TIME, "asc")), zone).toBe("cbade");
      expect(ids(sortRows(MIXED, BY_TIME, "desc")), zone).toBe("edabc");
    }
  });

  it("reads one moment written four ways as equal", () => {
    const moment = [
      { id: "a", at: "2026-03-01T10:00Z" },
      { id: "b", at: "2026-03-01 10:00:00.000+00:00" },
      { id: "c", at: "2026-03-01T20:00+10:00" },
      { id: "d", at: "2026-03-01T05:00:00.0-0500" },
      { id: "e", at: "2026-03-01T10:00:00.1Z" },
    ];
    for (const zone of ZONES) {
      process.env.TZ = zone;
      expect(ids(sortRows(moment, BY_TIME, "asc")), zone).toBe("abcde");
      expect(ids(sortRows(moment.toReversed(), BY_TIME, "asc")), zone).toBe(
        "dcbae",
      );
    }
  });
});

describe("date text that is not a real ISO date", () => {
  const unreadable = [
    "2026-02-30",
    "2026-02-29",
    "2026-04-31",
    "2026-13-01",
    "2026-00-10",
    "2026-03-01T24:00",
    "2026-03-01T10:60",
    "2026-03-01T10:30:60",
    "2026-03-01T10:30+25:00",
    "2026-03-01T10:30+10:75",
    "0099-03-01",
    "03/01/2026",
    "1 March 2026",
    "2026-3-1",
    "2026-03-01T",
    "",
    "   ",
  ].map((at, index) => ({ id: `x${index}`, at }));
  const real: Event[] = [
    { id: "leap", at: "2028-02-29" },
    { id: "early", at: "2026-01-01" },
  ];

  it("is blank: last in both directions, in the caller's order", () => {
    const rows = [...unreadable, ...real];
    const blanks = unreadable.map((row) => row.id);
    expect(sortRows(rows, BY_TIME, "asc").map((row) => row.id)).toEqual([
      "early",
      "leap",
      ...blanks,
    ]);
    expect(sortRows(rows, BY_TIME, "desc").map((row) => row.id)).toEqual([
      "leap",
      "early",
      ...blanks,
    ]);
  });

  it("accepts 29 February in a leap year", () => {
    expect(ids(sortRows(real, BY_TIME, "asc"))).toBe("earlyleap");
  });
});

function ids(rows: readonly { id: string }[]) {
  return rows.map((row) => row.id).join("");
}
