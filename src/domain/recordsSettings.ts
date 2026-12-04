/**
 * Responsibility: The records time zone setting's rules: planning a change,
 *   the profile's view of the zone and its changes, its readers, and the
 *   zone note lines exports print.
 * Layer: Domain. Pure functions shared by Convex, the demo and the browser;
 *   no I/O, except that the note lines read the clock (zoneLabel).
 * Dependencies: zod, src/domain (fieldRules, hiddenCharacters, installProfile
 *   (type), model, recordsTimeZone, rejection, settingVersions).
 *
 * A change applies from the moment it is saved: nothing recorded is re-dated
 * or renumbered, so the list of changes is how a reader learns which calendar
 * an older date was counted on.
 */
import { z } from "zod";
import { requiredText } from "./fieldRules";
import { withoutHiddenCharacters } from "./hiddenCharacters";
import type { ProfileHolder } from "./installProfile";
import { localDate } from "./model";
import {
  dateInZone,
  DEFAULT_RECORDS_TIME_ZONE,
  recordsTimeZonePayloadSchema,
  recordsTimeZoneSchema,
  resolvedZone,
  zoneLabel,
} from "./recordsTimeZone";
import { Rejection } from "./rejection";
import {
  readPayload,
  SETTING_REASON_MAX_LENGTH,
  type SettingHistory,
  type SettingVersion,
} from "./settingVersions";

/**
 * The most changes a setting's list shows; older ones stay in the change
 * log, where every version's audit row is kept.
 */
export const MAX_LISTED_SETTING_CHANGES = 100;

/**
 * The most lines a PDF's compact zone changes take, in a page footer or the
 * status sheet's zone table: one per change, or two when a change's reason
 * wraps ({@link pageFooterNoteLines}). A footer repeats on every page, so it
 * keeps to the newest few and points to the rest.
 */
export const PAGE_FOOTER_CHANGES = 3;

/** Measures and cuts text in the font, size and width a footer prints in. */
export interface LineFit {
  /** The width of one footer line. */
  readonly width: number;
  /** The printed width of `text`. */
  measure(text: string): number;
  /** Cuts `text` to `room` (the whole line by default), ending in "…". */
  cut(text: string, room?: number): string;
}

// Keeps every line whole: a footer that lists no changes needs no fit.
const WHOLE_LINES: LineFit = {
  width: Infinity,
  measure: () => 0,
  cut: (text) => text,
};

// R80 addendum 2, third amendment: a long name never takes more than a
// fifth of the line, and never the room the reason keeps in reserve.
const FOOTER_NAME_SHARE = 1 / 5;
// The reason's reserve (the ruling's FOOTER_REASON_MIN_WIDTH): the printed
// width of 12 ordinary letters, measured in each footer's own font. The date
// and the widest zone words (New_Salem to Buenos_Aires) take about 146 mm of
// a 176 mm footer at 8 pt, so no fixed share of the line could keep it.
const FOOTER_REASON_MIN_TEXT = "n".repeat(12);
// A name cut shorter than this says nothing, so the reason wraps instead.
const FOOTER_NAME_MIN_TEXT = "nnn…";
const FOOTER_CONTINUATION_INDENT = "    ";
// A Latin word between the saver's name and the reason keeps them apart for
// the bidi algorithm: with only ": " between a Hebrew-ending name and a
// Hebrew-starting reason, both print as one right-to-left run and the colon
// lands in the wrong place.
const REASON_LEAD = "; reason: ";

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

/** The zone in force and where it comes from, without its changes. */
export type RecordsZoneFields = Pick<
  RecordsTimeZoneView,
  "zone" | "source" | "confirmed" | "damaged"
>;

const settingChangeSchema = z.object({
  kind: z.enum(["adopted", "confirmed", "changed"]),
  from: z.string().optional(),
  to: z.string(),
  at: z.number(),
  by: z.string(),
  reason: z.string(),
});

/**
 * The records settings as a device reads them from a cached profile. The
 * zone must be one this device's Intl knows, since every reader computes
 * dates in it; it need not be a storable name, because a deployment's zone
 * ("US/Central", "+05:30") is reported until a zone is stored.
 */
