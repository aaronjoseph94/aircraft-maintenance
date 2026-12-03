/**
 * Responsibility: Serves the install profile to every signed-in member, and
 *   the organization's name to server features such as mail.
 * Layer: Server. One Convex query and one internal query; the profile's
 *   build is src/domain's.
 * Dependencies: ./_generated/server, ./access (activeIdentity),
 *   ./organization, ./settingVersions, src/domain/installProfile.
 *
 * Owner and board views read it too (CONTEXT.md invariant 2), so it takes no
 * Flight Program, calls no checkContext, and gives every role one answer.
 */
import { internalQuery, query } from "./_generated/server";
import { activeIdentity } from "./access";
import { readOrganization } from "./organization";
import { loadSettingHistory } from "./settingVersions";
import {
  installProfileOf,
  type InstallProfile,
} from "../src/domain/installProfile";

// No field yet lists who changed a setting, so the profile is built without
// loading anyone's name.
const NO_NAMES: Readonly<Record<string, string>> = {};

/**
 * The install profile.
 *
 * @returns The profile, a damaged stored setting read as its default; null
 *   without an active account and session.
 */
export const get = query({
  args: {},
  handler: async (ctx): Promise<InstallProfile | null> => {
    if (!(await activeIdentity(ctx))) return null;
    return installProfileOf(await loadSettingHistory(ctx), NO_NAMES);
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
