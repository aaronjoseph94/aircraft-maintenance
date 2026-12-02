/**
 * Responsibility: Conflict review: an administrator accepts or rejects a
 *   flight, with corrections, and the aircraft's totals are rebuilt from its
 *   flights.
 * Layer: Domain. Pure functions; no I/O, no React (the change-log stamp
 *   reads the clock).
 * Dependencies: ./model, ./programs, ./flights, ./flightReplay, ./flightTypes,
 *   ./changeLog, ./flightChecklistLink, ./oilInventory, ./flightPlans,
 *   ./management, ./rejection, ./fieldDiff.
 *
 * The server and the demo adapter run this one sequence; each loads the state
 * it reads and stores the changes it returns.
 */
import {
  can,
  flightInputSchema,
  hours,
  type Aircraft,
  type AuditEntry,
  type Flight,
  type FlightInput,
  type Snapshot,
} from "./model";
import { programIds, programPermission } from "./programs";
import {
  formatUtcMinute,
  assertPlausibleStart,
  rebuildFlights,
  resequenceReason,
  resequencedFlights,
  validateFlight,
} from "./flights";
import { latestAccepted, replayFromCheckpoint } from "./flightReplay";
import { assertFlightType, flightTypesOf } from "./flightTypes";
import { auditEntry, type AuditChange } from "./changeLog";
import { Rejection } from "./rejection";
import { preserveChecklistLink } from "./flightChecklistLink";
import { preserveOilInventory } from "./oilInventory";
import { validatePlanFlight } from "./flightPlans";
import {
  MissingInspectionComponent,
  validateMaintenanceTotals,
} from "./management";
import { fieldDiff, type FieldDifference, type FieldSpecs } from "./fieldDiff";

/** What a held flight's review compares with the aircraft. */
interface HeldFlightFields {
  hobbs?: number;
  tach?: number;
  cyclic?: number;
  flightTimeLog?: number;
  landings?: number;
  cycles?: number;
  startTime?: string;
}

const HELD_FLIGHT_FIELDS: FieldSpecs<HeldFlightFields> = {
  hobbs: { label: "Hobbs (hours)", format: formatHours },
  tach: { label: "Tach (hours)", format: formatHours },
  cyclic: { label: "Collective hourmeter (hours)", format: formatHours },
  flightTimeLog: { label: "Flight time log (hours)", format: formatHours },
  landings: { label: "Landings", format: formatCount },
  cycles: { label: "Cycles", format: formatCount },
  startTime: {
    label: "Flight time (UTC)",
    format: (value) => formatUtcMinute(String(value)),
  },
};

/**
 * A held flight beside the aircraft as it stands, for the review: each
 * meter's closing reading against the current counter, the flight's landings
 * and cycles against the aircraft totals, and its start against the latest
 * flight. Only fields that differ are listed, in that order.
 *
 * @param flight - The held flight.
 * @param aircraft - The aircraft now.
 * @returns The differences; `mine` is the flight's value, `theirs` the
 *   aircraft's. A meter the flight did not record is left out.
 */
export function heldFlightComparison(
  flight: Flight,
  aircraft: Aircraft,
): FieldDifference[] {
  const entry: HeldFlightFields = withoutUnset({
    hobbs: flight.hobbsOn,
    tach: flight.tachOn,
    cyclic: flight.cyclicHobbsOn,
    flightTimeLog: flight.flightTimeLogOn,
    landings: flight.landings,
    cycles: flight.cycles,
    startTime: flight.startTime,
  });
  const current: HeldFlightFields = {
    hobbs: aircraft.currentHobbs,
    tach: aircraft.currentTach,
    cyclic: aircraft.currentCyclicHobbs,
    flightTimeLog: aircraft.currentFlightTimeLog,
    landings: aircraft.landings,
    cycles: aircraft.cycles,
    startTime: aircraft.latestFlightAt,
  };
  return fieldDiff(entry, current, { specs: HELD_FLIGHT_FIELDS, ignore: [] });
}

function withoutUnset(fields: HeldFlightFields): HeldFlightFields {
  return Object.fromEntries(
    Object.entries(fields).filter(([, value]) => value !== undefined),
  );
}

function formatHours(value: unknown) {
  return hours(Number(value));
}

function formatCount(value: unknown) {
  return Number(value).toLocaleString("en-US");
}

/** The fewest characters a review explanation may hold once trimmed. */
export const REVIEW_REASON_MIN_LENGTH = 5;
/** The most characters a review explanation may hold as entered. */
export const REVIEW_REASON_MAX_LENGTH = 5000;
const FLIGHT_ENTRIES = Object.keys(flightInputSchema.shape) as Array<
  keyof FlightInput
