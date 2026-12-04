/**
 * Responsibility: Serves the install profile to every signed-in member, and
 *   the organization's name to server features such as mail.
 * Layer: Server. One Convex query and one internal query; the profile's
 *   build is src/domain's.
 * Dependencies: ./_generated/server, ./access (activeIdentity),
 *   ./organization, ./recordsZone, ./settingVersions, src/domain
 *   (installProfile, settingVersions).
 *
 * Owner and board views read it too (CONTEXT.md invariant 2), so it takes no
 * Flight Program, calls no checkContext, and gives every role one answer.
 */
import { internalQuery, query } from "./_generated/server";
import { activeIdentity } from "./access";
import { readOrganization } from "./organization";
import { recordsZoneState } from "./recordsZone";
import { loadSettingHistory } from "./settingVersions";
import {
  installProfileOf,
  withDeploymentZone,
  type InstallProfile,
} from "../src/domain/installProfile";
import {
  SETTING_HISTORY_DEPTH,
  SETTING_KEYS,
  type SettingHistory,
} from "../src/domain/settingVersions";
import type { QueryCtx } from "./_generated/server";

/**
 * The install profile.
 *
 * @returns The profile, a damaged stored setting read as its default; the
 *   records time zone as the server's dates use it (recordsZoneState),
 *   with its changes by saver's name. Null without an active account and
 *   session.
 */
export const get = query({
  args: {},
  handler: async (ctx): Promise<InstallProfile | null> => {
    if (!(await activeIdentity(ctx))) return null;
    const history = await loadSettingHistory(ctx);
    const profile = installProfileOf(history, await saverNames(ctx, history));
    return withDeploymentZone(profile, await recordsZoneState(ctx));
  },
});

/**
 * The organization's name, for an action that names the install in mail.
 *
 * @returns The saved name; null before any save or while the stored
 *   organization cannot be read, so the caller uses its own default.
 */
export const organizationName = internalQuery({
  args: {},
  handler: async (ctx): Promise<string | null> =>
    (await readOrganization(ctx))?.name ?? null,
});

// Only a setting whose changes the profile lists reads more than its newest
// version, so only those savers are named.
async function saverNames(
  ctx: QueryCtx,
  history: SettingHistory,
): Promise<Record<string, string>> {
  const listed = SETTING_KEYS.filter((key) => SETTING_HISTORY_DEPTH[key] > 1);
  const ids = new Set(
    listed.flatMap((key) => (history[key] ?? []).map((row) => row.savedBy)),
  );
  const users = await Promise.all(
    [...ids].map((id) => {
      const userId = ctx.db.normalizeId("users", id);
      return userId ? ctx.db.get(userId) : null;
    }),
  );
  return Object.fromEntries(
    users
      .filter((user) => user !== null)
      .map((user) => [user._id, user.name ?? "Unnamed user"]),
  );
}
