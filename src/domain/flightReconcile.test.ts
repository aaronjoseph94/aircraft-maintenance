/**
 * Responsibility: Pins that the flight-totals reconcile reports exactly where
 *   an aircraft's stored totals and flights' starting readings differ from a
 *   replay of every flight, page by page, and changes nothing.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: ./flightReconcile, ./flights, ./model,
 *   tests/fixtures/flightHistory.ts, tests/fixtures/dailyFlights.ts.
 */
import { describe, expect, it } from "vitest";
import {
  reconcileFlights,
  type ReconcileProgress,
  type TotalsDifference,
} from "./flightReconcile";
import { rebuildFlights, resequencedFlights } from "./flights";
import type { Aircraft, Flight, Snapshot } from "./model";
import { buildHistory, seededRandom } from "../../tests/fixtures/flightHistory";
import {
  flownLine,
  legacyChange,
  outcomeOf,
} from "../../tests/fixtures/dailyFlights";

const HISTORIES = 200;
const HOUR = 3600;
const TENTH_HOUR = 360;
// Collective hourmeter and flight time log readings, in seconds.
const COLLECTIVE = 500 * HOUR;
const FLIGHT_TIME_LOG = 700 * HOUR;
const TOTALS = [
  "currentHobbs",
  "currentTach",
  "currentCyclicHobbs",
  "currentFlightTimeLog",
  "landings",
  "cycles",
  "meter",
  "adjustmentSeconds",
  "latestFlightAt",
] as const;

describe("the flight-totals reconcile", () => {
  it("reports what differs from a full replay on every random history", () => {
    let differing = 0;
    for (let seed = 1; seed <= HISTORIES; seed++) {
      const h = buildHistory(seed);
      const size = seededRandom(seed).int(1, 12);
      const expected = fullReplayDifferences(h.s);
      expect(reconcileInPages(h.s, size), `seed ${seed}`).toEqual(expected);
      if (expected.differences.length) differing++;
    }
    // Stripped counter changes are worked out again, and may now differ.
    expect(differing).toBeGreaterThan(0);
  });

  it("reports nothing for a history the app stored", () => {
    const { s } = flownLine(30);
    expect(reconcileInPages(s, 4)).toEqual({ differences: [] });
  });

  it("works out a counter change recorded before 2026-11-03", () => {
    const { s } = flownLine(10);
    s.aircraft[0] = { ...s.aircraft[0], counterEvents: [legacyChange(s)] };
    expect(reconcileInPages(s, 3)).toEqual({ differences: [] });
  });

  it("reports each total and starting reading that differs", () => {
    const { s, flights } = flownLine(20);
    const a = s.aircraft[0];
    s.aircraft[0] = {
      ...a,
      landings: a.landings + 7,
      currentHobbs: a.currentHobbs + HOUR,
    };
    s.flights = s.flights.map((f) =>
      f === flights[9] ? { ...f, tachOff: f.tachOff! - TENTH_HOUR } : f,
    );
    expect(reconcileInPages(s, 6).differences).toEqual([
      {
        flightUuid: flights[9].uuid,
        field: "tachOff",
        stored: flights[9].tachOff! - TENTH_HOUR,
        replayed: flights[9].tachOff,
      },
      {
        field: "currentHobbs",
        stored: a.currentHobbs + HOUR,
        replayed: a.currentHobbs,
      },
      { field: "landings", stored: a.landings + 7, replayed: a.landings },
    ]);
  });

  it.each([
    ["currentHobbs", (a: Aircraft) => a.currentHobbs + HOUR],
    ["currentTach", (a: Aircraft) => a.currentTach + HOUR],
    ["currentCyclicHobbs", (a: Aircraft) => a.currentCyclicHobbs! + HOUR],
    ["currentFlightTimeLog", (a: Aircraft) => a.currentFlightTimeLog! + HOUR],
    ["landings", (a: Aircraft) => a.landings + 7],
    ["cycles", (a: Aircraft) => a.cycles + 7],
    ["meter", () => "tach"],
    ["adjustmentSeconds", (a: Aircraft) => a.adjustmentSeconds + TENTH_HOUR],
    ["latestFlightAt", (a: Aircraft) => laterBy(a.latestFlightAt!, HOUR)],
  ] as const)("reports a stored %s that differs", (field, wrong) => {
    const s = everyMeterLine();
    const a = s.aircraft[0];
    s.aircraft[0] = { ...a, [field]: wrong(a) };
    expect(reconcileInPages(s, 4).differences).toEqual([
      { field, stored: wrong(a), replayed: a[field] ?? null },
    ]);
  });

  it("reports why stored flights do not replay, and stops there", () => {
    const { s, flights } = flownLine(10);
    s.flights = s.flights.map((f) =>
      f === flights[6] ? { ...f, hobbsOn: f.hobbsOff! - HOUR } : f,
    );
    expect(reconcileInPages(s, 4)).toEqual({
      differences: [],
      refusal:
        "Cannot accept this chronology: Hobbs reading is lower than the current counter.",
    });
  });
});

