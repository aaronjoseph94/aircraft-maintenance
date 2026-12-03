/**
 * Responsibility: Pins the append-only rule for install-wide setting
 *   versions: table and change-log names, the next version only against the
 *   current one, the newest version read, and a stored payload's read and
 *   parse, a damaged one included; and the reason a save keeps.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/domain/settingVersions.ts, ./rejection, zod.
 */
import { expect, it } from "vitest";
import { z, ZodError } from "zod";
import {
  Rejection,
  STALE_RECORD_MESSAGE,
  StaleRecordRejection,
} from "./rejection";
import {
  newestVersion,
  nextVersion,
  parsePayload,
  readPayload,
  SETTING_KEYS,
  SETTING_REASON_MAX_LENGTH,
  SettingPayloadError,
  settingReason,
  settingEntity,
  settingTable,
  versionsOf,
  type SettingVersion,
} from "./settingVersions";

const listSchema = z.object({ labels: z.array(z.string()) });
const SENTINEL = "PAYLOAD-SENTINEL";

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
  expect(parsePayload("flightType", undefined, listSchema)).toBeUndefined();
  expect(parsePayload("flightType", null, listSchema)).toBeUndefined();
  expect(
    parsePayload("flightType", row(1, { labels: ["A"] }), listSchema),
  ).toEqual({ labels: ["A"] });
  const notJson = { ...row(2, null), payload: "{" };
  for (const stored of [notJson, row(2, { labels: "A" })]) {
    const parse = () => parsePayload("flightType", stored, listSchema);
    expect(parse).toThrow(SettingPayloadError);
    expect(parse).toThrow(
      expect.objectContaining({ key: "flightType", version: 2 }),
    );
  }
});

it("reads a stored payload without throwing: absent, read, or damaged", () => {
  expect(readPayload("flightType", undefined, listSchema)).toEqual({
    state: "absent",
  });
  expect(readPayload("flightType", null, listSchema)).toEqual({
    state: "absent",
  });
  const trimmed = z.object({ labels: z.array(z.string().trim()) });
  expect(
    readPayload("flightType", row(1, { labels: [" A "] }), trimmed),
  ).toEqual({ state: "read", value: { labels: ["A"] } });
  // JSON.parse's message quotes a short text it could not read.
  const notJson = { ...row(4, null), payload: SENTINEL };
  const damaged = [
    [notJson, SyntaxError],
    [row(4, { labels: SENTINEL }), ZodError],
  ] as const;
  for (const [stored, causeClass] of damaged) {
    const read = readPayload("recordsTimeZone", stored, listSchema);
    if (read.state !== "damaged") throw new Error("Expected a damaged read.");
    expect(read.error).toBeInstanceOf(SettingPayloadError);
    expect(read.error).not.toBeInstanceOf(Rejection);
    expect(read.error).not.toBeInstanceOf(ZodError);
    expect(read.error).toMatchObject({ key: "recordsTimeZone", version: 4 });
    expect(read.error.cause).toBeInstanceOf(causeClass);
    expect(read.error.message).toBe(
      "The stored recordsTimeZone setting, version 4, cannot be read.",
    );
  }
});

it("lets a fault in the schema itself through, rather than calling the row damaged", () => {
  const faulty = z.unknown().refine(() => {
    throw new TypeError("A broken refinement.");
  });
  expect(() => readPayload("branding", row(1, {}), faulty)).toThrow(
    "A broken refinement.",
  );
});

it("keeps a save's reason trimmed, none when blank, and refuses one over 500", () => {
  expect(SETTING_REASON_MAX_LENGTH).toBe(500);
  expect(settingReason("  New hangar  ")).toBe("New hangar");
  expect(settingReason("   ")).toBeUndefined();
  expect(settingReason(undefined)).toBeUndefined();
  expect(settingReason(` ${"x".repeat(500)} `)).toHaveLength(500);
  expect(() => settingReason("x".repeat(501))).toThrow(Rejection);
  expect(() => settingReason("x".repeat(501))).toThrow(
    "Keep the reason to 500 characters.",
  );
});
