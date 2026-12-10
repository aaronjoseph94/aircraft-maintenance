/**
 * Responsibility: The usage an inspection is measured against, the recorded
 *   values that corrected aircraft totals would fall below, and whether an
 *   aircraft save leaves every inspection readable.
 * Layer: Domain. Pure functions; no I/O, no React (a `today` left to its
 *   default reads the clock).
 * Dependencies: ../adCompliance, ../adOwnership, ../airworthiness (types),
 *   ../components, ../maintenance, ../model, ../rejection, ./schemas.
 */
import { effectiveCompliance, HOURS_ROUNDING_ALLOWANCE } from "../adCompliance";
import { adAircraftUuid } from "../adOwnership";
import type { AD } from "../airworthiness";
import {
  componentAircraftSeconds,
  componentTotals,
  componentTotalsWithoutTime,
  tracking,
  type Component,
} from "../components";
import { inspectionStatus } from "../maintenance";
import {
  localDate,
  recordedTotalSeconds,
  type Aircraft,
  type Inspection,
} from "../model";
import { Rejection } from "../rejection";
import type { ManagedRecord } from "./schemas";

const SECONDS_PER_HOUR = 3600;

/** What each measure of a {@link TotalsConflict} is counted in. */
const MEASURE_UNITS = {
  "total time": "hours",
  "component time": "hours",
  cycles: "cycles",
  "component cycles": "cycles",
  landings: "landings",
} as const;

const INSTALLATION_REFUSAL =
  "Correction would move aircraft totals before a component installation.";

const VALUE_FORMAT = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 1,
});

/** What a recorded value is measured in, as a refusal names it. */
export type TotalsMeasure = keyof typeof MEASURE_UNITS;

/** One recorded value that corrected aircraft totals would fall below. */
export interface TotalsConflict {
  /** The kind of record that holds the value. */
  kind: "installation" | "service" | "inspection" | "ad";
  /**
   * The record as a sentence names it: an inspection's reference, else its
   * description; a service requirement's description; "AD <number>". Empty
   * for an installation, which belongs to a component, not a named record.
   */
  name: string;
  /** What the value counts; "component" measures are a component inspection's. */
  measure: TotalsMeasure;
  /** The recorded value: hours for a time measure, a count otherwise. */
  value: number;
}

/**
 * An inspection names a component that is not on its aircraft, which valid
 * records never do (its inspections move with a component). Callers that
 * can say which inspection to fix catch it and word it for the user.
 *
 * @param inspection - The inspection whose component is missing.
 */
export class MissingInspectionComponent extends Rejection {
  readonly inspection: Inspection;
  constructor(inspection: Inspection) {
    super("Inspection component not found.");
    this.inspection = inspection;
  }
}

/**
 * The usage an inspection is measured against: the aircraft's, or for a
 * component inspection, the component's time and cycles since new.
 *
 * @param i - The inspection.
 * @param a - Its aircraft.
 * @param records - The program's records, to find the component.
 * @param today - The local date to measure the component on; the clock's by
 *   default.
 * @returns Seconds, cycles and the aircraft's landings. Seconds are undefined
 *   only when they cannot be read (an aircraft meter without a reading) and
 *   either the inspection is the aircraft's and has no hours limit, or its
 *   date, cycle or landing limit already makes it overdue: a reached limit
 *   decides before one that cannot be judged.
 * @throws {MissingInspectionComponent} "Inspection component not found."
 *   when the component is not on this aircraft; otherwise as
 *   {@link componentAircraftSeconds} and {@link componentTotals}.
 */
export function inspectionCounters(
  i: Inspection,
  a: Aircraft,
  records: ManagedRecord[] = [],
  today = localDate(),
): { seconds: number | undefined; cycles: number; landings: number } {
  const c = findInspectionComponent(i, a, records);
  try {
    return { ...readUsage(i, a, c, today), landings: a.landings };
  } catch (error) {
    const untimed =
      error instanceof Rejection && readUsageWithoutTime(i, a, c, today);
    if (!untimed) throw error;
    return untimed;
  }
}

/** What {@link checkTotals} found. */
export interface TotalsCheck {
  /** The recorded values the totals fall below, in the order checked. */
  conflicts: TotalsConflict[];
  /**
   * The inspections that could not be measured, by name, so were not compared
   * with the totals.
   */
  unchecked: string[];
}

