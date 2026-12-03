/**
 * Responsibility: An install's flight-type list: its rules, the commands that
 *   edit it, the check on a flight's type, the choices a form offers, and its
 *   read from the install profile.
 * Layer: Domain. Pure zod schemas and functions; no I/O, no React.
 * Dependencies: zod, ./installConfig (isPrintableText), ./installProfile
 *   (type), ./rejection, ./settingVersions.
 *
 * Flights store a type's label as text, so a type is retired, never renamed or
 * deleted: every stored or queued flight keeps a label the list knows. Never
 * import ./model, which re-exports the standard labels from here.
 */
import { z } from "zod";
import { isPrintableText } from "./installConfig";
import type { ProfileHolder } from "./installProfile";
import { Rejection } from "./rejection";
import {
  parsePayload,
  SETTING_REASON_MAX_LENGTH,
  type SettingVersion,
} from "./settingVersions";

/** The longest flight-type label, in characters after trimming. */
export const FLIGHT_TYPE_LABEL_MAX = 40;
/** The most flight types an install lists, retired ones included. */
export const FLIGHT_TYPES_MAX = 40;

/**
 * The four standard types of operation, in display order: the seed of every
 * install's list.
 */
export const FLIGHT_OPERATIONS = [
  "Private (Part 91)",
  "Training (Part 61/141)",
  "Commercial (Part 135)",
  "Maintenance/ferry",
] as const;

/** The standard type a new flight starts with until an install changes it. */
export const DEFAULT_FLIGHT_OPERATION = FLIGHT_OPERATIONS[0];

const ID_MAX_LENGTH = 40;
// The id of an added type whose label has no a–z letter or digit.
const FALLBACK_ID = "type";
const LABEL_RULE = `Name the flight type in 1–${FLIGHT_TYPE_LABEL_MAX} characters, with no line breaks or control characters.`;

/** A type of operation a flight is logged as; flights store its `label`. */
export interface FlightType {
  /** Stable for the type's life; commands name a type by it. */
  id: string;
  label: string;
  retired: boolean;
}

/**
 * An install's flight types in display order, retired ones included, and
 * the one a new flight starts with.
 */
export interface FlightTypeList {
  types: FlightType[];
  defaultId: string;
}

// Format characters (direction overrides, zero-width spaces) are invisible,
// so a label holding one could look the same as another type's.
const labelSchema = z
  .string()
  .trim()
  .min(1, LABEL_RULE)
  .max(FLIGHT_TYPE_LABEL_MAX, LABEL_RULE)
  .refine(isPrintableText, LABEL_RULE)
  .refine((label) => !/\p{Cf}/u.test(label), LABEL_RULE);

/**
 * One stored flight type.
 *
 * @throws {z.ZodError} From `parse()`: a label of 1–40 printable characters
 *   after trimming, none of them a format character; an id of 1–40
 *   characters from a–z, 0–9 and "-".
 */
export const flightTypeSchema: z.ZodType<FlightType> = z.object({
  id: z
    .string()
    .max(ID_MAX_LENGTH)
    .regex(/^[a-z0-9-]+$/),
  label: labelSchema,
  retired: z.boolean(),
});

/**
 * A stored flight-type list.
 *
 * @throws {z.ZodError} From `parse()`: 1–40 types; labels unique ignoring
 *   case, compatibility forms (NFKC) and runs of spaces, retired ones
 *   included; unique ids; a default on the list and not retired, so at least
 *   one type is in use.
 */
export const flightTypeListSchema: z.ZodType<FlightTypeList> = z
  .object({
    types: z.array(flightTypeSchema).min(1).max(FLIGHT_TYPES_MAX),
    defaultId: z.string(),
  })
  .superRefine((list, ctx) => {
    for (const message of listIssues(list))
      ctx.addIssue({ code: "custom", message });
  });

// Ids never follow a label: stored lists and commands refer to them.
const DEFAULT_IDS: Record<(typeof FLIGHT_OPERATIONS)[number], string> = {
  "Private (Part 91)": "private-91",
  "Training (Part 61/141)": "training-61-141",
  "Commercial (Part 135)": "commercial-135",
  "Maintenance/ferry": "maintenance-ferry",
};

/**
 * The list an install has until an administrator first changes it: the four
 * standard types, Private (Part 91) the default. Never change it in place.
 */
