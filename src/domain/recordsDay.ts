/**
 * Responsibility: Decides which daily jobs an hourly tick runs: each once per
 *   records date, at its local hour in the records zone; and says that hour.
 * Layer: Domain. Pure functions shared with Convex, but for the zone label
 *   in jobTimeText; no I/O, no React.
 * Dependencies: src/domain/forecast.ts, src/domain/recordsTimeZone.ts.
 *
 * Fixed UTC crons fell on other local dates than the ones emails judge.
 */
import { addDays } from "./forecast";
import {
  dateInZone,
  hourInZone,
  midnightInZone,
  zoneLabel,
} from "./recordsTimeZone";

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

interface Verdict {
  due: boolean;
  lastDate: string;
}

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
 * counts as run today when that cron's last run fell on today's records
 * date, otherwise as run yesterday. A deploy in the hour before that run
 * therefore skips the job for the day: a gap is preferred to a second send,
 * since the tick cannot tell whether the deploy came before the run.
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
  const judge = (job: RecordsDayJob): Verdict => {
    const previous = last[job] ?? firstSightDate(job, zone, date, now);
    const due = hour >= LOCAL_HOURS[job] && previous < date;
    return { due, lastDate: due ? date : previous };
  };
  const verdicts: Record<RecordsDayJob, Verdict> = {
    faaCheck: judge("faaCheck"),
    digest: judge("digest"),
  };
  return {
    date,
    hour,
    run: RECORDS_DAY_JOBS.filter((job) => verdicts[job].due),
    lastDates: {
      faaCheck: verdicts.faaCheck.lastDate,
      digest: verdicts.digest.lastDate,
    },
  };
}

/**
 * When a job runs, in words for people: "about 08:00 Central Time
 * (America/Chicago)". "About", because the first tick at or after the hour
 * runs it, at 08:32 in Kolkata.
 *
 * @param job - The job.
 * @param zone - The records time zone; without one the text says "in the
 *   records time zone" instead.
 * @returns The text, from the hour the dispatcher uses.
 */
export function jobTimeText(job: RecordsDayJob, zone?: string): string {
  const time = `about ${String(LOCAL_HOURS[job]).padStart(2, "0")}:00`;
  return zone
    ? `${time} ${zoneLabel(zone)}`
    : `${time} in the records time zone`;
}

function firstSightDate(
  job: RecordsDayJob,
  zone: string,
  date: string,
  now: number,
): string {
  const retiredRun = latestUtcHour(RETIRED_CRON_UTC_HOURS[job], now);
  return retiredRun >= midnightInZone(zone, date) ? date : addDays(date, -1);
}

function latestUtcHour(hourUtc: number, now: number): number {
  const sameDay = Math.floor(now / DAY_MS) * DAY_MS + hourUtc * HOUR_MS;
  return sameDay <= now ? sameDay : sameDay - DAY_MS;
}