/**
 * Lists the recorded values that corrected aircraft totals would fall below:
 * an installed component's installation reading, a landing-based service, an
 * inspection's last compliance, or an aircraft AD's recorded compliance. An
 * inspection that cannot be measured is named and set aside, so one broken
 * record never hides the others.
 *
 * @param a - The aircraft with its corrected totals.
 * @param records - The program's records.
 * @param inspections - The inspections to check; others' aircraft are skipped.
 * @param ads - The ADs to check; component ADs and others' aircraft are
 *   skipped (a correction moves component baselines with the aircraft).
 * @returns The conflicts in the order the checks run: installations, service
 *   landings, inspections, then ADs, each in the order given. Each record
 *   appears once, with its first measure: time, then cycles, then landings.
 * @throws As {@link componentAircraftSeconds} for an installed component whose
 *   meter cannot be read.
 */
export function checkTotals(
  a: Aircraft,
  records: ManagedRecord[],
  inspections: Inspection[],
  ads: AD[] = [],
): TotalsCheck {
  const unchecked: string[] = [];
  const conflicts = [
    ...walkConflicts(a, records, inspections, ads, (i) =>
      setAsideIfUnmeasurable(a, i, records, unchecked),
    ),
  ];
  return { conflicts, unchecked };
}

/**
 * Checks that corrected aircraft totals do not fall below recorded work, as
 * {@link checkTotals} lists it, and refuses on the first conflict.
 *
 * @param a - The aircraft with its corrected totals.
 * @param records - The program's records.
 * @param inspections - The inspections to check; others' aircraft are skipped.
 * @param ads - The ADs to check; component ADs and others' aircraft are
 *   skipped.
 * @throws {Rejection} "Correction would move aircraft totals before a
 *   component installation."; or "Correction would move <measure> below the
 *   last compliance of <name> (<value> <unit>)." for a service requirement,
 *   an inspection or an AD, such as "Correction would move cycles below the
 *   last compliance of Phase 2 (5,400 cycles)."; as {@link inspectionCounters}.
 */
export function validateMaintenanceTotals(
  a: Aircraft,
  records: ManagedRecord[],
  inspections: Inspection[],
  ads: AD[] = [],
) {
  const first = walkConflicts(a, records, inspections, ads, (i) =>
    inspectionConflict(a, i, records),
  ).next();
  if (!first.done) throw new Rejection(conflictMessage(first.value));
}

// How many inspections the refusal names before "and N more".
const MAX_NAMED_IN_REFUSAL = 5;

/** An aircraft's readings with the program records measured against them. */
export interface AircraftRecords {
  aircraft: Aircraft;
  records: ManagedRecord[];
}

/**
 * An aircraft save would leave inspections with no reading to be measured
 * on. The Inspections screen cannot show a Flight Program that holds one,
 * so the save is refused, unlike a total below a recorded value, which the
 * screen shows (ADR-0028 "Aircraft totals").
 *
 * @param names - The inspections the save would leave unreadable.
 */
export class InspectionsLeftUnmeasurable extends Rejection {
  constructor(names: string[]) {
    const shown = names.slice(0, MAX_NAMED_IN_REFUSAL).join(", ");
    const more = names.length - MAX_NAMED_IN_REFUSAL;
    super(
      `Saving would leave no collective hourmeter reading for the inspections measured on it: ${more > 0 ? `${shown} and ${more} more` : shown}. Change or remove those inspections under Inspections first, or keep Helicopter selected with a Collective hourmeter reading.`,
    );
  }
}

/**
 * Refuses an aircraft save that takes away the reading an inspection is
 * measured on: unticking Helicopter, or clearing the collective hourmeter,
 * under an inspection with an hours limit on that meter. An inspection that
 * could not be read before the save is left alone, so damage a save cannot
 * cause or mend never blocks an unrelated edit.
 *
 * @param inspections - Every inspection; others' aircraft are skipped.
 * @param before - The aircraft as stored, with the records as stored.
 * @param after - The aircraft as it would be saved, with its records moved
 *   to match.
 * @param today - The local date to measure components on; the clock's by
 *   default.
 * @throws {InspectionsLeftUnmeasurable} Naming up to five inspections that
 *   could be read before and could not after.
 */
