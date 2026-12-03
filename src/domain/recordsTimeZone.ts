/**
 * Responsibility: Calendar arithmetic in a records time zone: its dates,
 *   midnights and hours, the zone rule, labels and change notes.
 * Layer: Domain. Pure functions shared by the browser, Convex and the
 *   backup workbook; no I/O, no React.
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

// US states and territories first, as most installs are there.
const LEADING_TIME_ZONES = [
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

/**
 * The zones an install may choose: US zones and UTC first, then every other
 * zone this runtime names, A to Z, each once.
 */
export const RECOMMENDED_TIME_ZONES: readonly string[] = [
  ...LEADING_TIME_ZONES,
  ...Intl.supportedValuesOf("timeZone")
    .filter((zone) => !LEADING_TIME_ZONES.includes(zone))
    .sort(),
];

const LISTED_TIME_ZONES: ReadonlySet<string> = new Set(RECOMMENDED_TIME_ZONES);

const ZONE_REFUSAL = "Choose a time zone from the list.";

/**
 * Whether a name is a time zone an install may store: a canonical name this
 * runtime lists, or UTC.
 *
 * Intl also accepts offsets ("+05:30"), any letter case and aliases
 * ("US/Central"); storing those would break the "already America/Chicago"
 * comparison and the labels, so they are refused. The runtime's canonical
 * names can lag IANA's: Node 22 lists Asia/Calcutta, not Asia/Kolkata.
 *
 * @param name - The name as entered or stored.
 * @returns True only for an exact listed name.
 */
export function isTimeZone(name: string): boolean {
  return LISTED_TIME_ZONES.has(name);
}

/**
 * A records time zone as entered: trimmed, then one of the listed zones.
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
 * RECORDS_TIME_ZONE that is not a listed name, so it is only required to be
 * non-empty.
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
 * over midnight (Cuba, Chile, Paraguay), the jump itself. Where midnight
 * repeats, the earlier one.
 *
 * @param zone - Any name Intl accepts.
 * @param date - The date as YYYY-MM-DD.
 * @returns Epoch ms.
 * @throws RangeError when Intl does not know the zone.
 */
export function midnightInZone(zone: string, date: string): number {
  const utcMidnight = Date.parse(date + "T00:00:00Z");
  // The offset can differ between UTC midnight and local midnight on a
  // daylight-saving day, so the guess is corrected once with the offset at
  // the guess itself.
  const guess = utcMidnight - zoneOffset(zone, utcMidnight);
  const midnight = utcMidnight - zoneOffset(zone, guess);
  if (dateInZone(zone, midnight) === date) return midnight;
  // No 00:00 exists, so the guess fell in the previous date's last hour. The
  // date begins at the jump: midnight at the offset in force before it.
  return utcMidnight - zoneOffset(zone, midnight);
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
 * (America/Chicago)", or "Coordinated Universal Time (UTC)".
 *
 * @param zone - Any name Intl accepts.
 * @returns The label in US English.
 */
export function zoneLabel(zone: string): string {
  return `${zoneName(zone)} (${zone})`;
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
  return `Emails judge dates in ${zoneLabel(zone)}; this device is on ${zoneName(deviceZone)}.`;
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

// Intl names UTC "GMT+00:00", which reads as an offset, not a zone.
function zoneName(zone: string): string {
  if (zone === UTC) return "Coordinated Universal Time";
  const name = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    timeZoneName: "longGeneric",
  })
    .formatToParts(new Date())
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
