/**
 * Responsibility: Replays an aircraft's accepted flights after one flight is
 *   reviewed, from the latest trusted checkpoint before the change to the
 *   first later flight the change no longer reaches.
 * Layer: Domain. Pure functions; no I/O, no React.
 * Dependencies: zod, ./model, ./flights, ./rejection.
 *
 * Replaying every flight (rebuildFlights) made a review grow with history
 * until it passed Convex's one-second limit (docs/history-paging.md). Stored
 * state already holds what a full replay derives: each accepted flight's
 * starting readings and the aircraft's totals are written only by a replay or
 * by applying a flight after the latest one.
 */
import { ZodError } from "zod";
import type { Aircraft, Flight } from "./model";
import {
  baselineState,
  isExplicitEvent,
  replayChronology,
  resequencedFlights,
  type ExplicitCounterEvent,
} from "./flights";
import { Rejection } from "./rejection";

const METERS = [
  ["hobbsOn", "currentHobbs"],
  ["tachOn", "currentTach"],
  ["cyclicHobbsOn", "currentCyclicHobbs"],
  ["flightTimeLogOn", "currentFlightTimeLog"],
] as const;
type Reading = (typeof METERS)[number][1];
const COUNTS = ["landings", "cycles"] as const;
type Count = (typeof COUNTS)[number];
// What the next flight starts from besides the counts.
const CARRIED = [
  ...METERS.map(([, reading]) => reading),
  "meter",
  "adjustmentSeconds",
  "latestFlightAt",
] as const;

const FULL = { kind: "full" } as const;
const MORE = { kind: "more" } as const;

/** Start times, in epoch ms, of a review's change to the accepted flights. */
export interface ReplaySpan {
  /** The earliest start the change reaches. */
  from: number;
  /** The latest start the change puts or takes a flight at. */
  through: number;
}

/**
 * A bounded replay's outcome: the replay, or what it needs first. "more": the
 * flights given stop before a settled flight and before the latest flight, so
 * it needs the aircraft's next stored flight after them. "full": what is
 * stored is not what a full replay gives, or counter changes lack what they
 * changed, so only a replay of every flight (rebuildFlights) can tell.
 */
export type CheckpointReplay =
  | { kind: "replayed"; aircraft: Aircraft; flights: Flight[] }
  | { kind: "more" }
  | { kind: "full" };

/** The stored flights and counter changes a bounded replay replays. */
interface ReplayWindow {
  /** The latest accepted flight before the change; none from the baseline. */
  checkpoint?: Flight;
  /** The stored accepted flights after it, through `settled`. */
  storedFlights: Flight[];
  /** The same with the reviewed flight as the review leaves it. */
  reviewedFlights: Flight[];
  /** The counter changes after the checkpoint and before `settled`. */
  events: ExplicitCounterEvent[];
  /** The first later flight the change no longer reaches, if given. */
  settled?: Flight;
}

type Replayed = ReturnType<typeof replayChronology>;

/**
 * When a review changes the accepted flights: at the flight's stored start if
 * it was accepted, and at its new start if it is accepted now. A start that
 * does not parse is left out, as the review refuses it before replaying.
 *
 * @param before - The flight as stored.
 * @param after - The flight as the review leaves it.
 * @returns The span, or undefined when neither version is accepted.
 */
export function changeSpan(
  before: Flight,
  after: Flight,
): ReplaySpan | undefined {
  const starts = [before, after]
    .filter((f) => f.status === "accepted")
    .map(startOf)
    .filter(Number.isFinite);
  if (!starts.length) return undefined;
  return { from: Math.min(...starts), through: Math.max(...starts) };
}

/**
 * Replays the aircraft's accepted flights after a review from the latest
 * accepted flight before the change, using its stored readings, up to the
 * first later flight past which nothing but the landings and cycles counted
 * on can differ. The replay of the stored flights in that window must give
 * back their stored starting readings, and a window that reaches the latest
 * flight must end on the aircraft's stored totals; otherwise "full".
 *
 * @param aircraft - The aircraft as stored.
 * @param stored - Its stored flights in creation order, the reviewed one
 *   among them: every one, or the checkpoint and each flight from the
 *   change's start in start order (see {@link changeSpan}), as far as given.
 * @param after - The reviewed flight as the review leaves it.
 * @returns Exactly what rebuildFlights returns, except that `flights` holds
 *   only the window's accepted flights, the only ones whose starting readings
 *   can change; or what the replay needs first.
 * @throws As rebuildFlights, for a refusal within the window.
 */
export function replayFromCheckpoint(
  aircraft: Aircraft,
  stored: Flight[],
  after: Flight,
): CheckpointReplay {
  const before = stored.find((f) => f.uuid === after.uuid);
  const events = sortedByTime(aircraft.counterEvents ?? []);
  if (!before || !events.every(isExplicitEvent)) return FULL;
  const window = findWindow(aircraft, stored, { before, after }, events);
  if (!window) return MORE;
  const start = checkpointState(aircraft, window, events);
  const storedReplay = start && replayStored(start, window);
  if (!start || !storedReplay) return FULL;
  const replayed = replayChronology(
    start,
    window.reviewedFlights,
    window.events,
  );
  return window.settled
    ? settle(aircraft, events, storedReplay, replayed)
    : finish(aircraft, storedReplay, replayed);
}

