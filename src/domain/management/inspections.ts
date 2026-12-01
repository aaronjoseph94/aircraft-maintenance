/**
 * Responsibility: Saving an inspection schedule and recording its completion,
 *   with the next due point each recurring interval sets.
 * Layer: Domain. Pure functions; no I/O, no React.
 * Dependencies: ../components, ../model, ../maintenance, ../readings,
 *   ../requiredParts, ../rejection, ./schemas, ./context, ./counters.
 */
import { componentAircraftSeconds } from "../components";
import {
  EARLIEST_RECORD_DATE,
  latestLocalDate,
  type Inspection,
  type Snapshot,
} from "../model";
import { endOfDueMonth } from "../maintenance";
import {
  INTERVAL_MONTHS_MESSAGE,
  MAX_ENTERED_COUNT,
  MAX_INTERVAL_MONTHS,
  SECONDS_PER_HOUR,
} from "../readings";
import { validateRequiredParts } from "../requiredParts";
import { Rejection } from "../rejection";
import type { CommandOf } from "./schemas";
import type { Context } from "./context";
import { inspectionCounters } from "./counters";

type InspectionRecord = CommandOf<"inspection.save">["record"];

/**
 * Saves an aircraft or component inspection schedule, stamped with its
 * program and calendar-exemption change, one version on.
 *
 * @throws {Rejection} In order: "Enter a reason/reference for the calendar
 *   exemption."; "Create a new schedule with verified baselines to change its
 *   time source."; as {@link validateRequiredParts}; "Create a new schedule
 *   to change the tracked component."; as {@link inspectionCounters}; "Enter
 *   at least one due limit or recurring interval."; for a new or changed
 *   limit, "Enter inspection hours, cycles and landings of at most
 *   1,000,000." and "Enter a calendar interval of at most 1,200 months.";
 *   for a new or changed last compliance date, "Service dates cannot be in
 *   the future." and "Service dates cannot be before 17 December 1903. Check
 *   the year."; "Last compliance cannot exceed aircraft totals."; "Each
 *   interval requires its last compliance reading or date."; "The interval
 *   puts the next due date past the year 9999. Enter a shorter interval.".
 */
export function saveInspection(
  s: Snapshot,
  r: InspectionRecord,
  ctx: Context,
): Inspection {
  const prior = ctx.existing as Inspection | undefined;
  stampCalendarExemption(s, r, prior, ctx.now);
  r.programUuid = ctx.aircraft!.programUuid;
  if (prior) {
    r.usageMeter ??= prior.usageMeter;
    if ((r.usageMeter ?? "aircraft") !== (prior.usageMeter ?? "aircraft"))
      throw new Rejection(
        "Create a new schedule with verified baselines to change its time source.",
      );
  }
  if (r.requiredParts === undefined) r.requiredParts = prior?.requiredParts;
  validateRequiredParts(s, r.requiredParts, r.programUuid);
  if (prior && prior.componentUuid !== r.componentUuid)
    throw new Rejection(
      "Create a new schedule to change the tracked component.",
    );
  const counters = inspectionCounters(r, ctx.aircraft!, ctx.records);
  assertInspectionLimits(r, prior, counters, ctx.now);
  return withScheduledDue(r);
}

/**
 * The form of an inspection's name that schedules are matched by, so
 * "100-Hour" and "100 hour" name one schedule: trimmed, lower case, with each
 * run of spaces and hyphens as one "_".
 *
 * @param name - The inspection's description.
 * @returns The key, such as "100_hour".
 */
export function inspectionNameKey(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
}

/**
 * Whether an aircraft already holds an active inspection by a name.
 *
 * @param s - The snapshot holding the program's inspections.
 * @param aircraftUuid - The aircraft.
 * @param name - The inspection's description, matched by
 *   {@link inspectionNameKey}.
 * @returns True for an unarchived inspection of that name on the aircraft.
 */
export function hasInspectionNamed(
  s: Snapshot,
  aircraftUuid: string,
  name: string,
): boolean {
  const key = inspectionNameKey(name);
  return s.inspections.some(
    (i) =>
      i.aircraftUuid === aircraftUuid &&
      !i.archived &&
      inspectionNameKey(i.description) === key,
  );
}

