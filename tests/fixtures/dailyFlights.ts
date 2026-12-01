/**
 * Responsibility: Builds a demo aircraft flown once a day with a flight logged
 *   late among its flights, the review that accepts it, and the window of
 *   flights the server's loader reads for a review, for the replay suites.
 * Layer: Test. Fixture for vitest suites; never shipped in the build.
 * Dependencies: src/data/demo.ts, src/domain (flights, flightReplay,
 *   flightReview, model).
 *
 * `loaderWindow` mirrors reviewReplayDocs (convex/workingSet.ts) step for
 * step, so the domain suites can run a review on what the server loads;
 * convex/flightReviewLoad.test.ts runs the loader itself.
 */
import { demoSnapshot } from "../../src/data/demo";
import { applyFlight } from "../../src/domain/flights";
import {
  changeSpan,
  replayFromCheckpoint,
  type ReplaySpan,
} from "../../src/domain/flightReplay";
import {
  reviewedFlight,
  type FlightReview,
  type LoadedWindow,
} from "../../src/domain/flightReview";
import type {
  Aircraft,
  Flight,
  FlightInput,
  Snapshot,
} from "../../src/domain/model";

const HOUR = 3600;
const DAY_MS = 86_400_000;
const FIRST_FLIGHT = Date.UTC(2024, 0, 1, 9);
const REASON = "Checked against the paper log";

/**
 * N206DF with a flight a day of one hour, one landing and one cycle, each
 * applied as the server applies a flight after the latest.
 *
 * @param count - Flights flown.
 * @param withoutTach - Which flights log no tach.
 * @param dayOf - The day each flight is flown on, counted from the first;
 *   its index by default.
 * @returns The workspace holding them, and the flights in creation order.
 */
export function flownLine(
  count: number,
  withoutTach = (_i: number) => false,
  dayOf = (i: number) => i,
) {
  const s = demoSnapshot();
  s.discrepancies = [];
  s.inspections = [];
  const flights: Flight[] = [];
  for (let i = 0; i < count; i++) {
    const a = s.aircraft[0];
    const input = flightInput(a, FIRST_FLIGHT + dayOf(i) * DAY_MS);
    if (withoutTach(i)) delete input.tachOn;
    const flight: Flight = {
      ...input,
      uuid: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
      authorId: s.user.id,
      submittedAt: 0,
      status: "accepted",
      hobbsOff: a.currentHobbs,
      tachOff: a.currentTach,
    };
    flights.push(flight);
    s.aircraft[0] = applyFlight(a, flight);
  }
  s.flights = [...flights];
  return { s, flights };
}

/**
 * Logged late, two hours after `flight`, with its closing readings: held as
 * backdated, and it fits before the next flight.
 */
export function heldAfter(s: Snapshot, flight: Flight): Flight {
  const a = s.aircraft[0];
  return {
    ...flight,
    uuid: "11111111-1111-4111-8111-111111111111",
    startTime: new Date(startOf(flight) + 2 * HOUR * 1000).toISOString(),
    status: "review",
    reviewReason:
      "Backdated or duplicate-time flight requires a chronology review.",
    hobbsOff: a.currentHobbs,
    tachOff: a.currentTach,
  };
}

/** The review that accepts `flight` with its entries as logged. */
export function acceptAsLogged(flight: Flight): FlightReview {
  const { uuid: _uuid, authorId: _author, submittedAt: _at, ...rest } = flight;
  const {
    status: _status,
    reviewReason: _reason,
    hobbsOff: _hobbs,
    tachOff: _tach,
    ...input
  } = rest;
  return { uuid: flight.uuid, decision: "accept", reason: REASON, input };
}

/** Stored before 2026-11-03: every counter, with no record of what changed. */
export function legacyChange(s: Snapshot) {
  const a = s.aircraft[0];
  return {
    at: new Date(Date.parse(a.latestFlightAt!) + 1).toISOString(),
    meter: a.meter,
    adjustmentSeconds: a.adjustmentSeconds,
    currentHobbs: a.currentHobbs,
    currentTach: a.currentTach,
    cycles: a.cycles,
    landings: a.landings,
  };
}

/**
 * An administrator set the landings five higher just before `flight`, the
 * latest one, as the aircraft save records it.
 */
