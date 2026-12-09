/**
 * Responsibility: An AD's compliance history as corrected, its latest entry,
 *   and the rounding allowed when it is compared with the counters.
 * Layer: Domain. Pure functions; no I/O, no React.
 * Dependencies: src/domain/adDue.ts (which entry sets the due); types from
 *   src/domain/airworthiness.ts.
 *
 * Kept out of airworthiness.ts, which re-exports it, so modules that
 * airworthiness.ts imports can use it without an import cycle.
 */
import { dueSettingEntry, hasInterval } from "./adDue";
import type { AD, ADCompliance } from "./airworthiness";

/**
 * Hours a compliance entry may lie above the current counters: totals are
 * shown to 0.1 h, so an entry copied from the screen can sit up to 0.05 h
 * above the stored seconds.
 */
export const HOURS_ROUNDING_ALLOWANCE = 0.05;

/**
 * The compliance history as corrected: each correction takes the place of
 * the entry it corrects, the latest correction winning. The originals stay
 * in `history` (ADR-0005).
 *
 * @param r - The AD.
 * @returns One entry per original, in history order: its latest correction,
 *   or the original itself.
 */
export function effectiveCompliance(r: Pick<AD, "history">): ADCompliance[] {
  const latest = new Map<string, ADCompliance>();
  for (const h of r.history) if (h.corrects) latest.set(h.corrects, h);
  return r.history
    .filter((h) => !h.corrects)
    .map((h) => latest.get(h.uuid) ?? h);
}

/**
 * The entry that sets one required action's next due, as corrected: the one
 * with the latest date, not the last in history, since a correction can leave
 * the entries out of date order (ADR-0027).
 *
 * @param r - The AD.
 * @param taskUuid - The required action.
 * @returns That entry; on equal dates the one whose original was recorded
 *   last. Undefined if the action has none.
 */
export const lastCompliance = (r: AD, taskUuid: string) =>
  dueSettingEntry(
    effectiveCompliance(r).filter((h) => h.taskUuid === taskUuid),
  );

/**
 * The AD's latest compliance entry as corrected, across all its actions, for
 * reports and exports. It is picked by the rule that picks the entry setting
 * a due, so a printout agrees with the screen.
 *
 * @param r - The AD, or its history.
 * @returns The entry with the latest date; on equal dates the one whose
 *   original was recorded last. Undefined if the AD has none.
 */
export const latestADCompliance = (r: Pick<AD, "history">) =>
  dueSettingEntry(effectiveCompliance(r));

/**
 * A compliance history in one line, for comparing two copies of an AD: how
 * many entries it holds and its latest one ({@link latestADCompliance}).
 *
 * @param history - The AD's stored history, corrections included.
 * @returns "No entries", or "<n> entries; latest <date> at <hours> h by
 *   <mechanic>", without the hours when the entry has none.
 */
export function summarizeComplianceHistory(history: AD["history"]) {
  const latest = latestADCompliance({ history });
  if (!latest) return "No entries";
  const at = latest.hours === null ? "" : ` at ${latest.hours} h`;
  const count = `${history.length} ${history.length === 1 ? "entry" : "entries"}`;
  return `${count}; latest ${latest.date}${at} by ${latest.mechanic}`;
}

/**
 * The compliance entries that give an action its next due, for marking them
 * on the screen: per action that repeats, the entry {@link lastCompliance}
 * names, unless it ends the action (`terminatedBy`), when the limits stay as
 * they are.
 *
 * @param r - The AD.
 * @returns The uuids of those entries as corrected (a correction's own uuid,
 *   not its original's).
 */
export function dueSettingUuids(r: AD): Set<string> {
  const uuids = new Set<string>();
  for (const t of r.tasks.filter(hasInterval)) {
    const entry = lastCompliance(r, t.uuid);
    if (entry && !entry.terminatedBy) uuids.add(entry.uuid);
  }
  return uuids;
}
