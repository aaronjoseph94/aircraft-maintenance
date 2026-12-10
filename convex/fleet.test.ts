/**
 * Responsibility: Pins the fleet mutation's stored rows: an aircraft save
 *   that moves installed component baselines, including totals lowered below
 *   recorded compliance, who may save, a replayed request, and the refusals
 *   for an aircraft uuid or registration held elsewhere, a field the schema
 *   refuses, or a save that would leave an inspection without its reading.
 * Layer: Test. convex-test suite; never shipped in the build.
 * Dependencies: convex/fleet, convex/collections, src/data/demo,
 *   src/domain/fleet, tests/fixtures/workOrders.
 */
import { convexTest, type TestConvex } from "convex-test";
import { it, expect } from "vitest";
import {
  totalSeconds,
  type Aircraft,
  type Permission,
} from "../src/domain/model";
import schema from "./schema";
import { api } from "./_generated/api";
import { demoSnapshot } from "../src/data/demo";
import { aircraftInputSchema } from "../src/domain/fleet";
import { decode } from "./collections";
import { workOrderComponent } from "../tests/fixtures/workOrders";

const modules = import.meta.glob([
  "./**/*.ts",
  "./_generated/*.js",
  "!./**/*.test.ts",
  "!./**/*.d.ts",
]);
const PROGRAM = "demo-program";
type Convex = TestConvex<typeof schema>;
const ADJUSTMENT_SECONDS = 360000;
const HOUR_SECONDS = 3600;
// More than the fixture engine's installation reading, so the correction
// stops it at zero and the rest goes to its own recorded usage.
const LOWERED_SECONDS = 2340 * HOUR_SECONDS;
const REASON = "Verified aircraft records";

// The demo program and an administrator, with an engine installed on the
// first aircraft and a foreign aircraft holding another registration.
async function fixture() {
  const t = convexTest(schema, modules);
  const s = demoSnapshot();
  const engine = { ...workOrderComponent(), programUuid: PROGRAM };
  const subject = await t.run(async (ctx) => {
    await ctx.db.insert("programs", s.programs![0]);
    for (const a of s.aircraft) await ctx.db.insert("aircraft", a);
    await ctx.db.insert("aircraft", {
      ...s.aircraft[1],
      uuid: "foreign-plane",
      registration: "N999OT",
      programUuid: "other",
    });
    await ctx.db.insert("management", {
      programUuid: PROGRAM,
      uuid: engine.uuid,
      kind: engine.kind,
      aircraftUuid: engine.aircraftUuid,
      payload: JSON.stringify(engine),
    });
    const id = await ctx.db.insert("users", {
      name: "Administrator",
      active: true,
      isAdmin: true,
      groupIds: [],
    });
    const session = await ctx.db.insert("authSessions", {
      userId: id,
      expirationTime: Date.now() + 86400000,
    });
    return `${id}|${session}`;
  });
  const admin = t.withIdentity({ subject });
  const adminId = subject.split("|")[0];
  const command = (aircraft: unknown, requestUuid = crypto.randomUUID()) =>
    JSON.stringify({
      requestUuid,
      reason: REASON,
      action: "aircraft.save",
      aircraft,
    });
  const save = (aircraft: unknown) =>
    admin.mutation(api.fleet.save, {
      programUuid: PROGRAM,
      payload: command(aircraft),
    });
  return { t, aircraft: s.aircraft[0], engine, save, command, admin, adminId };
}

// A member of the demo program holding the given permissions over the first
// aircraft only; returns a caller who has signed in as them, and their id.
async function memberCaller(
  t: Convex,
  aircraftUuid: string,
  permissions: Permission[],
) {
  const subject = await t.run(async (ctx) => {
    const groupId = await ctx.db.insert("groups", {
      programUuid: PROGRAM,
      name: "Mechanics",
      aircraftIds: [aircraftUuid],
      permissions,
    });
    const id = await ctx.db.insert("users", {
      name: "Mechanic",
      active: true,
      isAdmin: false,
      groupIds: [groupId],
      activeProgramUuid: PROGRAM,
    });
    const session = await ctx.db.insert("authSessions", {
      userId: id,
      expirationTime: Date.now() + 86400000,
    });
    return `${id}|${session}`;
  });
  return { caller: t.withIdentity({ subject }), userId: subject.split("|")[0] };
}

