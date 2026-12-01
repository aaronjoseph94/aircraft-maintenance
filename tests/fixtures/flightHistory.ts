/**
 * Responsibility: Builds seeded random flight histories through the app's own
 *   write paths (submissions, counter changes, reviews replayed in full) and
 *   random reviews of them, with the full replay as the oracle.
 * Layer: Test. Fixture for vitest suites; never shipped in the build.
 * Dependencies: src/data/demo.ts, src/domain (flightSubmission, fleet,
 *   flights, flightReview, model, rejection).
 *
 * Each history is what the server would hold after that sequence, so it is a
 * fair input for a replay that trusts what is stored.
 */
import { demoSnapshot } from "../../src/data/demo";
import { submitOperation } from "../../src/domain/flightSubmission";
import { aircraftInputSchema, applyFleet } from "../../src/domain/fleet";
import {
  assertPlausibleStart,
  rebuildFlights,
  resequencedFlights,
  validateFlight,
} from "../../src/domain/flights";
import type { FlightReview } from "../../src/domain/flightReview";
import {
  flightInputSchema,
  type Aircraft,
  type Flight,
  type FlightInput,
  type Snapshot,
} from "../../src/domain/model";
import { Rejection } from "../../src/domain/rejection";

const TENTH = 360;
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const HISTORY_START = Date.parse("2019-03-01T08:00:00Z");
const REASON = "Checked against the paper log";
const ENTRIES = Object.keys(flightInputSchema.shape) as (keyof FlightInput)[];
const METER_ENTRIES = [
  "hobbsOn",
  "tachOn",
  "cyclicHobbsOn",
  "flightTimeLogOn",
] as const;
const METER_OF_ENTRY = {
  hobbsOn: "hobbs",
  tachOn: "tach",
  cyclicHobbsOn: "cyclic",
  flightTimeLogOn: "flightTimeLog",
} as const;
const READING_OF_ENTRY = {
  hobbsOn: "currentHobbs",
  tachOn: "currentTach",
  cyclicHobbsOn: "currentCyclicHobbs",
  flightTimeLogOn: "currentFlightTimeLog",
} as const;

/** A seeded source of random choices, so a failing history can be rebuilt. */
export interface Random {
  next(): number;
  int(min: number, max: number): number;
  chance(p: number): boolean;
  pick<T>(items: readonly T[]): T;
}

/** A history being built: the workspace, its random source and its clock. */
export interface FlightHistory {
  s: Snapshot;
  random: Random;
  clock: number;
}

/** What a review stores when the aircraft's flights are replayed in full. */
export interface FullReview {
  aircraft: Aircraft;
  /** Every flight of the workspace as the review leaves it stored. */
  flights: Flight[];
  /** The other flights whose starting readings moved, as audited. */
  resequenced: { uuid: string; before: string; after: string }[];
}

/**
 * A mulberry32 generator with the helpers the histories use.
 *
 * @param seed - Any 32-bit integer.
 */
export function seededRandom(seed: number): Random {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (min: number, max: number) =>
    min + Math.floor(next() * (max - min + 1));
  return {
    next,
    int,
    chance: (p) => next() < p,
    pick: (items) => items[int(0, items.length - 1)],
  };
}

/**
 * A random history of one aircraft: flights logged in order, late and offline,
 * held and rejected, counter changes, and reviews that correct readings and
 * move dates, each stored as the server stores it.
 *
 * @param seed - The history's seed.
 * @returns The history; `s.aircraft[0]` is its aircraft.
 */
export function buildHistory(seed: number): FlightHistory {
  const random = seededRandom(seed);
  const h: FlightHistory = { s: world(random), random, clock: HISTORY_START };
  const steps = random.int(6, 40);
  for (let step = 0; step < steps; step++) takeStep(h);
  if (random.chance(0.08)) stripChangedCounters(h.s);
  return h;
}

/**
 * A random review of one of the history's flights: accept or reject, with
 * corrected readings, landings, cycles or a moved date. Only reviews whose
 * entries the review itself accepts are returned, so any refusal comes from
 * the replay.
 *
 * @returns The review, or undefined when the draw was not a valid entry.
 */
export function randomReview(h: FlightHistory): FlightReview | undefined {
  const flights = h.s.flights;
  if (!flights.length) return undefined;
  const held = flights.filter((f) => f.status === "review");
  const flight =
    held.length && h.random.chance(0.5)
      ? h.random.pick(held)
      : h.random.pick(flights);
  const input = correctedInput(h, flight);
  if (!isValidEntry(aircraftOf(h.s), input)) return undefined;
  return {
    uuid: flight.uuid,
    decision: h.random.chance(0.75) ? "accept" : "reject",
    reason: REASON,
    input,
  };
}

