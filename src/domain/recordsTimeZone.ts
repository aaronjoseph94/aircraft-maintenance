/**
 * Responsibility: Calendar arithmetic in a records time zone: its dates,
 *   midnights and hours, the zone rule, labels and change notes.
 * Layer: Domain. Pure functions shared by the browser, Convex and the
 *   backup workbook, except that zoneLabel reads the clock; no I/O, no React.
 * Dependencies: zod.
 *
 * Convex runs in UTC, where the date turns in the evening across the
 * Americas; "overdue" is judged from the day after a due date (GLOSSARY
 * "Overdue"), so the server must count days where the records are kept.
 */
import { z } from "zod";

/** The records time zone before an install chooses one. */
export const DEFAULT_RECORDS_TIME_ZONE = "America/New_York";

const UTC = "UTC";

const DAY_MS = 86_400_000;

/** The zones offered first: US states and territories, then UTC. */
export const RECOMMENDED_TIME_ZONES: readonly string[] = [
  DEFAULT_RECORDS_TIME_ZONE,
  "America/Chicago",
  "America/Denver",
  "America/Phoenix",
  "America/Los_Angeles",
  "America/Anchorage",
  "Pacific/Honolulu",
  "America/Puerto_Rico",
  "Pacific/Guam",
  "Pacific/Pago_Pago",
  UTC,
];

// IANA's geographic areas. Etc/ (offsets such as Etc/GMT+5), US/ and the
// abbreviations (EST, PST) are outside them, so they are refused.
const ZONE_AREAS =
  "Africa|America|Antarctica|Arctic|Asia|Atlantic|Australia|Europe|Indian|Pacific";
// One capital per word; McMurdo and DumontDUrville are IANA's only exceptions.
const ZONE_WORD = "(?:[A-Z][a-z]+|McMurdo|DumontDUrville)";
// Port-au-Prince, Dar_es_Salaam and Port_of_Spain join with lower-case words.
const ZONE_SEGMENT = `${ZONE_WORD}(?:[-_](?:${ZONE_WORD}|au|es|of))*`;
// Area/Location or Area/Region/Location (America/Argentina/Buenos_Aires).
const IANA_ZONE_NAME = new RegExp(
  `^(?:${ZONE_AREAS})(?:/${ZONE_SEGMENT}){1,2}$`,
);

const ZONE_REFUSAL = "Choose a time zone from the list.";

/**
 * Whether a name is a time zone an install may store: UTC, or an IANA
 * Area/Location name in its exact case that this runtime knows.
 *
 * Intl also accepts offsets ("+05:30"), abbreviations, aliases and any
 * letter case; storing those would break the "already America/Chicago"
 * comparison and the labels. Current names that the runtime knows under an
 * older id (Asia/Kolkata, which Node 22 calls Asia/Calcutta) are accepted,
 * and so are those older ids.
 *
 * @param name - The name as entered or stored.
 * @returns True only for UTC or a known, correctly cased Area/Location name.
 */
export function isTimeZone(name: string): boolean {
  if (name === UTC) return true;
  if (!IANA_ZONE_NAME.test(name)) return false;
  const resolved = resolvedZone(name);
  if (resolved === undefined) return false;
  // Intl folds case ("America/NEW_YORK" resolves to America/New_York), so a
  // resolved name equal but for case means this one is cased wrongly.
  return resolved === name || resolved.toLowerCase() !== name.toLowerCase();
}

/**
 * Every zone to offer, each once: {@link RECOMMENDED_TIME_ZONES}, then every
 * other zone this runtime lists, A to Z. Built per call for the browser's
 * picker; the server never needs the list.
 *
 * @returns The zone names in the order to offer them.
 */
export function timeZoneChoices(): readonly string[] {
  const others = Intl.supportedValuesOf("timeZone").filter(
    (zone) => !RECOMMENDED_TIME_ZONES.includes(zone),
  );
  return [...RECOMMENDED_TIME_ZONES, ...others.sort()];
}

/**
 * A records time zone as entered: trimmed, then a name {@link isTimeZone}
 * accepts.
 *
 * @throws ZodError "Choose a time zone from the list." for anything else.
 */
export const recordsTimeZoneSchema = z
  .string()
  .trim()
  .refine(isTimeZone, ZONE_REFUSAL);

/**
 * The stored JSON of one records-time-zone version. `previousTimeZone` is
 * the zone in force before the save; it may be a deployment's
 * RECORDS_TIME_ZONE that {@link isTimeZone} refuses, so it is only required
 * to be non-empty.
 */
export const recordsTimeZonePayloadSchema = z.object({
  timeZone: recordsTimeZoneSchema,
  confirmed: z.boolean(),
  previousTimeZone: z.string().min(1).optional(),
});

/**
 * The calendar date in a zone at a moment.
 *
 * @param zone - Any name Intl accepts.
 * @param now - The moment (epoch ms).
 * @returns The date as YYYY-MM-DD.
 * @throws RangeError when Intl does not know the zone.
 */
export function dateInZone(zone: string, now: number): string {
  const parts = zoneParts(zone, now);
  return `${parts.year}-${parts.month}-${parts.day}`;
}

/**
 * The first moment of a date in a zone: its 00:00, or, where the clocks jump
 * over midnight (Cuba, Chile), the jump itself. Where midnight repeats, the
 * earlier one.
 *
 * Wrong only for a date a zone skipped whole (Apia and Fakaofo,
 * 2011-12-30), which has no first moment.
 *
 * @param zone - Any name Intl accepts.
 * @param date - The date as YYYY-MM-DD.
 * @returns Epoch ms.
 * @throws RangeError when Intl does not know the zone.
 */
