/**
 * Responsibility: Pins inventory and inspection commands end to end: stock
 *   moves, components and their requirements, a component's baseline below
 *   recorded compliance and its past-dated service, inspections, permissions,
 *   idempotency, and the refusals users see.
 * Layer: Test. convex-test suite; never shipped in the build.
 * Dependencies: convex/management.ts, convex/schema.ts, src/domain/management,
 *   src/domain/components, src/domain/aircraftSetup,
 *   tests/fixtures/componentMovement, src/data/demo.ts (fixture).
 */
import { movementOrderCommand } from "../tests/fixtures/componentMovement";
import type { ManagementCommand } from "../src/domain/management";
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import schema from "./schema";
import { decode } from "./collections";
import { api } from "./_generated/api";
import { demoSnapshot } from "../src/data/demo";
import { movement, type Component } from "../src/domain/components";
import {
  inspectionSetupHeaders,
  parseInspectionSetupCsv,
  planAircraftSetup,
} from "../src/domain/aircraftSetup";
const modules = import.meta.glob([
  "./**/*.ts",
  "./_generated/*.js",
  "!./**/*.test.ts",
  "!./**/*.d.ts",
]);
async function fixture() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const a = demoSnapshot().aircraft[0];
    await ctx.db.insert("aircraft", a);
    await ctx.db.insert("programs", demoSnapshot().programs![0]);
    const group = await ctx.db.insert("groups", {
      programUuid: "demo-program",
      name: "Maintenance",
      aircraftIds: [a.uuid],
      permissions: ["read", "maintenance"],
    });
    const admin = await ctx.db.insert("users", {
      name: "Admin",
      active: true,
      isAdmin: true,
      groupIds: [],
    });
    const tech = await ctx.db.insert("users", {
      name: "Tech",
      active: true,
      isAdmin: false,
      groupIds: [group],
    });
    const readers = await ctx.db.insert("groups", {
      programUuid: "demo-program",
      name: "Readers",
      aircraftIds: [],
      permissions: ["read"],
    });
    const reader = await ctx.db.insert("users", {
      name: "Reader",
      active: true,
      isAdmin: false,
      groupIds: [readers],
    });
    const readerSession = await ctx.db.insert("authSessions", {
      userId: reader,
      expirationTime: Date.now() + 86400000,
    });
    const session = await ctx.db.insert("authSessions", {
      userId: admin,
      expirationTime: Date.now() + 86400000,
    });
    const techSession = await ctx.db.insert("authSessions", {
      userId: tech,
      expirationTime: Date.now() + 86400000,
    });
    return { admin, tech, reader, session, techSession, readerSession, a };
  });
  return {
    t,
    ids,
    admin: t.withIdentity({ subject: ids.admin + "|" + ids.session }),
    tech: t.withIdentity({ subject: ids.tech + "|" + ids.techSession }),
    reader: t.withIdentity({ subject: ids.reader + "|" + ids.readerSession }),
  };
}
const common = () => ({
  requestUuid: crypto.randomUUID(),
  reason: "Verified in workshop",
});
it("applies stock receipt exactly once and shows the stock to a member with maintenance permission", async () => {
  const { t, admin, tech, reader } = await fixture();
  await admin.mutation(api.management.execute, {
    programUuid: "demo-program",
    payload: JSON.stringify({
      ...common(),
      action: "record.save",
      record: {
        kind: "location",
        uuid: "L",
        version: 0,
        name: "Store",
        address: "",
        contact: "",
      },
    }),
  });
  await admin.mutation(api.management.execute, {
    programUuid: "demo-program",
    payload: JSON.stringify({
      ...common(),
      action: "record.save",
      record: {
        kind: "stock",
        uuid: "S",
        version: 0,
        partNumber: "P",
        description: "Part",
        alternates: "",
        category: "part",
        condition: "new",
        locationUuid: "L",
        quantity: 0,
        minimum: 1,
      },
    }),
  });
  const payload = JSON.stringify({
    ...common(),
    action: "stock.move",
    uuid: "S",
    version: 1,
    operation: "receive",
    quantity: 4,
  });
  await admin.mutation(api.management.execute, {
    programUuid: "demo-program",
    payload,
  });
  await admin.mutation(api.management.execute, {
    programUuid: "demo-program",
    payload,
  });
  const state = await admin.query(api.operations.snapshot);
  expect(state?.management?.find((r) => r.kind === "stock")).toMatchObject({
    quantity: 4,
    version: 2,
  });
  expect(
    state?.audit.filter((a) => a.action === "stock.move.receive"),
  ).toHaveLength(1);
  // A member with maintenance permission manages the inventory (ADR-0029).
  expect(
    (await tech.query(api.operations.snapshot))?.management?.map((r) => r.uuid),
  ).toEqual(["L", "S"]);
  const issue = (version: number) =>
    JSON.stringify({
      ...common(),
      action: "stock.move",
      uuid: "S",
      version,
      operation: "issue",
      quantity: 1,
    });
  await expect(
    reader.mutation(api.management.execute, {
      programUuid: "demo-program",
      payload: issue(2),
    }),
  ).rejects.toThrow("Permission denied.");
  await tech.mutation(api.management.execute, {
    programUuid: "demo-program",
    payload: issue(2),
  });
  expect(
    (await admin.query(api.operations.snapshot))?.management?.find(
      (r) => r.kind === "stock",
    ),
  ).toMatchObject({ quantity: 3, version: 3 });
  await expect(
    t.mutation(api.management.execute, {
      programUuid: "demo-program",
      payload,
    }),
  ).rejects.toThrow("active account");
});
it("grants aircraft-scoped maintenance and retains completion history", async () => {
  const { admin, tech, ids } = await fixture();
  await tech.mutation(api.management.execute, {
    programUuid: "demo-program",
    payload: JSON.stringify({
      ...common(),
      action: "inspection.save",
      record: {
        uuid: "I",
        version: 0,
        aircraftUuid: ids.a.uuid,
        reference: "Annual",
        description: "Annual inspection",
        materials: "Filter",
        archived: false,
        intervalMonths: 12,
        lastDate: "2025-01-01",
      },
    }),
  });
  const payload = JSON.stringify({
    ...common(),
    action: "inspection.complete",
    uuid: "I",
    version: 1,
    date: "2026-01-12",
    seconds: ids.a.currentHobbs,
    cycles: ids.a.cycles,
  });
  await tech.mutation(api.management.execute, {
    programUuid: "demo-program",
    payload,
  });
  await tech.mutation(api.management.execute, {
    programUuid: "demo-program",
    payload,
  });
  const state = await admin.query(api.operations.snapshot);
  expect(state?.inspections[0]).toMatchObject({
    version: 2,
    dueDate: "2027-01-31",
  });
  expect(
    state?.audit.filter((a) => a.action === "inspection.complete"),
  ).toHaveLength(1);
  await expect(
    tech.mutation(api.management.execute, {
      programUuid: "demo-program",
      payload: JSON.stringify({
        ...common(),
        action: "inspection.save",
        record: {
          uuid: "other",
          version: 0,
          aircraftUuid: "unassigned",
          reference: "Test",
          description: "Test",
          materials: "",
          archived: false,
          dueCycles: 10,
        },
      }),
    }),
  ).rejects.toThrow("Permission");
});

