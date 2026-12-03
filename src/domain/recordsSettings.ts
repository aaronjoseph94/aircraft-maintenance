/**
 * Responsibility: The records time zone setting's rules: planning a change
 *   or confirmation, and reading stored versions as a list of changes.
 * Layer: Domain. Pure functions shared by Convex and the demo; no I/O.
 * Dependencies: zod, src/domain (fieldRules, recordsTimeZone, rejection,
 *   settingVersions).
 *
 * A change applies from the moment it is saved: nothing recorded is re-dated
 * or renumbered, so the list of changes is how a reader learns which calendar
 * an older date was counted on.
 */
import { z } from "zod";
import { requiredText } from "./fieldRules";
import { recordsTimeZoneSchema } from "./recordsTimeZone";
import { Rejection } from "./rejection";
import { SETTING_REASON_MAX_LENGTH } from "./settingVersions";

/**
 * The most changes a setting's list shows; older ones stay in the change
 * log, where every version's audit row is kept.
 */
export const MAX_LISTED_SETTING_CHANGES = 100;

/**
 * Where the records time zone in force comes from: a stored version, the
 * deployment's RECORDS_TIME_ZONE, or the default.
 */
export type ZoneSource = "stored" | "deployment" | "default";

/** One saved version of a setting, as a person reads it in a list. */
export interface SettingChange {
  /** "adopted" by the system, "confirmed" unchanged, or "changed". */
  kind: "adopted" | "confirmed" | "changed";
  /** The value replaced; only on "changed". */
  from?: string;
  to: string;
  /** When it was saved (epoch ms). */
  at: number;
  /** The saver's name, or "the system". */
  by: string;
  reason: string;
}

/** A stored version with its payload already read to the value it holds. */
export interface SettingRow {
  savedAt: number;
  /** A user id, or "system". */
  savedBy: string;
  reason?: string;
  value: string;
  /** The value in force before this save. */
  previous?: string;
}

/** The records time zone in force and its listed changes. */
export interface RecordsTimeZoneView {
  zone: string;
  source: ZoneSource;
  confirmed: boolean;
  /** The newest stored version cannot be read; saving a zone repairs it. */
  damaged: boolean;
  changes: SettingChange[];
  moreChanges: boolean;
}

/** The install's records settings as the install profile carries them. */
export interface RecordsSettings {
  timeZone: RecordsTimeZoneView;
}

/**
 * A system administrator's records time zone save as sent: the zone, why,
 * and the setting version the form was opened on.
 *
 * @throws ZodError "Choose a time zone from the list."; "Enter the reason for
 *   the change."; "Reason for the change can be at most 500 characters."
 */
export const timeZoneChangeInput = z.object({
  timeZone: recordsTimeZoneSchema,
  reason: requiredText("reason for the change", SETTING_REASON_MAX_LENGTH),
  version: z.number().int().min(0),
});

/** A records time zone save before it is checked. */
export type TimeZoneChangeInput = z.input<typeof timeZoneChangeInput>;

/** The version a records time zone save appends, and its audit action. */
export interface TimeZoneChangePlan {
  payload: { timeZone: string; confirmed: true; previousTimeZone: string };
  action: "recordsTimeZone.changed" | "recordsTimeZone.confirmed";
  /** The reason trimmed, for the version and its audit row. */
  reason: string;
}

/**
 * Plans a records time zone save against the zone in force: the same zone
 * confirms it, another changes it.
 *
 * @param current - The zone in force and whether a stored version confirmed
 *   it.
 * @param input - The save as sent; checked here.
 * @returns The confirmed payload, naming the zone in force as the previous
 *   one, its action and the trimmed reason.
 * @throws {ZodError} The messages of {@link timeZoneChangeInput}.
 * @throws {Rejection} "The records time zone is already <zone>." for the
 *   confirmed zone in force.
 */
export function planTimeZoneChange(
  current: { zone: string; confirmed: boolean },
  input: TimeZoneChangeInput,
): TimeZoneChangePlan {
  const { timeZone, reason } = timeZoneChangeInput.parse(input);
  const unchanged = timeZone === current.zone;
  if (unchanged && current.confirmed)
    throw new Rejection(`The records time zone is already ${timeZone}.`);
  return {
    payload: { timeZone, confirmed: true, previousTimeZone: current.zone },
    action: unchanged ? "recordsTimeZone.confirmed" : "recordsTimeZone.changed",
    reason,
  };
}

/**
 * A setting's stored versions as the changes a person reads.
 *
 * @param rows - The versions, newest first.
 * @param nameOf - The name of the user a version's `savedBy` holds.
 * @returns At most {@link MAX_LISTED_SETTING_CHANGES} changes in the rows'
 *   order, and whether more rows were given. A "system" save is "adopted",
 *   by "the system"; one whose previous value equals its value is
 *   "confirmed"; any other is "changed".
 */
export function settingChanges(
  rows: readonly SettingRow[],
  nameOf: (savedBy: string) => string,
): { changes: SettingChange[]; moreChanges: boolean } {
  const changes = rows
    .slice(0, MAX_LISTED_SETTING_CHANGES)
    .map((row) => changeOf(row, nameOf));
  return { changes, moreChanges: rows.length > MAX_LISTED_SETTING_CHANGES };
}

function changeOf(
  row: SettingRow,
  nameOf: (savedBy: string) => string,
): SettingChange {
  const common = { to: row.value, at: row.savedAt, reason: row.reason ?? "" };
  if (row.savedBy === "system")
    return { kind: "adopted", ...common, by: "the system" };
  const by = nameOf(row.savedBy);
  if (row.previous === row.value) return { kind: "confirmed", ...common, by };
  return { kind: "changed", from: row.previous, ...common, by };
}
