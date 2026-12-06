/**
 * Responsibility: Pins what the Flight tracking screen lists and maps: its
 *   rows with and without the fleet, which aircraft a refresh asks for and
 *   in what order, the focused row, the address's search and result notes
 *   and summary, and which positions are recent.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/domain/fleetTracking.ts, ./model, ./tracking,
 *   ./trackingTypes, src/data/demo.ts (seed).
 */
import { describe, expect, it } from "vitest";
import { demoSnapshot } from "../data/demo";
import {
  fleetCounts,
  focusedRow,
  readTrackingSearch,
  refreshNote,
  refreshSummary,
  refreshTargets,
  reportedRecently,
  trackingRows,
  type TrackedRow,
} from "./fleetTracking";
import type { Group, Snapshot } from "./model";
import { MAX_REFRESH_AIRCRAFT } from "./tracking";
import type { FleetPosition, TrackingPosition } from "./trackingTypes";

const PROGRAM = "Demo Flight Operations";
const SEEN = "2026-12-04T10:00:00Z";

function withPositions(s: Snapshot, ...uuids: string[]): Snapshot {
  return { ...s, tracking: { positions: uuids.map(position) } };
}

function position(aircraftUuid: string): TrackingPosition {
  return {
    aircraftUuid,
    latitude: 38.29,
    longitude: -104.5,
    altitudeFt: 8500,
    groundSpeedKt: 142,
    headingDeg: 174,
    reportedAt: SEEN,
    provider: "flightaware",
    fetchedAt: Date.parse(SEEN),
  };
}

// The demo's pilot, whose one group grants `permissions` and `menu`.
function pilot(fields: Partial<Group>): Snapshot {
  const s = demoSnapshot();
  return {
    ...s,
    user: s.members.find((m) => m.id === "demo-pilot")!,
    groups: s.groups.map((g) => ({ ...g, ...fields })),
  };
}

function fleet(): FleetPosition[] {
  return [
    {
      registration: "N206DF",
      model: "206 Stationair",
      program: PROGRAM,
      position: null,
    },
    {
      registration: "N900BB",
      model: "208",
      program: "Program B",
      position: null,
    },
  ];
}

describe("trackingRows", () => {
  it("lists the active program's trackable aircraft by registration, at the snapshot's positions", () => {
    const rows = trackingRows(withPositions(demoSnapshot(), "demo-206"), null);
    expect(rows.map((r) => r.registration)).toEqual([
      "N182DF",
      "N206DF",
      "N208DF",
    ]);
    expect(rows[1]).toMatchObject({
      key: `${PROGRAM}/N206DF`,
      aircraftUuid: "demo-206",
      refreshable: true,
      opensAircraft: true,
      position: { latitude: 38.29, headingDeg: 174, reportedAt: SEEN },
    });
    expect(rows[1].position).not.toHaveProperty("aircraftUuid");
    expect(rows[0].position).toBeNull();
  });

  it("leaves out aircraft the user may not track", () => {
    const s = withPositions(pilot({ permissions: ["read", "flight"] }));
    expect(trackingRows(s, null)).toEqual([]);
  });

  it("adds every other aircraft of the fleet after the program's own, never refreshable", () => {
    const rows = trackingRows(withPositions(demoSnapshot()), fleet());
    expect(rows.map((r) => r.key)).toEqual([
      `${PROGRAM}/N182DF`,
      `${PROGRAM}/N206DF`,
      `${PROGRAM}/N208DF`,
      "Program B/N900BB",
    ]);
    expect(rows[3]).toMatchObject({ refreshable: false, opensAircraft: false });
    expect(rows[3]).not.toHaveProperty("aircraftUuid");
  });

  it("keeps the id of a program aircraft the user may not track, without a refresh", () => {
    const s = withPositions(pilot({ permissions: ["read", "maintenance"] }));
    expect(trackingRows(s, fleet())[0]).toMatchObject({
      registration: "N206DF",
      aircraftUuid: "demo-206",
      refreshable: false,
      opensAircraft: true,
    });
  });
});