const stored = (t: Convex, uuid: string) =>
  t.run(async (ctx) => {
    const row = await ctx.db
      .query("management")
      .withIndex("uuid", (q) => q.eq("uuid", uuid))
      .unique();
    return JSON.parse(row!.payload);
  });

const auditRows = (t: Convex) =>
  t.run((ctx) => ctx.db.query("audit").collect());

// An inspection last complied with at the aircraft's totals, so lowering the
// totals puts them below it.
const recordInspection = (t: Convex, a: Aircraft) =>
  t.run((ctx) =>
    ctx.db.insert("inspections", {
      uuid: "phase",
      programUuid: PROGRAM,
      aircraftUuid: a.uuid,
      reference: "Phase 2",
      description: "Phase inspection",
      lastSeconds: totalSeconds(a),
      lastCycles: a.cycles,
    }),
  );

const inspectionRow = (t: Convex) =>
  t.run(async (ctx) => {
    const { _id, _creationTime, ...row } = (await ctx.db
      .query("inspections")
      .first())!;
    return row;
  });

const lowered = (a: Aircraft) => ({
  ...aircraftInputSchema.parse(a),
  adjustmentSeconds: a.adjustmentSeconds - LOWERED_SECONDS,
});

it("moves an installed component's baseline with the aircraft's readings", async () => {
  const { t, aircraft, engine, save } = await fixture();
  await save({
    ...aircraftInputSchema.parse(aircraft),
    adjustmentSeconds: aircraft.adjustmentSeconds + ADJUSTMENT_SECONDS,
  });
  const row = await t.run((ctx) =>
    ctx.db
      .query("management")
      .withIndex("uuid", (q) => q.eq("uuid", engine.uuid))
      .unique(),
  );
  const { _id, _creationTime, ...stored } = row!;
  expect(stored).toEqual({
    programUuid: PROGRAM,
    uuid: engine.uuid,
    kind: engine.kind,
    aircraftUuid: engine.aircraftUuid,
    payload: JSON.stringify({
      ...decode("management", [{ payload: JSON.stringify(engine) }])[0],
      installedSeconds: engine.installedSeconds + ADJUSTMENT_SECONDS,
      installedCycles: engine.installedCycles,
      version: engine.version + 1,
    }),
  });
});

it("saves totals lowered below an inspection and an installation, and the engine keeps what it read", async () => {
  const { t, aircraft, engine, save } = await fixture();
  await recordInspection(t, aircraft);
  const inspection = await inspectionRow(t);
  await save(lowered(aircraft));
  const carried = LOWERED_SECONDS - engine.installedSeconds;
  expect(await stored(t, engine.uuid)).toMatchObject({
    installedSeconds: 0,
    installedCycles: engine.installedCycles,
    timeSinceNew: engine.timeSinceNew + carried,
    timeSinceOverhaul: engine.timeSinceOverhaul! + carried,
    timeSinceRepair: null,
    cyclesSinceNew: engine.cyclesSinceNew,
    version: engine.version + 1,
  });
  expect(await inspectionRow(t)).toEqual(inspection);
});

it("refuses an aircraft uuid or registration held elsewhere, as a ConvexError", async () => {
  const { aircraft, save } = await fixture();
  const input = aircraftInputSchema.parse(aircraft);
  await expect(
    save({ ...input, uuid: "foreign-plane", registration: "N1NEW" }),
  ).rejects.toMatchObject({
    name: "ConvexError",
    data: "Aircraft belongs to another Flight Program.",
  });
  await expect(
    save({ ...input, registration: "N999OT" }),
  ).rejects.toMatchObject({
    name: "ConvexError",
    data: "This registration cannot be used.",
  });
});

