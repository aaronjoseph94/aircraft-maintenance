/**
 * Responsibility: Pins the records time zone as installProfile.get serves it
 *   to every role: the zone the server's dates use, its source, confirmation
 *   and damage, and its changes by saver's name and reason, never a user id
 *   or a damaged row's payload.
 * Layer: Test. convex-test suite; never shipped in the build.
 * Dependencies: convex/installProfile.ts, convex/recordsTimeZone.ts,
 *   convex/recordsZone.ts, convex/settingVersions.ts,
 *   src/domain/settingVersions.ts, tests/fixtures (recordsSettings,
 *   sampleRoles).
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import { recordsZoneState } from "./recordsZone";
import { settingTable } from "../src/domain/settingVersions";
import { insertZoneRow } from "../tests/fixtures/recordsSettings";
import {
  seedSampleRoles,
  type SampleRoles,
} from "../tests/fixtures/sampleRoles";

const ROLES = [
  "root",
  "observer",
  "pilot",
  "tech",
  "manager",
  "owner",
  "retiredBoard",
] as const;
const REASON = "Base moved to Texas";

beforeEach(() => vi.stubEnv("RECORDS_TIME_ZONE", ""));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

async function zoneViews(roles: SampleRoles) {
  return Promise.all(
    ROLES.map(async (name) => {
      const profile = await roles[name].query(api.installProfile.get, {});
      return profile!.records.timeZone;
    }),
  );
}

it("serves the zone, its source and its changes to every role", async () => {
  vi.stubEnv("RECORDS_TIME_ZONE", "America/New_York");
  const roles = await seedSampleRoles();
  await roles.t.mutation(internal.recordsTimeZone.adopt, {});
  await roles.root.mutation(api.recordsTimeZone.set, {
    timeZone: "America/Chicago",
    reason: REASON,
    version: 1,
  });
  const views = await zoneViews(roles);
  expect(views[0]).toMatchObject({
    zone: "America/Chicago",
    source: "stored",
    confirmed: true,
    damaged: false,
    moreChanges: false,
  });
  expect(views[0].changes).toEqual([
    expect.objectContaining({
      kind: "changed",
      from: "America/New_York",
      to: "America/Chicago",
      by: "Root",
      reason: REASON,
    }),
    expect.objectContaining({
      kind: "adopted",
      to: "America/New_York",
      by: "the system",
      reason: "Adopted from the deployment's RECORDS_TIME_ZONE setting.",
    }),
  ]);
  for (const view of views) {
    expect(view).toEqual(views[0]);
    expect(JSON.stringify(view)).not.toContain(roles.ids.root);
  }
});

// Every member reads this field (the owner's widening), so it states
// exactly what the zone and each change may show: nothing else, no user id.
it("shows exactly these keys for the zone and each change", async () => {
  vi.stubEnv("RECORDS_TIME_ZONE", "America/New_York");
  const roles = await seedSampleRoles();
  await roles.t.mutation(internal.recordsTimeZone.adopt, {});
  for (const [timeZone, version] of [
    ["America/New_York", 1],
    ["America/Chicago", 2],
  ] as const)
    await roles.root.mutation(api.recordsTimeZone.set, {
      timeZone,
      reason: REASON,
      version,
    });
  for (const view of await zoneViews(roles)) {
    expect(Object.keys(view).sort()).toEqual([
      "changes",
      "confirmed",
      "damaged",
      "moreChanges",
      "source",
      "zone",
    ]);
    expect(view.changes.map((change) => change.kind)).toEqual([
      "changed",
      "confirmed",
      "adopted",
    ]);
    expect(view.changes.map((change) => Object.keys(change).sort())).toEqual([
      ["at", "by", "from", "kind", "reason", "to"],
      ["at", "by", "kind", "reason", "to"],
      ["at", "by", "kind", "reason", "to"],
    ]);
  }
});

it.each([
  ["America/Chicago", "deployment"],
  ["US/Central", "deployment"],
  // Not storable, so never adopted, yet the server's dates use it.
  ["+05:30", "deployment"],
  ["", "default"],
  ["Nowhere/Special", "default"],
])(
  "reports RECORDS_TIME_ZONE %j, unconfirmed, before any version",
  async (variable, source) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubEnv("RECORDS_TIME_ZONE", variable);
    const roles = await seedSampleRoles();
    const state = await roles.t.run((ctx) => recordsZoneState(ctx));
    for (const view of await zoneViews(roles))
      expect(view).toEqual({
        zone: source === "default" ? "America/New_York" : variable,
        source,
        confirmed: false,
        damaged: false,
        changes: [],
        moreChanges: false,
      });
    expect((await zoneViews(roles))[0]).toMatchObject(state);
  },
);

it("reports a damaged newest version as the server reads it, without its payload", async () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubEnv("RECORDS_TIME_ZONE", "Pacific/Auckland");
  const roles = await seedSampleRoles();
  await insertZoneRow(roles.t, "America/Chicago", { savedBy: roles.ids.root });
  await roles.t.run((ctx) =>
    ctx.db.insert(settingTable("recordsTimeZone"), {
      version: 2,
      savedAt: Date.now(),
      savedBy: roles.ids.root,
      payload: '{"timeZone":"PAYLOAD-SENTINEL"',
    }),
  );
  for (const view of await zoneViews(roles)) {
    expect(view).toMatchObject({
      zone: "Pacific/Auckland",
      source: "deployment",
      confirmed: false,
      damaged: true,
    });
    expect(view.changes.map((change) => change.to)).toEqual([
      "America/Chicago",
    ]);
    expect(JSON.stringify(view)).not.toContain("PAYLOAD-SENTINEL");
  }
  expect(JSON.stringify(error.mock.calls)).not.toContain("PAYLOAD-SENTINEL");
});

it("lists the newest 100 changes and says earlier ones exist", async () => {
  const roles = await seedSampleRoles();
  const zones = ["America/Chicago", "America/Denver"];
  for (let i = 0; i < 101; i++)
    await insertZoneRow(roles.t, zones[i % 2], { savedBy: roles.ids.root });
  const [view] = await zoneViews(roles);
  expect(view.changes).toHaveLength(100);
  expect(view.changes[0].to).toBe("America/Chicago");
  expect(view.moreChanges).toBe(true);
});
