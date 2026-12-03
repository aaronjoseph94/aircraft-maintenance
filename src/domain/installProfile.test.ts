/**
 * Responsibility: Pins the install profile's build: each field from its
 *   setting's newest version, defaults where none or where any setting's
 *   stored payload is damaged, defaults that share nothing with the
 *   constants, no saver or reason outside the records time zone's change
 *   list, the organization without its contact person, the branding's
 *   accent and image versions, the legal texts' versions and dates without
 *   their text, the server's zone overlay, and the field list.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/domain/installProfile.ts, ./branding, ./flightTypes,
 *   ./organization, ./recordsSettings, ./settingVersions.
 */
import { expect, it } from "vitest";
import {
  applyFlightTypeCommand,
  DEFAULT_FLIGHT_TYPES,
  type FlightTypeList,
} from "./flightTypes";
import { DEFAULT_BRANDING } from "./branding";
import {
  INSTALL_PROFILE_FIELDS,
  installProfileOf,
  withDeploymentZone,
} from "./installProfile";
import { organizationSchema } from "./organization";
import type { RecordsSettings } from "./recordsSettings";
import { SETTING_KEYS, type SettingVersion } from "./settingVersions";

const NEVER_SAVED = Object.fromEntries(SETTING_KEYS.map((key) => [key, 0]));
const SHOWN = { hidden: false };
const UNPUBLISHED = { privacyNotice: null, termsOfUse: null };
const DEFAULT_RECORDS: RecordsSettings = {
  timeZone: {
    zone: "America/New_York",
    source: "default",
    confirmed: false,
    damaged: false,
    changes: [],
    moreChanges: false,
  },
};

function add(list: FlightTypeList, label: string): FlightTypeList {
  return applyFlightTypeCommand(list, { action: "add", label }).list;
}

function row(version: number, payload: unknown): SettingVersion {
  return {
    version,
    savedAt: version,
    savedBy: "user-sentinel",
    reason: "reason-sentinel",
    payload: JSON.stringify(payload),
  };
}

it("builds the profile from the newest version of each setting, defaults where none", () => {
  const pristine = structuredClone(DEFAULT_FLIGHT_TYPES);
  const fresh = installProfileOf({}, {});
  expect(fresh).toStrictEqual({
    branding: DEFAULT_BRANDING,
    flightTypes: DEFAULT_FLIGHT_TYPES,
    gettingStarted: SHOWN,
    legal: UNPUBLISHED,
    organization: null,
    records: DEFAULT_RECORDS,
    versions: NEVER_SAVED,
  });
  fresh.flightTypes.types[0].retired = true;
  fresh.flightTypes.types.pop();
  fresh.branding.accent = "plum";
  expect(DEFAULT_FLIGHT_TYPES).toStrictEqual(pristine);
  expect(DEFAULT_BRANDING).toStrictEqual({ accent: "cobalt" });
  const first = add(DEFAULT_FLIGHT_TYPES, "Banner tow");
  const second = add(first, "Glider tow");
  const history = { flightType: [row(2, second), row(1, first)] };
  expect(installProfileOf(history, {})).toEqual({
    branding: DEFAULT_BRANDING,
    flightTypes: second,
    gettingStarted: SHOWN,
    legal: UNPUBLISHED,
    organization: null,
    records: DEFAULT_RECORDS,
    versions: { ...NEVER_SAVED, flightType: 2 },
  });
});

it("falls back to a field's default when its stored payload is damaged, keeping its version", () => {
  const misfit = { types: [], defaultId: "private-91" };
  for (const payload of ["{", JSON.stringify(misfit)]) {
    const damaged = { ...row(1, null), payload };
    expect(installProfileOf({ flightType: [damaged] }, {})).toEqual({
      branding: DEFAULT_BRANDING,
      flightTypes: DEFAULT_FLIGHT_TYPES,
      gettingStarted: SHOWN,
      legal: UNPUBLISHED,
      organization: null,
      records: DEFAULT_RECORDS,
      versions: { ...NEVER_SAVED, flightType: 1 },
    });
  }
});

// The records time zone falls back too, and says so: Settings asks for a
// save to repair it.
it("falls back for a damaged newest row of every setting", () => {
  const neverSaved = installProfileOf({}, {});
  for (const key of SETTING_KEYS) {
    const damaged = { ...row(3, null), payload: "{" };
    const records =
      key === "recordsTimeZone"
        ? { timeZone: { ...DEFAULT_RECORDS.timeZone, damaged: true } }
        : DEFAULT_RECORDS;
    expect(installProfileOf({ [key]: [damaged] }, {})).toStrictEqual({
      ...neverSaved,
      records,
      versions: { ...NEVER_SAVED, [key]: 3 },
    });
  }
});

