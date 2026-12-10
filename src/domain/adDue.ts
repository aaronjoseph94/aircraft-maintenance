/**
 * Responsibility: Which compliance entry sets an AD action's next due, and
 *   the due limits that entry gives it.
 * Layer: Domain. Pure functions shared by the browser, the demo and Convex;
 *   no I/O, no React.
 * Dependencies: ./rejection; types from ./airworthiness.
 *
 * A correction may leave an action's entries out of date order, so the next
 * due follows the latest-dated entry, not the last one recorded (ADR-0027).
 */
import type { ADCompliance, ADTask } from "./airworthiness";
import { Rejection } from "./rejection";

/** The due limits an entry gives its action; `null` or "" is not set. */
export type DueLimits = Pick<
  ADTask,
  "dueDate" | "dueHours" | "dueCycles" | "dueLandings"
>;

/** A counter an action's repeat interval counts from the entry. */
export type DueCounter = "hours" | "cycles" | "landings";

/** The refusal for an entry that cannot give its action a next due. */
export const MISSING_COUNTER_MESSAGE =
  "Record the counter needed to calculate the next due.";

/**
 * Whether an action repeats: it has a day, hour, cycle or landing interval.
 *
 * @param t - The action.
 */
export function hasInterval(t: ADTask) {
  return !!(
    t.intervalDays ||
    t.intervalHours ||
    t.intervalCycles ||
    t.intervalLandings
  );
}

/**
 * The entry that sets an action's next due: the one with the latest date; on
 * equal dates, the one whose original was recorded last.
 *
 * @param entries - One action's compliance as corrected
 *   (`effectiveCompliance`), in the order the originals were recorded. A
 *   correction keeps its original's place, so correcting a note cannot change
 *   which entry wins a tie.
 * @returns That entry, or undefined for none.
 */
export function dueSettingEntry(entries: readonly ADCompliance[]) {
  return entries.reduce<ADCompliance | undefined>(
    (best, h) => (best && h.date < best.date ? best : h),
    undefined,
  );
}

/**
 * The counters an action's repeat intervals need and an entry lacks.
 *
 * @param t - The action.
 * @param entry - A compliance entry on it.
 * @returns Any of "hours", "cycles" and "landings", in that order.
 */
export function missingDueCounters(t: ADTask, entry: ADCompliance) {
  const missing: DueCounter[] = [];
  if (t.intervalHours && entry.hours === null) missing.push("hours");
  if (t.intervalCycles && entry.cycles === null) missing.push("cycles");
  if (t.intervalLandings && entry.landings == null) missing.push("landings");
  return missing;
}

/**
 * The due limits an action takes from the entry that sets its due.
 *
 * @param t - The action.
 * @param entry - The entry that sets its due.
 * @returns The date (entry date plus the day interval, or ""), and the hours,
 *   cycles and landings (entry counter plus interval, or null where the
 *   action has no such interval). Undefined when the entry ends the action
 *   (`terminatedBy`) or the action does not repeat: its limits stay as they
 *   are.
 * @throws {Rejection} "Record the counter needed to calculate the next due."
 *   when the entry lacks a counter an interval needs.
 */
export function dueFrom(t: ADTask, entry: ADCompliance): DueLimits | undefined {
  if (entry.terminatedBy || !hasInterval(t)) return undefined;
  if (missingDueCounters(t, entry).length)
    throw new Rejection(MISSING_COUNTER_MESSAGE);
  // The counters are present: missingDueCounters refused any that were not.
  return {
    dueDate: t.intervalDays ? addDays(entry.date, t.intervalDays) : "",
    dueHours: t.intervalHours ? entry.hours! + t.intervalHours : null,
    dueCycles: t.intervalCycles ? entry.cycles! + t.intervalCycles : null,
    dueLandings: t.intervalLandings
      ? entry.landings! + t.intervalLandings
      : null,
  };
}

/**
 * The compliance fields an action's next due is worked out from: the date
 * (which entry sets the due, and the day limit), the counters the intervals
 * count from, and whether the entry ends the action. Every other field
 * describes the work done, not the due.
 */
export const DUE_INPUT_FIELDS = [
  "date",
  "hours",
  "cycles",
  "landings",
  "terminatedBy",
] as const satisfies readonly (keyof ADCompliance)[];

type DueInput = (typeof DUE_INPUT_FIELDS)[number];