it("shows an aircraft field the schema refuses as its issue text, as a ConvexError", async () => {
  const { aircraft, save } = await fixture();
  const input = aircraftInputSchema.parse(aircraft);
  await expect(
    save({ ...input, currentHobbs: input.currentHobbs + 1 }),
  ).rejects.toMatchObject({
    name: "ConvexError",
    data: "Use tenths of an hour.",
  });
  await expect(
    save({ ...input, registration: " ", currentTach: input.currentTach + 1 }),
  ).rejects.toMatchObject({
    name: "ConvexError",
    data: "Too small: expected string to have >=1 characters\nUse tenths of an hour.",
  });
});

it("writes an aircraft row and a row for each moved component, by the caller, with the reason and both values", async () => {
  const { t, aircraft, engine, save, adminId } = await fixture();
  const input = aircraftInputSchema.parse(aircraft);
  await save({
    ...input,
    adjustmentSeconds: aircraft.adjustmentSeconds + ADJUSTMENT_SECONDS,
  });
  const rows = (await auditRows(t)).sort((x, y) =>
    x.action.localeCompare(y.action),
  );
  expect(rows.map((r) => r.action)).toEqual([
    "aircraft.updated",
    "component.aircraft_baseline_adjusted",
  ]);
  const [aircraftRow, componentRow] = rows;
  expect(componentRow).toMatchObject({
    actorId: adminId,
    reason: REASON,
    programUuid: PROGRAM,
    aircraftUuid: aircraft.uuid,
    entityUuid: engine.uuid,
  });
  expect(aircraftRow).toMatchObject({
    actorId: adminId,
    reason: REASON,
    programUuid: PROGRAM,
    aircraftUuid: aircraft.uuid,
    entityUuid: aircraft.uuid,
  });
  expect(JSON.parse(aircraftRow.before!).adjustmentSeconds).toBe(
    aircraft.adjustmentSeconds,
  );
  expect(JSON.parse(aircraftRow.after!).adjustmentSeconds).toBe(
    aircraft.adjustmentSeconds + ADJUSTMENT_SECONDS,
  );
  expect(JSON.parse(componentRow.before!).installedSeconds).toBe(
    engine.installedSeconds,
  );
  expect(JSON.parse(componentRow.after!).installedSeconds).toBe(
    engine.installedSeconds + ADJUSTMENT_SECONDS,
  );
});

it("writes the aircraft row and the engine's, each with the reason and both values, when the remainder is carried", async () => {
  const { t, aircraft, engine, save, adminId } = await fixture();
  await save(lowered(aircraft));
  const rows = (await auditRows(t)).sort((x, y) =>
    x.action.localeCompare(y.action),
  );
  expect(rows.map((r) => r.action)).toEqual([
    "aircraft.updated",
    "component.aircraft_baseline_adjusted",
  ]);
  const [aircraftRow, componentRow] = rows;
  expect(aircraftRow.actorId).toBe(adminId);
  expect(componentRow).toMatchObject({
    actorId: adminId,
    reason: REASON,
    programUuid: PROGRAM,
    aircraftUuid: aircraft.uuid,
    entityUuid: engine.uuid,
  });
  const before = JSON.parse(componentRow.before!);
  const after = JSON.parse(componentRow.after!);
  expect([before.installedSeconds, after.installedSeconds]).toEqual([
    engine.installedSeconds,
    0,
  ]);
  expect(after.timeSinceNew - before.timeSinceNew).toBe(
    LOWERED_SECONDS - engine.installedSeconds,
  );
  expect(JSON.parse(aircraftRow.after!).adjustmentSeconds).toBe(
    aircraft.adjustmentSeconds - LOWERED_SECONDS,
  );
});

