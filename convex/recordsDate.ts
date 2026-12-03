/**
 * Responsibility: The calendar date in the deployment's records time zone,
 *   the server's one notion of "today".
 * Layer: Server. Reads the RECORDS_TIME_ZONE environment variable; no
 *   database, no network.
 * Dependencies: src/domain/recordsTimeZone.ts (zone arithmetic).
 */
import {
  DEFAULT_RECORDS_TIME_ZONE,
  dateInZone,
  midnightInZone,
} from "../src/domain/recordsTimeZone";

/**
 * The calendar date where the deployment keeps its records: the zone named
 * by RECORDS_TIME_ZONE (an IANA name, as the backup's records workbook reads
 * it), or US Eastern time.
 *
 * @param now - The time (epoch ms).
 * @returns The date as YYYY-MM-DD. A RECORDS_TIME_ZONE that is not a time
 *   zone is logged and the default zone used, so alerts keep going out.
 */
export function recordsDate(now = Date.now()): string {
  return dateInZone(recordsZone(), now);
}

/**
 * The moment a records-time-zone day begins: 00:00 on the date in the zone
 * {@link recordsDate} uses.
 *
 * @param date - The date as YYYY-MM-DD.
 * @returns Epoch ms of that midnight. In a zone whose clocks jump over
 *   midnight, the first moment of the date.
 */
export function recordsMidnight(date: string): number {
  return midnightInZone(recordsZone(), date);
}

function recordsZone(): string {
  const configured = process.env.RECORDS_TIME_ZONE;
  if (!configured) return DEFAULT_RECORDS_TIME_ZONE;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: configured });
    return configured;
  } catch (error) {
    // Intl throws a RangeError for a name it does not know; anything else is
    // a fault to surface.
    if (!(error instanceof RangeError)) throw error;
    console.error(
      "RECORDS_TIME_ZONE is not an IANA time zone; using",
      DEFAULT_RECORDS_TIME_ZONE,
    );
    return DEFAULT_RECORDS_TIME_ZONE;
  }
}