it("persists, updates and clears ATA chapters, and rejects unsupported chapters", async () => {
  const { tech, ids } = await fixture();
  const records = [
    {
      action: "inspection.save",
      record: {
        uuid: "ata-inspection",
        version: 0,
        aircraftUuid: ids.a.uuid,
        reference: "ATA check",
        description: "Check",
        materials: "",
        archived: false,
        dueCycles: 100,
      },
    },
    {
      action: "record.save",
      record: {
        kind: "component",
        componentType: "Engine",
        manufacturer: "",
        notes: "",
        trackTime: true,
        trackCycles: true,
        trackCalendar: true,
        timeSinceRepair: null,
        serviceDaysBase: 0,
        uuid: "ata-component",
        version: 0,
        aircraftUuid: ids.a.uuid,

        partNumber: "ATA-P",
        serial: "ATA-S",

        installed: false,
        partsLocation: "Shelf A",
        installedSeconds: 0,
        installedCycles: 0,
        timeSinceNew: 0,
        timeSinceOverhaul: 0,
        cyclesSinceNew: 0,
      },
    },
  ];
  for (const entry of records) {
    for (const ataChapter of ["17", "43", "85", "5", ""]) {
      await expect(
        tech.mutation(api.management.execute, {
          programUuid: "demo-program",
          payload: JSON.stringify({
            ...common(),
            ...entry,
            record: { ...entry.record, ataChapter },
          }),
        }),
      ).rejects.toThrow();
    }
    for (const [version, ataChapter] of ["00", "84", undefined].entries()) {
      await tech.mutation(api.management.execute, {
        programUuid: "demo-program",
        payload: JSON.stringify({
          ...common(),
          ...entry,
          record: { ...entry.record, version, ataChapter },
        }),
      });
      const snapshot = await tech.query(api.operations.snapshot);
      const saved =
        entry.action === "inspection.save"
          ? snapshot!.inspections.find((i) => i.uuid === entry.record.uuid)
          : snapshot!.management!.find((r) => r.uuid === entry.record.uuid);
      expect(saved).toMatchObject({ version: version + 1 });
      expect(
        saved && "ataChapter" in saved ? saved.ataChapter : undefined,
      ).toBe(ataChapter);
    }
  }
});

it("stores component movements and transfers linked requirements and inspections atomically", async () => {
  const { t, admin, tech, ids } = await fixture();
  const today = new Date().toISOString().slice(0, 10);
  const b = { ...ids.a, uuid: "aircraft-b", registration: "TEST-B" };
  await t.run((ctx) => ctx.db.insert("aircraft", b));
  const execute = (command: unknown) =>
    admin.mutation(api.management.execute, {
      programUuid: "demo-program",
      payload: JSON.stringify(command),
    });
  await execute({
    ...common(),
    action: "record.save",
    record: {
      kind: "component",
      uuid: "tracked",
      version: 0,
      aircraftUuid: ids.a.uuid,
      componentType: "Pump",
      notes: "",

      partNumber: "PUMP",
      serial: "S",

      manufacturer: "Example",
      trackTime: true,
      trackCycles: true,
      trackCalendar: true,
      installed: false,
      partsLocation: "Shelf A",
      installedSeconds: 0,
      installedCycles: 0,
      timeSinceNew: 360000,
      timeSinceOverhaul: null,
      timeSinceRepair: null,
      cyclesSinceNew: 100,

      serviceDaysBase: 10,
    },
  });
  await execute({
    ...common(),
    action: "record.save",
    record: {
      kind: "componentRequirement",
      uuid: "requirement",
      version: 0,
      aircraftUuid: ids.a.uuid,
      componentUuid: "tracked",
      requirementType: "Life Limits",
      description: "Life limit",
      notes: "",
      intervalSeconds: 720000,
      timeBasis: "TSN",
      timeLimitMode: "ABSOLUTE",
      cycleLimitMode: "ABSOLUTE",
      calendarIntervalUnit: "MONTHS",
      warningSeconds: 90000,
      warningCycles: 10,
      warningCalendarMonths: 1,
    },
  });
  await execute({
    ...common(),
    action: "inspection.save",
    record: {
      uuid: "linked",
      version: 0,
      aircraftUuid: ids.a.uuid,
      componentUuid: "tracked",
      reference: "Pump inspection",
      description: "Inspect pump",
      materials: "",
      archived: false,
      dueSeconds: 540000,
    },
  });
  const command = {
    ...common(),
    action: "component.service",
    uuid: "tracked",
    version: 1,
    operation: "install",
    date: today,
    aircraftUuid: b.uuid,
    installPosition: "AUX",
  };
  await expect(
    tech.mutation(api.management.execute, {
      programUuid: "demo-program",
      payload: JSON.stringify(command),
    }),
  ).rejects.toThrow("through a work order");
  await expect(execute(command)).rejects.toThrow("through a work order");
  const move = async (
    command: Extract<ManagementCommand, { action: "component.service" }>,
  ) => {
    const snapshot = (await admin.query(api.operations.snapshot))!;
    const order = movementOrderCommand(snapshot, command);
    await admin.mutation(api.workOrders.save, {
      programUuid: "demo-program",
      payload: JSON.stringify({
        ...order,
        fields: { ...order.fields, status: "open", completionDate: "" },
      }),
    });
    await admin.mutation(api.workOrders.save, {
      programUuid: "demo-program",
      payload: JSON.stringify({ ...order, version: 1 }),
    });
  };
  await move({
    ...command,
    action: "component.service",
    operation: "install",
    installPosition: "AUX",
  });
  const state = await admin.query(api.operations.snapshot);
  expect(state?.management?.find((r) => r.uuid === "tracked")).toMatchObject({
    aircraftUuid: b.uuid,
    installed: true,
    installPosition: "AUX",
    version: 2,
  });
  expect(
    state?.management?.find((r) => r.uuid === "requirement"),
  ).toMatchObject({ aircraftUuid: b.uuid, version: 2 });
  expect(state?.inspections.find((i) => i.uuid === "linked")).toMatchObject({
    aircraftUuid: b.uuid,
    version: 2,
  });
  expect(
    state?.management?.filter((r) => r.kind === "componentMovement"),
  ).toHaveLength(1);
  const scoped = await tech.query(api.operations.snapshot);
  expect(
    scoped?.management?.some((r) =>
      ["tracked", "requirement"].includes(r.uuid),
    ),
  ).toBe(false);
  expect(scoped?.inspections.some((i) => i.uuid === "linked")).toBe(false);
  await move({
    ...common(),
    action: "component.service",
    uuid: "tracked",
    version: 2,
    operation: "remove",
    date: today,
    partsLocation: "Bin 9",
  });
  const after = await admin.query(api.operations.snapshot);
  expect(
    after?.management?.filter((r) => r.kind === "componentMovement"),
  ).toHaveLength(2);
  expect(after?.management?.find((r) => r.uuid === "tracked")).toMatchObject({
    installed: false,
    partsLocation: "Bin 9",
    timeSinceOverhaul: null,
    timeSinceRepair: null,
  });
});