export function midnightInZone(zone: string, date: string): number {
  const utcMidnight = Date.parse(date + "T00:00:00Z");
  // A day either side, the offsets in force are the only two a midnight on
  // this date can have.
  const before = utcMidnight - zoneOffset(zone, utcMidnight - DAY_MS);
  const after = utcMidnight - zoneOffset(zone, utcMidnight + DAY_MS);
  const real = [before, after].filter(
    (candidate) => zoneOffset(zone, candidate) === utcMidnight - candidate,
  );
  if (real.length > 0) return Math.min(...real);
  // No 00:00 exists: the date begins at the jump, which is midnight at the
  // offset in force before it.
  return before;
}

/**
 * The hour on the wall clock in a zone at a moment.
 *
 * @param zone - Any name Intl accepts.
 * @param now - The moment (epoch ms).
 * @returns 0 to 23; an hour the clocks skip never appears.
 * @throws RangeError when Intl does not know the zone.
 */
export function hourInZone(zone: string, now: number): number {
  return Number(zoneParts(zone, now).hour);
}

/**
 * A zone's name for people, with its IANA name: "Central Time
 * (America/Chicago)", or "Coordinated Universal Time (UTC)". Reads the clock,
 * because the name a zone goes by is today's.
 *
 * @param zone - Any name Intl accepts.
 * @returns The label in US English.
 */
export function zoneLabel(zone: string): string {
  return `${zoneName(zone, Date.now())} (${zone})`;
}

/**
 * Warns that this device's clock is on another offset from the records
 * zone, so its "today" can differ from the one in emails.
 *
 * @param zone - The records time zone.
 * @param now - The moment to compare at (epoch ms).
 * @param deviceZone - The device's zone.
 * @returns The note, or undefined when both zones keep the same time at
 *   `now`, even under different names.
 */
export function deviceOffsetNote(
  zone: string,
  now: number,
  deviceZone: string,
): string | undefined {
  if (zoneOffset(zone, now) === zoneOffset(deviceZone, now)) return undefined;
  return `Emails judge dates in ${zoneLabel(zone)}; this device is on ${zoneName(deviceZone, now)}.`;
}

/**
 * The change of today's date that moving the records zone makes at a moment.
 *
 * @param from - The zone before the change.
 * @param to - The zone after it.
 * @param now - The moment of the change (epoch ms).
 * @returns Both dates as YYYY-MM-DD, or undefined when they are the same.
 */
export function dateShift(
  from: string,
  to: string,
  now: number,
): { from: string; to: string } | undefined {
  const before = dateInZone(from, now);
  const after = dateInZone(to, now);
  return before === after ? undefined : { from: before, to: after };
}

// The older ids Node 22's ICU still lists for zones IANA has since renamed,
// and the IANA aliases of UTC, which the setting stores only as "UTC"; each
// pair resolves identically.
const CURRENT_ZONE_NAMES: ReadonlyMap<string, string> = new Map([
  ["Asia/Calcutta", "Asia/Kolkata"],
  ["Europe/Kiev", "Europe/Kyiv"],
  ["Asia/Saigon", "Asia/Ho_Chi_Minh"],
  ["Asia/Katmandu", "Asia/Kathmandu"],
  ["Asia/Rangoon", "Asia/Yangon"],
  ["Etc/UTC", UTC],
  ["Etc/GMT", UTC],
  ["GMT", UTC],
]);

/**
 * A zone under the name the setting stores: ICU still lists a few renamed
 * zones by their older ids (Asia/Calcutta for Asia/Kolkata), and UTC goes by
 * Etc/UTC, Etc/GMT and GMT too.
 *
 * @param zone - A zone name.
 * @returns The current name for one of those older ids, "UTC" for an alias
 *   of UTC, else `zone`.
 */
export function currentZoneName(zone: string): string {
  return CURRENT_ZONE_NAMES.get(zone) ?? zone;
}

/**
 * The id Intl resolves a zone name to: an alias or a wrong-case name gives
 * the id this runtime lists ("US/Central" gives America/Chicago), an offset
 * stays as given. Which id an IANA name resolves to depends on the runtime's
 * ICU (Node 22 resolves Asia/Kolkata to Asia/Calcutta).
 *
 * @param name - Any string.
 * @returns The resolved id, or undefined when Intl does not know the name.
 */
export function resolvedZone(name: string): string | undefined {
  try {
    return new Intl.DateTimeFormat("en-US", {
      timeZone: name,
    }).resolvedOptions().timeZone;
  } catch (error) {
    // Intl throws a RangeError for a zone it does not know: that name is not
    // a time zone. Anything else is a fault to surface.
    if (!(error instanceof RangeError)) throw error;
    return undefined;
  }
}

// Intl names UTC "GMT+00:00", which reads as an offset, not a zone. The
// name depends on the date, because a zone can change its metazone.
function zoneName(zone: string, at: number): string {
  if (zone === UTC) return "Coordinated Universal Time";
  const name = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    timeZoneName: "longGeneric",
  })
    .formatToParts(new Date(at))
    .find((part) => part.type === "timeZoneName")?.value;
  return name ?? zone;
}

// How far the zone's wall clock is ahead of UTC at a moment, in ms.
function zoneOffset(timeZone: string, at: number): number {
  const p = zoneParts(timeZone, at);
  const wall = Date.UTC(
    Number(p.year),
    Number(p.month) - 1,
    Number(p.day),
    Number(p.hour),
    Number(p.minute),
    Number(p.second),
  );
  return wall - Math.floor(at / 1000) * 1000;
}

function zoneParts(timeZone: string, at: number) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(at));
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((x) => x.type === type)?.value ?? "";
  return {
    year: part("year"),
    month: part("month"),
    day: part("day"),
    hour: part("hour"),
    minute: part("minute"),
    second: part("second"),
  };
}