it("keeps who saved a version, and why, out of the profile", () => {
  const list = add(DEFAULT_FLIGHT_TYPES, "Banner tow");
  const profile = JSON.stringify(
    installProfileOf({ flightType: [row(1, list)] }, {}),
  );
  expect(profile).not.toContain("user-sentinel");
  expect(profile).not.toContain("reason-sentinel");
});

// The owner decided every member may read who changed the records time zone
// and why; that list names savers, never their user ids.
it("lists the records time zone's changes by saver's name and reason", () => {
  const zone = {
    timeZone: "America/Chicago",
    confirmed: true,
    previousTimeZone: "America/New_York",
  };
  const profile = installProfileOf(
    { recordsTimeZone: [row(2, zone)] },
    { "user-sentinel": "Jordan Lee" },
  );
  expect(profile.records.timeZone.changes).toEqual([
    {
      kind: "changed",
      from: "America/New_York",
      to: "America/Chicago",
      at: 2,
      by: "Jordan Lee",
      reason: "reason-sentinel",
    },
  ]);
  expect(JSON.stringify(profile)).not.toContain("user-sentinel");
});

it("takes the server's zone state over the built one, keeping the changes", () => {
  const zone = { timeZone: "America/Chicago", confirmed: true };
  const built = installProfileOf({ recordsTimeZone: [row(1, zone)] }, {});
  const state = {
    zone: "+05:30",
    source: "deployment",
    confirmed: false,
    damaged: true,
  } as const;
  const overlaid = withDeploymentZone(built, state);
  expect(overlaid.records.timeZone).toEqual({
    ...built.records.timeZone,
    ...state,
  });
  expect(overlaid.records.timeZone.changes).toHaveLength(1);
  expect(built.records.timeZone.zone).toBe("America/Chicago");
});

// Owner and board views read the profile, so the organization's contact
// person stays with the administrators' read.
it("carries the organization's identity, never its contact person", () => {
  const organization = organizationSchema.parse({
    name: "Skyline Aviation",
    certificateNumber: "SKY123",
    address: {
      street: "1 Hangar Way",
      city: "Wichita",
      country: "US",
      contactName: "Pat Doe",
      email: "pat@skyline.example",
      phone: "316 555 0100",
    },
  });
  const profile = installProfileOf(
    { organization: [row(4, organization)] },
    {},
  );
  expect(profile.organization).toMatchObject({
    name: "Skyline Aviation",
    certificateNumber: "SKY123",
    address: { street: "1 Hangar Way", city: "Wichita", country: "US" },
  });
  expect(profile.versions.organization).toBe(4);
  const text = JSON.stringify(profile);
  for (const contact of ["Pat Doe", "pat@skyline.example", "316 555 0100"])
    expect(text).not.toContain(contact);
});

it("carries the branding's accent and image versions only", () => {
  const branding = {
    accent: "plum",
    logo: "0123456789abcdef",
    icons: { version: "fedcba9876543210", source: "white" },
  };
  const profile = installProfileOf(
    { branding: [row(2, { ...branding, savedBy: "user-sentinel" })] },
    {},
  );
  expect(profile.branding).toStrictEqual(branding);
  expect(profile.versions.branding).toBe(2);
  expect(JSON.stringify(profile)).not.toContain("user-sentinel");
});

// Readers who are not signed in read the text itself from the public query,
// so the profile needs only enough to say whether, and when, it was
// published.
it("carries each legal text's version and date, never the text or who published it", () => {
  const text = { text: "TEXT-SENTINEL" };
  const profile = installProfileOf(
    { termsOfUse: [row(3, text)], privacyNotice: [row(1, text)] },
    {},
  );
  expect(profile.legal).toStrictEqual({
    privacyNotice: { version: 1, savedAt: 1 },
    termsOfUse: { version: 3, savedAt: 3 },
  });
  const shown = JSON.stringify(profile);
  for (const hidden of ["TEXT-SENTINEL", "user-sentinel", "reason-sentinel"])
    expect(shown).not.toContain(hidden);
});

it("carries whether Getting started is hidden, and nothing else of it", () => {
  const profile = installProfileOf(
    { gettingStarted: [row(2, { hidden: true, extra: "EXTRA-SENTINEL" })] },
    {},
  );
  expect(profile.gettingStarted).toStrictEqual({ hidden: true });
  expect(profile.versions.gettingStarted).toBe(2);
  const shown = JSON.stringify(profile);
  for (const hidden of ["EXTRA-SENTINEL", "user-sentinel", "reason-sentinel"])
    expect(shown).not.toContain(hidden);
});

it("lists exactly the fields it builds", () => {
  expect(Object.keys(installProfileOf({}, {})).sort()).toEqual(
    [...INSTALL_PROFILE_FIELDS].sort(),
  );
});