it("persists programs and aircraft edits with permissions, references, and idempotency", async () => {
  const { admin, tech, ids } = await fixture();
  const program = {
    uuid: "demo-program",
    version: 1,
    name: "Demo base",
    address: "Main hangar",
    email: "ops@example.test",
    contactName: "Casey",
    website: "https://example.test",
  };
  await expect(
    tech.mutation(api.fleet.save, {
      programUuid: "demo-program",
      payload: JSON.stringify({ ...common(), action: "program.save", program }),
    }),
  ).rejects.toThrow("Administrator");
  await admin.mutation(api.fleet.save, {
    programUuid: "demo-program",
    payload: JSON.stringify({ ...common(), action: "program.save", program }),
  });
  const command = {
    ...common(),
    action: "aircraft.save",
    aircraft: {
      ...ids.a,
      programUuid: "demo-program",
      meter: "tach",
      adjustmentSeconds: ids.a.currentHobbs - ids.a.currentTach,
      operationalStatus: "maintenance",
    },
  };
  const payload = JSON.stringify(command);
  await tech.mutation(api.fleet.save, { programUuid: "demo-program", payload });
  await tech.mutation(api.fleet.save, { programUuid: "demo-program", payload });
  const state = await tech.query(api.operations.snapshot);
  expect(state?.aircraft[0]).toMatchObject({
    version: 1,
    meter: "tach",
    program: "Demo base",
    operationalStatus: "maintenance",
  });
  expect(state?.aircraft[0].counterEvents).toHaveLength(1);
  expect(state?.programs?.[0]).toMatchObject({
    contactName: "Casey",
    address: "Main hangar",
  });
  await expect(
    tech.mutation(api.fleet.save, {
      programUuid: "demo-program",
      payload: JSON.stringify({ ...command, requestUuid: crypto.randomUUID() }),
    }),
  ).rejects.toThrow("changed");
  await admin.mutation(api.fleet.save, {
    programUuid: "demo-program",
    payload: JSON.stringify({
      ...common(),
      action: "program.save",
      program: { ...program, version: 2, name: "Renamed demo base" },
    }),
  });
  expect((await tech.query(api.operations.snapshot))?.aircraft[0].program).toBe(
    "Renamed demo base",
  );
  await expect(
    admin.mutation(api.fleet.save, {
      programUuid: "demo-program",
      payload: JSON.stringify({
        ...common(),
        action: "aircraft.save",
        aircraft: {
          ...command.aircraft,
          uuid: "new-plane",
          version: 0,
          registration: "NEW",
          programUuid: "missing",
        },
      }),
    }),
  ).rejects.toThrow("Program not found");
});

it("returns a client-visible validation error when TSO exceeds TSN without saving a component", async () => {
  const { t, admin, ids } = await fixture();
  const payload = JSON.stringify({
    ...common(),
    action: "record.save",
    initialAircraftSetup: true,
    record: {
      kind: "component",
      uuid: "invalid-tsn",
      version: 0,
      aircraftUuid: ids.a.uuid,
      componentType: "Engine",
      partNumber: "TEST",
      serial: "TEST",
      manufacturer: "Example",
      notes: "",
      trackTime: true,
      trackCycles: false,
      trackCalendar: false,
      installed: true,
      installedDate: "2025-12-01",
      installPosition: "LEFT",
      installedSeconds: ids.a.currentHobbs,
      installedCycles: 0,
      timeSinceNew: 0,
      timeSinceOverhaul: 2605.5 * 3600,
      timeSinceRepair: null,
      cyclesSinceNew: 0,
      serviceDaysBase: 0,
    },
  });
  await expect(
    admin.mutation(api.management.execute, {
      programUuid: "demo-program",
      payload,
    }),
  ).rejects.toMatchObject({
    name: "ConvexError",
    data: expect.stringContaining("since-new"),
  });
  await t.run(async (ctx) => {
    expect(await ctx.db.query("management").collect()).toHaveLength(0);
  });
  const corrected = JSON.parse(payload);
  corrected.record.timeSinceNew = 3000 * 3600;
  await admin.mutation(api.management.execute, {
    programUuid: "demo-program",
    payload: JSON.stringify(corrected),
  });
  await t.run(async (ctx) => {
    const component = await ctx.db
      .query("management")
      .withIndex("uuid", (q) => q.eq("uuid", "invalid-tsn"))
      .unique();
    expect(JSON.parse(component!.payload).timeSinceNew).toBe(3000 * 3600);
  });
});