describe("refreshTargets", () => {
  const row = (uuid: string, reportedAt?: string): TrackedRow => ({
    key: uuid,
    registration: uuid,
    model: "",
    program: PROGRAM,
    position: reportedAt ? { ...position(uuid), reportedAt } : null,
    aircraftUuid: uuid,
    refreshable: true,
    opensAircraft: true,
  });

  it("asks for never-seen aircraft first, then the longest unseen, skipping those it may not refresh", () => {
    const rows = [
      row("recent", "2026-12-04T11:00:00Z"),
      row("older", "2026-12-04T09:00:00Z"),
      row("never"),
      { ...row("other"), refreshable: false },
    ];
    expect(refreshTargets(rows)).toEqual(["never", "older", "recent"]);
  });

  it(`asks for at most ${MAX_REFRESH_AIRCRAFT} aircraft`, () => {
    const rows = Array.from({ length: MAX_REFRESH_AIRCRAFT + 2 }, (_, i) =>
      row(`a${i}`, `2026-12-04T${String(10 + i).padStart(2, "0")}:00:00Z`),
    );
    expect(refreshTargets(rows)).toEqual(
      rows.slice(0, MAX_REFRESH_AIRCRAFT).map((r) => r.aircraftUuid),
    );
  });
});

describe("focusedRow and readTrackingSearch", () => {
  const rows = trackingRows(withPositions(demoSnapshot()), fleet());

  it("reads a registration in capitals, and nothing that is not one", () => {
    expect(readTrackingSearch({ aircraft: " n206df " })).toEqual({
      aircraft: "N206DF",
    });
    expect(readTrackingSearch({ aircraft: "C-FABC" })).toEqual({
      aircraft: "C-FABC",
    });
    expect(readTrackingSearch({ aircraft: "<script>" })).toEqual({});
    expect(readTrackingSearch({ aircraft: "N".repeat(13) })).toEqual({});
    expect(readTrackingSearch({ aircraft: 206 })).toEqual({});
    expect(readTrackingSearch({})).toEqual({});
  });

  it("focuses the row with the registration, and none for an unknown one", () => {
    expect(focusedRow(rows, "N900BB")?.key).toBe("Program B/N900BB");
    expect(focusedRow(rows, "N206DF")?.aircraftUuid).toBe("demo-206");
    expect(focusedRow(rows, "N000XX")).toBeUndefined();
    expect(focusedRow(rows, undefined)).toBeUndefined();
  });
});

describe("refreshNote", () => {
  it("words each outcome, and passes a refusal on as the server gave it", () => {
    const aircraftUuid = "demo-206";
    expect(
      refreshNote({
        aircraftUuid,
        outcome: "looked-up",
        position: position(aircraftUuid),
      }),
    ).toBe("Updated.");
    expect(
      refreshNote({ aircraftUuid, outcome: "looked-up", position: null }),
    ).toBe("No live position right now.");
    expect(
      refreshNote({ aircraftUuid, outcome: "cached", position: null }),
    ).toBe("Up to date: looked up in the last 5 minutes.");
    expect(
      refreshNote({ aircraftUuid, outcome: "refused", message: "Nope." }),
    ).toBe("Nope.");
  });
});

describe("refreshSummary", () => {
  it("counts fresh and shared positions as up to date, refusals not", () => {
    expect(
      refreshSummary([
        { aircraftUuid: "a", outcome: "looked-up", position: null },
        { aircraftUuid: "b", outcome: "cached", position: null },
        { aircraftUuid: "c", outcome: "refused", message: "No." },
      ]),
    ).toBe("2 of 3 aircraft up to date.");
  });
});

describe("reportedRecently and fleetCounts", () => {
  const seen = Date.parse(SEEN);
  const rows = trackingRows(
    withPositions(demoSnapshot(), "demo-206", "demo-208"),
    null,
  );

  it("counts a report under 5 minutes old as recent, and not one at 5 minutes", () => {
    const [n182, n206] = rows;
    expect(reportedRecently(n206, seen + 4 * 60_000 + 59_000)).toBe(true);
    expect(reportedRecently(n206, seen + 5 * 60_000)).toBe(false);
    expect(reportedRecently(n206, seen - 60_000)).toBe(true);
    expect(reportedRecently(n182, seen)).toBe(false);
  });

  it("does not count a report time over 5 minutes ahead as recent", () => {
    const [, n206] = rows;
    expect(reportedRecently(n206, seen - 5 * 60_000)).toBe(true);
    expect(reportedRecently(n206, seen - 5 * 60_000 - 1000)).toBe(false);
    expect(fleetCounts([n206], seen - 10 * 60_000).recent).toBe(0);
  });

  it("does not count an unreadable report time as recent", () => {
    const row: TrackedRow = {
      ...rows[1],
      position: { ...rows[1].position!, reportedAt: "not a time" },
    };
    expect(reportedRecently(row, seen)).toBe(false);
  });

  it("counts the rows listed, those on the map and those recent", () => {
    expect(fleetCounts(rows, seen + 60_000)).toEqual({
      listed: 3,
      mapped: 2,
      recent: 2,
    });
    expect(fleetCounts(rows, seen + 10 * 60_000).recent).toBe(0);
  });
});
