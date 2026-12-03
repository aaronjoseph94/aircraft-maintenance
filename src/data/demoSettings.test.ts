/**
 * Responsibility: Pins the demo's setting versions to the server helper's
 *   rules: one version and one audit entry per save, newest first, under
 *   whoever saved; the payload as its schema parses it; the stale-save and
 *   misfit refusals, which change nothing; and the profile built from the
 *   demo's own versions, read to the server's depth, with defaults for a
 *   damaged row.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/data/demoSettings.ts, src/data/demo.ts (seed), zod,
 *   src/domain (flightTypes, installProfile, rejection, settingVersions,
 *   model).
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ZodError } from "zod";
import { demoSnapshot } from "./demo";
import {
  appendDemoSetting,
  demoInstallProfile,
  demoSettingHistory,
} from "./demoSettings";
import {
  applyFlightTypeCommand,
  DEFAULT_FLIGHT_TYPES,
  flightTypeListSchema,
  type FlightTypeChange,
} from "../domain/flightTypes";
import { StaleRecordRejection } from "../domain/rejection";
import {
  SETTING_HISTORY_DEPTH,
  SETTING_KEYS,
  type SettingAppend,
  type SettingVersion,
} from "../domain/settingVersions";
import { installProfileOf } from "../domain/installProfile";
import type { AuditEntry } from "../domain/model";

const NOW = Date.UTC(2026, 11, 2, 15, 30);
const MINUTE = 60_000;
const ADMIN = "demo-admin";
const RETIRE_REASON = "Sold the tow hook";
const NEVER_SAVED = Object.fromEntries(SETTING_KEYS.map((key) => [key, 0]));
// Every field at its default, so a field added later needs no edit here.
const NEVER_SAVED_PROFILE = installProfileOf({}, {});
const ADDED = applyFlightTypeCommand(DEFAULT_FLIGHT_TYPES, {
  action: "add",
  label: "Banner tow",
});
const RETIRED = applyFlightTypeCommand(ADDED.list, {
  action: "retire",
  id: "banner-tow",
  reason: RETIRE_REASON,
});
const MISFIT_LIST = { types: [], defaultId: "private-91" };
const HIDDEN_CARD: SettingVersion = {
  version: 1,
  savedAt: NOW - MINUTE,
  savedBy: ADMIN,
  payload: JSON.stringify({ hidden: true }),
};
const EARLIER_ENTRY: AuditEntry = {
  uuid: "earlier-entry",
  actorId: ADMIN,
  at: NOW - MINUTE,
  action: "gettingStarted.hidden",
  entityUuid: "getting-started",
};

beforeEach(() => vi.useFakeTimers({ now: NOW }));
afterEach(() => vi.useRealTimers());

it("appends a version and its audit entry, newest first", () => {
  const full = demoSnapshot();
  full.settingVersions = { gettingStarted: [HIDDEN_CARD] };
  full.audit = [EARLIER_ENTRY];
  const demoUser = full.user.id;
  expect(
    appendDemoSetting(full, "flightType", saveOf(ADDED, 0, demoUser)),
  ).toBe(1);
  vi.setSystemTime(NOW + MINUTE);
  expect(
    appendDemoSetting(full, "flightType", saveOf(RETIRED, 1, demoUser)),
  ).toBe(2);
  expect(full.settingVersions).toEqual({
    gettingStarted: [HIDDEN_CARD],
    flightType: [
      {
        version: 2,
        savedAt: NOW + MINUTE,
        savedBy: demoUser,
        reason: RETIRE_REASON,
        payload: JSON.stringify(RETIRED.list),
      },
      {
        version: 1,
        savedAt: NOW,
        savedBy: demoUser,
        payload: JSON.stringify(ADDED.list),
      },
    ],
  });
  expect(full.audit).toEqual([
    {
      uuid: expect.any(String),
      actorId: demoUser,
      at: NOW + MINUTE,
      action: "flightType.retired",
      entityUuid: "flight-type",
      reason: RETIRE_REASON,
      before: JSON.stringify(RETIRED.before),
      after: JSON.stringify(RETIRED.after),
    },
    {
      uuid: expect.any(String),
      actorId: demoUser,
      at: NOW,
      action: "flightType.added",
      entityUuid: "flight-type",
      after: JSON.stringify(ADDED.after),
    },
    EARLIER_ENTRY,
  ]);
  expect(full.audit.map((entry) => entry.programUuid)).toEqual(
    full.audit.map(() => undefined),
  );
  expect(new Set(full.audit.map((entry) => entry.uuid)).size).toBe(3);
});

it("files a save under whoever made it, the system included", () => {
  const full = demoSnapshot();
  appendDemoSetting(full, "flightType", saveOf(ADDED, 0, "system"));
  expect(full.settingVersions?.flightType?.[0].savedBy).toBe("system");
  expect(full.audit[0].actorId).toBe("system");
});

it("refuses a stale version and changes nothing", () => {
  const full = demoSnapshot();
  appendDemoSetting(full, "flightType", saveOf(ADDED, 0));
  const before = structuredClone(full);
  for (const expectedVersion of [0, 2]) {
    const save = () =>
      appendDemoSetting(full, "flightType", saveOf(RETIRED, expectedVersion));
    expect(save).toThrow(StaleRecordRejection);
    expect(save).toThrow(
      expect.objectContaining({ recordKind: "flightType", currentVersion: 1 }),
    );
  }
  expect(full).toStrictEqual(before);
});

it("refuses a stale save as stale even when its payload does not fit, as the server does", () => {
  const full = demoSnapshot();
  const staleMisfit = { ...saveOf(ADDED, 1), payload: MISFIT_LIST };
  expect(() => appendDemoSetting(full, "flightType", staleMisfit)).toThrow(
    StaleRecordRejection,
  );
});

it("refuses a payload that does not fit its schema and changes nothing", () => {
  const full = demoSnapshot();
  const before = structuredClone(full);
  const misfit = { ...saveOf(ADDED, 0), payload: MISFIT_LIST };
  expect(() => appendDemoSetting(full, "flightType", misfit)).toThrow(ZodError);
  expect(full).toStrictEqual(before);
});

it("stores the payload as its schema parses it", () => {
  const full = demoSnapshot();
  const payload = { ...ADDED.list, fromAnOlderForm: true };
  appendDemoSetting(full, "flightType", { ...saveOf(ADDED, 0), payload });
  expect(full.settingVersions?.flightType?.[0].payload).toBe(
    JSON.stringify(ADDED.list),
  );
});

it("writes neither the version nor the audit entry when the entry cannot be built", () => {
  const full = demoSnapshot();
  const before = structuredClone(full);
  const unserializable = { ...saveOf(ADDED, 0), after: 1n };
  expect(() => appendDemoSetting(full, "flightType", unserializable)).toThrow(
    TypeError,
  );
  expect(full).toStrictEqual(before);
});

it("builds the demo's profile from its own versions", () => {
  const full = demoSnapshot();
  const seeded = demoInstallProfile(full);
  expect(seeded).toEqual({
    ...NEVER_SAVED_PROFILE,
    flightTypes: DEFAULT_FLIGHT_TYPES,
    records: seeded.records,
    versions: { ...NEVER_SAVED, recordsTimeZone: 2 },
  });
  appendDemoSetting(full, "flightType", saveOf(ADDED, 0));
  appendDemoSetting(full, "flightType", saveOf(RETIRED, 1));
  expect(demoInstallProfile(full)).toEqual({
    ...seeded,
    flightTypes: RETIRED.list,
    versions: { ...seeded.versions, flightType: 2 },
  });
});

// The seed's two versions, the administrator's confirmation over the
// system's adoption, named from the demo's members.
it("seeds the records time zone as adopted, then confirmed by name", () => {
  const { timeZone } = demoInstallProfile(demoSnapshot()).records;
  expect(timeZone).toMatchObject({
    zone: "America/New_York",
    source: "stored",
    confirmed: true,
    damaged: false,
    moreChanges: false,
  });
  expect(timeZone.changes).toMatchObject([
    {
      kind: "confirmed",
      to: "America/New_York",
      by: "Alex Morgan",
      reason: "Our base keeps New York time.",
    },
    { kind: "adopted", to: "America/New_York", by: "the system" },
  ]);
});

it("reads a damaged stored list as the defaults, for every view to open", () => {
  const full = demoSnapshot();
  const damaged = { ...HIDDEN_CARD, payload: "{" };
  full.settingVersions = { flightType: [damaged] };
  expect(demoInstallProfile(full)).toEqual({
    ...NEVER_SAVED_PROFILE,
    flightTypes: DEFAULT_FLIGHT_TYPES,
    versions: { ...NEVER_SAVED, flightType: 1 },
  });
});

it("gives each profile its own copy of the default flight types", () => {
  const { flightTypes } = demoInstallProfile(demoSnapshot());
  expect(flightTypes).not.toBe(DEFAULT_FLIGHT_TYPES);
  expect(flightTypes.types).not.toBe(DEFAULT_FLIGHT_TYPES.types);
});

it("reads each setting's history to the depth the server's profile reads", () => {
  const full = demoSnapshot();
  const rows = [3, 2, 1].map((version) => ({ ...HIDDEN_CARD, version }));
  full.settingVersions = { flightType: [], gettingStarted: rows };
  expect(demoSettingHistory(full)).toEqual({
    gettingStarted: rows.slice(0, SETTING_HISTORY_DEPTH.gettingStarted),
  });
  expect(SETTING_HISTORY_DEPTH.gettingStarted).toBeLessThan(rows.length);
  // The records time zone's change list reads 101 versions of 102.
  const zoneRows = Array.from({ length: 102 }, (_, i) => ({
    ...HIDDEN_CARD,
    version: 102 - i,
  }));
  full.settingVersions = { recordsTimeZone: zoneRows };
  expect(demoSettingHistory(full)).toEqual({
    recordsTimeZone: zoneRows.slice(0, 101),
  });
});

// An applied flight-type command as the save a backend makes of it.
function saveOf(
  change: FlightTypeChange,
  expectedVersion: number,
  savedBy = ADMIN,
): SettingAppend<"flightType"> {
  const { list, ...auditFields } = change;
  return {
    expectedVersion,
    savedBy,
    schema: flightTypeListSchema,
    payload: list,
    ...auditFields,
  };
}
