/**
 * Responsibility: Schedules the deployment's recurring jobs: the records-day
 *   tick (FAA AD check, alert digest and urgent alert check), expired
 *   manual-upload cleanup, the sweep of stored files nothing refers to, the
 *   cost ledger reconcile, the tracking storage-limit sweep, and the weekly
 *   sign-in records cleanup.
 * Layer: Server. Schedules only; each job is an internal function elsewhere.
 * Dependencies: convex/server (cronJobs), convex/_generated/api,
 *   convex/fileSweep.
 */
import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";
import { SWEEP_FILES } from "./fileSweep";

const SIGN_IN_CLEANUP_HOUR_UTC = 7;
// Before dawn across the Americas, clear of the other daily jobs.
const LEDGER_RECONCILE_HOUR_UTC = 9;
const TRACKING_STORAGE_SWEEP_HOUR_UTC = 10;

const crons = cronJobs();
// The daily jobs run at a local hour of the records time zone, which no UTC
// cron can follow across daylight saving or a zone change.
crons.hourly(
  "Records-day jobs",
  { minuteUTC: 2 },
  internal.recordsDay.tick,
  {},
);
crons.hourly(
  "Expired manual upload cleanup",
  { minuteUTC: 15 },
  internal.manuals.cleanupUploads,
  {},
);
// Its own job, so a run that fails (a read limit, say) never holds back the
// ticket clean-up, nor the other way round.
crons.hourly("Unreferenced file sweep", { minuteUTC: 45 }, SWEEP_FILES, {});

// Logs a work order whose cost ledger rows differ from its records; an
// operator rebuilds the ledger (docs/history-paging.md).
crons.daily(
  "Cost ledger reconcile",
  { hourUTC: LEDGER_RECONCILE_HOUR_UTC, minuteUTC: 37 },
  internal.migrations.reconcileCostLedger,
  {},
);

// Some providers' terms limit storage: Flightradar24 positions may be kept
// 30 days from receipt, so each run clears those within a day of it
// (STORAGE_SWEEP_MS, ADR-0021).
crons.daily(
  "Tracking storage limit sweep",
  { hourUTC: TRACKING_STORAGE_SWEEP_HOUR_UTC, minuteUTC: 23 },
  internal.trackingRetention.expirePositions,
  {},
);

// Sunday before dawn across the Americas, when nobody is signing in.
crons.weekly(
  "Sign-in records cleanup",
  { dayOfWeek: "sunday", hourUTC: SIGN_IN_CLEANUP_HOUR_UTC, minuteUTC: 20 },
  internal.authCleanup.sweepSessions,
  {},
);

/** The schedule Convex runs; times are UTC. */
export default crons;