>;

/** An administrator's decision on a flight, with its corrected entries. */
export interface FlightReview {
  uuid: string;
  decision: "accept" | "reject";
  /** Why, for the change log, within {@link REVIEW_REASON_MIN_LENGTH} and
   * {@link REVIEW_REASON_MAX_LENGTH}. */
  reason: string;
  /** All of the flight's entries: one left out or undefined is cleared. */
  input: FlightInput;
}

/** The fields a review sets on the reviewed flight, a cleared entry as
 * undefined; the rest stay stored. */
export type ReviewedFields = FlightInput &
  Pick<
    Flight,
    | "status"
    | "reviewReason"
    | "hobbsOff"
    | "tachOff"
    | "cyclicHobbsOff"
    | "flightTimeLogOff"
  >;

/**
 * The stored flights the server loaded for a bounded replay, in place of
 * every flight of the aircraft (reviewReplayDocs, convex/workingSet.ts).
 */
export interface LoadedWindow {
  /** The flights the replay reads, in creation order, the reviewed one
   * among them. */
  flights: Flight[];
  /** The aircraft's latest accepted flight as stored, read apart. */
  latest?: Flight;
}

/**
 * A fault, never a user's mistake: a review was given a window of the
 * aircraft's flights, and its replay needs every flight. The server's loader
 * asks the same replay of the same flights before it settles on a window, so
 * this stops a wrong total from being stored if the two ever disagree.
 */
export class IncompleteFlightHistory extends Error {
  /** @param aircraftUuid - The aircraft whose flights the review replays. */
  constructor(aircraftUuid: string) {
    super(
      `A review of aircraft ${aircraftUuid} was given a window of its flights but must replay every flight; nothing was stored.`,
    );
    this.name = "IncompleteFlightHistory";
  }
}

/** What a review stores, followed by its change-log entries. */
export interface ReviewChanges {
  /** Set on the reviewed flight: its entries, decision, reason, starts. */
  reviewed: ReviewedFields;
  /** Accepted flights in time order, starts recalculated: those the replay
   * reached (see replayFromCheckpoint), no others' starts can change. */
  flights: Flight[];
  /** The aircraft's totals and counter changes after the replay. */
  aircraft: Aircraft;
  /** "flight.reviewed", then "flight.resequenced" per other flight moved,
   * stamped by auditEntry (so each names the aircraft's program). */
  audit: AuditEntry[];
}

/**
 * Refuses a caller who is not an administrator of the active Flight Program
 * (a system administrator always is).
 *
 * @param s - The caller's snapshot.
 * @throws {Rejection} "Flight Program administrator required."
 */
export function assertReviewer(s: Snapshot): void {
  if (!programPermission(s, "admin"))
    throw new Rejection("Flight Program administrator required.");
}

/**
 * Accepts or rejects a flight with corrections, replays the aircraft's
 * accepted flights, and returns what to store. Nothing in `s` is changed.
 *
 * @param s - The aircraft, its flights (the reviewed one among them), the
 *   flight's plan and that plan's flights, the crew in `members`, the
 *   aircraft's management records and inspections, and the install's flight
 *   types in `installProfile` (the four standard types when the snapshot
 *   holds none).
 * @param review - The flight, the decision, the reason and the corrections.
 * @param loaded - The window the replay reads instead of the aircraft's
 *   flights in `s`, which then need not all be there.
 * @returns The changes; the change log's "before" is the flight as `s` holds
 *   it.
 * @throws {Rejection} Every refusal, checking in this order: the
 *   administrator, read access to the aircraft, the reason, the flight, its
 *   checklist run, oil inventory, plan link and (accepting a rejected flight)
 *   plan, aircraft and problem report, the crew, then validateFlight, a
 *   changed type of operation, the replay and the maintenance totals, with
 *   their messages. A changed type must be in use: "“<type>” is retired.
 *   Choose a current type of operation." or "“<type>” is not a type of
 *   operation on this install. Edit the entry and choose one from the
 *   list."; the type the flight already holds is always kept.
 * @throws {z.ZodError} When the input or a checklist run does not parse.
 * @throws {IncompleteFlightHistory} When `loaded` cannot settle the replay.
 */
