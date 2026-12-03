/**
 * Responsibility: Pins how system administrators change the install's flight
 *   types: who may, one version and one change-log row per real change,
 *   none for a command that changes nothing, stale and list-rule refusals
 *   that write nothing.
 * Layer: Test. convex-test suite; never shipped in the build.
 * Dependencies: convex/values, convex/flightTypes.ts, convex/settingVersions.ts,
 *   convex/_generated, src/domain (flightTypes, rejection, settingVersions),
 *   tests/fixtures/sampleRoles.ts.
 */
import { ConvexError } from "convex/values";
import { expect, it } from "vitest";
import { api } from "./_generated/api";
import { latestVersion } from "./settingVersions";
import {
  DEFAULT_FLIGHT_TYPES,
  flightTypeListFrom,
  type FlightTypeCommand,
} from "../src/domain/flightTypes";
import { STALE_RECORD_MESSAGE } from "../src/domain/rejection";
import { settingTable } from "../src/domain/settingVersions";
import {
  seedSampleRoles,
  type SampleRoles,
} from "../tests/fixtures/sampleRoles";

const ENTITY = "flight-type";
const BANNER_TOW = { id: "banner-tow", label: "Banner tow", retired: false };
const REASON = "Banner towing ended with the 2026 season";

type Caller = SampleRoles["root"];

function send(caller: Caller, command: FlightTypeCommand, version: number) {
  return caller.mutation(api.flightTypes.change, {
    command: JSON.stringify(command),
    version,
  });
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
    await expect(send(caller, add, 0)).rejects.toThrow(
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
  expect(JSON.parse(audit[4].after!)).toEqual(BANNER_TOW);
});

it("refuses a stale version with the stale-save message", async () => {
  const roles = await seedSampleRoles();
  await send(roles.root, { action: "add", label: "Banner tow" }, 0);
  const before = await stored(roles);
  await expect(
    send(roles.root, { action: "add", label: "Glider tow" }, 0),
  ).rejects.toThrow(STALE_RECORD_MESSAGE);
  // A form opened before the change is stale even when its command would
  // change nothing now.
  await expect(
    send(roles.root, { action: "restore", id: "private-91" }, 0),
  ).rejects.toThrow(STALE_RECORD_MESSAGE);
  expect(await stored(roles)).toEqual(before);
});

it("shows a list rule's refusal and writes nothing", async () => {
  const roles = await seedSampleRoles();
  await expect(
    send(roles.root, { action: "retire", id: "private-91" }, 0),
  ).rejects.toThrow("Make another type the default before retiring this one.");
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
