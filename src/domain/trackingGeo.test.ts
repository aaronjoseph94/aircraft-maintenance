/**
 * Responsibility: Pins the words tracking shows in place of a map: the
 *   position summary and its ages, the facts, the coordinates and a route's
 *   airports.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/domain/trackingGeo.ts.
 */
import { describe, expect, it } from "vitest";
import {
  flightFactTable,
  flightFacts,
  positionCoordinates,
  positionSummary,
  routeSummary,
} from "./trackingGeo";

const SEEN = Date.parse("2026-12-04T10:00:00Z");
const report = {
  latitude: 39.90876,
  longitude: -105.11724,
  altitudeFt: 8500,
  groundSpeedKt: 142,
  headingDeg: 174,
  reportedAt: "2026-12-04T10:00:00Z",
  provider: "flightaware" as const,
};

describe("positionSummary", () => {
  it("words the age in whole minutes, hours and days", () => {
    expect(positionSummary(report, SEEN + 3 * 60_000)).toBe(
      "Last seen 3 min ago at 8,500 ft, 142 kt",
    );
    expect(positionSummary(report, SEEN + 59_000)).toContain("just now");
    expect(positionSummary(report, SEEN - 60_000)).toContain("just now");
    expect(positionSummary(report, SEEN + 2 * 3_600_000)).toContain("2 h ago");
    expect(positionSummary(report, SEEN + 86_400_000)).toContain("1 day ago");
  });

  it("reads a report time over 5 minutes ahead as unknown, not just now", () => {
    expect(positionSummary(report, SEEN - 5 * 60_000)).toContain("just now");
    expect(positionSummary(report, SEEN - 5 * 60_000 - 1000)).toContain(
      "(time unknown)",
    );
  });

  it("says when the report time is unreadable", () => {
    expect(positionSummary({ ...report, reportedAt: "x" }, SEEN)).toContain(
      "(time unknown)",
    );
  });
});

describe("facts and coordinates", () => {
  it("leaves out what the provider did not give, and marks it in the table", () => {
    expect(flightFacts({ altitudeFt: 8500 })).toEqual(["8,500 ft"]);
    expect(flightFactTable(null).map((f) => f.value)).toEqual(["—", "—", "—"]);
  });

  it("writes four decimal places with hemispheres", () => {
    expect(positionCoordinates(report)).toBe("39.9088° N, 105.1172° W");
  });
});

describe("routeSummary", () => {
  it("joins legs that continue, and starts a new run for one that does not", () => {
    const leg = (from?: string, to?: string) => ({
      providerFlightId: `${from}-${to}`,
      from,
      to,
      points: [],
    });
    expect(routeSummary([leg("KBJC", "KCOS"), leg("KCOS", "KBJC")])).toBe(
      "KBJC → KCOS → KBJC",
    );
    expect(routeSummary([leg("KBJC", "KCOS"), leg("KAPA", undefined)])).toBe(
      "KBJC → KCOS; KAPA → unknown airport",
    );
  });
});
