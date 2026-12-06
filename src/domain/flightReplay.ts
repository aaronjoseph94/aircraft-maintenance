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
 * starting readings and the aircraft's totals are written only by a replay,
 * by applying a flight after the latest one, by a counter change recorded
 * after the latest flight, by the sample program's insert (a baseline and one
 * flight), and by a restore of a whole snapshot.
 */
import { ZodError } from "zod";
import type { Aircraft, Flight } from "./model";
import {
  baselineState,
  isExplicitEvent,
  replayChronology,
  resequencedFlights,
  REPLAYED_TOTALS,
  type ExplicitCounterEvent,
} from "./flights";
import { Rejection } from "./rejection";

// Each meter: the flight's closing reading, the aircraft's counter, and the
// flight's starting reading.
const METERS = [
  ["hobbsOn", "currentHobbs", "hobbsOff"],
  ["tachOn", "currentTach", "tachOff"],
  ["cyclicHobbsOn", "currentCyclicHobbs", "cyclicHobbsOff"],
  ["flightTimeLogOn", "currentFlightTimeLog", "flightTimeLogOff"],
] as const;
type Reading = (typeof METERS)[number][1];
const COUNTS = ["landings", "cycles"] as const;
type Count = (typeof COUNTS)[number];
// What the next flight starts from besides the counts.
const CARRIED = REPLAYED_TOTALS.filter(
  (total) => !COUNTS.some((count) => count === total),
);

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

/** A review's change, and the aircraft's latest accepted flight as stored. */
interface Change {
  before: Flight;
  after: Flight;
  latest?: Flight;
}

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
  /** The meters either version of the reviewed flight records. */
  moved: Reading[];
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
 * The latest accepted flight; of several at one instant, the highest uuid,
 * as the flights' start index orders them (`started`, convex/schema.ts).
 *
 * @param flights - Stored flights.
 * @returns The flight, or undefined when none is accepted.
 */
export function latestAccepted(flights: readonly Flight[]): Flight | undefined {
  return flights
    .filter((f) => f.status === "accepted")
    .reduce<Flight | undefined>(
      (latest, f) => (!latest || byPosition(f, latest) > 0 ? f : latest),
      undefined,
    );
}

/**
 * Replays the aircraft's accepted flights after a review from the latest
 * accepted flight before the change, from its stored readings, to the first
 * later flight past which only the landings and cycles counted on differ.
 *
 * @param aircraft - The aircraft as stored.
 * @param stored - Its stored flights in creation order, the reviewed one
 *   among them: all, or the checkpoint and those from the change on in start
 *   order (see {@link changeSpan}), as far as given.
 * @param after - The reviewed flight as the review leaves it.
 * @param latest - The aircraft's latest accepted flight as stored
 *   ({@link latestAccepted} of all of them).
 * @returns What rebuildFlights returns, `flights` only the window's (no
 *   other flight's starting readings change); or what it needs first.
 * @throws As rebuildFlights, for a refusal within the window.
 */
