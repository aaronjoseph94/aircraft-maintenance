/**
 * Responsibility: The words tracking shows for a position or a route: when
 *   it was seen, how it flew, where it is and the airports it went through.
 * Layer: Domain. Pure functions; no I/O, no React, no map library.
 * Dependencies: src/domain/trackingAdapter.ts (REPORT_CLOCK_SKEW_MS),
 *   src/domain/trackingTypes.ts (types).
 *
 * This install draws no map: a map would load tiles from a third-party host
 * the Content-Security-Policy does not allow, so these words are the view.
 */
import { REPORT_CLOCK_SKEW_MS } from "./trackingAdapter";
import type { FleetReport, TrackedLeg } from "./trackingTypes";

const MINUTE_MS = 60_000;
const MINUTES_PER_HOUR = 60;
const HOURS_PER_DAY = 24;
// Four decimal places of a degree is about 11 m: finer than a position
// report's own accuracy.
const COORDINATE_DECIMALS = 4;
const UNKNOWN_AIRPORT = "unknown airport";
const MISSING_FACT = "—";

/**
 * One line on when and how the aircraft was last seen, such as "Last seen
 * 3 min ago at 8,500 ft, 142 kt".
 *
 * @param p - The position; a missing altitude or speed is left out.
 * @param now - Epoch ms. The age is floored to whole minutes, hours from an
 *   hour, days from a day; under a minute, or up to 5 minutes after `now`
 *   (`REPORT_CLOCK_SKEW_MS`), is "just now"; an unreadable report time, or
 *   one further ahead, is "(time unknown)".
 */
export function positionSummary(p: FleetReport, now: number): string {
  const altitude =
    p.altitudeFt === undefined ? "" : ` at ${wholeNumber(p.altitudeFt)} ft`;
  const speed =
    p.groundSpeedKt === undefined ? "" : `, ${wholeNumber(p.groundSpeedKt)} kt`;
  return `${lastSeen(p, now)}${altitude}${speed}`;
}

/**
 * When the aircraft was last seen, such as "Last seen 3 min ago".
 *
 * @param p - The position.
 * @param now - Epoch ms; the age is worded as for {@link positionSummary}.
 */
export function lastSeen(p: Pick<FleetReport, "reportedAt">, now: number) {
  return `Last seen ${describeAge(now - Date.parse(p.reportedAt))}`;
}

/**
 * How the aircraft was flying when last seen, such as ["8,500 ft", "142 kt",
 * "Heading 174°"].
 *
 * @param p - The position.
 * @returns Altitude, ground speed and heading, in that order, each left out
 *   when the provider did not give it; whole numbers.
 */
export function flightFacts(
  p: Pick<FleetReport, "altitudeFt" | "groundSpeedKt" | "headingDeg">,
): string[] {
  return [
    p.altitudeFt === undefined ? "" : `${wholeNumber(p.altitudeFt)} ft`,
    p.groundSpeedKt === undefined ? "" : `${wholeNumber(p.groundSpeedKt)} kt`,
    p.headingDeg === undefined ? "" : `Heading ${wholeNumber(p.headingDeg)}°`,
  ].filter(Boolean);
}

/**
 * The same facts as {@link flightFacts}, labelled for a card's grid.
 *
 * @param p - The position, or null before one was found.
 * @returns Altitude, speed and heading, in that order, always all three; a
 *   fact the provider did not give reads "—".
 */
export function flightFactTable(
  p: Pick<FleetReport, "altitudeFt" | "groundSpeedKt" | "headingDeg"> | null,
): { label: string; value: string }[] {
  const fact = (value: number | undefined, unit: string) =>
    value === undefined ? MISSING_FACT : `${wholeNumber(value)}${unit}`;
  return [
    { label: "Altitude", value: fact(p?.altitudeFt, " ft") },
    { label: "Speed", value: fact(p?.groundSpeedKt, " kt") },
    { label: "Heading", value: fact(p?.headingDeg, "°") },
  ];
}

/**
 * The position as degrees with hemispheres, such as "39.9088° N,
 * 105.1172° W".
 *
 * @param p - The position.
 * @returns Latitude then longitude, each to four decimal places.
 */
export function positionCoordinates(p: FleetReport): string {
  const latitude = `${Math.abs(p.latitude).toFixed(COORDINATE_DECIMALS)}° ${p.latitude < 0 ? "S" : "N"}`;
  const longitude = `${Math.abs(p.longitude).toFixed(COORDINATE_DECIMALS)}° ${p.longitude < 0 ? "W" : "E"}`;
  return `${latitude}, ${longitude}`;
}

/**
 * The airports a tracked flight's legs went through, such as "KBJC → KCOS →
 * KBJC".
 *
 * @param legs - In flown order.
 * @returns Legs that depart from the previous arrival continue the run; any
 *   other leg starts a new run after "; ". A code the provider did not give
 *   reads "unknown airport". Empty without legs.
 */
export function routeSummary(legs: TrackedLeg[]): string {
  const runs: string[][] = [];
  let lastArrival: string | undefined;
  for (const leg of legs) {
    const continues = leg.from !== undefined && leg.from === lastArrival;
    if (!continues) runs.push([leg.from ?? UNKNOWN_AIRPORT]);
    runs[runs.length - 1].push(leg.to ?? UNKNOWN_AIRPORT);
    lastArrival = leg.to;
  }
  return runs.map((run) => run.join(" → ")).join("; ");
}

function describeAge(ageMs: number): string {
  if (Number.isNaN(ageMs) || ageMs < -REPORT_CLOCK_SKEW_MS)
    return "(time unknown)";
  const minutes = Math.floor(ageMs / MINUTE_MS);
  if (minutes < 1) return "just now";
  if (minutes < MINUTES_PER_HOUR) return `${minutes} min ago`;
  const hours = Math.floor(minutes / MINUTES_PER_HOUR);
  if (hours < HOURS_PER_DAY) return `${hours} h ago`;
  const days = Math.floor(hours / HOURS_PER_DAY);
  return days === 1 ? "1 day ago" : `${days} days ago`;
}

function wholeNumber(value: number): string {
  return Math.round(value).toLocaleString("en-US");
}