function findWindow(
  aircraft: Aircraft,
  stored: Flight[],
  change: { before: Flight; after: Flight },
  events: ExplicitCounterEvent[],
): ReplayWindow | undefined {
  const { after } = change;
  const span = changeSpan(change.before, after);
  const checkpoint = latestAcceptedBefore(stored, span?.from ?? Infinity);
  const since = checkpoint ? startOf(checkpoint) : -Infinity;
  const accepted = (f: Flight) =>
    f.status === "accepted" && f !== checkpoint && startOf(f) >= since;
  const found =
    span &&
    findSettledFlight(stored.filter(accepted), events, { ...change, span });
  // The latest flight leaves no later one to carry the change past, so the
  // window runs to the end, where the stored totals check it.
  const settled =
    found?.startTime === aircraft.latestFlightAt ? undefined : found;
  if (!settled && !reachesLatest(stored, aircraft)) return undefined;
  const until = settled ? startOf(settled) : Infinity;
  const within = (f: Flight) => accepted(f) && startOf(f) <= until;
  return {
    checkpoint,
    storedFlights: stored.filter(within),
    reviewedFlights: stored
      .map((f) => (f.uuid === after.uuid ? after : f))
      .filter(within),
    events: events.filter((e) => atOf(e) >= since && atOf(e) < until),
    settled,
  };
}

// The aircraft's latest flight time is its latest accepted flight's start, as
// applyFlight and the replay set it.
function reachesLatest(stored: Flight[], aircraft: Aircraft) {
  const latest = latestAcceptedBefore(stored, Infinity);
  return latest?.startTime === aircraft.latestFlightAt;
}

function latestAcceptedBefore(stored: Flight[], from: number) {
  return stored
    .filter((f) => f.status === "accepted" && startOf(f) < from)
    .reduce<Flight | undefined>(
      (latest, f) => (!latest || startOf(f) >= startOf(latest) ? f : latest),
      undefined,
    );
}

// Past this flight the reviewed and the stored history carry the same meters,
// as each meter either version of the reviewed flight records has been read
// again or set since; and a counter change that set a count the review moves
// is behind it, so it is replayed. After it, only the counts differ.
function findSettledFlight(
  flights: Flight[],
  events: ExplicitCounterEvent[],
  change: { before: Flight; after: Flight; span: ReplaySpan },
): Flight | undefined {
  const { through } = change.span;
  const pending = new Set(readingsChanged(change.before, change.after));
  const due = latestDueChange(events, change);
  for (const flight of sortedByStart(flights)) {
    if (startOf(flight) <= through) continue;
    const setSince = events.filter(
      (e) => atOf(e) >= through && atOf(e) < startOf(flight),
    );
    for (const reading of readingsSetBy(flight, setSince))
      pending.delete(reading);
    if (!pending.size && startOf(flight) > due) return flight;
  }
  return undefined;
}

// The meters either accepted version of the reviewed flight records.
function readingsChanged(before: Flight, after: Flight): Reading[] {
  return METERS.filter(([entry]) =>
    [before, after].some(
      (f) => f.status === "accepted" && f[entry] !== undefined,
    ),
  ).map(([, reading]) => reading);
}

function readingsSetBy(
  flight: Flight,
  events: ExplicitCounterEvent[],
): Reading[] {
  return METERS.filter(
    ([entry, reading]) =>
      flight[entry] !== undefined ||
      events.some((e) => e.changed.includes(reading)),
  ).map(([, reading]) => reading);
}

// When the review moves landings or cycles, the first later counter change
// that set that count refuses it unless the flights before it still reach
// what it recorded, so the replay must reach past it.
function latestDueChange(
  events: ExplicitCounterEvent[],
  { before, after, span }: { before: Flight; after: Flight; span: ReplaySpan },
): number {
  const due = COUNTS.filter(
    (count) => countOf(after, count) !== countOf(before, count),
  ).map(
    (count) =>
      events.find((e) => atOf(e) >= span.through && e.changed.includes(count))
        ?.at,
  );
  return Math.max(-Infinity, ...due.filter(isText).map(Date.parse));
}

function countOf(f: Flight, count: Count) {
  return f.status === "accepted" ? f[count] : 0;
}