/**
 * Whether an inspection schedule counts aircraft landings, so its completion
 * must record them.
 *
 * @param i - The schedule.
 * @returns True with a landings interval or a one-time landings limit.
 */
export function tracksLandings(
  i: Pick<Inspection, "intervalLandings" | "dueLandings">,
): boolean {
  return !!i.intervalLandings || i.dueLandings !== undefined;
}

/**
 * Records an inspection's compliance and sets its next due point; without a
 * recurring interval, the schedule is archived.
 *
 * @throws {Rejection} In order: "Inspection not found."; "Inspection is
 *   archived."; "Service dates cannot be in the future."; "Service dates
 *   cannot be before 17 December 1903. Check the year."; as
 *   {@link inspectionCounters}; "Enter aircraft total landings at
 *   completion."; "Compliance readings must be between last compliance and
 *   current aircraft totals."; "The interval puts the next due date past the
 *   year 9999. Enter a shorter interval.".
 */
export function completeInspection(
  c: CommandOf<"inspection.complete">,
  ctx: Context,
): Inspection {
  const existing = ctx.existing;
  if (!existing || "kind" in existing)
    throw new Rejection("Inspection not found.");
  if (existing.archived) throw new Rejection("Inspection is archived.");
  checkDate(c.date, ctx.now);
  const counters = inspectionCounters(existing, ctx.aircraft!, ctx.records);
  // Completion sets the next baseline, so the aircraft reading must exist.
  const seconds =
    counters.seconds ?? componentAircraftSeconds(existing, ctx.aircraft!);
  if (tracksLandings(existing) && c.landings === undefined)
    throw new Rejection("Enter aircraft total landings at completion.");
  if (
    c.seconds > seconds ||
    c.cycles > counters.cycles ||
    (c.landings !== undefined &&
      (c.landings > counters.landings ||
        c.landings < (existing.lastLandings ?? 0))) ||
    c.seconds < (existing.lastSeconds ?? 0) ||
    c.cycles < (existing.lastCycles ?? 0) ||
    c.date < (existing.lastDate ?? "")
  )
    throw new Rejection(
      "Compliance readings must be between last compliance and current aircraft totals.",
    );
  return renewInspection(existing, c);
}

function stampCalendarExemption(
  s: Snapshot,
  r: InspectionRecord,
  prior: Inspection | undefined,
  now: number,
) {
  // Older clients omit these fields: preserve the exemption on unrelated edits.
  r.calendarExempt ??= prior?.calendarExempt;
  r.calendarExemptReason ??= prior?.calendarExemptReason;
  if (r.calendarExempt && !r.calendarExemptReason?.trim())
    throw new Rejection("Enter a reason/reference for the calendar exemption.");
  const changed =
    (r.calendarExempt ?? false) !== (prior?.calendarExempt ?? false) ||
    (r.calendarExemptReason ?? "") !== (prior?.calendarExemptReason ?? "");
  r.calendarExemptChangedAt = changed ? now : prior?.calendarExemptChangedAt;
  r.calendarExemptChangedBy = changed
    ? s.user.id
    : prior?.calendarExemptChangedBy;
}

function assertInspectionLimits(
  r: Inspection,
  prior: Inspection | undefined,
  counters: ReturnType<typeof inspectionCounters>,
  now: number,
) {
  const limits = [
    r.dueSeconds,
    r.dueCycles,
    r.dueLandings,
    r.intervalLandings,
    r.dueDate,
    r.intervalSeconds,
    r.intervalCycles,
    r.intervalMonths,
  ];
  if (!r.archived && !limits.some((v) => v !== undefined))
    throw new Rejection("Enter at least one due limit or recurring interval.");
  assertLimitSizes(r, prior);
  // A stored date left as it is passes, as a stored limit does.
  if (r.lastDate && r.lastDate !== prior?.lastDate) checkDate(r.lastDate, now);
  if (
    (r.lastSeconds !== undefined &&
      counters.seconds !== undefined &&
      r.lastSeconds > counters.seconds) ||
    (r.lastCycles !== undefined && r.lastCycles > counters.cycles) ||
    (r.lastLandings !== undefined && r.lastLandings > counters.landings)
  )
    throw new Rejection("Last compliance cannot exceed aircraft totals.");
  if (
    (r.intervalSeconds && r.lastSeconds === undefined) ||
    (r.intervalCycles && r.lastCycles === undefined) ||
    (r.intervalLandings && r.lastLandings === undefined) ||
    (r.intervalMonths && !r.lastDate)
  )
    throw new Rejection(
      "Each interval requires its last compliance reading or date.",
    );
}

