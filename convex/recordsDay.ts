/**
 * Responsibility: The hourly records-day tick: adopts the records zone if
 *   none is stored, then claims and schedules the FAA AD check and the alert
 *   digest once per records date.
 * Layer: Server. One internal mutation and its bookkeeping rows; the plan is
 *   src/domain/recordsDay.ts's, the jobs are elsewhere.
 * Dependencies: ./_generated, ./recordsTimeZone (adoption), ./recordsZone,
 *   src/domain/recordsDay.ts.
 *
 * The claim and the scheduling share one transaction, so a tick run twice,
 * or two at once, schedules each job once per records date: the second sees
 * the first's dates. The digest and the urgent check are separate jobs, so a
 * failed email never holds back push alerts, nor the other way round.
 */
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { internalMutation } from "./_generated/server";
import type { MutationCtx } from "./_generated/server";
import { logZoneNotAdopted, tryAdoptRecordsZone } from "./recordsTimeZone";
import { recordsZone } from "./recordsZone";
import {
  dueJobs,
  RECORDS_DAY_JOBS,
  URGENT_CHECK_DELAY_MS,
  type RecordsDayJob,
  type RecordsDayPlan,
} from "../src/domain/recordsDay";

/**
 * Runs the records-day jobs that are due: the FAA AD check, and the alert
 * digest followed by the urgent alert check, each once per records date at
 * its local hour (src/domain/recordsDay.ts). Adopts the deployment's zone
 * first while none is stored (an audited version by "system"); a zone it
 * cannot adopt is logged with the day's digest, so once per records date.
 * Logs "Records-day jobs" with the zone, date, hour and the jobs claimed.
 *
 * @returns The plan it carried out.
 */
export const tick = internalMutation({
  args: {},
  handler: async (ctx): Promise<RecordsDayPlan> => {
    const adoption = await tryAdoptRecordsZone(ctx);
    const zone = await recordsZone(ctx);
    const now = Date.now();
    const rows = await jobRows(ctx);
    const last: Partial<Record<RecordsDayJob, string>> = {};
    for (const job of RECORDS_DAY_JOBS) last[job] = rows[job]?.lastDate;
    const plan = dueJobs(last, zone, now);
    await saveLastDates(ctx, rows, plan, now);
    await scheduleJobs(ctx, plan.run);
    if (adoption === "unadoptable" && plan.run.includes("digest"))
      logZoneNotAdopted();
    const { date, hour, run: claimed } = plan;
    console.log("Records-day jobs", { zone, date, hour, claimed });
    return plan;
  },
});

type JobRows = Partial<
  Record<RecordsDayJob, { _id: Id<"recordsDayJobs">; lastDate: string }>
>;

async function jobRows(ctx: MutationCtx): Promise<JobRows> {
  const rows: JobRows = {};
  for (const job of RECORDS_DAY_JOBS)
    rows[job] =
      (await ctx.db
        .query("recordsDayJobs")
        .withIndex("job", (q) => q.eq("job", job))
        .first()) ?? undefined;
  return rows;
}

// Inserts a row on a job's first sight and patches only a changed date, so
// most ticks write nothing. A date changes only when the job runs; a first
// sight that runs nothing leaves `lastRunAt` unset.
async function saveLastDates(
  ctx: MutationCtx,
  rows: JobRows,
  plan: RecordsDayPlan,
  now: number,
): Promise<void> {
  for (const job of RECORDS_DAY_JOBS) {
    const row = rows[job];
    const lastDate = plan.lastDates[job];
    const lastRunAt = plan.run.includes(job) ? now : undefined;
    if (!row)
      await ctx.db.insert("recordsDayJobs", { job, lastDate, lastRunAt });
    else if (row.lastDate !== lastDate)
      await ctx.db.patch(row._id, { lastDate, lastRunAt });
  }
}

async function scheduleJobs(
  ctx: MutationCtx,
  run: readonly RecordsDayJob[],
): Promise<void> {
  if (run.includes("faaCheck"))
    await ctx.scheduler.runAfter(0, internal.faa.daily, {});
  if (!run.includes("digest")) return;
  await ctx.scheduler.runAfter(0, internal.alerts.sendDigests, {});
  // After the digest, so an alert the digest sent is not sent again at once.
  await ctx.scheduler.runAfter(
    URGENT_CHECK_DELAY_MS,
    internal.urgentAlerts.daily,
    {},
  );
}
