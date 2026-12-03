/**
 * Responsibility: The install profile, the install-wide settings every
 *   signed-in member reads, and its build from the settings' versions.
 * Layer: Domain. Pure types and functions shared by the server and the demo.
 * Dependencies: zod (type), ./branding, ./flightTypes, ./legalTexts,
 *   ./organization, ./settingVersions.
 *
 * Owner and board views read it too. Today it holds settings' values and
 * version numbers only, the legal texts' dates, and the organization without
 * its contact person; a field that shows who changed a setting, or why, is a
 * further widening of what they read (ADR-0017).
 */
import type { z } from "zod";
import {
  brandingStateSchema,
  DEFAULT_BRANDING,
  type BrandingState,
} from "./branding";
import {
  DEFAULT_FLIGHT_TYPES,
  flightTypeListSchema,
  type FlightTypeList,
} from "./flightTypes";
import { legalStampsFrom, type LegalStamps } from "./legalTexts";
import {
  organizationIdentity,
  organizationSchema,
  type OrganizationIdentity,
} from "./organization";
import {
  newestVersion,
  readPayload,
  versionsOf,
  type SettingHistory,
  type SettingKey,
} from "./settingVersions";

/**
 * The install-wide settings, as the server serves them to every role. A new
 * field follows ADR-0017, "Adding a profile field".
 */
export interface InstallProfile {
  /** The accent and image versions; the defaults when never saved. */
  branding: BrandingState;
  flightTypes: FlightTypeList;
  /** Each legal text's version and date, never its text, which is read
   * online so nobody is shown an outdated copy. */
  legal: LegalStamps;
  /** The organization's identity and postal lines; null when never saved. */
  organization: OrganizationIdentity | null;
  /** Each setting's current version, 0 when never saved; a form's save
   * names the version it was made against. */
  versions: Record<SettingKey, number>;
}

/** Every field of {@link InstallProfile}, one per name. */
export const INSTALL_PROFILE_FIELDS: readonly (keyof InstallProfile)[] = [
  "branding",
  "flightTypes",
  "legal",
  "organization",
  "versions",
];

/**
 * The profile as a device holds it. A copy cached by an older release lacks
 * the fields added since, so readers check each field and fall back.
 */
export type CachedProfile = Partial<InstallProfile>;

/** Anything that carries a cached profile, such as a snapshot. */
export interface ProfileHolder {
  installProfile?: CachedProfile;
}

/**
 * Builds the profile from each setting's newest versions.
 *
 * @param history - Each setting's newest versions, newest first.
 * @param _names - Display names by user id, for a field that lists who
 *   changed a setting. No field does yet; callers pass it already, so the
 *   first such field changes no caller.
 * @returns Each field from its setting's newest version, or its default
 *   when the setting was never saved or its stored payload is damaged; never
 *   throws.
 */
export function installProfileOf(
  history: SettingHistory,
  _names: Readonly<Record<string, string>>,
): InstallProfile {
  return {
    branding: newestValue(history, "branding", brandingStateSchema, () => ({
      ...DEFAULT_BRANDING,
    })),
    flightTypes: newestValue(history, "flightType", flightTypeListSchema, () =>
      structuredClone(DEFAULT_FLIGHT_TYPES),
    ),
    legal: legalStampsFrom(history),
    organization: organizationIdentity(
      newestValue(history, "organization", organizationSchema, () => null),
    ),
    versions: versionsOf(history),
  };
}

// A damaged row reads as its default, as a missing one does, so one bad
// setting never fails every member's profile. Commands that edit the value
// still fail on it, so the damage shows where it can be repaired.
function newestValue<T>(
  history: SettingHistory,
  key: SettingKey,
  schema: z.ZodType<T>,
  fallback: () => T,
): T {
  const read = readPayload(key, newestVersion(history, key), schema);
  return read.state === "read" ? read.value : fallback();
}
