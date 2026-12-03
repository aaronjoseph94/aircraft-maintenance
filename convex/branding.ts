/**
 * Responsibility: System administrators change the install's branding; the
 *   server reads it for the public route and other features.
 * Layer: Server. One mutation, one internal query and a read helper; the
 *   rules are src/domain's.
 * Dependencies: convex/values, ./_generated/server, ./access (admin),
 *   ./organization (readOrganization), ./settingVersions, ./userErrors,
 *   src/domain (branding, settingVersions).
 *
 * One look per install, so nothing here takes a Flight Program.
 */
import { v } from "convex/values";
import { internalQuery, mutation } from "./_generated/server";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { admin } from "./access";
import { readOrganization } from "./organization";
import { appendVersion, latestVersion } from "./settingVersions";
import { exposeRejections } from "./userErrors";
import {
  brandingChangeFor,
  brandingCommandSchema,
  brandingStateSchema,
  changesBranding,
  DEFAULT_BRANDING,
  publicBrandingOf,
  publicBrandingSchema,
  type BrandingState,
  type PublicBranding,
} from "../src/domain/branding";
import {
  nextVersion,
  readPayload,
  settingReason,
} from "../src/domain/settingVersions";

/**
 * Applies one administrator's command to the branding. Writes one version
 * and its `branding.*` change-log row in one transaction, or nothing for a
 * command that leaves the branding as it is. A reset writes the defaults,
 * and is the repair for a stored value that cannot be read.
 *
 * @param command - A `BrandingCommand` as JSON.
 * @param version - The `branding` version the form was opened on.
 * @param reason - Why, trimmed and kept on the version and its change-log
 *   row.
 * @returns The current version: the new one, or the stored one when nothing
 *   changed.
 * @throws {Error} "An active account and session are required."
 * @throws {ConvexError} "Administrator permission required."; "Choose one of
 *   the accent colors."; zod's message for an unknown command kind; "Keep
 *   the reason to 500 characters."; STALE_RECORD_MESSAGE ("This record was
 *   changed by someone else. Review the differences.") for a stale
 *   `version`, even for a command that would change nothing.
 * @throws {SyntaxError} For a `command` that is not JSON, which the app never
 *   sends; production shows it as "Server Error".
 * @throws {SettingPayloadError} "The stored branding setting, version <n>,
 *   cannot be read." for any command but a reset while the stored branding
 *   cannot be read, shown as "Server Error": an accent change keeps the
 *   stored images, so it never guesses at them.
 */
export const command = mutation({
  args: {
    command: v.string(),
    version: v.number(),
    reason: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<{ version: number }> => {
    const user = await admin(ctx);
    const command = exposeRejections(() =>
      brandingCommandSchema.parse(JSON.parse(args.command)),
    );
    const reason = exposeRejections(() => settingReason(args.reason));
    const row = await latestVersion(ctx, "branding");
    const applied = exposeRejections(() => {
      nextVersion("branding", row?.version ?? 0, args.version);
      return brandingChangeFor(row, command);
    });
    if (!changesBranding(applied)) return { version: args.version };
    const version = await appendVersion(ctx, "branding", {
      expectedVersion: args.version,
      savedBy: user._id,
      reason,
      schema: brandingStateSchema,
      payload: applied.next,
      action: applied.action,
      before: applied.before,
      after: applied.after,
    });
    return { version };
  },
});

/**
 * The branding for server features, such as the public route. Checks no
 * permission: the branding is public by design.
 *
 * @returns The stored branding; the defaults when never saved or when the
 *   stored value cannot be read, so one damaged row never stops those
 *   features. A damaged row is logged with its key and version only.
 */
export async function readBranding(
  ctx: QueryCtx | MutationCtx,
): Promise<BrandingState> {
  const row = await latestVersion(ctx, "branding");
  const read = readPayload("branding", row, brandingStateSchema);
  if (read.state === "read") return read.value;
  // Features fall back to the defaults, so the log is where an operator
  // learns which row to repair.
  if (read.state === "damaged")
    console.error("Stored setting cannot be read.", {
      key: "branding",
      version: row?.version,
    });
  return { ...DEFAULT_BRANDING };
}

/**
 * The branding anyone may read before sign-in, for the public route. Checks
 * no permission: it holds only the allow-list.
 *
 * @returns The organization's names, the accent id and image versions; the
 *   defaults for a setting never saved or whose stored value cannot be read.
 * @throws {z.ZodError} Only if the built branding broke the allow-list's
 *   rules, which the stored schemas rule out; the route then fails rather
 *   than show it.
 */
export const publicBranding = internalQuery({
  args: {},
  handler: async (ctx): Promise<PublicBranding> => {
    const organization = await readOrganization(ctx);
    const branding = await readBranding(ctx);
    return publicBrandingSchema.parse(publicBrandingOf(organization, branding));
  },
});