// N206DF keeping the collective hourmeter and the flight time log, with its
// baseline time source and adjustment recorded, so a replay can tell each
// stored total.
function everyMeterLine(): Snapshot {
  const { s } = flownLine(8);
  const a = s.aircraft[0];
  s.aircraft[0] = {
    ...a,
    helicopter: true,
    flightTimeLog: true,
    baselineCyclicHobbs: COLLECTIVE,
    currentCyclicHobbs: COLLECTIVE,
    baselineFlightTimeLog: FLIGHT_TIME_LOG,
    currentFlightTimeLog: FLIGHT_TIME_LOG,
    baselineMeter: a.meter,
    baselineAdjustmentSeconds: a.adjustmentSeconds,
  };
  s.flights = s.flights.map((f) => ({
    ...f,
    cyclicHobbsOff: COLLECTIVE,
    flightTimeLogOff: FLIGHT_TIME_LOG,
  }));
  return s;
}

function laterBy(iso: string, seconds: number) {
  return new Date(Date.parse(iso) + seconds * 1000).toISOString();
}

// The stored flights in the start index's order, a page of `size` at a time.
function reconcileInPages(s: Snapshot, size: number) {
  const aircraft = s.aircraft[0];
  const flights = [...s.flights].sort(byStartThenUuid);
  const differences: TotalsDifference[] = [];
  let progress: ReconcileProgress | null = null;
  for (let at = 0; at < flights.length || at === 0; at += size) {
    const last = at + size >= flights.length;
    const page = reconcileFlights(
      aircraft,
      progress,
      flights.slice(at, at + size),
      last,
    );
    differences.push(...page.differences);
    if (page.refusal) return { differences, refusal: page.refusal };
    progress = JSON.parse(JSON.stringify(page.progress)) as ReconcileProgress;
  }
  return { differences };
}

// The oracle: rebuildFlights on every stored flight, compared field by field.
function fullReplayDifferences(s: Snapshot) {
  const aircraft = s.aircraft[0];
  const stored = [...s.flights].sort(byStartThenUuid);
  const full = outcomeOf(() => rebuildFlights(aircraft, stored, stored));
  if (full.error)
    return { differences: [], refusal: full.error.message } as const;
  const rebuilt = full.value!;
  const starts = resequencedFlights(stored, rebuilt.flights).flatMap((c) =>
    Object.keys(c.before).map((field) => ({
      flightUuid: c.flight.uuid,
      field,
      stored: c.before[field as keyof typeof c.before] ?? null,
      replayed: c.after[field as keyof typeof c.after] ?? null,
    })),
  );
  return {
    differences: [...starts, ...totalsDiffering(aircraft, rebuilt.aircraft)],
  };
}

function totalsDiffering(stored: Aircraft, replayed: Aircraft) {
  return TOTALS.filter((field) => stored[field] !== replayed[field]).map(
    (field) => ({
      field,
      stored: stored[field] ?? null,
      replayed: replayed[field] ?? null,
    }),
  );
}

function byStartThenUuid(a: Flight, b: Flight) {
  return (
    Date.parse(a.startTime) - Date.parse(b.startTime) ||
    Number(a.uuid > b.uuid) - Number(a.uuid < b.uuid)
  );
}