export const DEFAULT_FLIGHT_TYPES: FlightTypeList = {
  types: FLIGHT_OPERATIONS.map((label) => ({
    id: DEFAULT_IDS[label],
    label,
    retired: false,
  })),
  defaultId: DEFAULT_IDS[DEFAULT_FLIGHT_OPERATION],
};

/**
 * An administrator's change to the list. `move` puts the type at index `to`
 * of `types`, from 0. There is no delete: a type is retired.
 */
export type FlightTypeCommand =
  | { action: "add"; label: string }
  | { action: "retire"; id: string; reason?: string }
  | { action: "restore"; id: string }
  | { action: "move"; id: string; to: number }
  | { action: "makeDefault"; id: string };

/**
 * A flight-type command as the browser sends it. It checks the shape only;
 * {@link applyFlightTypeCommand} applies the rules.
 *
 * @throws {z.ZodError} From `parse()` on an unknown action or a missing or
 *   mistyped field.
 */
export const flightTypeCommandSchema: z.ZodType<FlightTypeCommand> =
  z.discriminatedUnion("action", [
    z.object({ action: z.literal("add"), label: z.string() }),
    z.object({
      action: z.literal("retire"),
      id: z.string(),
      reason: z.string().optional(),
    }),
    z.object({ action: z.literal("restore"), id: z.string() }),
    z.object({ action: z.literal("move"), id: z.string(), to: z.number() }),
    z.object({ action: z.literal("makeDefault"), id: z.string() }),
  ]);

/** An applied command: the new list, and its change-log row's fields. */
export interface FlightTypeChange {
  list: FlightTypeList;
  reason?: string;
  before?: unknown;
  after?: unknown;
  action: `flightType.${"added" | "retired" | "restored" | "moved" | "default_changed"}`;
}

/**
 * Applies an administrator's command to the list; `list` is not changed.
 *
 * @param list - The current list.
 * @param command - The change, its shape already checked.
 * @returns The new list and its audit fields: `after` the added type;
 *   `before` and `after` the changed type (a moved one with its `position`)
 *   or the old and new default; a retire's `reason`, trimmed, if any. A
 *   command that changes nothing (retiring a retired type, restoring an
 *   active one, making the default the default, moving a type to its own
 *   place) succeeds with a list equal to `list`; {@link changesList} tells
 *   it apart.
 * @throws {Rejection} The label rule; "“<existing label>” is already a flight
 *   type. Restore it if it was retired."; "An install can list at most 40
 *   flight types."; "That flight type is no longer on the list."; "Keep at
 *   least one flight type in use."; "Make another type the default before
 *   retiring this one."; "Keep the reason for retiring to 500 characters.";
 *   "Choose a position on the list."; "Restore this type before making it
 *   the default."
 */
export function applyFlightTypeCommand(
  list: FlightTypeList,
  command: FlightTypeCommand,
): FlightTypeChange {
  switch (command.action) {
    case "add":
      return addType(list, command.label);
    case "retire":
      return retireType(list, command.id, command.reason);
    case "restore":
      return restoreType(list, command.id);
    case "move":
      return moveType(list, command.id, command.to);
    case "makeDefault":
      return makeDefault(list, command.id);
  }
}

/**
 * Whether an applied command changes the list, so a save appends a version
 * and a change-log row only for a real change.
 *
 * @param before - The list the command was applied to.
 * @param change - The applied command.
 * @returns False when `change.list` has the same default and the same types
 *   (id, label, retired) in the same order as `before`.
 */
export function changesList(
  before: FlightTypeList,
  change: FlightTypeChange,
): boolean {
  const after = change.list;
  if (after.defaultId !== before.defaultId) return true;
  if (after.types.length !== before.types.length) return true;
  return after.types.some((type, n) => !sameType(type, before.types[n]));
}

/**
 * Checks a flight's type of operation against the list, matching the label
 * exactly as listed.
 *
 * @param list - The install's list.
 * @param label - The flight's type of operation.
 * @param o.allowRetired - True where the entry may have chosen its type before
 *   it was retired: a queued entry.
 * @throws {Rejection} "“<label>” is not a type of operation on this install.
 *   Edit the entry and choose one from the list."; "“<label>” is retired.
 *   Choose a current type of operation." unless `allowRetired`.
 */
