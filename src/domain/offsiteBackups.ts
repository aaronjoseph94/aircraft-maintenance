/**
 * Responsibility: The freshness rules for the off-site backup (ADR-0008
 *   "Freshness alarm"), on screen and in the alert digest, and the sentence
 *   that reports them.
 * Layer: Domain. Pure types and functions; no I/O, no React.
 * Dependencies: None.
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const DAYS_FROM = 2 * DAY;

/**
 * How old the newest copy may be before Settings → System and the board
 * summary call it stale: a day plus slack for GitHub's late starts. The
 * digest judges by the run's schedule instead ({@link digestBackupFreshness}).
 */
export const OFFSITE_STALE_AFTER_MS = 26 * HOUR;

/**
 * When the daily backup ADR-0008 plans is due, in minutes after 00:00 UTC:
 * 08:41, the cron `backup.yml` ran on before runs became manual.
 */
export const OFFSITE_BACKUP_UTC_MINUTE = 8 * 60 + 41;

/**
 * How late a scheduled backup may finish before the digest reports it
 * missed: GitHub starts scheduled runs late under load, and a late run must
 * never raise a false alarm.
 */
export const OFFSITE_BACKUP_GRACE_MS = 2 * HOUR;

/** The newest recorded off-site copy, as system administrators see it. */
export interface OffsiteCopy {
  completedAt: number;
  /** Size of the stored object in R2, encrypted or not (ADR-0014). */
  bytes: number;
  objectKey: string;
  /** Set only when that copy also made the monthly archive. */
  monthlyKey?: string;
  /** Whether that run also uploaded the environment variables, as it does
   * only when they changed. */
  envUploaded: boolean;
  /** When the newest monthly archive was made, if there is one. */
  monthlyCompletedAt?: number;
}

/** `ok`, `stale` once the newest copy is too old, or `none` before any. */
export type OffsiteStatus = "ok" | "stale" | "none";

/** The backup's status, with one plain sentence for system administrators. */
export interface OffsiteFreshness {
  status: OffsiteStatus;
  message: string;
}

/**
 * Rates the newest off-site copy against the 26-hour limit, and words its age
 * in whole minutes, hours (under two days) or days, rounded down.
 *
 * @param latest - The newest recorded copy, or null/undefined before the first.
 * @param now - The current time (epoch ms). A copy stamped later, by a backup
 *   job whose clock runs ahead, counts as just made.
 * @returns `none` before the first copy; `ok` up to and including 26 hours;
 *   `stale` after that, with a message pointing to the backup job.
 */
export function offsiteFreshness(
  latest: Pick<OffsiteCopy, "completedAt"> | null | undefined,
  now: number,
): OffsiteFreshness {
  return rateCopy(latest, now, OFFSITE_STALE_AFTER_MS);
}

/**
 * Rates the newest off-site copy for an alert digest sent at `now`: stale
 * when no copy finished since the latest daily run due at least
 * {@link OFFSITE_BACKUP_GRACE_MS} before the digest. So a missed run is
 * reported at the first digest 2 hours after its time, which the records
 * zone's digest hour decides (docs/alerts.md lists it per zone).
 *
 * @param latest - The newest recorded copy, or null/undefined before the first.
 * @param now - When the digest is sent (epoch ms).
 * @returns As {@link offsiteFreshness}, with the limit this rule sets.
 */
export function digestBackupFreshness(
  latest: Pick<OffsiteCopy, "completedAt"> | null | undefined,
  now: number,
): OffsiteFreshness {
  return rateCopy(
    latest,
    now,
    now - latestDueRun(now - OFFSITE_BACKUP_GRACE_MS),
  );
}

function rateCopy(
  latest: Pick<OffsiteCopy, "completedAt"> | null | undefined,
  now: number,
  staleAfterMs: number,
): OffsiteFreshness {
  if (!latest)
    return {
      status: "none",
      message: "No off-site backup has been recorded yet.",
    };
  const age = Math.max(0, now - latest.completedAt);
  if (age > staleAfterMs)
    return {
      status: "stale",
      message: `No off-site backup for ${describeAge(age)}. Check the Nightly backup job in GitHub Actions.`,
    };
  const ago = age < MINUTE ? "less than a minute" : describeAge(age);
  return { status: "ok", message: `Last off-site backup ${ago} ago.` };
}

function latestDueRun(at: number): number {
  const sameDay =
    Math.floor(at / DAY) * DAY + OFFSITE_BACKUP_UTC_MINUTE * MINUTE;
  return sameDay <= at ? sameDay : sameDay - DAY;
}

function describeAge(ms: number): string {
  if (ms < HOUR) return pluralize(Math.floor(ms / MINUTE), "minute");
  if (ms < DAYS_FROM) return pluralize(Math.floor(ms / HOUR), "hour");
  return pluralize(Math.floor(ms / DAY), "day");
}

function pluralize(count: number, unit: string): string {
  return `${count} ${unit}${count === 1 ? "" : "s"}`;
}