// The caps came after schedules were stored, so, as with component usage, a
// limit left as stored in its field passes and only a new or changed one must
// meet them. A value moved to another field counts as changed.
function assertLimitSizes(r: Inspection, prior: Inspection | undefined) {
  const exceeds = (field: LimitField, max: number) => {
    const value = r[field];
    return value !== undefined && value > max && value !== prior?.[field];
  };
  const [seconds, cycles, landings] = enteredLimitFields(r);
  if (
    exceeds(seconds, MAX_ENTERED_COUNT * SECONDS_PER_HOUR) ||
    exceeds(cycles, MAX_ENTERED_COUNT) ||
    exceeds(landings, MAX_ENTERED_COUNT)
  )
    throw new Rejection(
      "Enter inspection hours, cycles and landings of at most 1,000,000.",
    );
  if (exceeds("intervalMonths", MAX_INTERVAL_MONTHS))
    throw new Rejection(INTERVAL_MONTHS_MESSAGE);
}

type LimitField = keyof Pick<
  Inspection,
  | "intervalSeconds"
  | "dueSeconds"
  | "intervalCycles"
  | "dueCycles"
  | "intervalLandings"
  | "dueLandings"
  | "intervalMonths"
>;

// A recurring interval sets its own due point, so the interval is the field
// entered; otherwise the one-time due is.
function enteredLimitFields(r: Inspection): LimitField[] {
  const entered = (interval: LimitField, due: LimitField) =>
    r[interval] !== undefined ? interval : due;
  return [
    entered("intervalSeconds", "dueSeconds"),
    entered("intervalCycles", "dueCycles"),
    entered("intervalLandings", "dueLandings"),
  ];
}

function withScheduledDue(r: InspectionRecord): Inspection {
  return {
    ...r,
    dueSeconds: r.intervalSeconds
      ? r.lastSeconds! + r.intervalSeconds
      : r.dueSeconds,
    dueCycles: r.intervalCycles
      ? r.lastCycles! + r.intervalCycles
      : r.dueCycles,
    dueLandings: r.intervalLandings
      ? r.lastLandings! + r.intervalLandings
      : r.dueLandings,
    dueDate: r.intervalMonths
      ? scheduledDueDate(r.lastDate!, r.intervalMonths)
      : r.dueDate,
    version: r.version + 1,
  };
}

function renewInspection(
  i: Inspection,
  c: CommandOf<"inspection.complete">,
): Inspection {
  return {
    ...i,
    lastDate: c.date,
    lastSeconds: c.seconds,
    lastCycles: c.cycles,
    lastLandings: c.landings,
    dueLandings: i.intervalLandings
      ? c.landings! + i.intervalLandings
      : undefined,
    dueSeconds: i.intervalSeconds ? c.seconds + i.intervalSeconds : undefined,
    dueCycles: i.intervalCycles ? c.cycles + i.intervalCycles : undefined,
    dueDate: i.intervalMonths
      ? scheduledDueDate(c.date, i.intervalMonths)
      : undefined,
    archived:
      !i.intervalSeconds &&
      !i.intervalCycles &&
      !i.intervalLandings &&
      !i.intervalMonths,
    version: c.version + 1,
  };
}

// A stored interval may predate the 1,200-month cap, and a date past year
// 9999 has no four-digit year, so no record can store it.
function scheduledDueDate(lastDate: string, intervalMonths: number) {
  const due = endOfDueMonth(lastDate, intervalMonths);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(due))
    throw new Rejection(
      "The interval puts the next due date past the year 9999. Enter a shorter interval.",
    );
  return due;
}

function checkDate(d: string, now: number) {
  if (d > latestLocalDate(now))
    throw new Rejection("Service dates cannot be in the future.");
  if (d < EARLIEST_RECORD_DATE)
    throw new Rejection(
      "Service dates cannot be before 17 December 1903. Check the year.",
    );
}
