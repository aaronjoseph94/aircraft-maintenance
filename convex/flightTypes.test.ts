/**
 * Responsibility: Pins how system administrators change the install's flight
 *   types: who may, one version and one change-log row per real change,
 *   none for a command that changes nothing, stale and list-rule refusals
 *   that write nothing; and the internal repair that saves a whole corrected
 *   list over one that cannot be read, and only then.
 * Layer: Test. convex-test suite; never shipped in the build.
 * Dependencies: convex/values, convex/flightTypes.ts, convex/settingVersions.ts,
 *   convex/_generated, src/domain (flightTypes, rejection, settingVersions),
 *   tests/fixtures/sampleRoles.ts.
 */
import { ConvexError } from "convex/values";
import { expect, it } from "vitest";
import { api, internal } from "./_generated/api";
import * as flightTypesModule from "./flightTypes";
import { latestVersion } from "./settingVersions";
import {
  DEFAULT_FLIGHT_TYPES,
  flightTypeListFrom,
  type FlightTypeCommand,
  type FlightTypeList,
} from "../src/domain/flightTypes";
import { STALE_RECORD_MESSAGE } from "../src/domain/rejection";
import {
  SettingPayloadError,
  settingTable,
} from "../src/domain/settingVersions";
import {
  seedSampleRoles,
  type SampleRoles,
} from "../tests/fixtures/sampleRoles";

const ENTITY = "flight-type";
const BANNER_TOW = { id: "banner-tow", label: "Banner tow", retired: false };
const REASON = "Banner towing ended with the 2026 season";
const REPAIR_REASON = "Restored from the change log";
const REPAIR_NOT_NEEDED =
  "The stored flight-type list can be read. Change it under Flight types, which retires a type and never deletes one.";
const CORRECTED: FlightTypeList = {
  types: [...DEFAULT_FLIGHT_TYPES.types, BANNER_TOW],
  defaultId: "private-91",
};

type Caller = SampleRoles["root"];

function send(caller: Caller, command: FlightTypeCommand, version: number) {
  return caller.mutation(api.flightTypes.change, {
    command: JSON.stringify(command),
    version,
  });
}

function repair(
  { t }: SampleRoles,
  list: unknown,
  version: number,
  reason = REPAIR_REASON,
) {
  return t.mutation(internal.flightTypes.repair, {
    list: JSON.stringify(list),
    version,
    reason,
  });
}