// Typing slips such as 99,999,999,999 hours: past 1,000,000 (the maintenance
// CSV import's limit) no reading is real, and 99,999 months put an
// inspection's due date past year 9999, printed as "+010359-04".
it("refuses a component's or inspection's absurd hours, cycles or months, saving nothing", async () => {
  const { t, admin, ids } = await fixture();
  const execute = (command: unknown) =>
    admin.mutation(api.management.execute, {
      programUuid: "demo-program",
      payload: JSON.stringify(command),
    });
  const component = (fields: object) => ({
    ...common(),
    action: "record.save",
    record: {
      kind: "component",
      uuid: crypto.randomUUID(),
      version: 0,
      aircraftUuid: "",
      componentType: "Engine",
      partNumber: "PN",
      serial: crypto.randomUUID(),
      manufacturer: "",
      notes: "",
      trackTime: true,
      trackCycles: true,
      trackCalendar: false,
      installed: false,
      partsLocation: "Shelf 1",
      installedSeconds: 0,
      installedCycles: 0,
      timeSinceNew: 0,
      timeSinceOverhaul: null,
      timeSinceRepair: null,
      cyclesSinceNew: 0,
      serviceDaysBase: 0,
      ...fields,
    },
  });
  const inspection = (fields: object) => ({
    ...common(),
    action: "inspection.save",
    record: {
      uuid: crypto.randomUUID(),
      version: 0,
      aircraftUuid: ids.a.uuid,
      description: "Recurring inspection",
      materials: "",
      archived: false,
      lastDate: "2026-01-01",
      lastSeconds: 0,
      lastCycles: 0,
      ...fields,
    },
  });
  const limit = 1_000_000;
  const hours =
    "Enter TSN, TSO and TSR of at most 1,000,000 hours, and cycles since new of at most 1,000,000.";
  const counts =
    "Enter inspection hours, cycles and landings of at most 1,000,000.";
  const months = "Enter a calendar interval of at most 1,200 months.";
  const refused: [string, unknown][] = [
    [hours, component({ timeSinceNew: (limit + 1) * 3600 })],
    [hours, component({ timeSinceNew: 99_999_999_999 * 3600 })],
    [hours, component({ cyclesSinceNew: limit + 1 })],
    [counts, inspection({ intervalSeconds: 100_000_000 * 3600 })],
    [counts, inspection({ intervalCycles: limit + 1 })],
    [counts, inspection({ dueLandings: limit + 1 })],
    [months, inspection({ intervalMonths: 99_999 })],
    [months, inspection({ intervalMonths: 1_201 })],
  ];
  for (const [message, command] of refused)
    await expect(execute(command), message).rejects.toMatchObject({
      name: "ConvexError",
      data: message,
    });
  await t.run(async (ctx) => {
    expect(await ctx.db.query("management").collect()).toEqual([]);
    expect(await ctx.db.query("inspections").collect()).toEqual([]);
  });
  await execute(
    component({ timeSinceNew: limit * 3600, cyclesSinceNew: limit }),
  );
  await execute(
    inspection({ intervalSeconds: limit * 3600, intervalMonths: 1_200 }),
  );
  await t.run(async (ctx) => {
    expect(await ctx.db.query("management").collect()).toHaveLength(1);
    const [saved] = await ctx.db.query("inspections").collect();
    expect(saved.dueDate).toBe("2126-01-31");
  });
});

// A record stored before the cap may be past it. It must still take edits
// that leave its usage alone, or it could never be corrected or annotated.
it("saves a notes edit to a stored component past the usage cap, but not a baseline at that usage", async () => {
  const { t, admin } = await fixture();
  const execute = (command: unknown) =>
    admin.mutation(api.management.execute, {
      programUuid: "demo-program",
      payload: JSON.stringify(command),
    });
  const usage = {
    installedSeconds: 0,
    installedCycles: 0,
    timeSinceNew: 99_999_999 * 3600,
    timeSinceOverhaul: null,
    timeSinceRepair: null,
    cyclesSinceNew: 2_000_000,
    serviceDaysBase: 0,
  };
  const legacy = {
    kind: "component",
    uuid: "legacy-component",
    version: 1,
    programUuid: "demo-program",
    aircraftUuid: "",
    componentType: "Engine",
    partNumber: "PN",
    serial: "LEGACY",
    manufacturer: "",
    notes: "",
    trackTime: true,
    trackCycles: true,
    trackCalendar: false,
    installed: false,
    partsLocation: "Shelf 1",
    ...usage,
  };
  await t.run((ctx) =>
    ctx.db.insert("management", {
      uuid: legacy.uuid,
      programUuid: legacy.programUuid,
      aircraftUuid: legacy.aircraftUuid,
      kind: "component",
      payload: JSON.stringify(legacy),
    }),
  );
  const stored = () =>
    t.run(async (ctx) => {
      const row = await ctx.db
        .query("management")
        .withIndex("uuid", (q) => q.eq("uuid", legacy.uuid))
        .unique();
      return JSON.parse(row!.payload);
    });
  await expect(
    execute({
      ...common(),
      action: "component.baseline",
      uuid: legacy.uuid,
      version: 1,
      reason: "Logbook reconciliation",
      ...usage,
    }),
  ).rejects.toMatchObject({
    name: "ConvexError",
    data: "Enter TSN, TSO and TSR of at most 1,000,000 hours, and cycles since new of at most 1,000,000.",
  });
  expect(await stored()).toEqual(legacy);
  await execute({
    ...common(),
    action: "record.save",
    record: { ...legacy, notes: "Data plate re-read" },
  });
  expect(await stored()).toMatchObject({
    ...usage,
    version: 2,
    notes: "Data plate re-read",
  });
});

// No aircraft was maintained before the first powered flight, so an earlier
// service date is a slipped year, such as 1900 or 0026 for 2026.
it("refuses an inspection's service date before 17 December 1903, saving nothing", async () => {
  const { t, admin, ids } = await fixture();
  const execute = (command: unknown) =>
    admin.mutation(api.management.execute, {
      programUuid: "demo-program",
      payload: JSON.stringify(command),
    });
  const record = {
    uuid: "inspection-dated",
    version: 0,
    aircraftUuid: ids.a.uuid,
    description: "Annual",
    materials: "",
    archived: false,
    intervalMonths: 12,
  };
  const save = (lastDate: string) =>
    execute({
      ...common(),
      action: "inspection.save",
      record: { ...record, lastDate },
    });
  const message =
    "Service dates cannot be before 17 December 1903. Check the year.";
  for (const lastDate of ["1900-01-01", "0026-05-01", "1903-12-16"])
    await expect(save(lastDate), lastDate).rejects.toMatchObject({
      name: "ConvexError",
      data: message,
    });
  await t.run(async (ctx) => {
    expect(await ctx.db.query("inspections").collect()).toEqual([]);
  });
  await save("1903-12-17");
  const complete = (date: string) =>
    execute({
      ...common(),
      action: "inspection.complete",
      uuid: record.uuid,
      version: 1,
      date,
      seconds: 0,
      cycles: 0,
    });
  await expect(complete("0026-05-01")).rejects.toMatchObject({
    name: "ConvexError",
    data: message,
  });
  await complete("2026-05-01");
});

