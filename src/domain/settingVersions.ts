/**
 * Responsibility: The append-only rule for install-wide settings: their keys,
 *   table and change-log names, the next version, a save's reason, and reads
 *   of a history.
 * Layer: Domain. Pure functions shared by the server and the demo; no I/O.
 * Dependencies: zod, ./rejection.
 *
 * Each save inserts a new version and never edits an old one, so the history
 * of who changed an install's settings, and when, is never rewritten.
 */
import { ZodError, type z } from "zod";
import { Rejection, StaleRecordRejection } from "./rejection";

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
  // The profile lists 100 changes; one more read says earlier ones exist.
  recordsTimeZone: 101,
  defaultCurrency: 1,
  privacyNotice: 1,
  termsOfUse: 1,
  gettingStarted: 1,
};

/** The longest reason a setting's save keeps, in characters after trimming. */
export const SETTING_REASON_MAX_LENGTH = 500;

/**
 * The most versions a setting's history lists at once, the design's "at most
 * 100"; older versions stay in the change log.
 */
export const SETTING_VERSION_LIST_MAX = 100;

/**
 * One save: the version it was made against, the new payload and its audit
 * row.
 */
export interface SettingAppend<K extends SettingKey> {
  expectedVersion: number;
  /** A user id, or "system". */
  savedBy: string;
  reason?: string;
  /** The setting's payload schema; the save stores what it parses. */
  schema: z.ZodType<unknown>;
  payload: unknown;
  /** The audit action, such as "flightType.retired". */
  action: `${K}.${string}`;
  /** The audit row's before and after. */
  before?: unknown;
  after?: unknown;
}

/**
 * A stored version whose payload is not JSON or no longer fits its schema: a
 * fault in the stored data, never a refusal, so it is never shown as one.
 * The message names the setting and version only; the payload may hold
 * personal data.
 *
 * @param key - The setting whose stored version is damaged.
 * @param version - The damaged version.
 * @param cause - The JSON or schema error, for diagnosis.
 */
export class SettingPayloadError extends Error {
  readonly key: SettingKey;
  readonly version: number;
  constructor(key: SettingKey, version: number, cause: unknown) {
    super(`The stored ${key} setting, version ${version}, cannot be read.`, {
      cause,
    });
    this.name = "SettingPayloadError";
    this.key = key;
    this.version = version;
  }
}

/** A stored payload as a read model sees it. */
export type PayloadRead<T> =
  | { state: "absent" }
  | { state: "read"; value: T }
  | { state: "damaged"; error: SettingPayloadError };

/**
 * The table a setting's versions are stored in.
 *
 * @param key - The setting.
 * @returns The key with "Versions" appended, such as "flightTypeVersions".
 */
export function settingTable(key: SettingKey): SettingTable {
  return `${key}Versions`;
}

/**
 * The change-log entity a setting's saves are filed under.
 *
 * @param key - The setting.
 * @returns The key in kebab case, such as "records-time-zone".
 */
export function settingEntity(key: SettingKey): string {
  return key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

/**
 * The version a save creates, refused unless the form loaded the current one.
 *
 * @param key - The setting, the refusal's record kind.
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
 * The reason a whole-value save keeps on its version and change-log row.
 *
 * @param reason - The reason as typed, if any.
 * @returns It trimmed; undefined when absent or blank.
 * @throws {Rejection} "Keep the reason to 500 characters." for a longer one.
 */
export function settingReason(reason: string | undefined): string | undefined {
  const why = reason?.trim() || undefined;
  if (why && why.length > SETTING_REASON_MAX_LENGTH)
    throw new Rejection(
      `Keep the reason to ${SETTING_REASON_MAX_LENGTH} characters.`,
    );
  return why;
}

/**
 * A setting's current version.
 *
 * @param history - The versions read, newest first per setting.
 * @param key - The setting.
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
 * @param history - The versions read, newest first per setting.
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
 * A stored version's payload, for a command that edits part of the stored
 * value and so cannot go on without it. A read model uses
 * {@link readPayload}.
 *
 * @param key - The setting, named in the error.
 * @param row - The version, or nothing when the setting was never saved.
 * @param schema - The setting's payload schema.
 * @returns The parsed payload, or undefined for no row.
 * @throws {SettingPayloadError} When the payload is not JSON or does not fit
 *   `schema`.
 */
export function parsePayload<T>(
  key: SettingKey,
  row: SettingVersion | null | undefined,
  schema: z.ZodType<T>,
): T | undefined {
  const read = readPayload(key, row, schema);
  if (read.state === "damaged") throw read.error;
  return read.state === "read" ? read.value : undefined;
}

/**
 * A stored version's payload, read with the setting's schema, for a read
 * model that falls back to the default rather than fail every reader.
 *
 * @param key - The setting, named in a damaged read's error.
 * @param row - The version, or nothing when the setting was never saved.
 * @param schema - The setting's payload schema.
 * @returns "absent" for no row, "read" with the parsed value, or "damaged"
 *   when the payload is not JSON or does not fit `schema`.
 * @throws Any error from `schema` other than a ZodError: a fault in the
 *   schema itself, not in the row.
 */
export function readPayload<T>(
  key: SettingKey,
  row: SettingVersion | null | undefined,
  schema: z.ZodType<T>,
): PayloadRead<T> {
  if (!row) return { state: "absent" };
  try {
    return { state: "read", value: schema.parse(JSON.parse(row.payload)) };
  } catch (cause) {
    // Only a damaged row is expected here; any other error is a fault in the
    // schema itself and must surface.
    if (!(cause instanceof SyntaxError || cause instanceof ZodError))
      throw cause;
    const error = new SettingPayloadError(key, row.version, cause);
    return { state: "damaged", error };
  }
}
