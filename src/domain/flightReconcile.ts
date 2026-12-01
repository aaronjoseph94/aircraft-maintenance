/**
 * Responsibility: Compares an aircraft's stored totals and its accepted
 *   flights' starting readings with a replay of every flight, a page of
 *   flights at a time, and lists what differs; it changes nothing.
 * Layer: Domain. Pure functions; no I/O, no React.
 * Dependencies: zod, ./model, ./fleet (types), ./flights, ./rejection.
 *
 * A bounded flight review (./flightReplay) keeps the stored totals past its
 * window, so a total an older release or a restore left wrong would stay
 * wrong unseen. This shows it. A counter change cannot correct it: it would
 * take `previous` from the wrong stored total, which every later full replay
 * then refuses.
 */
import { ZodError } from "zod";
import type { Aircraft, Flight } from "./model";
import type { AircraftCounterEvent } from "./fleet";
import {
  baselineState,
  explicitEvent,
  replayChronology,
  resequencedFlights,
} from "./flights";
import { Rejection } from "./rejection";

// The totals a replay of every flight derives.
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

type Replayed = ReturnType<typeof replayChronology>;

/** Where a reconcile of one aircraft stands between pages; JSON-safe. */
export interface ReconcileProgress {
  /** The replayed aircraft after the flights already compared. */
  state: Aircraft;
  /** The start, in epoch ms, of the last flight compared; null before any. */
  after: number | null;
}

/** A stored value that differs from a replay of every flight. */
export interface TotalsDifference {
  /** The flight whose starting reading differs; absent for a total. */
  flightUuid?: string;
  /** A starting reading such as "hobbsOff", or a total such as "landings". */
  field: string;
  stored: number | string | null;
  replayed: number | string | null;
}

/** What one page of an aircraft's flights showed. */
export interface ReconcilePage {
  /** Where the next page starts from. */
  progress: ReconcileProgress;
  /** Each starting reading on the page that differs, then on the last page
   * each total: the meters, landings, cycles, time source, adjustment and
   * latest flight time, in that order. */
  differences: TotalsDifference[];
  /** Why the stored flights do not replay, when they do not; nothing after
   * that point is compared. */
  refusal?: string;
}

/**
 * Replays the next page of an aircraft's stored flights, as a replay of
 * every flight would (counter changes recorded before 2026-11-03 worked out
 * from the replay), and lists the stored values that differ.
 *
 * @param aircraft - The aircraft as stored.
 * @param progress - The previous page's progress; null for the first page.
 * @param flights - The next stored flights in the start index's order (by
 *   start, then uuid); only accepted ones replay.
 * @param last - Whether no flight follows; the totals are then compared.
 * @returns The page's differences and where the next page starts.
 */
export function reconcileFlights(
  aircraft: Aircraft,
  progress: ReconcileProgress | null,
  flights: Flight[],
  last: boolean,
): ReconcilePage {
  const start = progress ?? { state: baselineState(aircraft), after: null };
  const events = pageEvents(aircraft, start.after, flights, last);
  try {
    const replayed = replayPage(start.state, flights, events);
    return {
      progress: { state: replayed.aircraft, after: lastStart(flights, start) },
      differences: [
        ...startDifferences(flights, replayed),
        ...(last ? totalDifferences(aircraft, replayed.aircraft) : []),
      ],
    };
  } catch (error) {
    if (error instanceof Rejection)
      return { progress: start, differences: [], refusal: error.message };
    if (error instanceof ZodError)
      return { progress: start, differences: [], refusal: UNPARSED };
    throw error;
  }
}

const UNPARSED = "A stored flight no longer parses.";

// The counter changes from the previous page's last flight (one at that
// instant follows it) up to this page's last; the last page takes the rest.
function pageEvents(
  aircraft: Aircraft,
  after: number | null,
  flights: Flight[],
  last: boolean,
): AircraftCounterEvent[] {
  const until = last ? Infinity : Math.max(...flights.map(startOf));
  return [...(aircraft.counterEvents ?? [])]
    .sort((a, b) => atOf(a) - atOf(b))
    .filter((e) => (after === null || atOf(e) >= after) && atOf(e) < until);
}

// Each counter change is made explicit from the replay's counters just before
// it, as rebuildFlights does from the stored flights, so the page replays in
// runs that end at each change.
function replayPage(
  start: Aircraft,
  flights: Flight[],
  events: AircraftCounterEvent[],
): Replayed {
  let state = start;
  let from = -Infinity;
  const rebuilt: Flight[] = [];
  for (const event of events) {
    const before = flights.filter(
      (f) => startOf(f) > from && startOf(f) <= atOf(event),
    );
    const run = replayChronology(state, before, []);
    const change = explicitEvent(event, run.aircraft);
    state = replayChronology(run.aircraft, [], [change]).aircraft;
    rebuilt.push(...run.flights);
    from = atOf(event);
  }
  const rest = replayChronology(
    state,
    flights.filter((f) => startOf(f) > from),
    [],
  );
  return { aircraft: rest.aircraft, flights: [...rebuilt, ...rest.flights] };
}

function startDifferences(
  flights: Flight[],
  replayed: Replayed,
): TotalsDifference[] {
  return resequencedFlights(flights, replayed.flights).flatMap((change) =>
    Object.keys(change.before).map((field) => ({
      flightUuid: change.flight.uuid,
      field,
      stored: change.before[field as keyof typeof change.before] ?? null,
      replayed: change.after[field as keyof typeof change.after] ?? null,
    })),
  );
}

function totalDifferences(
  stored: Aircraft,
  replayed: Aircraft,
): TotalsDifference[] {
  return TOTALS.filter((field) => stored[field] !== replayed[field]).map(
    (field) => ({
      field,
      stored: stored[field] ?? null,
      replayed: replayed[field] ?? null,
    }),
  );
}

function lastStart(flights: Flight[], start: ReconcileProgress) {
  return flights.length ? Math.max(...flights.map(startOf)) : start.after;
}

function startOf(flight: Flight) {
  return Date.parse(flight.startTime);
}

function atOf(event: { at: string }) {
  return Date.parse(event.at);
}