export function assertFlightType(
  list: FlightTypeList,
  label: string,
  o: { allowRetired: boolean },
): void {
  const type = list.types.find((t) => t.label === label);
  if (!type)
    throw new Rejection(
      `“${label}” is not a type of operation on this install. Edit the entry and choose one from the list.`,
    );
  if (type.retired && !o.allowRetired)
    throw new Rejection(
      `“${label}” is retired. Choose a current type of operation.`,
    );
}

/**
 * Checks the type of operation a new entry chose on this device, against the
 * device's copy of the list. A label the copy lacks passes: it may have been
 * added on another device since, and the server checks it when the entry
 * syncs.
 *
 * @param list - This device's copy of the install's list.
 * @param label - The type the entry chose.
 * @throws {Rejection} "“<label>” is retired. Choose a current type of
 *   operation." when the copy has it retired.
 */
export function assertNewEntryType(list: FlightTypeList, label: string): void {
  if (list.types.some((t) => t.label === label))
    assertFlightType(list, label, { allowRetired: false });
}

/**
 * The list a stored version holds, for a command that edits it.
 *
 * @param row - The newest `flightType` version, or none when never saved.
 * @returns Its list, or a fresh copy of {@link DEFAULT_FLIGHT_TYPES} for no
 *   row, so a caller that changes it never changes the default.
 * @throws {SettingPayloadError} When the stored list is not JSON or no longer
 *   fits the list rules.
 */
export function flightTypeListFrom(
  row: SettingVersion | null | undefined,
): FlightTypeList {
  const stored = parsePayload("flightType", row, flightTypeListSchema);
  return stored ?? structuredClone(DEFAULT_FLIGHT_TYPES);
}

/**
 * The install's flight types, as the device's copy of the profile holds them.
 *
 * @param s - A snapshot, or anything else that holds a cached profile.
 * @returns The cached list, or a fresh copy of {@link DEFAULT_FLIGHT_TYPES}
 *   when the profile or its list is missing or no longer fits the list rules,
 *   as in a copy cached by an older release; never throws.
 */
export function flightTypesOf(s: ProfileHolder): FlightTypeList {
  const cached = flightTypeListSchema.safeParse(s.installProfile?.flightTypes);
  return cached.success ? cached.data : structuredClone(DEFAULT_FLIGHT_TYPES);
}

/**
 * The type of operation a new flight starts with.
 *
 * @param list - The install's list.
 * @returns The label of the list's default type.
 * @throws {Error} For a list whose default is not on it, which no parsed list
 *   is.
 */
export function defaultFlightLabel(list: FlightTypeList): string {
  const type = findType(list, list.defaultId);
  if (!type)
    throw new Error(`Flight-type default "${list.defaultId}" is not listed.`);
  return type.label;
}

/** One type of operation a flight form offers. */
export interface FlightTypeChoice {
  label: string;
  /** On the list but retired: the form asks for a current type. */
  retired: boolean;
  /**
   * False for a held label this copy of the list lacks: it may have been
   * added on another device since, so it is not called retired.
   */
  listed: boolean;
}

/**
 * The types a form offers.
 *
 * @param list - The install's list.
 * @param held - The label the entry holds, if any.
 * @returns The active types in list order, then `held` when it is not one
 *   of them: retired if the list has it, unlisted if not.
 */
export function flightTypeChoices(
  list: FlightTypeList,
  held?: string,
): FlightTypeChoice[] {
  const choices = list.types
    .filter((t) => !t.retired)
    .map((t) => ({ label: t.label, retired: false, listed: true }));
  if (!held || choices.some((c) => c.label === held)) return choices;
  const listed = list.types.some((t) => t.label === held);
  return [...choices, { label: held, retired: listed, listed }];
}

function addType(list: FlightTypeList, typed: string): FlightTypeChange {
  // Pasted text brings no-break and doubled spaces and decomposed accents,
  // which the flight form shows as the plain forms: store one form.
  const composed = typed.normalize("NFC").replace(/\p{Zs}+/gu, " ");
  const parsed = labelSchema.safeParse(composed);
  if (!parsed.success) throw new Rejection(LABEL_RULE);
  const label = parsed.data;
  const existing = list.types.find(
    (t) => labelKey(t.label) === labelKey(label),
  );
  if (existing)
    throw new Rejection(
      `“${existing.label}” is already a flight type. Restore it if it was retired.`,
    );
  if (list.types.length >= FLIGHT_TYPES_MAX)
    throw new Rejection(
      `An install can list at most ${FLIGHT_TYPES_MAX} flight types.`,
    );
  const type = { id: newId(list, label), label, retired: false };
  const types = [...list.types, type];
  return { list: { ...list, types }, action: "flightType.added", after: type };
}