export const recordsSettingsSchema: z.ZodType<RecordsSettings> = z.object({
  timeZone: z.object({
    zone: z.string().refine((zone) => resolvedZone(zone) !== undefined),
    source: z.enum(["stored", "deployment", "default"]),
    confirmed: z.boolean(),
    damaged: z.boolean(),
    changes: z.array(settingChangeSchema),
    moreChanges: z.boolean(),
  }),
});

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

/**
 * The install profile's records settings, built from the zone's newest
 * versions. The server then reports its deployment's zone wherever no
 * stored version can be read (`withDeploymentZone`); the demo has none.
 *
 * @param history - Each setting's newest versions, newest first; up to
 *   SETTING_HISTORY_DEPTH.recordsTimeZone of the zone's.
 * @param names - Display names by user id.
 * @returns The newest version's zone, or the default, unconfirmed, when
 *   none was saved or the newest is damaged (`damaged: true`). Changes list
 *   the readable versions only, so a damaged payload never shows; a saver
 *   missing from `names` reads "Unknown user", never their id.
 */
export function recordsSettingsOf(
  history: SettingHistory,
  names: Readonly<Record<string, string>>,
): RecordsSettings {
  const rows = history.recordsTimeZone ?? [];
  const newest = readZone(rows[0]);
  const listed = settingChanges(rows.flatMap(readableRow), (savedBy) =>
    Object.hasOwn(names, savedBy) ? names[savedBy] : UNKNOWN_SAVER,
  );
  const zone: RecordsZoneFields =
    newest.state === "read"
      ? {
          zone: newest.value.timeZone,
          source: "stored",
          confirmed: newest.value.confirmed,
          damaged: false,
        }
      : {
          zone: DEFAULT_RECORDS_TIME_ZONE,
          source: "default",
          confirmed: false,
          damaged: newest.state === "damaged",
        };
  // A damaged row leaves the list short, so the depth read also says
  // whether older versions exist.
  const moreChanges =
    listed.moreChanges || rows.length > MAX_LISTED_SETTING_CHANGES;
  return { timeZone: { ...zone, changes: listed.changes, moreChanges } };
}

/**
 * The records settings a cached profile carries.
 *
 * @param s - A snapshot or anything holding a cached profile.
 * @returns The settings; undefined without a profile, for one cached by an
 *   older release, or for one whose zone this device does not know.
 */
export function recordsOf(s: ProfileHolder): RecordsSettings | undefined {
  const cached = recordsSettingsSchema.safeParse(s.installProfile?.records);
  return cached.success ? cached.data : undefined;
}

/**
 * The records time zone a cached profile names.
 *
 * @param s - A snapshot or anything holding a cached profile.
 * @returns The zone, or undefined as for {@link recordsOf}.
 */
export function recordsZoneOf(s: ProfileHolder): string | undefined {
  return recordsOf(s)?.timeZone.zone;
}

/**
 * The records date exports count from.
 *
 * @param s - A snapshot or anything holding a cached profile.
 * @param now - The moment (epoch ms).
 * @returns The date in the records zone as YYYY-MM-DD, or this device's
 *   local date when the profile does not say the zone.
 */
export function recordsTodayOf(s: ProfileHolder, now: number): string {
  const zone = recordsZoneOf(s);
  return zone ? dateInZone(zone, now) : localDate(now);
}

/**
 * The zone notes a PDF page footer prints, kept compact because they repeat
 * on every page: each listed change on one line, its saver's name cut so
 * the reason's start always shows, then where the full list is
 * (records-time-zone.csv in the records package). The name gets at most a
 * fifth of the line and the room the reason's reserve leaves; when that is
 * under three letters, the reason goes on an indented line of its own.
 *
 * @param records - The profile's records settings, if known.
 * @param maxChanges - The most lines the changes may take; a change whose
 *   reason wraps takes two.
 * @param fit - Measures and cuts in the footer's font; the default keeps
 *   every line whole, for a footer that lists no changes.
 * @returns The zone line (" (unconfirmed)" while unconfirmed); the newest
 *   changes, each cut by `fit` to one line, its name sized from the room the
 *   reason's reserve leaves, or to two when its reason wraps, taking at most
 *   `maxChanges` lines; when there are changes, a line naming
 *   records-time-zone.csv with the count not written; then, when the
 *   profile lists only the newest, a pointer to the change log. Without
 *   `records`, one line saying the zone is not yet known on this device.
 */