it("saves and completes recurring inspections while retaining source identity and stripping database metadata", async () => {
  const { t, admin, ids } = await fixture();
  const execute = (command: unknown) =>
    admin.mutation(api.management.execute, {
      programUuid: "demo-program",
      payload: JSON.stringify(command),
    });
  await execute({
    ...common(),
    action: "inspection.save",
    record: {
      uuid: "inspection-runtime",
      version: 0,
      aircraftUuid: ids.a.uuid,
      sourceKey: "template:runtime:recurring",
      reference: "Runtime regression",
      description: "Recurring inspection",
      materials: "",
      archived: false,
      intervalSeconds: 600 * 3600,
      intervalMonths: 24,
      lastSeconds: 2000 * 3600,
      lastDate: "2024-12-25",
    },
  });
  await t.run(async (ctx) => {
    const saved = (await ctx.db.query("inspections").collect())[0];
    expect(saved).toMatchObject({
      version: 1,
      dueSeconds: 2600 * 3600,
      dueDate: "2026-12-31",
      sourceKey: "template:runtime:recurring",
    });
  });
  await execute({
    ...common(),
    action: "inspection.complete",
    uuid: "inspection-runtime",
    version: 1,
    date: "2025-12-25",
    seconds: 2100 * 3600,
    cycles: 100,
  });
  await t.run(async (ctx) => {
    const saved = (await ctx.db.query("inspections").collect())[0];
    expect(saved).toMatchObject({
      version: 2,
      lastSeconds: 2100 * 3600,
      dueSeconds: 2700 * 3600,
      dueDate: "2027-12-31",
      sourceKey: "template:runtime:recurring",
    });
  });
});

it("refuses a second aircraft setup's inspections, not an ordinary save of the same name", async () => {
  const { t, admin, ids } = await fixture();
  const csv = [
    inspectionSetupHeaders.join(","),
    "Annual,,12,,,2026-01-31,,,,91.409(a)",
    "100-hour,100,,,,2026-08-14,2300.5,,,91.409(b)",
  ].join("\n");
  // Each run is planned from the same snapshot, before either has saved.
  const run = () =>
    planAircraftSetup(demoSnapshot(), ids.a.uuid, {
      inspections: parseInspectionSetupCsv(csv),
      ads: [],
    }).actions;
  const send = (command: unknown) =>
    admin.mutation(api.management.execute, {
      programUuid: "demo-program",
      payload: JSON.stringify(command),
    });
  const names = () =>
    t.run(async (ctx) =>
      (await ctx.db.query("inspections").collect())
        .map((i) => i.description)
        .sort(),
    );
  for (const a of run()) await send(a.command);
  for (const a of run())
    await expect(send(a.command)).rejects.toMatchObject({
      data: "An inspection with this name is already on the aircraft.",
    });
  expect(await names()).toEqual(["100-hour", "Annual"]);
  const { initialAircraftSetup: _setup, ...ordinary } = run()[0].command as {
    initialAircraftSetup?: boolean;
  };
  await send(ordinary);
  expect(await names()).toEqual(["100-hour", "Annual", "Annual"]);
});

it("refuses a new record or inspection whose uuid another program uses, as a ConvexError", async () => {
  const { t, admin, ids } = await fixture();
  const execute = (command: unknown) =>
    admin.mutation(api.management.execute, {
      programUuid: "demo-program",
      payload: JSON.stringify({ ...common(), ...(command as object) }),
    });
  const location = {
    action: "record.save",
    record: {
      kind: "location",
      uuid: "taken-location",
      version: 0,
      name: "Store",
      address: "",
      contact: "",
    },
  };
  const inspection = {
    action: "inspection.save",
    record: {
      uuid: "taken-inspection",
      version: 0,
      aircraftUuid: ids.a.uuid,
      reference: "Annual",
      description: "Annual inspection",
      materials: "",
      archived: false,
      intervalMonths: 12,
      lastDate: "2025-01-01",
    },
  };
  await execute(location);
  await execute(inspection);
  await t.run(async (ctx) => {
    for (const row of await ctx.db.query("management").collect())
      await ctx.db.patch(row._id, { programUuid: "other-program" });
    for (const row of await ctx.db.query("inspections").collect())
      await ctx.db.patch(row._id, { aircraftUuid: "other-aircraft" });
  });
  for (const command of [location, inspection])
    await expect(execute(command)).rejects.toMatchObject({
      name: "ConvexError",
      data: "Record belongs to another Flight Program.",
    });
});

it("logs an inspection that follows its component under the aircraft's program", async () => {
  const { t, admin, ids } = await fixture();
  const b = { ...ids.a, uuid: "aircraft-b", registration: "TEST-B" };
  const execute = (command: unknown) =>
    admin.mutation(api.management.execute, {
      programUuid: "demo-program",
      payload: JSON.stringify(command),
    });
  const baseline = {
    installedSeconds: 0,
    installedCycles: 0,
    timeSinceNew: 360000,
    timeSinceOverhaul: null,
    timeSinceRepair: null,
    cyclesSinceNew: 100,
    serviceDaysBase: 10,
  };
  await execute({
    ...common(),
    action: "record.save",
    record: {
      kind: "component",
      uuid: "tracked",
      version: 0,
      aircraftUuid: ids.a.uuid,
      componentType: "Pump",
      notes: "",
      partNumber: "PUMP",
      serial: "S",
      manufacturer: "Example",
      trackTime: true,
      trackCycles: true,
      trackCalendar: true,
      installed: false,
      partsLocation: "Shelf A",
      ...baseline,
    },
  });
  // Damaged data: the component's inspection was left on another aircraft.
  await t.run(async (ctx) => {
    await ctx.db.insert("aircraft", b);
    await ctx.db.insert("inspections", {
      uuid: "linked",
      version: 0,
      aircraftUuid: b.uuid,
      componentUuid: "tracked",
      reference: "Pump inspection",
      description: "Inspect pump",
      materials: "",
      archived: false,
      dueSeconds: 540000,
    });
  });
  await execute({
    ...common(),
    action: "component.baseline",
    uuid: "tracked",
    version: 1,
    reason: "Logbook reconciliation",
    ...baseline,
  });
  const rows = await t.run((ctx) => ctx.db.query("audit").collect());
  expect(rows.map((r) => [r.action, r.entityUuid, r.programUuid])).toEqual([
    ["record.save", "tracked", "demo-program"],
    // Named no program before T12's final round.
    ["inspection.component_transferred", "linked", "demo-program"],
    ["component.baseline", "tracked", "demo-program"],
  ]);
  expect(rows[1].aircraftUuid).toBe(ids.a.uuid);
});