export function replayFromCheckpoint(
  aircraft: Aircraft,
  stored: Flight[],
  after: Flight,
  latest: Flight | undefined,
): CheckpointReplay {
  const before = stored.find((f) => f.uuid === after.uuid);
  const events = sortedByTime(aircraft.counterEvents ?? []);
  if (!before || !events.every(isExplicitEvent)) return FULL;
  // The stored latest flight time is kept past the window, so it must name
  // the latest flight, as applyFlight and every replay leave it.
  if (latest?.startTime !== aircraft.latestFlightAt) return FULL;
  const window = findWindow(stored, { before, after, latest }, events);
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

// Positions follow the start index: by start, then uuid. Undefined when the
// window settles on no flight and the flights given stop before the latest.
function findWindow(
  stored: Flight[],
  change: Change,
  events: ExplicitCounterEvent[],
): ReplayWindow | undefined {
  const span = changeSpan(change.before, change.after);
  const from = span?.from ?? Infinity;
  const checkpoint = latestAccepted(stored.filter((f) => startOf(f) < from));
  const isLater = (f: Flight) =>
    f.status === "accepted" && (!checkpoint || byPosition(f, checkpoint) > 0);
  const found =
    span &&
    findSettledFlight(stored.filter(isLater), events, { ...change, span });
  // The latest flight leaves no later one to carry the change past, so the
  // window runs to the end, where the stored totals check it.
  const settled = found?.uuid === change.latest?.uuid ? undefined : found;
  if (!settled && !reachesLatest(stored, change.latest)) return undefined;
  const within = (f: Flight) =>
    isLater(f) && (!settled || byPosition(f, settled) <= 0);
  const since = checkpoint ? startOf(checkpoint) : -Infinity;
  const until = settled ? startOf(settled) : Infinity;
  return {
    checkpoint,
    storedFlights: stored.filter(within),
    reviewedFlights: stored
      .map((f) => (f.uuid === change.after.uuid ? change.after : f))
      .filter(within),
    events: events.filter((e) => atOf(e) >= since && atOf(e) < until),
    settled,
    moved: readingsRecorded(change.before, change.after),
  };
}

function reachesLatest(stored: Flight[], latest: Flight | undefined) {
  return !latest || stored.some((f) => f.uuid === latest.uuid);
}

// Past this flight the reviewed and the stored history carry the same meters,
// as each meter either version of the reviewed flight records has been read
// again or set since; and a counter change that set a count the review moves
// is behind it, so it is replayed. After it, only the counts differ.
function findSettledFlight(
  flights: Flight[],
  events: ExplicitCounterEvent[],
  change: Change & { span: ReplaySpan },
): Flight | undefined {
  const { through } = change.span;
  const pending = new Set(readingsRecorded(change.before, change.after));
  const due = latestDueChange(events, change);
  for (const flight of [...flights].sort(byPosition)) {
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

// The meters either accepted version of the reviewed flight records: those
// whose state the review can move.
function readingsRecorded(before: Flight, after: Flight): Reading[] {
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
// that set that count overrides the move, so the stored count past it is
// already right: the replay must reach past it, or the settled totals would
// add the move on top.
function latestDueChange(
  events: ExplicitCounterEvent[],
  change: Change & { span: ReplaySpan },
): number {
  const due = COUNTS.filter((count) => movesCount(events, change, count)).map(
    (count) =>
      events.find(
        (e) => atOf(e) >= change.span.through && e.changed.includes(count),
      )?.at,
  );
  return Math.max(-Infinity, ...due.filter(isText).map(Date.parse));
}

// Whether the review changes how much of a count reaches the totals after
// its span: the flight's count changes, or the flight crosses a counter
// change that set that count, which overrides the count only on one side (a
// flight at the change's instant comes before it).
function movesCount(
  events: ExplicitCounterEvent[],
  { before, after, span }: Change & { span: ReplaySpan },
  count: Count,
): boolean {
  if (countOf(after, count) !== countOf(before, count)) return true;
  return (
    countOf(after, count) !== 0 &&
    events.some(
      (e) =>
        e.changed.includes(count) &&
        atOf(e) >= span.from &&
        atOf(e) < span.through,
    )
  );
}

function countOf(f: Flight, count: Count) {
  return f.status === "accepted" ? f[count] : 0;
}

// The aircraft right after the checkpoint, as a full replay has it: the
// meters from the checkpoint's stored readings, the time source from the
// counter changes before it. Undefined when the checkpoint cannot say where
// a meter stood, which only a full replay can rebuild.
function checkpointState(
  aircraft: Aircraft,
  window: ReplayWindow,
  events: ExplicitCounterEvent[],
): Aircraft | undefined {
  const base = baselineState(aircraft);
  const { checkpoint } = window;
  if (!checkpoint) return base;
  const set = countersBefore(base, events, startOf(checkpoint));
  const meters = metersAfter(checkpoint, set, window.moved);
  if (!meters) return undefined;
  return {
    ...set,
    ...meters,
    landings: countAfterCheckpoint(aircraft, window, "landings"),
    cycles: countAfterCheckpoint(aircraft, window, "cycles"),
    latestFlightAt: checkpoint.startTime,
  };
}

// The counters as the baseline and the counter changes before `time` set
// them, the flights left out: exact for the time source and the adjustment,
// and a meter set there was carried from then on.
function countersBefore(
  base: Aircraft,
  events: ExplicitCounterEvent[],
  time: number,
): Aircraft {
  return events
    .filter((e) => atOf(e) < time)
    .reduce(
      (state, e) => ({
        ...state,
        ...Object.fromEntries(e.changed.map((k) => [k, e[k]])),
      }),
      base,
    );
}

// Each meter after the checkpoint: its closing reading, else its starting
// one. A row stored before starting readings were written lacks hobbsOff and
// tachOff, and may lack the starting reading of a meter the aircraft carried
// (one its baseline or a counter change set, or the review moves); such a
// checkpoint cannot say where that meter stood.
function metersAfter(
  checkpoint: Flight,
  set: Aircraft,
  moved: Reading[],
): Partial<Aircraft> | undefined {
  if (checkpoint.hobbsOff === undefined || checkpoint.tachOff === undefined)
    return undefined;
  const meters = METERS.map(
    ([entry, reading, start]) =>
      [reading, checkpoint[entry] ?? checkpoint[start]] as const,
  );
  const unknown = meters.some(
    ([reading, value]) =>
      value === undefined &&
      (set[reading] !== undefined || moved.includes(reading)),
  );
  return unknown ? undefined : Object.fromEntries(meters);
}

// No flight stores the count after it, and no replay rule reads a count: a
// counter change that set it overrides what came before without checking it.
// So any start gives the same totals past such a change and the same
// difference without one, and the aircraft's total less the window's flights
// is the start that ends a window reaching the latest flight on the stored
// total.
function countAfterCheckpoint(
  aircraft: Aircraft,
  { storedFlights }: ReplayWindow,
  count: Count,
): number {
  return aircraft[count] - sumOf(storedFlights, count);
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
// the difference. The time source follows every counter change. The settled
// flight is chosen so that both replays carry the same meters past it; the
// check only turns a fault in that reasoning into a full replay.
function settle(
  aircraft: Aircraft,
  events: ExplicitCounterEvent[],
  stored: Replayed,
  replayed: Replayed,
): CheckpointReplay {
  if (!sameFields(stored.aircraft, replayed.aircraft, CARRIED)) return FULL;
  const moved = (count: Count) =>
    aircraft[count] + replayed.aircraft[count] - stored.aircraft[count];
  const { meter, adjustmentSeconds } = countersBefore(
    baselineState(aircraft),
    events,
    Infinity,
  );
  return {
    kind: "replayed",
    aircraft: {
      ...aircraft,
      meter,
      adjustmentSeconds,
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
  if (!sameFields(stored.aircraft, aircraft, REPLAYED_TOTALS)) return FULL;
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

// The start index's order: by start, then by uuid as code units.
function byPosition(a: Flight, b: Flight) {
  return (
    startOf(a) - startOf(b) || Number(a.uuid > b.uuid) - Number(a.uuid < b.uuid)
  );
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