export function pageFooterNoteLines(
  records: RecordsSettings | undefined,
  maxChanges: number,
  fit: LineFit = WHOLE_LINES,
): string[] {
  return noteLines(
    records,
    (changes) => footerChanges(changes, maxChanges, fit),
    fullListLine,
  );
}

/**
 * The compact zone note for a footer of one line, such as a logbook page's
 * beside its page number: the zone, how many changes there are and where
 * they are listed.
 *
 * @param s - A snapshot or anything holding a cached profile.
 * @returns {@link pageFooterNoteLines} with no changes listed, joined with
 *   spaces.
 */
export function footerZoneNote(s: ProfileHolder): string {
  return pageFooterNoteLines(recordsOf(s), 0).join(" ");
}

/**
 * The records time zone notes a CSV export, the records package README and
 * the workbook write: every change the profile holds, whole, since unlike a
 * page footer they have room for them all (R79). Changes read "from <zone>
 * to <zone>" in words, never with an arrow.
 *
 * @param records - The profile's records settings, if known.
 * @returns The zone line (" (unconfirmed)" while unconfirmed); up to
 *   {@link MAX_LISTED_SETTING_CHANGES} change lines, newest first, without
 *   hidden characters; a count of any beyond that, listed in About these
 *   records; then, when the profile lists only the newest, a pointer to the
 *   change log. Without `records`, one line saying the zone is not yet known
 *   on this device.
 */
export function timeZoneCsvNoteLines(
  records: RecordsSettings | undefined,
): string[] {
  // A spreadsheet shows a bidi control as written, so a reason holding one
  // could read as another zone or date; PDFs drop them as they draw (R83).
  return noteLines(records, wholeChanges, restLine).map(
    withoutHiddenCharacters,
  );
}

/**
 * The line an export dates its statuses by: the records date and the zone it
 * was counted in.
 *
 * @param date - The records date, YYYY-MM-DD, from {@link recordsTodayOf}.
 * @param records - The profile's records settings, if known.
 * @returns "Statuses as of 2026-12-01, Central Time (America/Chicago)", the
 *   zone as {@link recordsZoneWords} words it, or "Statuses as of 2026-12-01
 *   on this device's calendar" without `records`.
 */
export function statusesAsOfLine(
  date: string,
  records: RecordsSettings | undefined,
): string {
  return records
    ? `Statuses as of ${date}, ${recordsZoneWords(records.timeZone)}`
    : `Statuses as of ${date} on this device's calendar`;
}

/**
 * The records zone in the words every note and screen line uses, so none
 * shows an unconfirmed zone (a deployment or built-in default) as settled.
 *
 * @param view - The profile's records zone.
 * @returns "Central Time (America/Chicago)", with " (unconfirmed)" after it
 *   while no one has confirmed the zone.
 */
export function recordsZoneWords(view: RecordsZoneFields): string {
  const unconfirmed = view.confirmed ? "" : " (unconfirmed)";
  return `${zoneLabel(view.zone)}${unconfirmed}`;
}

const UNKNOWN_SAVER = "Unknown user";
const UNKNOWN_ZONE_LINE = "Records time zone: not yet known on this device";
const CHANGE_LOG_LINE = "Earlier changes are in the change log.";
const FULL_LIST = "records-time-zone.csv in the records package";

/** Changes written as lines, and how many of the changes they cover. */
type ChangeLines = { changeLines: string[]; shown: number };