it("shows a refused stock quantity as its field-named sentence", async () => {
  const { admin } = await fixture();
  await expect(
    admin.mutation(api.management.execute, {
      programUuid: "demo-program",
      payload: JSON.stringify({
        ...common(),
        action: "stock.move",
        uuid: "S",
        version: 1,
        operation: "issue",
        quantity: -2,
      }),
    }),
  ).rejects.toMatchObject({
    name: "ConvexError",
    data: "Quantity must be a whole number from 0 to 1,000,000.",
  });
});

it("refuses a new stock save above the cap but still loads a stored lot above it", async () => {
  const { t, admin } = await fixture();
  const lot = (quantity: number) => ({
    kind: "stock",
    uuid: "BIG",
    version: 0,
    partNumber: "P",
    description: "Part",
    category: "part",
    condition: "new",
    locationUuid: "L",
    quantity,
    minimum: 0,
    alternates: "",
  });
  await admin.mutation(api.management.execute, {
    programUuid: "demo-program",
    payload: JSON.stringify({
      ...common(),
      action: "record.save",
      record: {
        kind: "location",
        uuid: "L",
        version: 0,
        name: "Store",
        address: "",
        contact: "",
      },
    }),
  });
  await expect(
    admin.mutation(api.management.execute, {
      programUuid: "demo-program",
      payload: JSON.stringify({
        ...common(),
        action: "record.save",
        record: lot(1_000_000_000),
      }),
    }),
  ).rejects.toMatchObject({
    data: "Quantity must be a whole number from 0 to 1,000,000.",
  });
  await t.run(async (ctx) => {
    await ctx.db.insert("management", {
      uuid: "BIG",
      programUuid: "demo-program",
      kind: "stock",
      payload: JSON.stringify({
        ...lot(1_000_000_000),
        version: 1,
        programUuid: "demo-program",
      }),
    });
  });
  const rows = await t.run((ctx) => ctx.db.query("management").collect());
  expect(decode("management", rows)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ quantity: 1_000_000_000 }),
    ]),
  );
});

// Like components, an inspection or stock lot stored before a cap may be past
// it. Edits that leave that value as stored must still save, so it can be
// annotated, archived or drawn down; a changed value must meet the cap.
it("saves edits, an archive and an issue that leave a stored value past its cap as it is", async () => {
  const { t, admin, ids } = await fixture();
  const execute = (command: unknown) =>
    admin.mutation(api.management.execute, {
      programUuid: "demo-program",
      payload: JSON.stringify(command),
    });
  const inspection = {
    uuid: "legacy-inspection",
    version: 1,
    aircraftUuid: ids.a.uuid,
    reference: "",
    description: "Legacy calendar inspection",
    materials: "",
    archived: false,
    intervalMonths: 9_999,
    lastDate: "0026-05-01",
    dueDate: "2759-08-31",
  };
  const lot = {
    kind: "stock",
    uuid: "legacy-lot",
    version: 1,
    programUuid: "demo-program",
    partNumber: "P",
    description: "Rivet",
    alternates: "",
    category: "part",
    condition: "new",
    locationUuid: "L",
    quantity: 2_000_000,
    minimum: 0,
  };
  await execute({
    ...common(),
    action: "record.save",
    record: {
      kind: "location",
      uuid: "L",
      version: 0,
      name: "Store",
      address: "",
      contact: "",
    },
  });
  await t.run(async (ctx) => {
    await ctx.db.insert("inspections", inspection);
    await ctx.db.insert("management", {
      uuid: lot.uuid,
      programUuid: lot.programUuid,
      kind: "stock",
      payload: JSON.stringify(lot),
    });
  });
  const saveInspection = (version: number, fields: object) =>
    execute({
      ...common(),
      action: "inspection.save",
      record: { ...inspection, version, ...fields },
    });
  const saveLot = (version: number, fields: object) =>
    execute({
      ...common(),
      action: "record.save",
      record: { ...lot, version, ...fields },
    });
  await expect(
    saveInspection(1, { intervalMonths: 9_998 }),
  ).rejects.toMatchObject({
    name: "ConvexError",
    data: "Enter a calendar interval of at most 1,200 months.",
  });
  await expect(
    saveInspection(1, { lastDate: "0027-05-01" }),
  ).rejects.toMatchObject({
    name: "ConvexError",
    data: "Service dates cannot be before 17 December 1903. Check the year.",
  });
  await expect(saveLot(1, { quantity: 1_999_999 })).rejects.toMatchObject({
    name: "ConvexError",
    data: "Quantity must be a whole number from 0 to 1,000,000.",
  });
  const annotated = { reference: "Logbook p. 12" };
  await saveInspection(1, annotated);
  await saveInspection(2, { ...annotated, archived: true });
  await saveLot(1, { description: "Rivet, solid" });
  await execute({
    ...common(),
    action: "stock.move",
    uuid: lot.uuid,
    version: 2,
    operation: "issue",
    quantity: 10,
  });
  await expect(
    execute({
      ...common(),
      action: "stock.move",
      uuid: lot.uuid,
      version: 3,
      operation: "receive",
      quantity: 1,
    }),
  ).rejects.toMatchObject({
    name: "ConvexError",
    data: "A stock lot holds at most 1,000,000 units.",
  });
  const state = await admin.query(api.operations.snapshot);
  expect(
    state?.inspections.find((i) => i.uuid === inspection.uuid),
  ).toMatchObject({
    version: 3,
    archived: true,
    reference: "Logbook p. 12",
    intervalMonths: 9_999,
    lastDate: "0026-05-01",
  });
  expect(state?.management?.find((r) => r.uuid === lot.uuid)).toMatchObject({
    version: 3,
    description: "Rivet, solid",
    quantity: 1_999_990,
  });
});

