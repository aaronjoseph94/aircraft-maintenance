/**
 * Responsibility: Pins that a review stores exactly what replaying every flight
 *   of the aircraft stored, on seeded random histories and on the flights the
 *   server loads for it: totals, each flight's status and starting readings,
 *   the audited moves and every refusal; and when the bounded replay asks for
 *   more flights or for all of them.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: ./flightReplay, ./flightReview, ./flights, ./model,
 *   src/data/demo.ts, tests/fixtures/flightHistory.ts.
 *
 * The histories are built through the app's own write paths, so they hold
 * what the server would. A failing seed rebuilds the same history.
 */
import { describe, expect, it } from "vitest";
import { demoSnapshot } from "../data/demo";
import {
  changeSpan,
  replayFromCheckpoint,
  type CheckpointReplay,
} from "./flightReplay";
import {
  reviewFlight,
  reviewedFlight,
  type FlightReview,
} from "./flightReview";
import { applyFlight } from "./flights";
import type { Aircraft, Flight, FlightInput, Snapshot } from "./model";
import {
  buildHistory,
  randomReview,
  reviewInFull,
  type FullReview,
} from "../../tests/fixtures/flightHistory";

const HISTORIES = 250;
const REVIEWS_PER_HISTORY = 6;
const HOUR = 3600;
const DAY_MS = 86_400_000;
const REASON = "Checked against the paper log";

/** How many compared reviews had each outcome, so the run is not vacuous. */
interface Tally {
  stored: number;
  refused: number;
  movedDate: number;
  acceptedBefore: number;
  rejected: number;
  counterChanges: number;
  /** Reviews the bounded replay answered without every flight. */
  bounded: number;
  /** Flights the server would load, and flights the aircraft has. */
  loaded: number;
  held: number;
}

describe("a review stores what the full replay stored", () => {
  const tally: Tally = {
    stored: 0,
    refused: 0,
    movedDate: 0,
    acceptedBefore: 0,
    rejected: 0,
    counterChanges: 0,
    bounded: 0,
    loaded: 0,
    held: 0,
  };

  it("on every random history, with every flight or the server's", () => {
    for (let seed = 1; seed <= HISTORIES; seed++) compareHistory(seed, tally);
  });

  it("meets every case the histories are meant to cover", () => {
    expect(tally.stored).toBeGreaterThan(300);
    expect(tally.refused).toBeGreaterThan(100);
    expect(tally.movedDate).toBeGreaterThan(200);
    expect(tally.acceptedBefore).toBeGreaterThan(200);
    expect(tally.rejected).toBeGreaterThan(100);
    expect(tally.counterChanges).toBeGreaterThan(100);
  });

  it("answers most reviews from a window of the flights", () => {
    expect(tally.bounded).toBeGreaterThan(0.8 * (tally.stored + tally.refused));
    expect(tally.loaded).toBeLessThan(tally.held / 2);
  });
});