export function assertInspectionsStayMeasurable(
  inspections: Inspection[],
  before: AircraftRecords,
  after: AircraftRecords,
  today = localDate(),
) {
  const unreadable = new Set(unmeasurable(inspections, before, today));
  const stopped = unmeasurable(inspections, after, today).filter(
    (i) => !unreadable.has(i),
  );
  if (stopped.length)
    throw new InspectionsLeftUnmeasurable(stopped.map(inspectionName));
}

function unmeasurable(
  inspections: Inspection[],
  { aircraft, records }: AircraftRecords,
  today: string,
) {
  return inspections.filter(
    (i) =>
      i.aircraftUuid === aircraft.uuid &&
      !canMeasure(i, aircraft, records, today),
  );
}

function canMeasure(
  i: Inspection,
  a: Aircraft,
  records: ManagedRecord[],
  today: string,
) {
  try {
    inspectionCounters(i, a, records, today);
    return true;
  } catch (error) {
    if (error instanceof Rejection) return false;
    throw error;
  }
}

// Lazy, so a refusal stops at the first conflict as the checks always did: a
// record after the deciding one is never read.
function* walkConflicts(
  a: Aircraft,
  records: ManagedRecord[],
  inspections: Inspection[],
  ads: AD[],
  findInspection: (i: Inspection) => TotalsConflict | undefined,
): Generator<TotalsConflict, void> {
  yield* conflictsOf(records, (r) => installationConflict(a, r));
  yield* conflictsOf(records, (r) => serviceConflict(a, r));
  yield* conflictsOf(inspections, findInspection);
  yield* conflictsOf(ads, (r) => adConflict(a, r, records));
}

// An inspection that cannot be measured is named and set aside, not a reason
// to stop: the refusal of a flight review needs the first failure, but a
// preview of a correction must still list the records it can measure.
function setAsideIfUnmeasurable(
  a: Aircraft,
  i: Inspection,
  records: ManagedRecord[],
  unchecked: string[],
) {
  try {
    return inspectionConflict(a, i, records);
  } catch (error) {
    if (!(error instanceof Rejection)) throw error;
    unchecked.push(inspectionName(i));
    return undefined;
  }
}

function inspectionName(i: Inspection) {
  return i.reference || i.description;
}

function* conflictsOf<T>(
  items: readonly T[],
  find: (item: T) => TotalsConflict | undefined,
): Generator<TotalsConflict, void> {
  for (const item of items) {
    const conflict = find(item);
    if (conflict) yield conflict;
  }
}

function conflictMessage(c: TotalsConflict) {
  if (c.kind === "installation") return INSTALLATION_REFUSAL;
  const unit = MEASURE_UNITS[c.measure];
  return `Correction would move ${c.measure} below the last compliance of ${c.name} (${VALUE_FORMAT.format(c.value)} ${unit}).`;
}

function findInspectionComponent(
  i: Inspection,
  a: Aircraft,
  records: ManagedRecord[],
) {
  if (!i.componentUuid) return undefined;
  const c = records.find(
    (r): r is Component =>
      r.kind === "component" &&
      r.uuid === i.componentUuid &&
      r.aircraftUuid === a.uuid,
  );
  if (!c) throw new MissingInspectionComponent(i);
  return c;
}

function readUsage(
  i: Inspection,
  a: Aircraft,
  c: Component | undefined,
  today: string,
): { seconds: number | undefined; cycles: number } {
  if (!c) return { seconds: componentAircraftSeconds(i, a), cycles: a.cycles };
  const totals = componentTotals(c, a, today);
  return { seconds: totals.timeSinceNew, cycles: totals.cyclesSinceNew };
}

// The usage left when the time cannot be read. An aircraft inspection with
// no hours limit never needed it. Otherwise it stands only when
// the date, cycle or landing limit is already overdue, so a passed limit
// grounds the aircraft, while an unreadable hours limit is never taken for
// time remaining.
function readUsageWithoutTime(
  i: Inspection,
  a: Aircraft,
  c: Component | undefined,
  today: string,
) {
  const cycles = c
    ? componentTotalsWithoutTime(c, a, today).cyclesSinceNew
    : a.cycles;
  if (cycles === null) return undefined;
  const untimed = { seconds: undefined, cycles, landings: a.landings };
  if (!c && i.dueSeconds === undefined) return untimed;
  const { status } = inspectionStatus(i, a, today, untimed);
  return status === "overdue" ? untimed : undefined;
}

