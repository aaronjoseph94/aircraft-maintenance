/**
 * Responsibility: The records time zone setting's Convex functions: a system
 *   administrator's change or confirmation, the system's one-time adoption,
 *   and the zone for actions.
 * Layer: Server. Convex functions; the zone rules are src/domain's and the
 *   zone in force is ./recordsZone's.
 * Dependencies: convex/values, ./_generated, ./access, ./recordsZone,
 *   ./settingVersions, ./userErrors, src/domain (recordsSettings,
 *   recordsTimeZone).
 */
import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalMutation, internalQuery, mutation } from "./_generated/server";
import type { MutationCtx } from "./_generated/server";
import { admin } from "./access";
import {
  environmentZone,
  recordsZone,
  recordsZoneState,
  type EnvironmentZone,
} from "./recordsZone";
import { appendVersion, latestVersion } from "./settingVersions";
import { exposeRejections } from "./userErrors";
import { planTimeZoneChange } from "../src/domain/recordsSettings";
import {
  currentZoneName,
  DEFAULT_RECORDS_TIME_ZONE,
  isTimeZone,
  recordsTimeZonePayloadSchema,
  resolvedZone,
} from "../src/domain/recordsTimeZone";

/**
 * Saves a system administrator's records time zone as a new, confirmed
 * version with one `recordsTimeZone.changed` or `.confirmed` change-log row
 * in the same transaction, then schedules the urgent alert check. A stored
 * version that cannot be read is replaced, and the change-log row then has
 * no `before`.
 *
 * @param timeZone - A zone from the list (`isTimeZone`).
 * @param reason - Why; required, trimmed, kept on the version and its row.
 * @param version - The `recordsTimeZone` version the form was opened on.
 * @throws {Error} "An active account and session are required."
 * @throws {ConvexError} "Administrator permission required."; "Choose a time
 *   zone from the list."; "Enter the reason for the change."; "Reason for the
 *   change can be at most 500 characters."; "The records time zone is
 *   already <zone>."; STALE_RECORD_MESSAGE. A refusal writes nothing.
 */
export const set = mutation({
  args: { timeZone: v.string(), reason: v.string(), version: v.number() },
  handler: async (ctx, args): Promise<null> => {
    const user = await admin(ctx);
    const state = await recordsZoneState(ctx);
    const plan = exposeRejections(() => planTimeZoneChange(state, args));
    await appendVersion(ctx, "recordsTimeZone", {
      expectedVersion: args.version,
      savedBy: user._id,
      reason: plan.reason,
      schema: recordsTimeZonePayloadSchema,
      payload: plan.payload,
      action: plan.action,
      // A damaged version is never echoed into the change log; the save
      // replaces the whole value, so it does not need the old one.
      before: state.damaged
        ? undefined
        : { timeZone: state.zone, source: state.source },
      after: { timeZone: plan.payload.timeZone },
    });
    // An eastward change makes items due today overdue at once; the next
    // daily check may be most of a day away.
    await ctx.scheduler.runAfter(0, internal.urgentAlerts.daily, {});
    return null;
  },
});

/**
 * The system's adoption of the deployment's records time zone; see
 * {@link adoptRecordsZone}.
 *
 * @returns Whether it stored a version.
 */
export const adopt = internalMutation({
  args: {},
  handler: (ctx): Promise<boolean> => adoptRecordsZone(ctx),
});

/**
 * The records time zone in force, for actions, which cannot read the
 * database themselves.
 *
 * @returns An IANA zone name Intl accepts; see `recordsZone` for the
 *   fallbacks.
 */
export const zone = internalQuery({
  args: {},
  handler: (ctx) => recordsZone(ctx),
});

/**
 * Stores the zone the server already uses as the first, unconfirmed version,
 * by "system", with its `recordsTimeZone.adopted` change-log row, so an
 * install's calendar is on record before anyone chooses one. Only when no
 * version exists, damaged or not. Adoption never moves a date:
 * - RECORDS_TIME_ZONE is stored under the current IANA name for the same
 *   zone ("US/Central" as America/Chicago, "Asia/Calcutta" as Asia/Kolkata,
 *   "GMT" as UTC);
 * - unset, or a name Intl does not know, adopts US Eastern, the zone reads
 *   already fall back to;
 * - a zone Intl knows with no such name (an offset such as "+05:30", an
 *   abbreviation such as "EST") is not adopted: it is logged
 *   ({@link logZoneNotAdopted}), and reads keep using it until an
 *   administrator saves a zone.
 *
 * @param ctx - Mutation context; writes the version and its audit row.
 * @returns Whether it stored a version.
 */
export async function adoptRecordsZone(ctx: MutationCtx): Promise<boolean> {
  const outcome = await tryAdoptRecordsZone(ctx);
  if (outcome === "unadoptable") logZoneNotAdopted();
  return outcome === "adopted";
}

/**
 * What one adoption attempt did: stored a version, found one already
 * stored, or met a deployment zone the setting cannot store.
 */
export type AdoptionOutcome = "adopted" | "stored" | "unadoptable";

/**
 * {@link adoptRecordsZone} without its log line, for a caller that runs
 * every hour and logs an unadoptable zone less often.
 *
 * @param ctx - Mutation context; writes the version and its audit row.
 * @returns What the attempt did.
 */
export async function tryAdoptRecordsZone(
  ctx: MutationCtx,
): Promise<AdoptionOutcome> {
  if (await latestVersion(ctx, "recordsTimeZone")) return "stored";
  const environment = environmentZone();
  const adoption = adoptionOf(environment);
  if (!adoption) return "unadoptable";
  await appendVersion(ctx, "recordsTimeZone", {
    expectedVersion: 0,
    savedBy: "system",
    reason: adoption.reason,
    schema: recordsTimeZonePayloadSchema,
    payload: { timeZone: adoption.timeZone, confirmed: false },
    action: "recordsTimeZone.adopted",
    before: {
      timeZone: environment.zone,
      source: environment.source === "environment" ? "deployment" : "default",
    },
    after: { timeZone: adoption.timeZone },
  });
  return "adopted";
}

/**
 * Logs that RECORDS_TIME_ZONE could not be adopted, without its value, for
 * the operator to have a system administrator choose the zone.
 */
export function logZoneNotAdopted(): void {
  console.error(
    "RECORDS_TIME_ZONE has no time zone name the setting can store; not adopted. A system administrator must choose the records time zone.",
  );
}

function adoptionOf(environment: EnvironmentZone) {
  if (environment.problem === "unset")
    return defaultAdopted("RECORDS_TIME_ZONE was not set.");
  if (environment.problem === "invalid")
    return defaultAdopted("RECORDS_TIME_ZONE was not a time zone.");
  const timeZone = storableName(environment.zone);
  if (!timeZone) return undefined;
  return {
    timeZone,
    reason: "Adopted from the deployment's RECORDS_TIME_ZONE setting.",
  };
}

// Only Area/Location names, in any case or under an older id, and the
// aliases of UTC ("GMT" as UTC) are renamed: Intl resolves an abbreviation to
// some zone of the same offset ("EST" to America/Panama), which would store a
// place nobody chose.
function storableName(zone: string): string | undefined {
  const named = currentZoneName(zone);
  if (isTimeZone(named)) return named;
  if (!zone.includes("/")) return undefined;
  const resolved = resolvedZone(zone);
  if (!resolved || !isTimeZone(resolved)) return undefined;
  return currentZoneName(resolved);
}

function defaultAdopted(why: string) {
  return {
    timeZone: DEFAULT_RECORDS_TIME_ZONE,
    reason: `Adopted the default; ${why}`,
  };
}