it("lets a member with maintenance on the aircraft edit it, and refuses one without", async () => {
  const { t, aircraft, command } = await fixture();
  const edit = lowered(aircraft);
  await recordInspection(t, aircraft);
  const { caller: reader } = await memberCaller(t, aircraft.uuid, ["read"]);
  await expect(
    reader.mutation(api.fleet.save, {
      programUuid: PROGRAM,
      payload: command(edit),
    }),
  ).rejects.toMatchObject({
    name: "ConvexError",
    data: "Aircraft management permission required.",
  });
  expect(await auditRows(t)).toHaveLength(0);
  expect((await stored(t, "engine")).installedSeconds).toBe(
    workOrderComponent().installedSeconds,
  );
  const { caller: mechanic, userId } = await memberCaller(t, aircraft.uuid, [
    "read",
    "maintenance",
  ]);
  await mechanic.mutation(api.fleet.save, {
    programUuid: PROGRAM,
    payload: command(edit),
  });
  const rows = await auditRows(t);
  expect(rows.map((r) => r.action).sort()).toEqual([
    "aircraft.updated",
    "component.aircraft_baseline_adjusted",
  ]);
  expect(rows.map((r) => r.actorId)).toEqual([userId, userId]);
});

it("writes nothing twice for a replayed request id, the carried remainder included", async () => {
  const { t, aircraft, engine, command, admin } = await fixture();
  const payload = command(lowered(aircraft));
  await admin.mutation(api.fleet.save, { programUuid: PROGRAM, payload });
  const rows = (await auditRows(t)).length;
  const version = (await stored(t, engine.uuid)).version;
  await admin.mutation(api.fleet.save, { programUuid: PROGRAM, payload });
  expect(await auditRows(t)).toHaveLength(rows);
  expect((await stored(t, engine.uuid)).version).toBe(version);
});

// The first aircraft as a helicopter with a collective hourmeter, and a phase
// inspection due on that hourmeter.
const recordCollectiveInspection = (t: Convex, a: Aircraft) =>
  t.run(async (ctx) => {
    const row = await ctx.db
      .query("aircraft")
      .withIndex("uuid", (q) => q.eq("uuid", a.uuid))
      .unique();
    await ctx.db.patch(row!._id, {
      helicopter: true,
      currentCyclicHobbs: 100 * HOUR_SECONDS,
    });
    await ctx.db.insert("inspections", {
      uuid: "phase",
      programUuid: PROGRAM,
      aircraftUuid: a.uuid,
      reference: "Phase 2",
      description: "Phase inspection",
      dueSeconds: 200 * HOUR_SECONDS,
      usageMeter: "collective",
    });
  });

const aircraftRow = (t: Convex, uuid: string) =>
  t.run(async (ctx) => {
    const { _id, _creationTime, ...row } = (await ctx.db
      .query("aircraft")
      .withIndex("uuid", (q) => q.eq("uuid", uuid))
      .unique())!;
    return row;
  });

it("refuses unticking Helicopter under an inspection on the collective hourmeter, and writes nothing", async () => {
  const { t, aircraft, save } = await fixture();
  await recordCollectiveInspection(t, aircraft);
  const row = await aircraftRow(t, aircraft.uuid);
  const input = aircraftInputSchema.parse(row);
  await expect(save({ ...input, helicopter: false })).rejects.toMatchObject({
    name: "ConvexError",
    data: "Saving would leave no collective hourmeter reading for the inspections measured on it: Phase 2. Change or remove those inspections under Inspections first, or keep Helicopter selected with a Collective hourmeter reading.",
  });
  expect(await aircraftRow(t, aircraft.uuid)).toEqual(row);
  expect(await auditRows(t)).toHaveLength(0);
  await save({ ...input, landings: input.landings + 1 });
  expect((await auditRows(t)).map((r) => r.action)).toContain(
    "aircraft.updated",
  );
});

// Characterizes current behaviour: JSON drops a reading that is left out, so
// the server keeps the stored one where the domain and the demo read it as
// cleared and refuse. The edit form cannot send it: every reading is required.
it("keeps the stored collective hourmeter reading when the command leaves it out", async () => {
  const { t, aircraft, save } = await fixture();
  await recordCollectiveInspection(t, aircraft);
  const input = aircraftInputSchema.parse(await aircraftRow(t, aircraft.uuid));
  const landings = input.landings + 1;
  await save({ ...input, currentCyclicHobbs: undefined, landings });
  expect(await aircraftRow(t, aircraft.uuid)).toMatchObject({
    helicopter: true,
    currentCyclicHobbs: 100 * HOUR_SECONDS,
    landings,
  });
});
