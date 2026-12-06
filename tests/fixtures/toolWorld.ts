/**
 * Responsibility: Seeds a convex-test deployment for the read-tool suites:
 *   the flight-tracking world's two Flight Programs and members, plus the
 *   records every tool reads in each program, a program administrator for
 *   each, and a position in the tracking cache.
 * Layer: Test. Fixture for convex-test suites; never shipped.
 * Dependencies: convex-test, convex/_generated, convex/collections,
 *   convex/memberships, src/data/demo.ts, src/domain (airworthiness,
 *   management, workOrders), tests/fixtures/trackingWorld.
 *
 * Every program's records carry the program's own marker (`marker("A")`), so
 * a test finds another program's record in a result by looking for it.
 * Each program's location also holds a contact, an address and a vendor,
 * and each account a licence number: the details no tool may return.
 */
import type { Id } from "../../convex/_generated/dataModel";
import type { MutationCtx } from "../../convex/_generated/server";
import { encode } from "../../convex/collections";
import { syncMemberships } from "../../convex/memberships";
import { demoSnapshot } from "../../src/data/demo";
import { adSchema, blankAD } from "../../src/domain/airworthiness";
import { recordSchema } from "../../src/domain/management";
import type { Permission } from "../../src/domain/model";
import { workOrderSchema } from "../../src/domain/workOrders";
import {
  OTHER_AIRCRAFT,
  OTHER_PROGRAM,
  OWNED,
  PROGRAM,
  seedTrackingWorld,
  switchOn,
} from "./trackingWorld";

const DAY_MS = 86_400_000;
const HOUR_SECONDS = 3600;
const OVERDUE_ON = "2020-01-01";

/** A program of the tool world: "A" is the demo program, "B" the other. */
export type ProgramName = "A" | "B";

/** What is planted in the world that no tool may return, by purpose. */
export const PLANTED = {
  contact: "stores-contact@example.test",
  phone: "555-010-4242",
  address: "1 Planted Street",
  vendor: "Planted Vendor Co",
  cost: 48271.65,
  licence: "LICENCE-1234567",
  latitude: 38.912399,
  longitude: -104.512345,
} as const;

/** The signed-in members the tool world adds to the tracking world's. */
export type ToolRole = "managerA" | "managerB";

const PROGRAMS: Record<
  ProgramName,
  { programUuid: string; aircraftUuid: string; registration: string }
> = {
  A: { programUuid: PROGRAM, aircraftUuid: OWNED, registration: "N206DF" },
  B: {
    programUuid: OTHER_PROGRAM,
    aircraftUuid: OTHER_AIRCRAFT,
    registration: "N900OP",
  },
};

/**
 * The text every record of a program carries, so another program's record is
 * found in a result by this text.
 *
 * @param program - The program.
 * @returns A marker such as "A-MARK", never a substring of the other's.
 */
export function marker(program: ProgramName): string {
  return `${program}-MARK`;
}

/**
 * The registration of a program's aircraft that carries its records.
 *
 * @param program - The program.
 * @returns The registration, such as "N206DF".
 */
export function registrationOf(program: ProgramName): string {
  return PROGRAMS[program].registration;
}

/**
 * Seeds the tool world.
 *
 * @returns The tracking world, with a client for each of its roles and for
 *   `managerA` and `managerB`, program administrators of each program.
 */
export async function seedToolWorld() {
  const world = await seedTrackingWorld();
  await switchOn(world);
  const managers = await world.t.run(async (ctx) => {
    for (const program of ["A", "B"] as const) await seedRecords(ctx, program);
    return {
      managerA: await seedManager(ctx, "managerA", PROGRAM),
      managerB: await seedManager(ctx, "managerB", OTHER_PROGRAM),
    };
  });
  const all = { ...world.ids, ...managers };
  const as = (role: keyof typeof all) =>
    world.t.withIdentity({ subject: all[role].subject });
  return { ...world, ids: all, as };
}

/** The seeded world, as {@link seedToolWorld} returns it. */
export type ToolWorld = Awaited<ReturnType<typeof seedToolWorld>>;

async function seedManager(
  ctx: MutationCtx,
  name: ToolRole,
  programUuid: string,
) {
  const permissions: Permission[] = [
    "read",
    "flight",
    "discrepancy",
    "resolve",
    "maintenance",
  ];
  const groupId = await ctx.db.insert("groups", {
    programUuid,
    name: `${name} group`,
    programAdmin: true,
    aircraftIds: [],
    permissions,
  });
  const userId = await ctx.db.insert("users", {
    active: true,
    isAdmin: false,
    name,
    email: `${name}@example.test`,
    licenseNumber: PLANTED.licence,
    groupIds: [groupId],
    activeProgramUuid: programUuid,
  });
  await syncMemberships(ctx, userId);
  const session = await ctx.db.insert("authSessions", {
    userId,
    expirationTime: Date.now() + DAY_MS,
  });
  return { userId: userId as Id<"users">, subject: `${userId}|${session}` };
}

async function seedRecords(ctx: MutationCtx, program: ProgramName) {
  const { programUuid, aircraftUuid } = PROGRAMS[program];
  const mark = marker(program);
  await ctx.db.insert("inspections", {
    uuid: `${mark}-inspection`,
    aircraftUuid,
    programUuid,
    reference: `${mark}-INSP`,
    description: `${mark} overdue inspection`,
    dueDate: OVERDUE_ON,
  });
  await ctx.db.insert("discrepancies", {
    uuid: `${mark}-discrepancy`,
    aircraftUuid,
    description: `${mark} grounding report`,
    status: "open",
    authorId: "someone",
    createdAt: Date.now(),
    grounding: true,
  });
  await insertDirective(ctx, program);
  await insertWorkOrder(ctx, program, "OPEN", "open");
  await insertWorkOrder(ctx, program, "DONE", "completed");
  await insertInventory(ctx, program);
  if (program === "A") await insertPosition(ctx, aircraftUuid, programUuid);
}

