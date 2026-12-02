/**
 * Responsibility: Pins the install profile's build: each field from its
 *   setting's newest version, defaults where none or where any setting's
 *   stored payload is damaged, defaults that share nothing with the
 *   constants, no saver or reason, and the field list.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/domain/installProfile.ts, ./flightTypes,
 *   ./settingVersions.
 */
import { expect, it } from "vitest";
import {
  applyFlightTypeCommand,
  DEFAULT_FLIGHT_TYPES,
  type FlightTypeList,
} from "./flightTypes";
import { INSTALL_PROFILE_FIELDS, installProfileOf } from "./installProfile";
import { SETTING_KEYS, type SettingVersion } from "./settingVersions";

const NEVER_SAVED = Object.fromEntries(SETTING_KEYS.map((key) => [key, 0]));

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
    flightTypes: DEFAULT_FLIGHT_TYPES,
    versions: NEVER_SAVED,
  });
  fresh.flightTypes.types[0].retired = true;
  fresh.flightTypes.types.pop();
  expect(DEFAULT_FLIGHT_TYPES).toStrictEqual(pristine);
  const first = add(DEFAULT_FLIGHT_TYPES, "Banner tow");
  const second = add(first, "Glider tow");
  const history = { flightType: [row(2, second), row(1, first)] };
  expect(installProfileOf(history, {})).toEqual({
    flightTypes: second,
    versions: { ...NEVER_SAVED, flightType: 2 },
  });
});

it("falls back to a field's default when its stored payload is damaged, keeping its version", () => {
  const misfit = { types: [], defaultId: "private-91" };
  for (const payload of ["{", JSON.stringify(misfit)]) {
    const damaged = { ...row(1, null), payload };
    expect(installProfileOf({ flightType: [damaged] }, {})).toEqual({
      flightTypes: DEFAULT_FLIGHT_TYPES,
      versions: { ...NEVER_SAVED, flightType: 1 },
    });
  }
});

it("falls back for a damaged newest row of every setting", () => {
  const neverSaved = installProfileOf({}, {});
  for (const key of SETTING_KEYS) {
    const damaged = { ...row(3, null), payload: "{" };
    expect(installProfileOf({ [key]: [damaged] }, {})).toStrictEqual({
      ...neverSaved,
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

it("lists exactly the fields it builds", () => {
  expect(Object.keys(installProfileOf({}, {})).sort()).toEqual(
    [...INSTALL_PROFILE_FIELDS].sort(),
  );
});