/**
 * The review as it was before the bounded replay: every flight of the
 * aircraft replayed from the baseline, the reviewed one replaced.
 *
 * @param s - The workspace.
 * @param review - The review.
 * @returns What it stores.
 * @throws {Rejection} The replay's refusal, as the review shows it.
 */
export function reviewInFull(s: Snapshot, review: FlightReview): FullReview {
  const aircraft = aircraftOf(s);
  const flight = s.flights.find((f) => f.uuid === review.uuid)!;
  const next = reviewedVersion(flight, review);
  const stored = s.flights.filter((f) => f.aircraftUuid === aircraft.uuid);
  const replaced = stored.map((f) => (f.uuid === next.uuid ? next : f));
  const rebuilt = asRefusal(() => rebuildFlights(aircraft, replaced, stored));
  const corrected = rebuilt.flights.find((f) => f.uuid === next.uuid);
  const reviewed: Flight = {
    ...next,
    hobbsOff: corrected?.hobbsOff ?? flight.hobbsOff,
    tachOff: corrected?.tachOff ?? flight.tachOff,
    cyclicHobbsOff: corrected?.cyclicHobbsOff ?? flight.cyclicHobbsOff,
    flightTimeLogOff: corrected?.flightTimeLogOff ?? flight.flightTimeLogOff,
  };
  return {
    aircraft: rebuilt.aircraft,
    flights: s.flights.map((f) =>
      f.uuid === next.uuid
        ? reviewed
        : (rebuilt.flights.find((r) => r.uuid === f.uuid) ?? f),
    ),
    resequenced: resequencedFlights(stored, rebuilt.flights, next.uuid).map(
      (change) => ({
        uuid: change.flight.uuid,
        before: JSON.stringify(change.before),
        after: JSON.stringify(change.after),
      }),
    ),
  };
}

/**
 * The flight as a review stores it: its corrected entries (an entry the input
 * leaves out is cleared), the decision and the reason.
 */
export function reviewedVersion(flight: Flight, review: FlightReview): Flight {
  const cleared = ENTRIES.filter(
    (key) => review.input[key] === undefined && flight[key] !== undefined,
  );
  return {
    ...flight,
    ...review.input,
    ...Object.fromEntries(cleared.map((key) => [key, undefined])),
    status: review.decision === "accept" ? "accepted" : "rejected",
    reviewReason: review.reason,
  };
}

/** The history's aircraft. */
export function aircraftOf(s: Snapshot): Aircraft {
  return s.aircraft[0];
}

// The demo program with one aircraft and nothing grounding it, whose optional
// meters and time source are drawn.
function world(random: Random): Snapshot {
  const s = demoSnapshot();
  const opening = s.aircraft[0];
  const helicopter = random.chance(0.4);
  const flightTimeLog = random.chance(0.4);
  const cyclic = helicopter ? random.int(100, 9000) * TENTH : undefined;
  const log = flightTimeLog ? random.int(100, 9000) * TENTH : undefined;
  const meters: Aircraft["meter"][] = ["hobbs", "tach"];
  if (helicopter) meters.push("cyclic");
  if (flightTimeLog) meters.push("flightTimeLog");
  const meter = random.pick(meters);
  s.aircraft = [
    {
      ...opening,
      helicopter,
      flightTimeLog,
      meter,
      baselineMeter: random.chance(0.5) ? meter : undefined,
      currentCyclicHobbs: cyclic,
      baselineCyclicHobbs: cyclic,
      currentFlightTimeLog: log,
      baselineFlightTimeLog: log,
    },
  ];
  s.discrepancies = [];
  s.inspections = [];
  s.management = [];
  s.airworthiness = [];
  return s;
}

function takeStep(h: FlightHistory) {
  const roll = h.random.next();
  if (roll < 0.45) logFlight(h);
  else if (roll < 0.55) logLateLeg(h);
  else if (roll < 0.63) logOfflineChain(h);
  else if (roll < 0.73) changeCounters(h);
  else storeReview(h);
}

