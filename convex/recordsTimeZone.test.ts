/**
 * Responsibility: Pins how the records time zone is changed and adopted:
 *   system administrators only, one version and one change-log row per save,
 *   stale and field refusals that write nothing, a damaged version replaced
 *   without echoing it, the urgent check scheduled, and the system's one-time
 *   adoption of a name the setting accepts.
 * Layer: Test. convex-test suite; never shipped in the build.
 * Dependencies: convex/values, convex/_generated, convex/recordsZone.ts,
 *   src/domain (rejection, settingVersions), tests/fixtures/sampleRoles.ts.
 */
import { ConvexError } from "convex/values";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import { logZoneNotAdopted, tryAdoptRecordsZone } from "./recordsTimeZone";
import { recordsZoneState } from "./recordsZone";
import { STALE_RECORD_MESSAGE } from "../src/domain/rejection";
import { settingTable } from "../src/domain/settingVersions";
import {
  seedSampleRoles,
  type SampleRoles,
} from "../tests/fixtures/sampleRoles";

const ADMIN_ONLY = "Administrator permission required.";
const NO_SESSION = "An active account and session are required.";
const NOT_ADMINS = [
  "observer",
  "pilot",
  "tech",
  "manager",
  "owner",
  "retiredBoard",
] as const;
const CHICAGO = "America/Chicago";
const NEW_YORK = "America/New_York";
const REASON = "Base moved to Texas";
const FROM_DEPLOYMENT =
  "Adopted from the deployment's RECORDS_TIME_ZONE setting.";
const NOT_SET = "Adopted the default; RECORDS_TIME_ZONE was not set.";
const NOT_A_ZONE =
  "Adopted the default; RECORDS_TIME_ZONE was not a time zone.";

type Caller = SampleRoles["root"];

// Cases without a stub of their own expect the variable unset, whatever the
// shell exports.
beforeEach(() => vi.stubEnv("RECORDS_TIME_ZONE", ""));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

function set(
  caller: Caller,
  timeZone: string,
  version: number,
  reason = REASON,
) {
  return caller.mutation(api.recordsTimeZone.set, {
    timeZone,
    reason,
    version,
  });
}

// The user sees a refusal only as a ConvexError: production shows any other
// error as "Server Error", while convex-test passes it through.
async function expectRefusal(call: Promise<unknown>, message: string) {
  const error = await call.then(
    () => undefined,
    (thrown: unknown) => thrown,
  );
  expect(error).toBeInstanceOf(ConvexError);
  expect(error).toMatchObject({ data: message });
}

// The stored versions, oldest first, and the setting's change-log rows with
// their before and after parsed.
function stored({ t }: SampleRoles) {
  return t.run(async (ctx) => ({
    versions: (
      await ctx.db.query(settingTable("recordsTimeZone")).collect()
    ).map(({ version, savedBy, reason, payload }) => ({
      version,
      savedBy,
      reason,
      payload: JSON.parse(payload) as unknown,
    })),
    audit: (await ctx.db.query("audit").collect())
      .filter((row) => row.entityUuid === "records-time-zone")
      .map(({ actorId, action, programUuid, reason, before, after }) => ({
        actorId,
        action,
        programUuid,
        reason,
        before:
          before === undefined ? undefined : (JSON.parse(before) as unknown),
        after: after === undefined ? undefined : (JSON.parse(after) as unknown),
      })),
  }));
}

// Version numbers only, for a table holding a row that cannot be parsed.
async function versionNumbers({ t }: SampleRoles) {
  const rows = await t.run((ctx) =>
    ctx.db.query(settingTable("recordsTimeZone")).collect(),
  );
  return rows.map((row) => row.version);
}

function rootId({ t }: SampleRoles) {
  return t.run(async (ctx) => {
    const users = await ctx.db.query("users").collect();
    const root = users.find((user) => user.isAdmin);
    if (!root) throw new Error("The seed has no system administrator.");
    return root._id;
  });
}

