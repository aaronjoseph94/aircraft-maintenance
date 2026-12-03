/**
 * Responsibility: System administrators save and read the organization the
 *   install serves; the server reads it for mail and other features.
 * Layer: Server. One mutation, one query and a read helper; the rules are
 *   src/domain's.
 * Dependencies: convex/values, ./_generated, ./access (admin),
 *   ./settingVersions, ./userErrors, src/domain (organization,
 *   settingVersions).
 *
 * One organization per install, so nothing here takes a Flight Program. The
 * full record holds a contact person, so only system administrators read
 * it; every other role reads the identity through the install profile.
 */
import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { admin } from "./access";
import { appendVersion, latestVersion } from "./settingVersions";
import { exposeRejections } from "./userErrors";
import {
  organizationChange,
  organizationRecordOf,
  organizationSchema,
  type Organization,
  type OrganizationRecord,
} from "../src/domain/organization";
import {
  nextVersion,
  settingReason,
  type SettingVersion,
} from "../src/domain/settingVersions";

/**
 * Saves the whole organization as a new version with one
 * `organization.updated` change-log row in the same transaction, or nothing
 * when it equals the stored value. A stored value that cannot be read is
 * replaced.
 *
 * @param organization - An `Organization` as JSON.
 * @param version - The `organization` version the form was opened on.
 * @param reason - Why, trimmed and kept on the version and its change-log
 *   row.
 * @returns The current version: the new one, or the stored one when nothing
 *   changed.
 * @throws {Error} "An active account and session are required."
 * @throws {ConvexError} "Administrator permission required."; a field rule's
 *   message; "Keep the reason to 500 characters."; STALE_RECORD_MESSAGE for
 *   a stale `version`, even for a save that would change nothing. JSON that
 *   does not parse is a fault shown as "Server Error", as the app never
 *   sends it.
 */
export const save = mutation({
  args: {
    organization: v.string(),
    version: v.number(),
    reason: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<{ version: number }> => {
    const user = await admin(ctx);
    const after = exposeRejections(() =>
      organizationSchema.parse(JSON.parse(args.organization)),
    );
    const reason = exposeRejections(() => settingReason(args.reason));
    const row = await latestVersion(ctx, "organization");
    const change = organizationChange(readStored(row), after);
    if (!change) {
      exposeRejections(() =>
        nextVersion("organization", row?.version ?? 0, args.version),
      );
      return { version: args.version };
    }
    const version = await appendVersion(ctx, "organization", {
      expectedVersion: args.version,
      savedBy: user._id,
      reason,
      schema: organizationSchema,
      payload: after,
      action: "organization.updated",
      ...change,
    });
    return { version };
  },
});

/**
 * The full organization for the administrators' form: contact included,
 * with the version a save must name and who saved it last.
 *
 * @returns The record; `{ organization: null, version: 0, damaged: false }`
 *   before any save, and `damaged` with the version when the stored value
 *   cannot be read.
 * @throws {Error} "An active account and session are required."
 * @throws {ConvexError} "Administrator permission required."
 */
export const get = query({
  args: {},
  handler: async (ctx): Promise<OrganizationRecord> => {
    await admin(ctx);
    const row = await latestVersion(ctx, "organization");
    return organizationRecordOf(row, await saverNames(ctx, row));
  },
});

/**
 * The organization for server features, such as naming the mail sender.
 * Checks no permission: the caller chooses what to show and to whom.
 *
 * @returns The full organization; null when never saved or when the stored
 *   value cannot be read, so one damaged row never stops those features.
 *   A damaged row is logged with its key and version, never its payload.
 */
export async function readOrganization(
  ctx: QueryCtx | MutationCtx,
): Promise<Organization | null> {
  const record = organizationRecordOf(
    await latestVersion(ctx, "organization"),
    {},
  );
  // Features fall back to their defaults, so the log is where an operator
  // learns which row to repair. The payload may hold a contact person.
  if (record.damaged)
    console.error("Stored setting cannot be read.", {
      key: "organization",
      version: record.version,
    });
  return record.organization;
}

function readStored(row: SettingVersion | null): Organization | null {
  return organizationRecordOf(row, {}).organization;
}

async function saverNames(
  ctx: QueryCtx,
  row: SettingVersion | null,
): Promise<Record<string, string>> {
  const id = row && ctx.db.normalizeId("users", row.savedBy);
  const user = id && (await ctx.db.get(id));
  return user ? { [user._id]: user.name ?? "Unnamed user" } : {};
}