// A flight logged after the latest, now and then backdated, low, very long or
// against a stale aircraft version, so the server holds it.
function logFlight(h: FlightHistory) {
  const a = aircraftOf(h.s);
  h.clock += h.random.int(1, 72) * HOUR_MS;
  const start = h.random.chance(0.1)
    ? h.clock - h.random.int(2, 400) * DAY_MS
    : h.clock;
  const input = flightFrom(h, a, start, h.random.int(1, 30) * TENTH);
  if (h.random.chance(0.05)) input.hobbsOn = a.currentHobbs - TENTH;
  if (h.random.chance(0.03)) input.hobbsOn = a.currentHobbs + 250 * TENTH;
  const base = h.random.chance(0.05) ? a.version - 1 : a.version;
  submit(h, input, base, h.clock + HOUR_MS);
}

// A pilot's flight that syncs after the next one, whose closing readings
// already include it: the late one is held as backdated and fits between.
function logLateLeg(h: FlightHistory) {
  const a = aircraftOf(h.s);
  h.clock += h.random.int(2, 48) * HOUR_MS;
  const first = h.random.int(1, 20) * TENTH;
  const second = h.random.int(1, 20) * TENTH;
  const late = flightFrom(h, a, h.clock, first);
  const later = flightFrom(h, a, h.clock + 3 * HOUR_MS, first + second);
  submit(h, later, a.version, h.clock + 6 * HOUR_MS);
  submit(h, late, a.version, h.clock + 7 * HOUR_MS);
  h.clock += 7 * HOUR_MS;
}

// Two legs logged offline by one pilot: the second expects the first applied,
// so it is held when the first is.
function logOfflineChain(h: FlightHistory) {
  const a = aircraftOf(h.s);
  h.clock += h.random.int(2, 48) * HOUR_MS;
  const first = flightFrom(h, a, h.clock, h.random.int(1, 20) * TENTH);
  if (h.random.chance(0.4)) first.hobbsOn = a.currentHobbs + 250 * TENTH;
  const second = flightFrom(
    h,
    { ...a, ...readingsAfter(a, first) },
    h.clock + 3 * HOUR_MS,
    h.random.int(1, 20) * TENTH,
  );
  submit(h, first, a.version, h.clock + 8 * HOUR_MS);
  submit(h, second, a.version + 1, h.clock + 8 * HOUR_MS);
  h.clock += 8 * HOUR_MS;
}

// What an aircraft reads after a flight, for the next leg's readings.
function readingsAfter(a: Aircraft, input: FlightInput): Partial<Aircraft> {
  return Object.fromEntries(
    METER_ENTRIES.map((entry) => [
      READING_OF_ENTRY[entry],
      input[entry] ?? a[READING_OF_ENTRY[entry]],
    ]),
  );
}

// An administrator corrects some counters, now and then the time source or
// the total time adjustment, through the aircraft save.
function changeCounters(h: FlightHistory) {
  const a = aircraftOf(h.s);
  h.clock += h.random.int(1, 48) * HOUR_MS;
  const changes: Partial<Aircraft> = {};
  for (const entry of METER_ENTRIES) {
    const reading = a[READING_OF_ENTRY[entry]];
    if (reading !== undefined && h.random.chance(0.3))
      Object.assign(changes, {
        [READING_OF_ENTRY[entry]]: reading + h.random.int(-5, 30) * TENTH,
      });
  }
  if (h.random.chance(0.25)) changes.landings = a.landings + h.random.int(1, 9);
  if (h.random.chance(0.25)) changes.cycles = a.cycles + h.random.int(1, 9);
  if (h.random.chance(0.2)) changes.meter = h.random.pick(availableMeters(a));
  if (h.random.chance(0.15))
    changes.adjustmentSeconds = h.random.int(0, 50) * TENTH;
  attempt(() =>
    applyFleet(
      h.s,
      {
        requestUuid: uuidFrom(h.random),
        reason: "Verified aircraft records",
        action: "aircraft.save",
        aircraft: { ...aircraftInputSchema.parse(a), ...changes },
      },
      h.clock,
    ),
  );
}

function availableMeters(a: Aircraft): Aircraft["meter"][] {
  return METER_ENTRIES.filter(
    (entry) => a[READING_OF_ENTRY[entry]] !== undefined,
  ).map((entry) => METER_OF_ENTRY[entry]);
}

// A review stored as the server stored it before the bounded replay, so later
// reviews meet corrected, moved and rejected flights.
function storeReview(h: FlightHistory) {
  const review = randomReview(h);
  if (!review) return;
  const reviewed = attempt(() => reviewInFull(h.s, review));
  if (!reviewed) return;
  h.s.aircraft = [reviewed.aircraft];
  h.s.flights = reviewed.flights;
}

