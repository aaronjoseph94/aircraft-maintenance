/**
 * Responsibility: The install profile, the install-wide settings every
 *   signed-in member reads, and its build from the settings' versions.
 * Layer: Domain. Pure types and functions shared by the server and the demo.
 * Dependencies: zod (type), ./branding, ./flightTypes, ./gettingStarted,
 *   ./legalTexts, ./organization, ./recordsSettings, ./settingVersions.
 *
 * Owner and board views read it too. It holds settings' values and version
 * numbers, the legal texts' dates, the organization without its contact
 * person, and one widening the owner chose: the records time zone's changes,
 * with each saver's name and reason (ADR-0017). Any further such field is
 * its own widening.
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
import { gettingStartedFrom } from "./gettingStarted";
import { legalStampsFrom, type LegalStamps } from "./legalTexts";
import {
  organizationIdentity,
  organizationSchema,
  type OrganizationIdentity,
} from "./organization";
import {
  recordsSettingsOf,
  type RecordsSettings,
  type RecordsZoneFields,
} from "./recordsSettings";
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
  /** Whether the Getting started list is hidden from the overview, for the
   * whole install; shown when never saved. */
  gettingStarted: { hidden: boolean };
  /** Each legal text's version and date, never its text, which is read
   * online so nobody is shown an outdated copy. */
  legal: LegalStamps;
  /** The organization's identity and postal lines; null when never saved. */
  organization: OrganizationIdentity | null;
  /** The records time zone in force, its source and its changes. */
  records: RecordsSettings;
  /** Each setting's current version, 0 when never saved; a form's save
   * names the version it was made against. */
  versions: Record<SettingKey, number>;
}

/** Every field of {@link InstallProfile}, one per name. */
export const INSTALL_PROFILE_FIELDS: readonly (keyof InstallProfile)[] = [
  "branding",
  "flightTypes",
  "gettingStarted",
  "legal",
  "organization",
  "records",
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
 * @param names - Display names by user id, for the records time zone's
 *   change list.
 * @returns Each field from its setting's newest version, or its default
 *   when the setting was never saved or its stored payload is damaged; never
 *   throws.
 */
export function installProfileOf(
  history: SettingHistory,
  names: Readonly<Record<string, string>>,
): InstallProfile {
  return {
    branding: newestValue(history, "branding", brandingStateSchema, () => ({
      ...DEFAULT_BRANDING,
    })),
    flightTypes: newestValue(history, "flightType", flightTypeListSchema, () =>
      structuredClone(DEFAULT_FLIGHT_TYPES),
    ),
    gettingStarted: gettingStartedFrom(history),
    legal: legalStampsFrom(history),
    organization: organizationIdentity(
      newestValue(history, "organization", organizationSchema, () => null),
    ),
    records: recordsSettingsOf(history, names),
    versions: versionsOf(history),
  };
}

/**
 * The profile with the server's records time zone state in place of the
 * built one, so the profile names the zone the server's dates use: the
 * deployment's zone wherever no stored version can be read.
 *
 * @param profile - The profile as {@link installProfileOf} built it.
 * @param state - The server's zone, source, confirmation and damage.
 * @returns A new profile; the zone's change list is kept.
 */
export function withDeploymentZone(
  profile: InstallProfile,
  state: RecordsZoneFields,
): InstallProfile {
  const { zone, source, confirmed, damaged } = state;
  const timeZone = {
    ...profile.records.timeZone,
    zone,
    source,
    confirmed,
    damaged,
  };
  return { ...profile, records: { timeZone } };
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