// The interval of an action that counts from each due input. An input its
// action has no interval for cannot move that action's due.
const INTERVAL_OF_INPUT = {
  date: "intervalDays",
  hours: "intervalHours",
  cycles: "intervalCycles",
  landings: "intervalLandings",
} as const satisfies Record<Exclude<DueInput, "terminatedBy">, keyof ADTask>;

/**
 * Whether the entry that sets an action's due gives other limits after a
 * correction than before it: it differs in a field in
 * {@link DUE_INPUT_FIELDS} that one of the action's own intervals counts
 * from, or in whether it ends the action. The date counts for a day interval
 * only, and each counter for an interval in that counter only.
 *
 * @param t - The action.
 * @param before - The entry that set the due: the one a correction replaces,
 *   or the one another entry takes the setting from.
 * @param after - The entry that sets it now: the correction, or the other
 *   entry that takes over.
 * @returns True when {@link dueFrom} would give other limits, or give limits
 *   where it gave none. Landings never recorded read as left blank, and an
 *   entry that ends the action differs only by whether it does, not by what
 *   it says ended it. It compares the inputs, so unlike `dueFrom` it does not
 *   throw for an entry that lacks a counter an interval needs.
 */
export function movesDue(t: ADTask, before: ADCompliance, after: ADCompliance) {
  return DUE_INPUT_FIELDS.some((k) => {
    if (k !== "terminatedBy" && !t[INTERVAL_OF_INPUT[k]]) return false;
    return dueInput(before, k) !== dueInput(after, k);
  });
}

/**
 * The due limits an action takes when one of its entries is corrected. They
 * are recalculated only when the entry that sets the due after the correction
 * would give other limits than the one that set it before ({@link movesDue}),
 * whether that is the corrected entry or another that takes over the
 * setting. Any other correction leaves all four limits as they are, even ones
 * changed by hand since: one to the setter's evidence or mechanic, to a date
 * or counter no interval of the action counts from, or one that hands the
 * setting to an entry with the same date and counters the action counts from,
 * cannot change the limits {@link dueFrom} gives.
 *
 * @param t - The action.
 * @param entries - Its compliance as corrected before this correction, in the
 *   order the originals were recorded.
 * @param at - Index in `entries` of the entry being corrected.
 * @param entry - The correction, which takes that entry's place.
 * @returns The limits to set, or undefined to leave them as they are.
 * @throws {Rejection} "Record the counter needed to calculate the next due."
 *   when the correction itself would set the due and lacks a counter; "This
 *   correction would make the entry of <date> set the next due, and it lacks
 *   the <counters> the interval needs. Correct that entry first." when
 *   another entry would, and lacks one. Neither is thrown where the limits
 *   are not recalculated.
 */
export function dueAfterCorrection(
  t: ADTask,
  entries: readonly ADCompliance[],
  at: number,
  entry: ADCompliance,
) {
  const before = dueSettingEntry(entries);
  const after = dueSettingEntry(entries.map((h, i) => (i === at ? entry : h)));
  if (!before || !after || !hasInterval(t) || after.terminatedBy)
    return undefined;
  if (!settingMovesDue(t, before, after)) return undefined;
  const missing = missingDueCounters(t, after);
  if (missing.length && after === entry)
    throw new Rejection(MISSING_COUNTER_MESSAGE);
  if (missing.length)
    throw new Rejection(
      `This correction would make the entry of ${after.date} set the next due, and it lacks the ${listCounters(missing)} the interval needs. Correct that entry first.`,
    );
  return dueFrom(t, after);
}

// An entry that takes over without a counter its interval needs cannot give
// limits to compare with the old setter's, so the correction is refused
// afterwards, not left alone as if nothing moved.
function settingMovesDue(t: ADTask, before: ADCompliance, after: ADCompliance) {
  const takesOver = originalOf(after) !== originalOf(before);
  if (takesOver && missingDueCounters(t, after).length) return true;
  return movesDue(t, before, after);
}

// Every correction names its original entry, so the latest one wins.
function originalOf(h: ADCompliance) {
  return h.corrects ?? h.uuid;
}

// A value of a due input as corrections compare it.
function dueInput(h: ADCompliance, key: DueInput) {
  return key === "terminatedBy" ? !!h.terminatedBy : (h[key] ?? null);
}

// "hours", "hours and cycles", "hours, cycles and landings".
function listCounters(counters: DueCounter[]) {
  if (counters.length < 2) return counters.join("");
  return `${counters.slice(0, -1).join(", ")} and ${counters.at(-1)}`;
}

function addDays(isoDate: string, days: number) {
  const d = new Date(isoDate + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
