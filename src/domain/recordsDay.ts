/**
 * Responsibility: Decides which daily jobs an hourly tick runs, by the
 *   records zone's clock: each once per records date, at its local hour.
 * Layer: Domain. Pure functions shared with Convex; no I/O, no React.
 * Dependencies: src/domain/forecast.ts (addDays),
 *   src/domain/recordsTimeZone.ts (zone dates, hours and midnights).
 *
 * The jobs used to run from fixed UTC crons, which land on a different local
 * date across the Americas and the Pacific; "overdue" in an email must match
 * the records date it is judged on.
 */
import { addDays } from "./forecast";
import { dateInZone, hourInZone, midnightInZone } from "./recordsTimeZone";

/** A daily job the records-day tick runs once per records date. */
export type RecordsDayJob = "faaCheck" | "digest";

/** Every records-day job, in the order a tick plans them. */
export const RECORDS_DAY_JOBS: readonly RecordsDayJob[] = [
  "faaCheck",
  "digest",
];

/** The local hour from which the FAA AD check runs: before the shop opens. */
export const FAA_CHECK_LOCAL_HOUR = 5;

/** The local hour from which the alert digest is sent. */
export const ALERT_DIGEST_LOCAL_HOUR = 8;

/**
 * How long after the digest the urgent alert check runs, so an alert the
 * digest sent is not sent again at once.
 */
export const URGENT_CHECK_DELAY_MS = 600_000;

/**
 * The UTC hours of the daily crons the tick replaced. Only a job's first
 * sight reads them, to tell whether that cron already ran today.
 */
export const RETIRED_CRON_UTC_HOURS: Readonly<Record<RecordsDayJob, number>> = {
  faaCheck: 10,
  digest: 13,
};

const LOCAL_HOURS: Readonly<Record<RecordsDayJob, number>> = {
  faaCheck: FAA_CHECK_LOCAL_HOUR,
  digest: ALERT_DIGEST_LOCAL_HOUR,
};

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

/** What one tick does: the records date and hour it judged, and its jobs. */
export interface RecordsDayPlan {
  /** The records date at the tick, YYYY-MM-DD. */
  date: string;
  /** The hour on the records zone's clock, 0 to 23. */
  hour: number;
  /** The jobs to run now, in {@link RECORDS_DAY_JOBS} order. */
  run: RecordsDayJob[];
  /** The records date each job has now run for, to store. */
  lastDates: Record<RecordsDayJob, string>;
}

/**
 * Plans an hourly tick: a job runs once its local hour has come on a records
 * date it has not yet run for, so a skipped tick catches up at the next, and
 * a zone change never runs a job twice for one date (a westward change waits
 * for the new zone's next date).
 *
 * A job with no date yet (first sight, on the deploy that retires its cron)
 * counts as run today only when that cron's last run fell on today's records
 * date and at least an hour before now, so before the deploy; otherwise as
 * run yesterday.
 *
 * @param last - The records date each job last ran for; absent on first
 *   sight.
 * @param zone - The records time zone, a name Intl accepts.
 * @param now - The tick's moment (epoch ms).
 * @returns The plan; `lastDates` holds a date for every job.
 * @throws RangeError when Intl does not know the zone.
 */
export function dueJobs(
  last: Readonly<Partial<Record<RecordsDayJob, string>>>,
  zone: string,
  now: number,
): RecordsDayPlan {
  const date = dateInZone(zone, now);
  const hour = hourInZone(zone, now);
  const run: RecordsDayJob[] = [];
  const lastDates = {} as Record<RecordsDayJob, string>;
  for (const job of RECORDS_DAY_JOBS) {
    const previous = last[job] ?? firstSightDate(job, zone, date, now);
    const due = hour >= LOCAL_HOURS[job] && previous < date;
    if (due) run.push(job);
    lastDates[job] = due ? date : previous;
  }
  return { date, hour, run, lastDates };
}

function firstSightDate(
  job: RecordsDayJob,
  zone: string,
  date: string,
  now: number,
): string {
  const retiredRun = latestUtcHour(RETIRED_CRON_UTC_HOURS[job], now);
  const ranToday =
    retiredRun >= midnightInZone(zone, date) && now - retiredRun >= HOUR_MS;
  return ranToday ? date : addDays(date, -1);
}

// The latest HH:00Z at or before a moment.
function latestUtcHour(hourUtc: number, now: number): number {
  const sameDay = Math.floor(now / DAY_MS) * DAY_MS + hourUtc * HOUR_MS;
  return sameDay <= now ? sameDay : sameDay - DAY_MS;
}