// The one shape every zone note takes: the zone, the changes listed, what
// the list leaves out (when there are changes), and the change log pointer.
function noteLines(
  records: RecordsSettings | undefined,
  list: (changes: readonly SettingChange[]) => ChangeLines,
  leftOut: (rest: number, afterShown: boolean) => string | undefined,
): string[] {
  if (!records) return [UNKNOWN_ZONE_LINE];
  const view = records.timeZone;
  const { changeLines, shown } = list(view.changes);
  const lines = [zoneLine(view), ...changeLines];
  const rest = view.changes.length - shown;
  const note = view.changes.length ? leftOut(rest, shown > 0) : undefined;
  if (note) lines.push(note);
  if (view.moreChanges) lines.push(CHANGE_LOG_LINE);
  return lines;
}

function wholeChanges(changes: readonly SettingChange[]): ChangeLines {
  const changeLines = changes
    .slice(0, MAX_LISTED_SETTING_CHANGES)
    .map(changeLine);
  return { changeLines, shown: changeLines.length };
}

function zoneLine(view: RecordsTimeZoneView): string {
  return `Records time zone: ${recordsZoneWords(view)}`;
}

function readZone(row: SettingVersion | undefined) {
  return readPayload("recordsTimeZone", row, recordsTimeZonePayloadSchema);
}

function readableRow(row: SettingVersion): SettingRow[] {
  const read = readZone(row);
  if (read.state !== "read") return [];
  const { savedAt, savedBy, reason } = row;
  const { timeZone, previousTimeZone } = read.value;
  return [
    { savedAt, savedBy, reason, value: timeZone, previous: previousTimeZone },
  ];
}

function changeLine(change: SettingChange): string {
  const reason = change.reason ? `${REASON_LEAD}${change.reason}` : "";
  return `${changeHead(change)}${change.by}${reason}`;
}

function changeHead(change: SettingChange): string {
  const when = new Date(change.at).toISOString().slice(0, 16).replace("T", " ");
  return `${when} UTC ${settingChangeWords(change)} by `;
}

function footerChanges(
  changes: readonly SettingChange[],
  maxLines: number,
  fit: LineFit,
): ChangeLines {
  const changeLines: string[] = [];
  let shown = 0;
  for (const change of changes) {
    const next = footerChangeLines(change, fit);
    if (changeLines.length + next.length > maxLines) break;
    changeLines.push(...next);
    shown++;
  }
  return { changeLines, shown };
}

function footerChangeLines(change: SettingChange, fit: LineFit): string[] {
  const head = changeHead(change);
  const share = fit.width * FOOTER_NAME_SHARE;
  if (!change.reason) return [fit.cut(head + fit.cut(change.by, share))];
  const left =
    fit.width - fit.measure(`${head}${REASON_LEAD}${FOOTER_REASON_MIN_TEXT}`);
  const room = Math.min(share, left);
  if (room < fit.measure(FOOTER_NAME_MIN_TEXT))
    return [
      fit.cut(`${head}${change.by}${REASON_LEAD.trimEnd()}`),
      fit.cut(FOOTER_CONTINUATION_INDENT + change.reason),
    ];
  const name = fit.cut(change.by, room);
  return [fit.cut(`${head}${name}${REASON_LEAD}${change.reason}`)];
}

/**
 * What a change did to the zone, in words: "from <zone> to <zone>",
 * "adopted <zone>" or "confirmed <zone>"; never an arrow, so every PDF font
 * prints it.
 *
 * @param change - One listed change.
 * @returns The words, without who or when.
 */
export function settingChangeWords(change: SettingChange): string {
  if (change.kind === "changed")
    return change.from
      ? `from ${change.from} to ${change.to}`
      : `changed to ${change.to}`;
  return `${change.kind} ${change.to}`;
}

function fullListLine(rest: number, afterShown: boolean): string {
  if (!rest) return `Full reasons are in ${FULL_LIST}.`;
  if (afterShown)
    return `…and ${rest} earlier. All, with full reasons, are in ${FULL_LIST}.`;
  return rest === 1
    ? `1 change is listed in ${FULL_LIST}.`
    : `${rest} changes are listed in ${FULL_LIST}.`;
}

// A CSV always lists some changes before any it leaves out.
function restLine(rest: number): string | undefined {
  return rest
    ? `…and ${rest} earlier, listed in About these records.`
    : undefined;
}