describe("set", () => {
  it("refuses observers, pilots, technicians, program administrators, owners and retired board group members", async () => {
    const roles = await seedSampleRoles();
    for (const name of NOT_ADMINS)
      await expectRefusal(set(roles[name], CHICAGO, 0), ADMIN_ONLY);
    await expect(set(roles.t, CHICAGO, 0)).rejects.toThrow(NO_SESSION);
    expect(await stored(roles)).toEqual({ versions: [], audit: [] });
  });

  it("appends a version and its change-log row together", async () => {
    vi.stubEnv("RECORDS_TIME_ZONE", NEW_YORK);
    const roles = await seedSampleRoles();
    const id = await rootId(roles);
    expect(await set(roles.root, CHICAGO, 0, `  ${REASON} `)).toBeNull();
    expect(await stored(roles)).toEqual({
      versions: [
        {
          version: 1,
          savedBy: id,
          reason: REASON,
          payload: {
            timeZone: CHICAGO,
            confirmed: true,
            previousTimeZone: NEW_YORK,
          },
        },
      ],
      audit: [
        {
          actorId: id,
          action: "recordsTimeZone.changed",
          programUuid: undefined,
          reason: REASON,
          before: { timeZone: NEW_YORK, source: "deployment" },
          after: { timeZone: CHICAGO },
        },
      ],
    });
  });

  it("confirms the zone in force, then refuses to confirm it again", async () => {
    const roles = await seedSampleRoles();
    await set(roles.root, NEW_YORK, 0);
    const { versions, audit } = await stored(roles);
    expect(versions[0].payload).toEqual({
      timeZone: NEW_YORK,
      confirmed: true,
      previousTimeZone: NEW_YORK,
    });
    expect(audit[0]).toMatchObject({
      action: "recordsTimeZone.confirmed",
      before: { timeZone: NEW_YORK, source: "default" },
    });
    await expectRefusal(
      set(roles.root, NEW_YORK, 1),
      "The records time zone is already America/New_York.",
    );
    await set(roles.root, CHICAGO, 1);
    expect((await stored(roles)).audit[1]).toMatchObject({
      action: "recordsTimeZone.changed",
      before: { timeZone: NEW_YORK, source: "stored" },
    });
  });

  it("refuses a stale version and writes nothing", async () => {
    const roles = await seedSampleRoles();
    await set(roles.root, CHICAGO, 0);
    const before = await stored(roles);
    await expectRefusal(
      set(roles.root, "Pacific/Auckland", 0),
      STALE_RECORD_MESSAGE,
    );
    await expectRefusal(
      set(roles.root, "Pacific/Auckland", 2),
      STALE_RECORD_MESSAGE,
    );
    expect(await stored(roles)).toEqual(before);
  });

  it("refuses a name off the list and a blank reason, writing nothing", async () => {
    const roles = await seedSampleRoles();
    for (const name of ["US/Central", "america/chicago", "+05:30", "EST"])
      await expectRefusal(
        set(roles.root, name, 0),
        "Choose a time zone from the list.",
      );
    await expectRefusal(
      set(roles.root, CHICAGO, 0, "   "),
      "Enter the reason for the change.",
    );
    expect(await stored(roles)).toEqual({ versions: [], audit: [] });
  });

  it("replaces a damaged version without echoing it", async () => {
    const roles = await seedSampleRoles();
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const damaged = '{"timeZone":"Pat Doe, 555-0100"';
    await roles.t.run((ctx) =>
      ctx.db.insert(settingTable("recordsTimeZone"), {
        version: 1,
        savedAt: 1,
        savedBy: "system",
        payload: damaged,
      }),
    );
    await set(roles.root, NEW_YORK, 1);
    const { audit } = await roles.t.run(async (ctx) => ({
      audit: (await ctx.db.query("audit").collect()).filter(
        (row) => row.entityUuid === "records-time-zone",
      ),
    }));
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ action: "recordsTimeZone.confirmed" });
    expect(audit[0].before).toBeUndefined();
    expect(JSON.stringify(audit)).not.toContain("Pat Doe");
    expect(JSON.stringify(error.mock.calls)).not.toContain("Pat Doe");
    expect(await versionNumbers(roles)).toEqual([1, 2]);
  });

  it("schedules the urgent check at once", async () => {
    const roles = await seedSampleRoles();
    await set(roles.root, CHICAGO, 0);
    const scheduled = await roles.t.run((ctx) =>
      ctx.db.system.query("_scheduled_functions").collect(),
    );
    expect(scheduled.map((job) => job.name)).toContain("urgentAlerts:daily");
  });
});