describe("the bounded replay", () => {
  it("replays from the flight before an old held flight to the next one", () => {
    const { s, flights } = flownLine(40);
    const held = heldAfter(s, flights[4]);
    s.flights.push(held);
    const review = acceptAsLogged(held);
    const changes = reviewFlight(
      { ...s, flights: serverRows(s, review) },
      review,
    );
    expect(changes.flights.map((f) => f.uuid)).toEqual([
      held.uuid,
      flights[5].uuid,
    ]);
    expect(changes.aircraft).toEqual(reviewInFull(s, review).aircraft);
    expect(changes.aircraft.landings).toBe(s.aircraft[0].landings + 1);
    expect(serverRows(s, review)).toHaveLength(3);
  });

  it("reaches the next flight that reads again a meter the review moves", () => {
    const { s, flights } = flownLine(12, (i) => i >= 5 && i <= 7);
    const held = {
      ...heldAfter(s, flights[4]),
      tachOn: flights[4].tachOn! + 360,
    };
    s.flights.push(held);
    const review = acceptAsLogged(held);
    const outcome = replay(s, reviewedFlight(held, review));
    expect(outcome.kind).toBe("replayed");
    expect(reviewFlight(s, review).flights.map((f) => f.uuid)).toEqual(
      [held, ...flights.slice(5, 9)].map((f) => f.uuid),
    );
    expect(reviewFlight(s, review).aircraft).toEqual(
      reviewInFull(s, review).aircraft,
    );
  });

  it("takes the time source the counter changes give, as the full replay does", () => {
    const { s, flights } = flownLine(12);
    s.aircraft[0] = { ...s.aircraft[0], baselineMeter: "tach" };
    const held = heldAfter(s, flights[4]);
    s.flights.push(held);
    const review = acceptAsLogged(held);
    expect(reviewFlight(s, review).aircraft).toEqual(
      reviewInFull(s, review).aircraft,
    );
    expect(reviewFlight(s, review).aircraft.meter).toBe("tach");
  });

  it("needs every flight when a counter change does not say what it changed", () => {
    const { s, flights } = flownLine(6);
    const held = heldAfter(s, flights[2]);
    s.flights.push(held);
    s.aircraft[0] = { ...s.aircraft[0], counterEvents: [legacyChange(s)] };
    expect(replay(s, held)).toEqual({ kind: "full" });
  });

  it("needs every flight when the checkpoint has no starting readings", () => {
    const { s, flights } = flownLine(6);
    const held = heldAfter(s, flights[2]);
    s.flights = s.flights.map((f) =>
      f === flights[2] ? { ...f, hobbsOff: undefined } : f,
    );
    s.flights.push(held);
    expect(replay(s, held)).toEqual({ kind: "full" });
  });

  it("needs every flight when the stored flights do not replay to their starts", () => {
    const { s, flights } = flownLine(6);
    const held = heldAfter(s, flights[2]);
    s.flights = s.flights.map((f) =>
      f === flights[3] ? { ...f, hobbsOff: f.hobbsOff! - HOUR } : f,
    );
    s.flights.push(held);
    expect(replay(s, held)).toEqual({ kind: "full" });
  });

  it("needs every flight when the latest flight does not end on the totals", () => {
    const { s, flights } = flownLine(6);
    const held = heldAfter(s, flights[4]);
    s.flights.push(held);
    s.aircraft[0] = {
      ...s.aircraft[0],
      currentTach: s.aircraft[0].currentTach + HOUR,
    };
    expect(replay(s, held)).toEqual({ kind: "full" });
  });

  it("asks for the next flight when the flights given stop short", () => {
    const { s, flights } = flownLine(6);
    const held = heldAfter(s, flights[2]);
    s.flights = [flights[2], held];
    expect(replay(s, held)).toEqual({ kind: "more" });
  });

  it("reaches past a later counter change that set the landings it moves", () => {
    const { s, flights } = flownLine(8);
    const changed: Aircraft = {
      ...s.aircraft[0],
      landings: s.aircraft[0].landings + 5,
      counterEvents: [landingsChange(s, flights[7])],
    };
    s.aircraft[0] = changed;
    const held = heldAfter(s, flights[1]);
    s.flights.push(held);
    const review = acceptAsLogged(held);
    const refusal = () =>
      reviewFlight({ ...s, flights: serverRows(s, review) }, review);
    expect(refusal).toThrow(/inconsistent with the aircraft counter change/);
    expect(refusal).toThrow(errorOf(() => reviewInFull(s, review)).message);
  });
});

function compareHistory(seed: number, tally: Tally) {
  const h = buildHistory(seed);
  for (let n = 0; n < REVIEWS_PER_HISTORY; n++) {
    const review = randomReview(h);
    if (!review) continue;
    countCase(h.s, review, tally);
    const label = `seed ${seed}, review ${n}`;
    const outcome = compareReview(h.s, h.s.flights, review, label);
    expect(compareReview(h.s, serverRows(h.s, review), review, label)).toBe(
      outcome,
    );
    tally[outcome]++;
  }
}

function countCase(s: Snapshot, review: FlightReview, tally: Tally) {
  const flight = s.flights.find((f) => f.uuid === review.uuid)!;
  if (review.input.startTime !== flight.startTime) tally.movedDate++;
  if (flight.status === "accepted") tally.acceptedBefore++;
  if (review.decision === "reject") tally.rejected++;
  if (s.aircraft[0].counterEvents?.length) tally.counterChanges++;
  const bounded = outcomeOf(() => replay(s, reviewedFlight(flight, review)));
  if (bounded.error || bounded.value?.kind === "replayed") tally.bounded++;
  tally.loaded += serverRows(s, review).length;
  tally.held += s.flights.length;
}

// The review on the given flights against the full replay on every flight;
// the changes are stored on every flight, as the server patches its rows.
function compareReview(
  s: Snapshot,
  flights: Flight[],
  review: FlightReview,
  label: string,
): "stored" | "refused" {
  const expected = outcomeOf(() => reviewInFull(s, review));
  const actual = outcomeOf(() => reviewFlight({ ...s, flights }, review));
  if (expected.error) {
    expect(actual.error, label).toBeDefined();
    expect(actual.error!.message, label).toBe(expected.error.message);
    expect(actual.error!.constructor, label).toBe(expected.error.constructor);
    return "refused";
  }
  expect(actual.error, label).toBeUndefined();
  const changes = actual.value!;
  const full = expected.value as FullReview;
  expect(changes.aircraft, label).toEqual(full.aircraft);
  expect(storedFlights(s, review.uuid, changes), label).toEqual(full.flights);
  expect(resequenced(changes.audit), label).toEqual(full.resequenced);
  return "stored";
}

