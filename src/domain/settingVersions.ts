/**
 * Responsibility: The append-only rule for install-wide settings: their keys,
 *   table and change-log names, the next version, and reads of a history.
 * Layer: Domain. Pure functions shared by the server and the demo; no I/O.
 * Dependencies: zod, ./rejection.
 *
 * Each save inserts a new version and never edits an old one, so the history
 * of who changed an install's settings, and when, is never rewritten.
 */
import type { z } from "zod";
import { StaleRecordRejection } from "./rejection";

/** The install-wide settings that are kept as versions. */
export const SETTING_KEYS = [
  "organization",
  "branding",
  "terminology",
  "flightType",
  "recordsTimeZone",
  "defaultCurrency",
  "privacyNotice",
  "termsOfUse",
  "gettingStarted",
] as const;

/** One install-wide setting. */
export type SettingKey = (typeof SETTING_KEYS)[number];

/** The table that holds a setting's versions. */
export type SettingTable = `${SettingKey}Versions`;

/** One stored version; `payload` is the setting's JSON. */
export interface SettingVersion {
  version: number;
  savedAt: number;
  /** A user id, or "system" for a change no person made. */
  savedBy: string;
  reason?: string;
  payload: string;
}

/** Newest first per setting; a missing key means never saved. */
export type SettingHistory = Partial<
  Record<SettingKey, readonly SettingVersion[]>
>;

/**
 * How many of each setting's newest versions the install profile reads: the
 * current one, unless the profile lists the setting's changes.
 */
export const SETTING_HISTORY_DEPTH: Readonly<Record<SettingKey, number>> = {
  organization: 1,
  branding: 1,
  terminology: 1,
  flightType: 1,
  recordsTimeZone: 1,
  defaultCurrency: 1,
  privacyNotice: 1,
  termsOfUse: 1,
  gettingStarted: 1,
};

/**
 * One save: the version it was made against, the new payload and its audit
 * row.
 */
export interface SettingAppend<K extends SettingKey> {
  expectedVersion: number;
  /** A user id, or "system". */
  savedBy: string;
  reason?: string;
  /** Already parsed by the setting's schema. */
  payload: unknown;
  /** The audit action, such as "flightType.retired". */
  action: `${K}.${string}`;
  /** The audit row's before and after. */
  before?: unknown;
  after?: unknown;
}

/**
 * The table a setting's versions are stored in.
 *
 * @returns The key with "Versions" appended, such as "flightTypeVersions".
 */
export function settingTable(key: SettingKey): SettingTable {
  return `${key}Versions`;
}

/**
 * The change-log entity a setting's saves are filed under.
 *
 * @returns The key in kebab case, such as "records-time-zone".
 */
export function settingEntity(key: SettingKey): string {
  return key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

/**
 * The version a save creates, refused unless the form loaded the current one.
 *
 * @param current - The newest stored version, 0 when never saved.
 * @param expected - The version the save was made against.
 * @returns `current + 1`.
 * @throws {StaleRecordRejection} With the key as its record kind and
 *   `current`, when `expected` is any other version.
 */
export function nextVersion(
  key: SettingKey,
  current: number,
  expected: number,
): number {
  if (expected !== current) throw new StaleRecordRejection(key, current);
  return current + 1;
}

/**
 * A setting's current version.
 *
 * @returns The first row of its history, or undefined when never saved.
 */
export function newestVersion(
  history: SettingHistory,
  key: SettingKey,
): SettingVersion | undefined {
  return history[key]?.[0];
}

/**
 * The current version number of every setting.
 *
 * @returns Each key's newest version, 0 for one never saved.
 */
export function versionsOf(
  history: SettingHistory,
): Record<SettingKey, number> {
  const entries = SETTING_KEYS.map((key) => [
    key,
    newestVersion(history, key)?.version ?? 0,
  ]);
  return Object.fromEntries(entries) as Record<SettingKey, number>;
}

/**
 * A stored version's payload, read with the setting's schema.
 *
 * @param row - The version, or nothing when the setting was never saved.
 * @returns The parsed payload, or undefined for no row.
 * @throws {z.ZodError} When the stored payload no longer fits the schema.
 */
export function parsePayload<T>(
  row: SettingVersion | null | undefined,
  schema: z.ZodType<T>,
): T | undefined {
  if (!row) return undefined;
  return schema.parse(JSON.parse(row.payload));
}