// Stores a row no save could write: appendVersion parses every payload.
function damageList({ t, ids }: SampleRoles) {
  return t.run(async (ctx) => {
    const current = await latestVersion(ctx, "flightType");
    await ctx.db.insert(settingTable("flightType"), {
      version: (current?.version ?? 0) + 1,
      savedAt: Date.now(),
      savedBy: ids.root,
      payload: "not json",
    });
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

// The stored versions and the list's change-log rows, newest first.
function stored({ t }: SampleRoles) {
  return t.run(async (ctx) => ({
    versions: await ctx.db.query(settingTable("flightType")).collect(),
    audit: (await ctx.db.query("audit").order("desc").collect()).filter(
      (row) => row.entityUuid === ENTITY,
    ),
    latest: await latestVersion(ctx, "flightType"),
  }));
}

it("lets only system administrators change the list", async () => {
  const roles = await seedSampleRoles();
  const add: FlightTypeCommand = { action: "add", label: "Banner tow" };
  for (const caller of [roles.manager, roles.pilot, roles.owner])
    await expectRefusal(
      send(caller, add, 0),
      "Administrator permission required.",
    );
  await expect(send(roles.t, add, 0)).rejects.toThrow(
    "An active account and session are required.",
  );
  expect(await stored(roles)).toEqual({
    versions: [],
    audit: [],
    latest: null,
  });
});

it("adds, retires with a reason, restores, moves and makes default, one version and one audit row each", async () => {
  const roles = await seedSampleRoles();
  const commands: FlightTypeCommand[] = [
    { action: "add", label: "Banner tow" },
    { action: "retire", id: "banner-tow", reason: REASON },
    { action: "restore", id: "banner-tow" },
    { action: "move", id: "banner-tow", to: 0 },
    { action: "makeDefault", id: "banner-tow" },
  ];
  for (const [version, command] of commands.entries())
    await send(roles.root, command, version);
  const { versions, audit, latest } = await stored(roles);
  expect(versions.map((row) => row.version)).toEqual([1, 2, 3, 4, 5]);
  expect(versions.every((row) => row.savedBy === roles.ids.root)).toBe(true);
  expect(flightTypeListFrom(latest)).toEqual({
    types: [BANNER_TOW, ...DEFAULT_FLIGHT_TYPES.types],
    defaultId: "banner-tow",
  });
  expect(audit.map((row) => row.action)).toEqual([
    "flightType.default_changed",
    "flightType.moved",
    "flightType.restored",
    "flightType.retired",
    "flightType.added",
  ]);
  for (const row of audit) {
    expect(row.actorId).toBe(roles.ids.root);
    expect(row.programUuid).toBeUndefined();
  }
  expect(audit.map((row) => row.reason)).toEqual([
    undefined,
    undefined,
    undefined,
    REASON,
    undefined,
  ]);
  expect(versions[1].reason).toBe(REASON);
  const retiredTow = { ...BANNER_TOW, retired: true };
  const parsed = (text?: string) => (text ? JSON.parse(text) : undefined);
  expect(audit.map((row) => [parsed(row.before), parsed(row.after)])).toEqual([
    [DEFAULT_FLIGHT_TYPES.types[0], BANNER_TOW],
    [
      { ...BANNER_TOW, position: 4 },
      { ...BANNER_TOW, position: 0 },
    ],
    [retiredTow, BANNER_TOW],
    [BANNER_TOW, retiredTow],
    [undefined, BANNER_TOW],
  ]);
});

it("refuses a stale version with the stale-save message", async () => {
  const roles = await seedSampleRoles();
  await send(roles.root, { action: "add", label: "Banner tow" }, 0);
  const before = await stored(roles);
  await expectRefusal(
    send(roles.root, { action: "add", label: "Glider tow" }, 0),
    STALE_RECORD_MESSAGE,
  );
  // A form opened before the change is stale even when its command would
  // change nothing now.
  await expectRefusal(
    send(roles.root, { action: "restore", id: "private-91" }, 0),
    STALE_RECORD_MESSAGE,
  );
  expect(await stored(roles)).toEqual(before);
});

it("shows a list rule's refusal and writes nothing", async () => {
  const roles = await seedSampleRoles();
  await expectRefusal(
    send(roles.root, { action: "retire", id: "private-91" }, 0),
    "Make another type the default before retiring this one.",
  );
  const unknownAction = JSON.stringify({ action: "delete", id: "private-91" });
  await expect(
    roles.root.mutation(api.flightTypes.change, {
      command: unknownAction,
      version: 0,
    }),
  ).rejects.toBeInstanceOf(ConvexError);
  expect(await stored(roles)).toEqual({
    versions: [],
    audit: [],
    latest: null,
  });
});

it("appends no version and no audit row for a command that changes nothing", async () => {
  const roles = await seedSampleRoles();
  await send(roles.root, { action: "retire", id: "maintenance-ferry" }, 0);
  const before = await stored(roles);
  const quiet: FlightTypeCommand[] = [
    { action: "retire", id: "maintenance-ferry" },
    { action: "restore", id: "private-91" },
    { action: "makeDefault", id: "private-91" },
    { action: "move", id: "commercial-135", to: 2 },
  ];
  for (const command of quiet) await send(roles.root, command, 1);
  expect(await stored(roles)).toEqual(before);
});

it("repairs a damaged list with a whole corrected list, as the system, with a reason", async () => {
  const roles = await seedSampleRoles();
  await damageList(roles);
  await expect(
    send(roles.root, { action: "add", label: "Glider tow" }, 1),
  ).rejects.toThrow(SettingPayloadError);
  await repair(roles, CORRECTED, 1, `  ${REPAIR_REASON} `);
  const { versions, audit, latest } = await stored(roles);
  expect(latest).toMatchObject({
    version: 2,
    savedBy: "system",
    reason: REPAIR_REASON,
  });
  expect(flightTypeListFrom(latest)).toEqual(CORRECTED);
  expect(versions).toHaveLength(2);
  expect(audit).toHaveLength(1);
  expect(audit[0]).toMatchObject({
    action: "flightType.repaired",
    actorId: "system",
    reason: REPAIR_REASON,
  });
  expect(audit[0].programUuid).toBeUndefined();
  expect(audit[0].before).toBeUndefined();
  expect(JSON.parse(audit[0].after!)).toEqual(CORRECTED);
  await send(roles.root, { action: "add", label: "Glider tow" }, 2);
  expect((await stored(roles)).latest?.version).toBe(3);
});

it("refuses a repair while the stored list can be read, writing nothing", async () => {
  const roles = await seedSampleRoles();
  await expectRefusal(repair(roles, CORRECTED, 0), REPAIR_NOT_NEEDED);
  await send(roles.root, { action: "retire", id: "maintenance-ferry" }, 0);
  const before = await stored(roles);
  // A readable list is changed through change, which retires and never
  // deletes: a repair there could drop a type queued flights still name.
  await expectRefusal(repair(roles, CORRECTED, 1), REPAIR_NOT_NEEDED);
  expect(await stored(roles)).toEqual(before);
});

it("refuses a repair without a reason, against a stale version, or with a list that breaks the list rules, writing nothing", async () => {
  const roles = await seedSampleRoles();
  await damageList(roles);
  const before = await stored(roles);
  for (const reason of ["", "   "])
    await expectRefusal(
      repair(roles, CORRECTED, 1, reason),
      "Give the reason for the repair.",
    );
  await expectRefusal(repair(roles, CORRECTED, 0), STALE_RECORD_MESSAGE);
  const noneInUse = {
    ...CORRECTED,
    types: CORRECTED.types.map((type) => ({ ...type, retired: true })),
  };
  await expectRefusal(
    repair(roles, noneInUse, 1),
    "The default flight type must be listed and in use.",
  );
  expect(await stored(roles)).toEqual(before);
});

it("is not callable from the app", () => {
  const { change, repair: repairFn } = flightTypesModule;
  expect(Object.keys(flightTypesModule).sort()).toEqual(["change", "repair"]);
  expect([change.isPublic, repairFn.isInternal]).toEqual([true, true]);
});