export function reviewFlight(
  s: Snapshot,
  review: FlightReview,
  loaded?: LoadedWindow,
): ReviewChanges {
  const aircraft = findReviewedAircraft(s, review.input.aircraftUuid);
  assertReason(review.reason);
  const flight = findFlight(s, review.uuid);
  assertLinksKept(s, flight, review);
  assertCrew(s, aircraft, flight, review.input);
  refuseAs(() => {
    validateFlight(aircraft, review.input);
    assertPlausibleStart(review.input);
  });
  assertTypeInUse(s, flight, review.input);
  const entries = listCorrectedEntries(flight, review.input);
  const next = reviewedFlight(flight, review);
  const stored =
    loaded?.flights ??
    s.flights.filter((f) => f.aircraftUuid === aircraft.uuid);
  const rebuilt = replayFlights(s, aircraft, next, { stored, loaded });
  const reviewed = listReviewedFields(entries, next, flight, rebuilt.flights);
  const moved = resequencedFlights(stored, rebuilt.flights, review.uuid);
  return {
    reviewed,
    flights: rebuilt.flights,
    aircraft: rebuilt.aircraft,
    audit: listReviewAudit(review, flight, { ...next, ...reviewed }, moved).map(
      (change) => auditEntry(s, change),
    ),
  };
}

/**
 * The flight as a review stores it: its corrected entries, an entry the
 * input leaves out cleared, with the decision and the reason.
 *
 * @param flight - The flight as stored.
 * @param review - The review.
 * @returns A new flight; its starting readings are still the stored ones.
 */
export function reviewedFlight(flight: Flight, review: FlightReview): Flight {
  return {
    ...flight,
    ...listCorrectedEntries(flight, review.input),
    status: review.decision === "accept" ? "accepted" : "rejected",
    reviewReason: review.reason,
  };
}

function findReviewedAircraft(s: Snapshot, aircraftUuid: string): Aircraft {
  assertReviewer(s);
  const aircraft = s.aircraft.find((a) => a.uuid === aircraftUuid);
  if (!aircraft || !can(s, aircraftUuid, "read"))
    throw new Rejection("You do not have permission for this aircraft.");
  return aircraft;
}

function assertReason(reason: string) {
  if (
    reason.trim().length < REVIEW_REASON_MIN_LENGTH ||
    reason.length > REVIEW_REASON_MAX_LENGTH
  )
    throw new Rejection("Provide a meaningful review explanation.");
}

function findFlight(s: Snapshot, uuid: string): Flight {
  const flight = s.flights.find((f) => f.uuid === uuid);
  if (!flight) throw new Rejection("Flight not found.");
  return flight;
}

// A review corrects the flight's own entries; what it links to stays.
function assertLinksKept(s: Snapshot, flight: Flight, review: FlightReview) {
  const { input } = review;
  preserveChecklistLink(flight, input);
  preserveOilInventory(flight, input);
  if (input.flightPlanUuid !== flight.flightPlanUuid)
    throw new Rejection("A review cannot change the linked flight plan.");
  // Rejecting freed the plan, so accepting again needs it still free.
  if (review.decision === "accept" && flight.status === "rejected")
    validatePlanFlight(s, input);
  if (input.aircraftUuid !== flight.aircraftUuid)
    throw new Rejection("A correction cannot change aircraft.");
  // A report is never silently removed by correcting flight text.
  if (input.discrepancy !== flight.discrepancy)
    throw new Rejection(
      "Use the discrepancy workflow to update problem reports.",
    );
}

// The type a flight already holds was on the list when it was logged, so a
// review keeps it whatever the list says now: retiring a type must never
// stop a stored flight being accepted or rejected. A changed type is a new
// choice, made now, so it must be in use.
function assertTypeInUse(s: Snapshot, flight: Flight, input: FlightInput) {
  if (input.operation === flight.operation) return;
  assertFlightType(flightTypesOf(s), input.operation, { allowRetired: false });
}

// Both crew must exist; anyone newly named must belong to the aircraft's
// program unless they are a system administrator.
function assertCrew(
  s: Snapshot,
  aircraft: Aircraft,
  flight: Flight,
  input: FlightInput,
) {
  const crew = (id: string) => s.members.find((m) => m.id === id);
  if (!crew(input.pilotId)) throw new Rejection("Pilot not found.");
  if (input.copilotId && !crew(input.copilotId))
    throw new Rejection("Copilot not found.");
  const program = aircraft.programUuid ?? "";
  for (const id of listNewCrew(flight, input)) {
    const pilot = crew(id);
    if (
      !pilot ||
      (!pilot.isAdmin && !programIds(pilot, s.groups).includes(program))
    )
      throw new Rejection("Pilot must belong to this Flight Program.");
  }
}

function listNewCrew(flight: Flight, input: FlightInput): string[] {
  const kept = (id: string) =>
    (id === input.pilotId && id === flight.pilotId) ||
    (id === input.copilotId && id === flight.copilotId);
  return [input.pilotId, input.copilotId].filter(
    (id): id is string => !!id && !kept(id),
  );
}

