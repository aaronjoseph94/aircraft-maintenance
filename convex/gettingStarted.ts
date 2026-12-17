/**
 * Responsibility: Reports the live facts the Getting started list is judged
 *   from, and hides or shows the list for the whole install.
 * Layer: Server. One admin query and one admin mutation; the rules are
 *   src/domain/gettingStarted.ts.
 * Dependencies: convex/values, ./_generated, ./access (admin), ./backups,
 *   ./emailSettings, ./organization, ./recordsZone, ./settingVersions,
 *   src/domain (emailSettings, gettingStarted, installProfile, legalTexts,
 *   model (readsProgram), organization, settingVersions).
 *
 * Facts, never secrets: email is reported by its source and whether its last
 * test was accepted, never the key, and the organization by its name and
 * whether it is complete, never its contact person.
 */
import { ConvexError, v } from "convex/values";
import { mutation, query } from "./_generated/server";
import type { QueryCtx } from "./_generated/server";
import { admin } from "./access";
import { latestCopy } from "./backups";
import { emailSettingsStatusOf } from "./emailSettings";
import { readOrganization } from "./organization";
import { recordsZoneState } from "./recordsZone";
import {
  appendVersion,
  latestVersion,
  loadSettingHistory,
} from "./settingVersions";
import { readsProgram } from "../src/domain/model";
import { emailKeyUnreadable } from "../src/domain/emailSettings";
import {
  gettingStartedPayloadSchema,
  type ServerGettingStartedFacts,
} from "../src/domain/gettingStarted";
import { installProfileOf } from "../src/domain/installProfile";
import { organizationDone } from "../src/domain/organization";
import { readPayload } from "../src/domain/settingVersions";

// A program's groups are few, so a scan this long finds an active member
// unless nearly every membership belongs to a former account; then it
// answers false, never a false done.
const MEMBERSHIP_SCAN_LIMIT = 100;

/**
 * The install's setup facts, for the Getting started list.
 *
 * @returns Each fact as stored now: the organization's name and whether it
 *   has a name and a contact; the records time zone in force and whether it
 *   was confirmed (one adopted from the deployment is not); the email source
 *   and whether its last test was accepted (false, with `keyUnreadable`,
 *   for a saved key that cannot be read; `email` absent while the
 *   encryption keys are misconfigured);
 *   whether each legal text is published; the Flight Program count; whether
 *   an active account holds a group in a program; the newest off-site
 *   copy's time; and whether the list is hidden, with its version. No key
 *   or contact person.
 * @throws {Error} "An active account and session are required."
 * @throws {ConvexError} "Administrator permission required."
 */
export const facts = query({
  args: {},
  handler: async (ctx): Promise<ServerGettingStartedFacts> => {
    await admin(ctx);
    const profile = installProfileOf(await loadSettingHistory(ctx), {});
    const organization = await readOrganization(ctx);
    const zone = await recordsZoneState(ctx);
    const copy = await latestCopy(ctx);
    return {
      organization: {
        done: organizationDone(organization),
        name: organization?.name ?? null,
      },
      recordsDefaults: {
        timeZone: zone.zone,
        timeZoneConfirmed: zone.confirmed,
      },
      email: await emailFact(ctx),
      legal: {
        privacyNotice: profile.legal.privacyNotice !== null,
        termsOfUse: profile.legal.termsOfUse !== null,
      },
      programCount: (await ctx.db.query("programs").collect()).length,
      peopleAssigned: await peopleAssigned(ctx),
      latestOffsiteCopy: copy && { completedAt: copy.completedAt },
      hidden: profile.gettingStarted.hidden,
      version: profile.versions.gettingStarted,
    };
  },
});

/**
 * Hides the Getting started list from the overview, or shows it again, for
 * every system administrator, with one `gettingStarted.hidden` or
 * `gettingStarted.shown` change-log row in the same transaction.
 *
 * @param hidden - True to hide the list.
 * @param version - The version the choice was made against, 0 before any.
 * @returns null.
 * @throws {Error} "An active account and session are required."
 * @throws {ConvexError} "Administrator permission required.";
 *   STALE_RECORD_MESSAGE for a stale `version`, writing nothing.
 */
export const setHidden = mutation({
  args: { hidden: v.boolean(), version: v.number() },
  handler: async (ctx, { hidden, version }): Promise<null> => {
    const user = await admin(ctx);
    const before = readPayload(
      "gettingStarted",
      await latestVersion(ctx, "gettingStarted"),
      gettingStartedPayloadSchema,
    );
    await appendVersion(ctx, "gettingStarted", {
      expectedVersion: version,
      savedBy: user._id,
      schema: gettingStartedPayloadSchema,
      payload: { hidden },
      action: hidden ? "gettingStarted.hidden" : "gettingStarted.shown",
      // A damaged row has no value to record; the save replaces it.
      before:
        before.state === "damaged"
          ? undefined
          : { hidden: before.state === "read" && before.value.hidden },
      after: { hidden },
    });
    return null;
  },
});

// A misconfigured keyring leaves email unknown rather than failing the whole
// list; it is logged without its value, as emailConfigured logs it.
async function emailFact(
  ctx: QueryCtx,
): Promise<ServerGettingStartedFacts["email"]> {
  try {
    const status = await emailSettingsStatusOf(ctx);
    const accepted = status.lastTest?.accepted === true;
    if (emailKeyUnreadable(status))
      return {
        source: status.source,
        lastTestAccepted: false,
        keyUnreadable: true,
      };
    return { source: status.source, lastTestAccepted: accepted };
  } catch (error) {
    // Only readKeyring's format refusal is a ConvexError here.
    if (!(error instanceof ConvexError)) throw error;
    console.error("Email settings cannot be checked.", {
      setting: "emailSettings",
    });
    return undefined;
  }
}

// A membership without a program is an unassigned record, not a person
// working in a Flight Program, and a retired board group (ADR-0026) assigns
// nobody to the program it names.
async function peopleAssigned(ctx: QueryCtx): Promise<boolean> {
  const memberships = await ctx.db
    .query("memberships")
    .withIndex("program", (q) => q.gt("programUuid", ""))
    .take(MEMBERSHIP_SCAN_LIMIT);
  for (const { userId, groupId } of memberships) {
    const group = await ctx.db.get(groupId);
    if (!group || !readsProgram(group)) continue;
    if ((await ctx.db.get(userId))?.active) return true;
  }
  return false;
}
