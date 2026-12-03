/**
 * Responsibility: System administrators change the install's flight types,
 *   and an operator repairs a stored list that cannot be read.
 * Layer: Server. One public mutation and one internal one; the list rules
 *   are src/domain's.
 * Dependencies: convex/values, ./_generated/server, ./access (admin),
 *   ./settingVersions, ./userErrors, src/domain (flightTypes,
 *   settingVersions).
 *
 * The list is install-wide: every Flight Program logs flights against it, so
 * only a system administrator edits it, and each change is a new version.
 */
import { ConvexError, v } from "convex/values";
import { internalMutation, mutation } from "./_generated/server";
import { admin } from "./access";
import { appendVersion, latestVersion } from "./settingVersions";
import { exposeRejections } from "./userErrors";
import {
  applyFlightTypeCommand,
  changesList,
  flightTypeCommandSchema,
  flightTypeListFrom,
  flightTypeListSchema,
} from "../src/domain/flightTypes";
import { nextVersion, readPayload } from "../src/domain/settingVersions";

const REPAIR_NOT_NEEDED =
  "The stored flight-type list can be read. Change it under Flight types, which retires a type and never deletes one.";

/**
 * Applies one administrator's command to the install's flight types. Writes
 * one version and its change-log row in one transaction, or nothing for a
 * command that leaves the list as it is.
 *
 * @param command - A `FlightTypeCommand` as JSON.
 * @param version - The `flightType` version the form was opened on.
 * @throws {Error} "An active account and session are required."
 * @throws {ConvexError} "Administrator permission required."; the command's
 *   shape refusal; STALE_RECORD_MESSAGE for a stale `version`, even for a
 *   command that would change nothing; a list rule's refusal from
 *   `applyFlightTypeCommand`.
 * @throws {SettingPayloadError} When the stored list cannot be read: a fault,
 *   not a refusal, until {@link repair} saves a corrected list.
 */
export const change = mutation({
  args: { command: v.string(), version: v.number() },
  handler: async (ctx, args): Promise<void> => {
    const user = await admin(ctx);
    const command = exposeRejections(() =>
      flightTypeCommandSchema.parse(JSON.parse(args.command)),
    );
    const row = await latestVersion(ctx, "flightType");
    const current = flightTypeListFrom(row);
    const applied = exposeRejections(() => {
      nextVersion("flightType", row?.version ?? 0, args.version);
      return applyFlightTypeCommand(current, command);
    });
    if (!changesList(current, applied)) return;
    await appendVersion(ctx, "flightType", {
      expectedVersion: args.version,
      savedBy: user._id,
      reason: applied.reason,
      schema: flightTypeListSchema,
      payload: applied.list,
      action: applied.action,
      before: applied.before,
      after: applied.after,
    });
  },
});

/**
 * Saves a whole corrected list over the stored one, which `change`, flight
 * submission and review refuse to guess at while it cannot be read. Run by
 * an operator (`npx convex run flightTypes:repair`), never by the app; the
 * incident runbook says how to rebuild the list from the change log.
 * Appends the version as `"system"` with a `flightType.repaired` row and no
 * `before`, since the old list cannot be read.
 *
 * @param list - The corrected `FlightTypeList` as JSON.
 * @param version - The damaged version it replaces.
 * @param reason - Why, kept on the version and its change-log row.
 * @throws {ConvexError} "Give the reason for the repair."; the list rules'
 *   refusal; REPAIR_NOT_NEEDED while the newest stored list can be read, or
 *   none is stored; STALE_RECORD_MESSAGE for a stale `version`.
 */
export const repair = internalMutation({
  args: { list: v.string(), version: v.number(), reason: v.string() },
  handler: async (ctx, args): Promise<void> => {
    const reason = args.reason.trim();
    if (!reason) throw new ConvexError("Give the reason for the repair.");
    const list = exposeRejections(() =>
      flightTypeListSchema.parse(JSON.parse(args.list)),
    );
    const row = await latestVersion(ctx, "flightType");
    // A readable list changes through `change`, which retires and never
    // deletes; a whole-list save there could drop a type flights still name.
    if (
      readPayload("flightType", row, flightTypeListSchema).state !== "damaged"
    )
      throw new ConvexError(REPAIR_NOT_NEEDED);
    await appendVersion(ctx, "flightType", {
      expectedVersion: args.version,
      savedBy: "system",
      reason,
      schema: flightTypeListSchema,
      payload: list,
      action: "flightType.repaired",
      after: list,
    });
  },
});