describe("adopt", () => {
  function adopt({ t }: SampleRoles) {
    return t.mutation(internal.recordsTimeZone.adopt, {});
  }

  it("adopts RECORDS_TIME_ZONE once, as the system, unconfirmed", async () => {
    vi.stubEnv("RECORDS_TIME_ZONE", CHICAGO);
    const roles = await seedSampleRoles();
    expect(await adopt(roles)).toBe(true);
    expect(await adopt(roles)).toBe(false);
    expect(await stored(roles)).toEqual({
      versions: [
        {
          version: 1,
          savedBy: "system",
          reason: FROM_DEPLOYMENT,
          payload: { timeZone: CHICAGO, confirmed: false },
        },
      ],
      audit: [
        {
          actorId: "system",
          action: "recordsTimeZone.adopted",
          programUuid: undefined,
          reason: FROM_DEPLOYMENT,
          before: { timeZone: CHICAGO, source: "deployment" },
          after: { timeZone: CHICAGO },
        },
      ],
    });
  });

  it.each([
    ["US/Central", CHICAGO],
    ["america/chicago", CHICAGO],
    ["Asia/Kolkata", "Asia/Kolkata"],
    ["Asia/Calcutta", "Asia/Kolkata"],
    ["Europe/Kiev", "Europe/Kyiv"],
    ["Etc/UTC", "UTC"],
    ["Etc/GMT", "UTC"],
    ["GMT", "UTC"],
  ])(
    "stores %s as %s, the same zone under its current IANA name",
    async (configured, adopted) => {
      vi.stubEnv("RECORDS_TIME_ZONE", configured);
      const roles = await seedSampleRoles();
      await adopt(roles);
      const { versions, audit } = await stored(roles);
      expect(versions[0]).toMatchObject({
        reason: FROM_DEPLOYMENT,
        payload: { timeZone: adopted },
      });
      expect(audit[0]).toMatchObject({
        before: { timeZone: configured, source: "deployment" },
        after: { timeZone: adopted },
      });
    },
  );

  it.each([
    ["", NOT_SET, "default"],
    ["Nowhere/Special", NOT_A_ZONE, "default"],
  ])(
    "adopts the default, the zone reads already use, for the variable %j",
    async (configured, reason, source) => {
      vi.stubEnv("RECORDS_TIME_ZONE", configured);
      vi.spyOn(console, "error").mockImplementation(() => {});
      const roles = await seedSampleRoles();
      await adopt(roles);
      const { versions, audit } = await stored(roles);
      expect(versions[0]).toMatchObject({
        reason,
        payload: { timeZone: NEW_YORK, confirmed: false },
      });
      expect(audit[0]).toMatchObject({
        before: { source },
        after: { timeZone: NEW_YORK },
      });
    },
  );

  it.each(["+05:30", "EST", "Etc/GMT+5"])(
    "adopts nothing for %s, a zone Intl knows but the setting cannot store",
    async (configured) => {
      vi.stubEnv("RECORDS_TIME_ZONE", configured);
      const error = vi.spyOn(console, "error").mockImplementation(() => {});
      const roles = await seedSampleRoles();
      expect(await adopt(roles)).toBe(false);
      expect(await stored(roles)).toEqual({ versions: [], audit: [] });
      expect(await roles.t.run((ctx) => recordsZoneState(ctx))).toEqual({
        zone: configured,
        source: "deployment",
        confirmed: false,
        damaged: false,
      });
      expect(error).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(error.mock.calls)).not.toContain(configured);
    },
  );

  it("tells the caller what an attempt did and leaves the log line to it", async () => {
    vi.stubEnv("RECORDS_TIME_ZONE", "+05:30");
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const roles = await seedSampleRoles();
    const attempt = () => roles.t.run((ctx) => tryAdoptRecordsZone(ctx));
    expect(await attempt()).toBe("unadoptable");
    expect(error).not.toHaveBeenCalled();
    logZoneNotAdopted();
    expect(error).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(error.mock.calls)).not.toContain("+05:30");

    vi.stubEnv("RECORDS_TIME_ZONE", CHICAGO);
    expect(await attempt()).toBe("adopted");
    expect(await attempt()).toBe("stored");
    expect((await stored(roles)).versions).toHaveLength(1);
  });

  it("never adopts over an administrator's version or a damaged one", async () => {
    vi.stubEnv("RECORDS_TIME_ZONE", "Pacific/Auckland");
    const roles = await seedSampleRoles();
    await set(roles.root, CHICAGO, 0);
    expect(await adopt(roles)).toBe(false);
    expect((await stored(roles)).versions).toHaveLength(1);

    const fresh = await seedSampleRoles();
    await fresh.t.run((ctx) =>
      ctx.db.insert(settingTable("recordsTimeZone"), {
        version: 1,
        savedAt: 1,
        savedBy: "system",
        payload: "not json",
      }),
    );
    expect(await adopt(fresh)).toBe(false);
    expect(await versionNumbers(fresh)).toEqual([1]);
  });
});