// The flights convex/operations.ts loads for a review: the checkpoint, the
// reviewed flight, those in the change's span, then one later flight at a
// time in start order while the replay asks for more; every flight when it
// cannot be trusted. Kept in creation order, as the server returns them.
function serverRows(s: Snapshot, review: FlightReview): Flight[] {
  const flight = s.flights.find((f) => f.uuid === review.uuid)!;
  const after = reviewedFlight(flight, review);
  const span = changeSpan(flight, after);
  const from = span?.from ?? Infinity;
  const loaded = new Set([flight, ...checkpointOf(s.flights, from)]);
  for (const f of s.flights)
    if (span && startOf(f) >= from && startOf(f) <= span.through) loaded.add(f);
  const inOrder = () => s.flights.filter((f) => loaded.has(f));
  let outcome = settledOutcome(s, inOrder(), after);
  for (const f of laterInStartOrder(s.flights, span)) {
    if (outcome !== "more") break;
    loaded.add(f);
    outcome = settledOutcome(s, inOrder(), after);
  }
  return outcome === "replayed" ? inOrder() : s.flights;
}

function checkpointOf(flights: Flight[], from: number): Flight[] {
  const before = flights.filter(
    (f) => f.status === "accepted" && startOf(f) < from,
  );
  const latest = Math.max(...before.map(startOf));
  return before.filter((f) => startOf(f) === latest).slice(-1);
}

function laterInStartOrder(
  flights: Flight[],
  span: ReturnType<typeof changeSpan>,
) {
  if (!span) return [];
  return flights
    .filter((f) => startOf(f) > span.through)
    .sort((a, b) => startOf(a) - startOf(b) || a.uuid.localeCompare(b.uuid));
}

// A refusal settles it too: the review raises it with these flights.
function settledOutcome(s: Snapshot, flights: Flight[], after: Flight) {
  const outcome = outcomeOf(() =>
    replayFromCheckpoint(s.aircraft[0], flights, after),
  );
  return outcome.error ? "replayed" : outcome.value!.kind;
}

function replay(s: Snapshot, after: Flight): CheckpointReplay {
  return replayFromCheckpoint(s.aircraft[0], s.flights, {
    ...after,
    status: "accepted",
  });
}

// The workspace's flights as the demo stores a review's changes.
function storedFlights(
  s: Snapshot,
  uuid: string,
  changes: ReturnType<typeof reviewFlight>,
): Flight[] {
  return s.flights.map((f) =>
    f.uuid === uuid
      ? { ...f, ...changes.reviewed }
      : (changes.flights.find((r) => r.uuid === f.uuid) ?? f),
  );
}

function resequenced(audit: ReturnType<typeof reviewFlight>["audit"]) {
  return audit
    .filter((entry) => entry.action === "flight.resequenced")
    .map((entry) => ({
      uuid: entry.entityUuid,
      before: entry.before,
      after: entry.after,
    }));
}

// N206DF with a flight a day of one hour, one landing and one cycle, each
// applied as the server applies a flight after the latest.
// Flights for which `withoutTach` holds log no tach.
function flownLine(count: number, withoutTach = (_i: number) => false) {
  const s = demoSnapshot();
  s.discrepancies = [];
  s.inspections = [];
  const flights: Flight[] = [];
  for (let i = 0; i < count; i++) {
    const a = s.aircraft[0];
    const input = flightInput(a, Date.UTC(2024, 0, 1, 9) + i * DAY_MS);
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

// Logged late, two hours after `flight`, with its closing readings: held as
// backdated, and it fits before the next flight.
function heldAfter(s: Snapshot, flight: Flight): Flight {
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

function acceptAsLogged(flight: Flight): FlightReview {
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

// Stored before 2026-11-03: every counter, with no record of what changed.
function legacyChange(s: Snapshot) {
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

// An administrator set the landings five higher just before `flight`.
function landingsChange(s: Snapshot, flight: Flight) {
  const landingsBefore = s.aircraft[0].landings - 1;
  return {
    ...legacyChange(s),
    at: new Date(startOf(flight) - 1).toISOString(),
    landings: landingsBefore + 5,
    changed: ["landings" as const],
    previous: { landings: landingsBefore },
  };
}

function startOf(flight: Flight) {
  return Date.parse(flight.startTime);
}

function errorOf(run: () => unknown): Error {
  return outcomeOf(run).error!;
}

function outcomeOf<T>(run: () => T): { value?: T; error?: Error } {
  try {
    return { value: run() };
  } catch (error) {
    if (error instanceof Error) return { error };
    throw error;
  }
}
