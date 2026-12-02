/**
 * Responsibility: Serves the install profile to every signed-in member.
 * Layer: Server. One Convex query; the profile's build is src/domain's.
 * Dependencies: ./_generated/server, ./access (activeIdentity),
 *   ./settingVersions, src/domain/installProfile.
 *
 * Owner and board views read it too (CONTEXT.md invariant 2), so it takes no
 * Flight Program, calls no checkContext, and gives every role one answer.
 */
import { query } from "./_generated/server";
import { activeIdentity } from "./access";
import { loadSettingHistory } from "./settingVersions";
import {
  installProfileOf,
  type InstallProfile,
} from "../src/domain/installProfile";

// No field yet lists who changed a setting, so the profile is built without
// loading anyone's name.
const NO_NAMES: Readonly<Record<string, string>> = {};

/**
 * The install-wide settings every member reads, owner and board views
 * included.
 *
 * @returns The same profile for every role, a damaged stored setting read as
 *   its default; null without an active account and session.
 */
export const get = query({
  args: {},
  handler: async (ctx): Promise<InstallProfile | null> => {
    if (!(await activeIdentity(ctx))) return null;
    return installProfileOf(await loadSettingHistory(ctx), NO_NAMES);
  },
});