function retireType(
  list: FlightTypeList,
  id: string,
  reason: string | undefined,
): FlightTypeChange {
  const before = typeById(list, id);
  const after = { ...before, retired: true };
  const next = withType(list, after);
  if (!next.types.some((t) => !t.retired))
    throw new Rejection("Keep at least one flight type in use.");
  if (id === list.defaultId)
    throw new Rejection(
      "Make another type the default before retiring this one.",
    );
  const why = reason?.trim() || undefined;
  if (why && why.length > SETTING_REASON_MAX_LENGTH)
    throw new Rejection(
      `Keep the reason for retiring to ${SETTING_REASON_MAX_LENGTH} characters.`,
    );
  return {
    list: next,
    action: "flightType.retired",
    reason: why,
    before,
    after,
  };
}

function restoreType(list: FlightTypeList, id: string): FlightTypeChange {
  const before = typeById(list, id);
  const after = { ...before, retired: false };
  const next = withType(list, after);
  return { list: next, action: "flightType.restored", before, after };
}

function moveType(
  list: FlightTypeList,
  id: string,
  to: number,
): FlightTypeChange {
  const type = typeById(list, id);
  const from = list.types.indexOf(type);
  if (!Number.isInteger(to) || to < 0 || to >= list.types.length)
    throw new Rejection("Choose a position on the list.");
  const types = list.types.filter((t) => t !== type);
  types.splice(to, 0, type);
  return {
    list: { ...list, types },
    action: "flightType.moved",
    before: { ...type, position: from },
    after: { ...type, position: to },
  };
}

function makeDefault(list: FlightTypeList, id: string): FlightTypeChange {
  const after = typeById(list, id);
  if (after.retired)
    throw new Rejection("Restore this type before making it the default.");
  return {
    list: { ...list, defaultId: id },
    action: "flightType.default_changed",
    before: findType(list, list.defaultId),
    after,
  };
}

function listIssues(list: FlightTypeList): string[] {
  const issues: string[] = [];
  const labels = new Set<string>();
  const ids = new Set<string>();
  for (const { id, label } of list.types) {
    if (labels.has(labelKey(label)))
      issues.push(`“${label}” is listed twice, ignoring case.`);
    if (ids.has(id)) issues.push(`The id “${id}” is listed twice.`);
    labels.add(labelKey(label));
    ids.add(id);
  }
  const defaultType = findType(list, list.defaultId);
  if (!defaultType || defaultType.retired)
    issues.push("The default flight type must be listed and in use.");
  return issues;
}

// A slug of the label, made unique with "-2", "-3"… and cut to the id
// limit, which lower-casing can outgrow ("İ" becomes two characters).
function newId(list: FlightTypeList, label: string): string {
  const slug = label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, ID_MAX_LENGTH)
    .replace(/^-+|-+$/g, "");
  const base = slug || FALLBACK_ID;
  const taken = new Set(list.types.map((t) => t.id));
  let id = base;
  for (let n = 2; taken.has(id); n++)
    id = `${base.slice(0, ID_MAX_LENGTH - `-${n}`.length)}-${n}`;
  return id;
}

// Unique ignoring case, compatibility forms (no-break spaces, full-width
// letters) and runs of spaces: two such labels would read as one type on the
// flight form and in the flight log. Only space separators collapse; the
// label rule refuses line breaks.
function labelKey(label: string): string {
  return label
    .normalize("NFKC")
    .replace(/\p{Zs}+/gu, " ")
    .toLowerCase();
}

function sameType(a: FlightType, b: FlightType): boolean {
  return a.id === b.id && a.label === b.label && a.retired === b.retired;
}

function findType(list: FlightTypeList, id: string): FlightType | undefined {
  return list.types.find((t) => t.id === id);
}

function typeById(list: FlightTypeList, id: string): FlightType {
  const type = findType(list, id);
  if (!type) throw new Rejection("That flight type is no longer on the list.");
  return type;
}

function withType(list: FlightTypeList, type: FlightType): FlightTypeList {
  const types = list.types.map((t) => (t.id === type.id ? type : t));
  return { ...list, types };
}