// Stored before 2026-11-03: counter changes without the counters they changed.
function stripChangedCounters(s: Snapshot) {
  const a = aircraftOf(s);
  s.aircraft = [
    {
      ...a,
      counterEvents: a.counterEvents?.map(
        ({ changed: _changed, previous: _previous, ...event }) => event,
      ),
    },
  ];
}

// A flight from the aircraft's readings: the time source always, the other
// meters it keeps most of the time.
function flightFrom(
  h: FlightHistory,
  a: Aircraft,
  start: number,
  seconds: number,
): FlightInput {
  const input: FlightInput = {
    aircraftUuid: a.uuid,
    pilotId: h.s.user.id,
    startTime: new Date(start).toISOString(),
    landings: h.random.int(0, 3),
    cycles: h.random.int(0, 2),
    origin: "AAA",
    destination: "BBB",
    operation: "Private (Part 91)",
    flightRules: "VFR",
    remarks: "",
    discrepancy: "",
  };
  for (const entry of METER_ENTRIES) {
    const reading = a[READING_OF_ENTRY[entry]];
    const keeps = METER_OF_ENTRY[entry] === a.meter || h.random.chance(0.75);
    if (reading !== undefined && keeps) input[entry] = reading + seconds;
  }
  return input;
}

function submit(
  h: FlightHistory,
  input: FlightInput,
  baseVersion: number,
  now: number,
) {
  const submitted = attempt(() =>
    submitOperation(
      h.s,
      {
        kind: "flight",
        programUuid: "demo-program",
        uuid: uuidFrom(h.random),
        authorId: h.s.user.id,
        baseVersion,
        input,
      },
      { now, today: new Date(now).toISOString().slice(0, 10) },
    ),
  );
  const changes = submitted?.changes;
  if (changes?.flight) h.s.flights.push(changes.flight);
  if (changes?.aircraft) h.s.aircraft = [changes.aircraft];
}

// The flight's entries with random corrections: readings, landings, cycles, a
// dropped optional meter, and a start moved earlier or later, sometimes onto
// or just past another flight's.
function correctedInput(h: FlightHistory, flight: Flight): FlightInput {
  const input = Object.fromEntries(
    ENTRIES.filter((key) => flight[key] !== undefined).map((key) => [
      key,
      flight[key],
    ]),
  ) as FlightInput;
  if (h.random.chance(0.4)) input.startTime = movedStart(h, flight);
  if (h.random.chance(0.25) && input.hobbsOn !== undefined)
    input.hobbsOn += h.random.int(-3, 3) * TENTH;
  if (h.random.chance(0.15) && input.tachOn !== undefined)
    input.tachOn += h.random.int(-3, 3) * TENTH;
  if (h.random.chance(0.1)) delete input.tachOn;
  if (h.random.chance(0.2)) input.landings = h.random.int(0, 4);
  if (h.random.chance(0.15)) input.cycles = h.random.int(0, 3);
  return input;
}

function movedStart(h: FlightHistory, flight: Flight): string {
  const other = h.random.pick(h.s.flights).startTime;
  const roll = h.random.next();
  if (roll < 0.15) return other;
  if (roll < 0.45) return new Date(Date.parse(other) + 60_000).toISOString();
  const shift = h.random.int(-30 * 24, 30 * 24) * HOUR_MS;
  return new Date(Date.parse(flight.startTime) + shift).toISOString();
}

function isValidEntry(aircraft: Aircraft, input: FlightInput): boolean {
  return (
    attempt(() => {
      validateFlight(aircraft, input);
      assertPlausibleStart(input);
      return true;
    }) ?? false
  );
}

// Mirrors the review: a plain Error from the replay is shown as a refusal.
function asRefusal<T>(run: () => T): T {
  try {
    return run();
  } catch (error) {
    if (error instanceof Error && error.constructor === Error)
      throw new Rejection(error.message);
    throw error;
  }
}

// A refused step changes nothing, as the server stores nothing for it.
function attempt<T>(run: () => T): T | undefined {
  try {
    return run();
  } catch (error) {
    if (error instanceof Error) return undefined;
    throw error;
  }
}

function uuidFrom(random: Random): string {
  const hex = (length: number) =>
    Array.from({ length }, () => random.int(0, 15).toString(16)).join("");
  return `${hex(8)}-${hex(4)}-4${hex(3)}-8${hex(3)}-${hex(12)}`;
}