export function landingsChange(s: Snapshot, flight: Flight) {
  const landingsBefore = s.aircraft[0].landings - 1;
  return {
    ...legacyChange(s),
    at: new Date(startOf(flight) - 1).toISOString(),
    landings: landingsBefore + 5,
    changed: ["landings" as const],
    previous: { landings: landingsBefore },
  };
}

/**
 * The flights reviewReplayDocs loads for `review`: the latest accepted flight
 * before the change, the reviewed flight, those in the change's span, then
 * later flights in start order, asking the replay again at doubling counts
 * once a start instant is read whole, and once after the last.
 *
 * @returns The window, or undefined when the server would load every flight.
 */
export function loaderWindow(
  s: Snapshot,
  review: FlightReview,
): LoadedWindow | undefined {
  const flight = s.flights.find((f) => f.uuid === review.uuid)!;
  const after = reviewedFlight(flight, review);
  const span = changeSpan(flight, after);
  const latest = lastAcceptedInIndexOrder(s.flights, Infinity);
  const checkpoint = lastAcceptedInIndexOrder(
    s.flights,
    span?.from ?? Infinity,
  );
  const loaded = new Set([flight, ...(checkpoint ? [checkpoint] : [])]);
  for (const f of s.flights) if (span && within(f, span)) loaded.add(f);
  const window = () => ({
    flights: s.flights.filter((f) => loaded.has(f)),
    latest,
  });
  const ask = () => needOf(s.aircraft[0], window(), after);
  const need =
    ask() === "more" && span ? streamLater(s, span, loaded, ask) : ask();
  return need === "settled" ? window() : undefined;
}

/**
 * What `run` returns, or the Error it throws.
 */
export function outcomeOf<T>(run: () => T): { value?: T; error?: Error } {
  try {
    return { value: run() };
  } catch (error) {
    if (error instanceof Error) return { error };
    throw error;
  }
}

function streamLater(
  s: Snapshot,
  span: ReplaySpan,
  loaded: Set<Flight>,
  ask: () => string,
) {
  let streamed = 0;
  let next = 1;
  let previous = Number.NaN;
  for (const row of laterInIndexOrder(s.flights, span.through)) {
    if (streamed >= next && startOf(row) !== previous) {
      next *= 2;
      const need = ask();
      if (need !== "more") return need;
    }
    loaded.add(row);
    streamed++;
    previous = startOf(row);
  }
  return ask();
}

// A refusal settles it too: the review raises it with these flights.
function needOf(aircraft: Aircraft, window: LoadedWindow, after: Flight) {
  try {
    const { kind } = replayFromCheckpoint(
      aircraft,
      window.flights,
      after,
      window.latest,
    );
    return kind === "replayed" ? "settled" : kind;
  } catch (error) {
    if (error instanceof Error) return "settled";
    throw error;
  }
}

function within(f: Flight, span: ReplaySpan) {
  return startOf(f) >= span.from && startOf(f) <= span.through;
}

function laterInIndexOrder(flights: Flight[], through: number) {
  return flights.filter((f) => startOf(f) > through).sort(inIndexOrder);
}

// What the start index read newest first finds: the last accepted flight
// starting before `before`.
function lastAcceptedInIndexOrder(flights: Flight[], before: number) {
  return flights
    .filter((f) => f.status === "accepted" && startOf(f) < before)
    .sort(inIndexOrder)
    .at(-1);
}

// The start index's order: by start, then by uuid as code units.
function inIndexOrder(a: Flight, b: Flight) {
  return (
    startOf(a) - startOf(b) || Number(a.uuid > b.uuid) - Number(a.uuid < b.uuid)
  );
}

function flightInput(a: Aircraft, start: number): FlightInput {
  return {
    aircraftUuid: a.uuid,
    pilotId: "demo-admin",
    startTime: new Date(start).toISOString(),
    hobbsOn: a.currentHobbs + HOUR,
    tachOn: a.currentTach + HOUR,
    landings: 1,
    cycles: 1,
    origin: "AAA",
    destination: "BBB",
    operation: "Private (Part 91)",
    flightRules: "VFR",
    remarks: "",
    discrepancy: "",
  };
}

function startOf(flight: Flight) {
  return Date.parse(flight.startTime);
}