// The rule holds for each capped field, and a value counts as changed when it
// moves to another field, such as a one-time due typed again as an interval.
it("keeps a stored count past its cap on other edits, but refuses it changed or moved to another field", async () => {
  const { t, admin, ids } = await fixture();
  const execute = (command: unknown) =>
    admin.mutation(api.management.execute, {
      programUuid: "demo-program",
      payload: JSON.stringify(command),
    });
  const inspection = {
    uuid: "legacy-due",
    version: 1,
    aircraftUuid: ids.a.uuid,
    reference: "",
    description: "Legacy one-time inspection",
    materials: "",
    archived: false,
    dueCycles: 2_000_000,
  };
  const lot = {
    kind: "stock",
    uuid: "legacy-lot",
    version: 1,
    programUuid: "demo-program",
    partNumber: "P",
    description: "Rivet",
    alternates: "",
    category: "part",
    condition: "new",
    locationUuid: "L",
    quantity: 0,
    minimum: 5_000_000,
  };
  await execute({
    ...common(),
    action: "record.save",
    record: {
      kind: "location",
      uuid: "L",
      version: 0,
      name: "Store",
      address: "",
      contact: "",
    },
  });
  await t.run(async (ctx) => {
    await ctx.db.insert("inspections", inspection);
    await ctx.db.insert("management", {
      uuid: lot.uuid,
      programUuid: lot.programUuid,
      kind: "stock",
      payload: JSON.stringify(lot),
    });
  });
  const saveInspection = (fields: object) =>
    execute({
      ...common(),
      action: "inspection.save",
      record: { ...inspection, ...fields },
    });
  const saveLot = (fields: object) =>
    execute({
      ...common(),
      action: "record.save",
      record: { ...lot, ...fields },
    });
  const counts =
    "Enter inspection hours, cycles and landings of at most 1,000,000.";
  for (const fields of [
    { dueCycles: 1_999_999 },
    { dueCycles: undefined, intervalCycles: 2_000_000, lastCycles: 0 },
  ])
    await expect(
      saveInspection(fields),
      JSON.stringify(fields),
    ).rejects.toMatchObject({ name: "ConvexError", data: counts });
  await expect(saveLot({ minimum: 4_999_999 })).rejects.toMatchObject({
    name: "ConvexError",
    data: "Reorder level must be a whole number from 0 to 1,000,000.",
  });
  await saveInspection({ reference: "Logbook p. 12" });
  await saveLot({ description: "Rivet, solid" });
  const state = await admin.query(api.operations.snapshot);
  expect(
    state?.inspections.find((i) => i.uuid === inspection.uuid),
  ).toMatchObject({ version: 2, dueCycles: 2_000_000 });
  expect(state?.management?.find((r) => r.uuid === lot.uuid)).toMatchObject({
    version: 2,
    minimum: 5_000_000,
  });
});

// A stored interval left as it is may still put the next due date past year
// 9999 from a corrected or completed date; the date cannot be stored then.
it("refuses a save or a completion whose interval puts the next due date past the year 9999, saving nothing", async () => {
  const { t, admin, ids } = await fixture();
  const execute = (command: unknown) =>
    admin.mutation(api.management.execute, {
      programUuid: "demo-program",
      payload: JSON.stringify(command),
    });
  const inspection = {
    uuid: "legacy-interval",
    version: 1,
    aircraftUuid: ids.a.uuid,
    reference: "",
    description: "Legacy calendar inspection",
    materials: "",
    archived: false,
    intervalMonths: 99_999,
    lastDate: "1024-05-01",
    dueDate: "9357-08-31",
  };
  await t.run((ctx) => ctx.db.insert("inspections", inspection));
  const stored = () => t.run((ctx) => ctx.db.query("inspections").collect());
  const before = await stored();
  const message =
    "The interval puts the next due date past the year 9999. Enter a shorter interval.";
  await expect(
    execute({
      ...common(),
      action: "inspection.save",
      record: { ...inspection, lastDate: "2024-05-01" },
    }),
  ).rejects.toMatchObject({ name: "ConvexError", data: message });
  await expect(
    execute({
      ...common(),
      action: "inspection.complete",
      uuid: inspection.uuid,
      version: 1,
      date: "2024-05-01",
      seconds: 0,
      cycles: 0,
    }),
  ).rejects.toMatchObject({ name: "ConvexError", data: message });
  expect(await stored()).toEqual(before);
});

