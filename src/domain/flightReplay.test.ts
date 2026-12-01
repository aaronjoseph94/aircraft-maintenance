/**
 * Responsibility: Pins that a review stores exactly what replaying every flight
 *   of the aircraft stored, on seeded random histories, given every flight
 *   or the window the server's loader reads: totals, each flight's status and
 *   starting readings, the audited moves and every refusal.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: ./flightReplay, ./flightReview, ./model,
 *   tests/fixtures/flightHistory.ts, tests/fixtures/dailyFlights.ts.
 *
 * The histories are built through the app's own write paths, so they hold
 * what the server would. A failing seed rebuilds the same history.
 */
import { describe, expect, it } from "vitest";
import { latestAccepted, replayFromCheckpoint } from "./flightReplay";
import {
  reviewFlight,
  reviewedFlight,
  type FlightReview,
  type LoadedWindow,
} from "./flightReview";
import type { Flight, Snapshot } from "./model";
import {
  buildHistory,
  randomReview,
  reviewInFull,
  type FullReview,
} from "../../tests/fixtures/flightHistory";
import { loaderWindow, outcomeOf } from "../../tests/fixtures/dailyFlights";

const HISTORIES = 250;
const REVIEWS_PER_HISTORY = 6;
// About 2.5 s alone, but it has taken 7.7 s on a loaded shared machine.
const HISTORIES_TIMEOUT_MS = 60_000;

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

  it(
    "on every random history, with every flight or the server's",
    () => {
      for (let seed = 1; seed <= HISTORIES; seed++) compareHistory(seed, tally);
    },
    HISTORIES_TIMEOUT_MS,
  );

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

function compareHistory(seed: number, tally: Tally) {
  const h = buildHistory(seed);
  for (let n = 0; n < REVIEWS_PER_HISTORY; n++) {
    const review = randomReview(h);
    if (!review) continue;
    countCase(h.s, review, tally);
    const label = `seed ${seed}, review ${n}`;
    const outcome = compareReview(h.s, review, undefined, label);
    const window = loaderWindow(h.s, review);
    expect(compareReview(h.s, review, window, label)).toBe(outcome);
    tally[outcome]++;
  }
}

function countCase(s: Snapshot, review: FlightReview, tally: Tally) {
  const flight = s.flights.find((f) => f.uuid === review.uuid)!;
  if (review.input.startTime !== flight.startTime) tally.movedDate++;
  if (flight.status === "accepted") tally.acceptedBefore++;
  if (review.decision === "reject") tally.rejected++;
  if (s.aircraft[0].counterEvents?.length) tally.counterChanges++;
  const after = reviewedFlight(flight, review);
  const bounded = outcomeOf(() =>
    replayFromCheckpoint(
      s.aircraft[0],
      s.flights,
      after,
      latestAccepted(s.flights),
    ),
  );
  if (bounded.error || bounded.value?.kind === "replayed") tally.bounded++;
  tally.loaded += (loaderWindow(s, review)?.flights ?? s.flights).length;
  tally.held += s.flights.length;
}

// The review, given every flight or a loaded window, against the full replay
// on every flight; the changes are stored on every flight, as the server
// patches its rows.
function compareReview(
  s: Snapshot,
  review: FlightReview,
  window: LoadedWindow | undefined,
  label: string,
): "stored" | "refused" {
  const expected = outcomeOf(() => reviewInFull(s, review));
  const actual = outcomeOf(() => reviewFlight(s, review, window));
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