async function insertDirective(ctx: MutationCtx, program: ProgramName) {
  const { programUuid, aircraftUuid } = PROGRAMS[program];
  const ad = blankAD(aircraftUuid);
  ad.version = 1;
  ad.programUuid = programUuid;
  ad.source.number = `${marker(program)}-AD`;
  ad.source.subject = `${marker(program)} directive`;
  adSchema.parse(ad);
  await ctx.db.insert("airworthiness", {
    uuid: ad.uuid,
    aircraftUuid,
    programUuid,
    payload: JSON.stringify(ad),
  });
}

async function insertWorkOrder(
  ctx: MutationCtx,
  program: ProgramName,
  suffix: string,
  status: "open" | "completed",
) {
  const { aircraftUuid, registration } = PROGRAMS[program];
  const [first] = demoSnapshot().aircraft;
  const order = workOrderSchema.parse({
    uuid: crypto.randomUUID(),
    version: 1,
    number: `${marker(program)}-WO-${suffix}`,
    aircraftUuid,
    dateOpened: "2026-10-01",
    supervisor: "Supervisor",
    scope: `${marker(program)} scope`,
    priority: "routine",
    status,
    completionDate: status === "completed" ? "2026-10-02" : "",
    releaseOutcome: "",
    recordedAt: Date.now(),
    createdBy: "someone",
    aircraft: {
      registration,
      make: first.make,
      model: first.model,
      serial: "SERIAL",
      totalSeconds: HOUR_SECONDS,
      hobbs: HOUR_SECONDS,
      tach: HOUR_SECONDS,
      meter: "hobbs",
      cycles: 1,
    },
    componentReadings: [],
    tasks: [],
  });
  await ctx.db.insert("workOrders", encode("workOrders", order));
}

async function insertInventory(ctx: MutationCtx, program: ProgramName) {
  const mark = marker(program);
  const locationUuid = `${mark}-location`;
  await insertManaged(ctx, program, {
    uuid: locationUuid,
    kind: "location",
    name: `${mark} hangar`,
    address: PLANTED.address,
    contact: `${PLANTED.contact} ${PLANTED.phone}`,
  });
  await insertManaged(ctx, program, {
    ...stockFields(`${mark}-PART-1`, `${mark} oil filter`),
    uuid: `${mark}-stock`,
    locationUuid,
  });
}

/** What {@link addStockRows} adds. */
export interface BulkStock {
  /** How many stock rows to add. */
  count: number;
  /** The length of each row's part number and description. */
  textLength: number;
  /** When set, each row gets its own location, named to this length. */
  locationLength?: number;
}

/**
 * Adds stock rows with long text to a program, so a list tool's result
 * grows past its limits.
 *
 * @param ctx - A mutation context.
 * @param program - The program that holds the rows.
 * @param bulk - How many rows, and how long their text is.
 */
export async function addStockRows(
  ctx: MutationCtx,
  program: ProgramName,
  bulk: BulkStock,
) {
  const mark = marker(program);
  for (let i = 0; i < bulk.count; i++) {
    const text = `${mark}-BULK-${i}-`.padEnd(bulk.textLength, "x");
    const locationUuid = bulk.locationLength
      ? await addLocation(ctx, program, i, bulk.locationLength)
      : `${mark}-location`;
    await insertManaged(ctx, program, {
      ...stockFields(text, text),
      uuid: `${mark}-bulk-${i}`,
      locationUuid,
    });
  }
}

async function addLocation(
  ctx: MutationCtx,
  program: ProgramName,
  index: number,
  length: number,
) {
  const uuid = `${marker(program)}-bulk-location-${index}`;
  const name = `${marker(program)}-SITE-${index}-`.padEnd(length, "x");
  await insertManaged(ctx, program, {
    uuid,
    kind: "location",
    name,
    address: "",
    contact: "",
  });
  return uuid;
}

function stockFields(partNumber: string, description: string) {
  return {
    kind: "stock",
    partNumber,
    alternates: "",
    description,
    category: "part",
    condition: "new",
    quantity: 2,
    minimum: 4,
    vendor: PLANTED.vendor,
    cost: PLANTED.cost,
  };
}

async function insertManaged(
  ctx: MutationCtx,
  program: ProgramName,
  fields: object,
) {
  const { programUuid } = PROGRAMS[program];
  const row = recordSchema.parse({ version: 1, programUuid, ...fields });
  await ctx.db.insert("management", {
    uuid: row.uuid,
    programUuid,
    kind: row.kind,
    payload: JSON.stringify(row),
  });
}

async function insertPosition(
  ctx: MutationCtx,
  aircraftUuid: string,
  programUuid: string,
) {
  const now = Date.now();
  await ctx.db.insert("trackingPositions", {
    aircraftUuid,
    programUuid,
    checkedAt: now,
    found: true,
    position: {
      aircraftUuid,
      latitude: PLANTED.latitude,
      longitude: PLANTED.longitude,
      reportedAt: new Date(now - 60_000).toISOString(),
      provider: "flightaware",
      fetchedAt: now,
    },
  });
}