describe("a component's baseline and service date", () => {
  const HOUR = 3600;
  const REASON = "Logbook reconciliation, entry 114";
  const today = () => new Date().toISOString().slice(0, 10);
  const pump = (aircraftUuid: string, timeSinceNew = 100 * HOUR) => ({
    kind: "component",
    uuid: "pump",
    version: 0,
    aircraftUuid,
    componentType: "Pump",
    notes: "",
    partNumber: "PUMP",
    serial: "S",
    manufacturer: "Example",
    trackTime: true,
    trackCycles: true,
    trackCalendar: false,
    installed: false,
    partsLocation: "Shelf A",
    installedSeconds: 0,
    installedCycles: 0,
    timeSinceNew,
    timeSinceOverhaul: null,
    timeSinceRepair: null,
    cyclesSinceNew: 100,
    serviceDaysBase: 0,
  });
  const requirement = (aircraftUuid: string) => ({
    kind: "componentRequirement",
    uuid: "requirement",
    version: 0,
    aircraftUuid,
    componentUuid: "pump",
    requirementType: "Inspection Requirement",
    description: "Inspect pump",
    notes: "",
    intervalSeconds: 100 * HOUR,
    timeBasis: "TSN",
    timeLimitMode: "FROM_LAST_COMPLIED",
    cycleLimitMode: "ABSOLUTE",
    calendarIntervalUnit: "MONTHS",
    lastSeconds: 60 * HOUR,
    lastDate: "2025-01-15",
    warningSeconds: 10 * HOUR,
    warningCycles: 10,
    warningCalendarMonths: 1,
  });
  const baseline = (timeSinceNew: number, version = 2) => ({
    ...common(),
    action: "component.baseline",
    uuid: "pump",
    version,
    reason: REASON,
    date: today(),
    installedSeconds: 0,
    installedCycles: 0,
    timeSinceNew,
    timeSinceOverhaul: null,
    timeSinceRepair: null,
    cyclesSinceNew: 100,
    serviceDaysBase: 0,
  });
  async function stored() {
    const f = await fixture();
    const execute = (who: typeof f.admin) => (command: unknown) =>
      who.mutation(api.management.execute, {
        programUuid: "demo-program",
        payload: JSON.stringify(command),
      });
    await execute(f.admin)({
      ...common(),
      action: "record.save",
      record: pump(f.ids.a.uuid),
    });
    await execute(f.admin)({
      ...common(),
      action: "record.save",
      record: requirement(f.ids.a.uuid),
    });
    const row = (uuid: string) =>
      f.t.run(async (ctx) => {
        const found = await ctx.db
          .query("management")
          .withIndex("uuid", (q) => q.eq("uuid", uuid))
          .unique();
        return found && JSON.parse(found.payload);
      });
    return { ...f, execute, row };
  }

  it("saves a baseline below recorded compliance, leaving it and logging the change", async () => {
    const { t, ids, admin, execute, row } = await stored();
    const recorded = await row("requirement");
    await execute(admin)(baseline(20 * HOUR, 1));
    expect(await row("pump")).toMatchObject({
      timeSinceNew: 20 * HOUR,
      version: 2,
    });
    expect(await row("requirement")).toEqual(recorded);
    const audit = await t.run((ctx) => ctx.db.query("audit").collect());
    const entry = audit.find((a) => a.action === "component.baseline");
    expect(entry).toMatchObject({
      entityUuid: "pump",
      actorId: ids.admin,
      reason: REASON,
      programUuid: "demo-program",
      aircraftUuid: ids.a.uuid,
    });
    expect(JSON.parse(entry!.before!)).toMatchObject({
      timeSinceNew: 100 * HOUR,
    });
    expect(JSON.parse(entry!.after!)).toMatchObject({
      timeSinceNew: 20 * HOUR,
    });
    const movements = (await admin.query(api.operations.snapshot))?.management;
    expect(
      movements?.filter((r) => r.kind === "componentMovement"),
    ).toMatchObject([
      {
        action: "BASELINE",
        date: today(),
        timeSinceNew: 20 * HOUR,
        note: REASON,
      },
    ]);
  });
  it("still refuses a short reason, a read-only user and another program's record", async () => {
    const { t, ids, admin, execute, row } = await stored();
    const group = await t.run((ctx) =>
      ctx.db.insert("groups", {
        programUuid: "demo-program",
        name: "Readers",
        aircraftIds: [ids.a.uuid],
        permissions: ["read"],
      }),
    );
    const identity = await t.run(async (ctx) => {
      const user = await ctx.db.insert("users", {
        name: "Reader",
        active: true,
        isAdmin: false,
        groupIds: [group],
      });
      const session = await ctx.db.insert("authSessions", {
        userId: user,
        expirationTime: Date.now() + 86400000,
      });
      return user + "|" + session;
    });
    const reader = t.withIdentity({ subject: identity });
    const before = await row("pump");
    await expect(
      execute(admin)({ ...baseline(20 * HOUR, 1), reason: "short" }),
    ).rejects.toMatchObject({
      data: "Provide a baseline source or reason of at least 10 characters.",
    });
    await expect(execute(reader)(baseline(20 * HOUR, 1))).rejects.toMatchObject(
      {
        name: "ConvexError",
        data: "Permission denied.",
      },
    );
    await t.run(async (ctx) => {
      for (const r of await ctx.db.query("management").collect())
        await ctx.db.patch(r._id, { programUuid: "other-program" });
    });
    // The other program's component is not loaded, so a baseline names a
    // record the caller cannot see; the refusal does not say whether it exists.
    await expect(execute(admin)(baseline(20 * HOUR, 1))).rejects.toMatchObject({
      name: "ConvexError",
      data: "This record was changed by someone else. Review the differences.",
    });
    await expect(
      execute(admin)({
        ...common(),
        action: "record.save",
        record: pump(ids.a.uuid, 20 * HOUR),
      }),
    ).rejects.toMatchObject({
      name: "ConvexError",
      data: "Record belongs to another Flight Program.",
    });
    expect(await row("pump")).toEqual(before);
  });
  it("saves a past-dated overhaul, refuses a future one, and logs the service", async () => {
    const { t, ids, admin, execute, row } = await stored();
    const overhaul = {
      ...common(),
      action: "component.service",
      uuid: "pump",
      version: 1,
      operation: "overhaul",
      date: "2026-01-10",
    };
    await execute(admin)(overhaul);
    expect(await row("pump")).toMatchObject({
      timeSinceOverhaul: 0,
      calendarOverhaulDate: "2026-01-10",
      version: 2,
    });
    const audit = await t.run((ctx) => ctx.db.query("audit").collect());
    const entry = audit.find((a) => a.action === "component.service.overhaul");
    expect(entry).toMatchObject({
      entityUuid: "pump",
      actorId: ids.admin,
      reason: overhaul.reason,
      programUuid: "demo-program",
    });
    expect(JSON.parse(entry!.before!)).toMatchObject({
      timeSinceOverhaul: null,
    });
    expect(JSON.parse(entry!.after!)).toMatchObject({
      timeSinceOverhaul: 0,
      calendarOverhaulDate: "2026-01-10",
    });
    await expect(
      execute(admin)({
        ...common(),
        action: "component.service",
        uuid: "pump",
        version: 2,
        operation: "repair",
        date: "2999-01-01",
      }),
    ).rejects.toMatchObject({
      data: "Service date cannot be in the future.",
    });
  });
  it("refuses a past-dated repair of a component installed after that date", async () => {
    const { t, admin, execute, row } = await stored();
    const component = (await row("pump")) as Component;
    const moved = movement(
      component,
      "INSTALL",
      demoSnapshot(),
      "earlier-install",
      "Installed",
      Date.now(),
      "2026-02-01",
    );
    await t.run((ctx) =>
      ctx.db.insert("management", {
        uuid: moved.uuid,
        programUuid: "demo-program",
        aircraftUuid: moved.aircraftUuid,
        kind: "componentMovement",
        payload: JSON.stringify(moved),
      }),
    );
    await expect(
      execute(admin)({
        ...common(),
        action: "component.service",
        uuid: "pump",
        version: 1,
        operation: "repair",
        date: "2026-01-10",
      }),
    ).rejects.toMatchObject({
      data: "This component was installed or removed after 2026-01-10. Correct its times with Set baseline instead.",
    });
    expect(await row("pump")).toEqual(component);
  });
  it("refuses a past-dated overhaul before a baseline that verified the readings", async () => {
    const { admin, execute, row } = await stored();
    await execute(admin)(baseline(40 * HOUR, 1));
    const before = await row("pump");
    await expect(
      execute(admin)({
        ...common(),
        action: "component.service",
        uuid: "pump",
        version: 2,
        operation: "overhaul",
        date: "2026-01-10",
      }),
    ).rejects.toMatchObject({
      data: "This component's readings were set or corrected after 2026-01-10. Correct its times with Set baseline instead.",
    });
    expect(await row("pump")).toEqual(before);
  });
});