// The aircraft right after the checkpoint, as a full replay has it: the
// meters from the checkpoint's stored readings, the time source from the
// counter changes before it. Undefined for a checkpoint stored without
// starting readings, which only a full replay can rebuild.
function checkpointState(
  aircraft: Aircraft,
  window: ReplayWindow,
  events: ExplicitCounterEvent[],
): Aircraft | undefined {
  const base = baselineState(aircraft);
  const { checkpoint } = window;
  if (!checkpoint) return base;
  if (checkpoint.hobbsOff === undefined || checkpoint.tachOff === undefined)
    return undefined;
  return {
    ...base,
    ...timeSourceBefore(base, events, startOf(checkpoint)),
    currentHobbs: checkpoint.hobbsOn ?? checkpoint.hobbsOff,
    currentTach: checkpoint.tachOn ?? checkpoint.tachOff,
    currentCyclicHobbs: checkpoint.cyclicHobbsOn ?? checkpoint.cyclicHobbsOff,
    currentFlightTimeLog:
      checkpoint.flightTimeLogOn ?? checkpoint.flightTimeLogOff,
    landings: countAfterCheckpoint(aircraft, window, "landings"),
    cycles: countAfterCheckpoint(aircraft, window, "cycles"),
    latestFlightAt: checkpoint.startTime,
  };
}

function timeSourceBefore(
  base: Aircraft,
  events: ExplicitCounterEvent[],
  time: number,
): Pick<Aircraft, "meter" | "adjustmentSeconds"> {
  return events
    .filter((e) => atOf(e) < time)
    .reduce(
      (source, e) => ({
        meter: e.changed.includes("meter") ? e.meter : source.meter,
        adjustmentSeconds: e.changed.includes("adjustmentSeconds")
          ? e.adjustmentSeconds
          : source.adjustmentSeconds,
      }),
      { meter: base.meter, adjustmentSeconds: base.adjustmentSeconds },
    );
}

// No flight stores the count after it. A counter change in the window that
// set the count pins it: the stored flights before that change reach what it
// recorded (a flight at the same instant comes first). Without one no rule in
// the window reads the count, so any start gives the same difference, and the
// aircraft's total less the window's flights is the one that ends a window
// reaching the latest flight on the stored total.
function countAfterCheckpoint(
  aircraft: Aircraft,
  { storedFlights, events }: ReplayWindow,
  count: Count,
): number {
  const pin = events.find((e) => e.changed.includes(count));
  if (!pin) return aircraft[count] - sumOf(storedFlights, count);
  const before = storedFlights.filter((f) => startOf(f) <= atOf(pin));
  // A pin without its previous count fails its own check in replayStored.
  return (pin.previous?.[count] ?? Number.NaN) - sumOf(before, count);
}

function sumOf(flights: Flight[], count: Count) {
  return flights.reduce((total, f) => total + f[count], 0);
}

// The stored window replayed from the checkpoint must refuse nothing and give
// back each flight's stored starting readings. Rows written before a rule
// changed may not, and then only a full replay tells what the review stores.
function replayStored(start: Aircraft, window: ReplayWindow) {
  try {
    const replayed = replayChronology(
      start,
      window.storedFlights,
      window.events,
    );
    const moved = resequencedFlights(window.storedFlights, replayed.flights);
    return moved.length ? undefined : replayed;
  } catch (error) {
    if (error instanceof Rejection || error instanceof ZodError)
      return undefined;
    throw error;
  }
}

// Past the settled flight the review moves no meter and no flight's starting
// readings, only the landings and cycles counted on, so the stored totals take
// the difference. The time source follows every counter change.
function settle(
  aircraft: Aircraft,
  events: ExplicitCounterEvent[],
  stored: Replayed,
  replayed: Replayed,
): CheckpointReplay {
  if (!sameFields(stored.aircraft, replayed.aircraft, CARRIED)) return FULL;
  const moved = (count: Count) =>
    aircraft[count] + replayed.aircraft[count] - stored.aircraft[count];
  return {
    kind: "replayed",
    aircraft: {
      ...aircraft,
      ...timeSourceBefore(baselineState(aircraft), events, Infinity),
      landings: moved("landings"),
      cycles: moved("cycles"),
      version: aircraft.version + 1,
    },
    flights: replayed.flights,
  };
}

// A window that reaches the latest flight must end on the aircraft's stored
// totals: the meters always, the counts when a counter change pinned them.
function finish(
  aircraft: Aircraft,
  stored: Replayed,
  replayed: Replayed,
): CheckpointReplay {
  if (!sameFields(stored.aircraft, aircraft, [...CARRIED, ...COUNTS]))
    return FULL;
  return {
    kind: "replayed",
    aircraft: {
      ...replayed.aircraft,
      counterEvents: aircraft.counterEvents,
      version: aircraft.version + 1,
    },
    flights: replayed.flights,
  };
}

function sameFields(
  a: Aircraft,
  b: Aircraft,
  fields: readonly (keyof Aircraft)[],
) {
  return fields.every((field) => a[field] === b[field]);
}

function sortedByStart(flights: Flight[]) {
  return [...flights].sort((a, b) => startOf(a) - startOf(b));
}

function sortedByTime<E extends { at: string }>(events: readonly E[]) {
  return [...events].sort((a, b) => atOf(a) - atOf(b));
}

function startOf(flight: Flight) {
  return Date.parse(flight.startTime);
}

function atOf(event: { at: string }) {
  return Date.parse(event.at);
}

function isText(value: string | undefined): value is string {
  return value !== undefined;
}