// The aircraft's flights replayed with the reviewed one replaced; the
// maintenance totals must still hold afterwards.
function replayFlights(
  s: Snapshot,
  aircraft: Aircraft,
  next: Flight,
  given: { stored: Flight[]; loaded?: LoadedWindow },
) {
  const rebuilt = refuseAs(() => replayReviewed(aircraft, next, given));
  refuseAs(() =>
    explainMissingComponent(aircraft, () =>
      validateMaintenanceTotals(
        rebuilt.aircraft,
        s.management ?? [],
        s.inspections,
        s.airworthiness ?? [],
      ),
    ),
  );
  return rebuilt;
}

// From the latest trusted checkpoint, or from the baseline when it cannot be
// trusted, which a window of the flights must never be replayed from.
function replayReviewed(
  aircraft: Aircraft,
  next: Flight,
  { stored, loaded }: { stored: Flight[]; loaded?: LoadedWindow },
) {
  const latest = loaded ? loaded.latest : latestAccepted(stored);
  const bounded = replayFromCheckpoint(aircraft, stored, next, latest);
  if (bounded.kind === "replayed") return bounded;
  if (loaded) throw new IncompleteFlightHistory(aircraft.uuid);
  const flights = stored.map((f) => (f.uuid === next.uuid ? next : f));
  return rebuildFlights(aircraft, flights, stored);
}

// The check measures each component inspection on its component, so one that
// names a component no longer on the aircraft stops the review; the reviewer
// is told which inspection to correct, not the bare integrity message.
function explainMissingComponent(aircraft: Aircraft, check: () => void) {
  try {
    check();
  } catch (error) {
    if (!(error instanceof MissingInspectionComponent)) throw error;
    const { reference, description } = error.inspection;
    throw new Rejection(
      `The inspection "${reference || description}" on ${aircraft.registration} is linked to a component that is not installed on it. Correct the inspection under Inspections, then review this flight again.`,
    );
  }
}

// validateFlight, rebuildFlights and validateMaintenanceTotals refuse with a
// Rejection, which a review shows as written. refuseAs only turns a plain
// Error, should one appear, into a Rejection with the same message. Other
// errors pass through: the server shows a ZodError's field message
// (validationErrors in convex/runCommand.ts), and an IncompleteFlightHistory
// stays a fault.
function refuseAs<T>(check: () => T): T {
  try {
    return check();
  } catch (error) {
    if (error instanceof Error && error.constructor === Error)
      throw new Rejection(error.message);
    throw error;
  }
}

// Convex drops a field sent as undefined, which is how FlightForm clears the
// copilot or a reading, so the server receives a cleared entry absent. Each
// stored entry the input lacks is set undefined, which the server's patch
// removes, so a review replaces the entries rather than merging them.
function listCorrectedEntries(flight: Flight, input: FlightInput): FlightInput {
  const cleared = FLIGHT_ENTRIES.filter(
    (key) => input[key] === undefined && flight[key] !== undefined,
  );
  return {
    ...input,
    ...Object.fromEntries(cleared.map((key) => [key, undefined])),
  };
}

// Starting readings come from the replay; a rejected flight, which the replay
// leaves out, keeps those it had.
function listReviewedFields(
  entries: FlightInput,
  next: Flight,
  flight: Flight,
  rebuilt: Flight[],
): ReviewedFields {
  const corrected = rebuilt.find((f) => f.uuid === next.uuid);
  return {
    ...entries,
    status: next.status,
    reviewReason: next.reviewReason,
    hobbsOff: corrected?.hobbsOff ?? flight.hobbsOff,
    tachOff: corrected?.tachOff ?? flight.tachOff,
    cyclicHobbsOff: corrected?.cyclicHobbsOff ?? flight.cyclicHobbsOff,
    flightTimeLogOff: corrected?.flightTimeLogOff ?? flight.flightTimeLogOff,
  };
}

function listReviewAudit(
  review: FlightReview,
  before: Flight,
  after: Flight,
  moved: ReturnType<typeof resequencedFlights>,
): AuditChange[] {
  return [
    {
      action: "flight.reviewed",
      entityUuid: review.uuid,
      aircraftUuid: before.aircraftUuid,
      reason: review.reason,
      before,
      after,
    },
    ...moved.map((change) => ({
      action: "flight.resequenced",
      entityUuid: change.flight.uuid,
      aircraftUuid: before.aircraftUuid,
      reason: resequenceReason(before, after),
      before: change.before,
      after: change.after,
    })),
  ];
}