function installationConflict(
  a: Aircraft,
  c: ManagedRecord,
): TotalsConflict | undefined {
  if (c.kind !== "component" || c.aircraftUuid !== a.uuid || !c.installed)
    return undefined;
  const conflict = (measure: TotalsMeasure, value: number) =>
    ({ kind: "installation", name: "", measure, value }) as const;
  if (tracking(c).time && componentAircraftSeconds(c, a) < c.installedSeconds)
    return conflict("total time", c.installedSeconds / SECONDS_PER_HOUR);
  if (tracking(c).cycles && a.cycles < c.installedCycles)
    return conflict("cycles", c.installedCycles);
  return undefined;
}

function serviceConflict(
  a: Aircraft,
  r: ManagedRecord,
): TotalsConflict | undefined {
  if (r.kind !== "componentRequirement" || r.aircraftUuid !== a.uuid)
    return undefined;
  if (!r.intervalLandings) return undefined;
  if (
    r.landingReferenceAircraftUuid &&
    r.landingReferenceAircraftUuid !== a.uuid
  )
    return undefined;
  const last = r.lastLandings ?? 0;
  if (a.landings >= last) return undefined;
  return {
    kind: "service",
    name: r.description,
    measure: "landings",
    value: last,
  };
}

function inspectionConflict(
  a: Aircraft,
  i: Inspection,
  records: ManagedRecord[],
): TotalsConflict | undefined {
  if (i.aircraftUuid !== a.uuid) return undefined;
  const counters = inspectionCounters(i, a, records);
  const onComponent = Boolean(i.componentUuid);
  const [lastSeconds, lastCycles, lastLandings] = [
    i.lastSeconds ?? 0,
    i.lastCycles ?? 0,
    i.lastLandings ?? 0,
  ];
  const conflict = (measure: TotalsMeasure, value: number) =>
    ({
      kind: "inspection",
      name: inspectionName(i),
      measure,
      value,
    }) as const;
  if (counters.seconds !== undefined && counters.seconds < lastSeconds)
    return conflict(
      onComponent ? "component time" : "total time",
      lastSeconds / SECONDS_PER_HOUR,
    );
  if (counters.cycles < lastCycles)
    return conflict(onComponent ? "component cycles" : "cycles", lastCycles);
  if (a.landings < lastLandings) return conflict("landings", lastLandings);
  return undefined;
}

// An AD with more hours left than its interval after a downward correction
// would fall due late, as an inspection would; the AD names its highest
// recorded value on the first measure the totals fall below.
function adConflict(
  a: Aircraft,
  r: AD,
  records: ManagedRecord[],
): TotalsConflict | undefined {
  if (r.componentUuid || adAircraftUuid({ management: records }, r) !== a.uuid)
    return undefined;
  const entries = effectiveCompliance(r);
  const seconds = recordedTotalSeconds(a);
  const hours = highestAbove(
    entries.map((h) => h.hours),
    seconds === undefined
      ? undefined
      : seconds / SECONDS_PER_HOUR + HOURS_ROUNDING_ALLOWANCE,
  );
  const cycles = highestAbove(
    entries.map((h) => h.cycles),
    a.cycles,
  );
  const landings = highestAbove(
    entries.map((h) => h.landings),
    a.landings,
  );
  const conflict = (measure: TotalsMeasure, value: number) =>
    ({ kind: "ad", name: `AD ${r.source.number}`, measure, value }) as const;
  if (hours !== undefined) return conflict("total time", hours);
  if (cycles !== undefined) return conflict("cycles", cycles);
  if (landings !== undefined) return conflict("landings", landings);
  return undefined;
}

function highestAbove(
  recorded: (number | null | undefined)[],
  limit: number | undefined,
) {
  if (limit === undefined) return undefined;
  const above = recorded.filter((v): v is number => v != null && v > limit);
  return above.length ? Math.max(...above) : undefined;
}
