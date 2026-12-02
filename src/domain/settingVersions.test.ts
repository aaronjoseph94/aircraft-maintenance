/**
 * Responsibility: Pins the append-only rule for install-wide setting
 *   versions: table and change-log names, the next version only against the
 *   current one, the newest version read, and a stored payload's parse.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/domain/settingVersions.ts, ./rejection, zod.
 */
import { expect, it } from "vitest";
import { z, ZodError } from "zod";
import { STALE_RECORD_MESSAGE, StaleRecordRejection } from "./rejection";
import {
  newestVersion,
  nextVersion,
  parsePayload,
  SETTING_KEYS,
  settingEntity,
  settingTable,
  versionsOf,
  type SettingVersion,
} from "./settingVersions";

const listSchema = z.object({ labels: z.array(z.string()) });

function row(version: number, payload: unknown): SettingVersion {
  return {
    version,
    savedAt: version,
    savedBy: "system",
    payload: JSON.stringify(payload),
  };
}

it("names each setting's table and change-log entity", () => {
  expect(SETTING_KEYS.map(settingTable)).toEqual([
    "organizationVersions",
    "brandingVersions",
    "terminologyVersions",
    "flightTypeVersions",
    "recordsTimeZoneVersions",
    "defaultCurrencyVersions",
    "privacyNoticeVersions",
    "termsOfUseVersions",
    "gettingStartedVersions",
  ]);
  expect(SETTING_KEYS.map(settingEntity)).toEqual([
    "organization",
    "branding",
    "terminology",
    "flight-type",
    "records-time-zone",
    "default-currency",
    "privacy-notice",
    "terms-of-use",
    "getting-started",
  ]);
});

it("gives the next version only against the current one", () => {
  expect(nextVersion("flightType", 0, 0)).toBe(1);
  expect(nextVersion("flightType", 3, 3)).toBe(4);
  expect(() => nextVersion("flightType", 3, 2)).toThrow(
    expect.objectContaining({
      constructor: StaleRecordRejection,
      message: STALE_RECORD_MESSAGE,
      recordKind: "flightType",
      currentVersion: 3,
    }),
  );
  expect(() => nextVersion("defaultCurrency", 3, 4)).toThrow(
    expect.objectContaining({ recordKind: "defaultCurrency" }),
  );
});

it("reads the newest version, and 0 for a setting never saved", () => {
  const newer = row(2, { labels: ["B"] });
  const history = { flightType: [newer, row(1, { labels: ["A"] })] };
  expect(newestVersion(history, "flightType")).toBe(newer);
  expect(newestVersion(history, "branding")).toBeUndefined();
  expect(newestVersion({ branding: [] }, "branding")).toBeUndefined();
  expect(versionsOf(history)).toEqual({
    organization: 0,
    branding: 0,
    terminology: 0,
    flightType: 2,
    recordsTimeZone: 0,
    defaultCurrency: 0,
    privacyNotice: 0,
    termsOfUse: 0,
    gettingStarted: 0,
  });
});

it("parses a stored payload with the setting's schema, and nothing for no row", () => {
  expect(parsePayload(undefined, listSchema)).toBeUndefined();
  expect(parsePayload(null, listSchema)).toBeUndefined();
  expect(parsePayload(row(1, { labels: ["A"] }), listSchema)).toEqual({
    labels: ["A"],
  });
  expect(() => parsePayload(row(1, { labels: "A" }), listSchema)).toThrow(
    ZodError,
  );
});
