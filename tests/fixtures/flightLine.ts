/**
 * Responsibility: Seeds a convex-test database with one aircraft flown once a
 *   day and a flight logged late among them and held, accepts it in one
 *   transaction, and reads back what it stored beside the full replay's.
 * Layer: Test. Fixture for convex-test suites; never shipped in the build.
 * Dependencies: convex-test, convex (_generated, schema, operations,
 *   collections), src/data/demo.ts, src/domain (flights, flightReview,
 *   model), tests/fixtures/flightHistory.ts.
 *
 * The flights are applied as the server applies them, so the history is what
 * the server would hold; a suite then damages it where it means to.
 */
import type { TestConvex } from "convex-test";
import { api } from "../../convex/_generated/api";
import type { MutationCtx } from "../../convex/_generated/server";
import type schema from "../../convex/schema";
import { reviewFlight } from "../../convex/operations";
import { decodeFlight, flightColumns } from "../../convex/collections";
import { demoSnapshot } from "../../src/data/demo";
import { applyFlight } from "../../src/domain/flights";
import type { FlightReview } from "../../src/domain/flightReview";
import type { Aircraft, Flight, FlightInput } from "../../src/domain/model";
import { reviewInFull } from "./flightHistory";

/** The clock the suites fake while seeding and reviewing. */
export const LINE_NOW = Date.parse("2026-12-01T12:00:00Z");
const FIRST_FLIGHT = Date.parse("2024-01-01T09:00:00Z");
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const FLIGHT_SECONDS = 3600;
const PROGRAM = "demo-program";

type Db = TestConvex<typeof schema>;
type Admin = ReturnType<Db["withIdentity"]>;
type Handler = (ctx: MutationCtx, args: object) => Promise<unknown>;

/** The history a suite asks for. */
export interface LineOptions {
  /** Flights flown, one a day, an hour each, one landing and one cycle. */
  count: number;
  /** The index of the flight the held one is logged two hours after. */
  heldAfter: number;
  /** Which flights log no tach. */
  withoutTach?: (index: number) => boolean;
  /** Seconds the held flight's tach reads past that flight's. */
  heldTachSeconds?: number;
}

/** A seeded history, its held flight's review, and the admin who reviews. */
export interface FlightLine {
  t: Db;
  admin: Admin;
  aircraftUuid: string;
  /** The flights as stored, in creation order. */
  flights: Flight[];
  review: FlightReview;
}

/** What accepting the held flight read and stored, beside the full replay. */
export interface Accepted {
  documents: number;
  indexRanges: number;
  aircraft: Aircraft;
  stored: StoredState;
  expected: StoredState;
}

/** The aircraft's totals and each flight's status and starting readings. */
export interface StoredState {
  totals: Partial<Aircraft>;
  flights: Partial<Flight>[];
}

/**
 * Seeds the demo program, a system administrator, the aircraft and its
 * flights, then submits the held flight. Call with `Date` faked to LINE_NOW.
 *
 * @returns The history and the review that accepts the held flight as logged.
 */
export async function seedFlightLine(
  t: Db,
  options: LineOptions,
): Promise<FlightLine> {
  const adminId = await seedAdministrator(t);
  const { flights, aircraft } = flyLine(adminId.id, options);
  await t.run(async (ctx) => {
    for (const flight of flights)
      await ctx.db.insert("flights", { ...flight, ...flightColumns(flight) });
    await ctx.db.insert("aircraft", aircraft);
  });
  const admin = t.withIdentity({ subject: adminId.subject });
  const review = await submitHeld(admin, adminId.id, aircraft, {
    flight: flights[options.heldAfter],
    tachSeconds: options.heldTachSeconds ?? 0,
  });
  return { t, admin, aircraftUuid: aircraft.uuid, flights, review };
}

/**
 * Accepts the held flight in one transaction, so the metrics are the
 * review's own, after replaying every flight of what is stored then.
 *
 * @returns What it read and stored, and what the full replay stores.
 * @throws What operations:reviewFlight throws.
 */
export async function acceptHeld(line: FlightLine): Promise<Accepted> {
  const { t, admin, aircraftUuid, review } = line;
  const before = await workspaceOf(t, aircraftUuid);
  const full = reviewInFull({ ...demoSnapshot(), ...before }, review);
  const metrics = await admin.mutation(async (ctx) => {
    await (reviewFlight as unknown as { _handler: Handler })._handler(ctx, {
      ...review,
      programUuid: PROGRAM,
      requestUuid: crypto.randomUUID(),
    });
    return ctx.meta.getTransactionMetrics();
  });
  const after = await workspaceOf(t, aircraftUuid);
  return {
    documents: metrics.documentsRead.used,
    indexRanges: metrics.databaseQueries.used,
    aircraft: after.aircraft[0],
    stored: storedState(after.aircraft[0], after.flights),
    expected: storedState(full.aircraft, full.flights),
  };
}

/**
 * The aircraft and its flights as the domain holds them.
 */
export function workspaceOf(t: Db, aircraftUuid: string) {
  return t.run(async (ctx) => {
    const aircraft = await ctx.db
      .query("aircraft")
      .withIndex("uuid", (q) => q.eq("uuid", aircraftUuid))
      .unique();
    const flights = await ctx.db
      .query("flights")
      .withIndex("aircraft", (q) => q.eq("aircraftUuid", aircraftUuid))
      .collect();
    return { aircraft: [aircraft!], flights: flights.map(decodeFlight) };
  });
}

async function seedAdministrator(t: Db) {
  return t.run(async (ctx) => {
    await ctx.db.insert("programs", demoSnapshot().programs![0]);
    const id = await ctx.db.insert("users", {
      name: "Admin",
      email: "admin@example.test",
      active: true,
      isAdmin: true,
      groupIds: [],
    });
    const session = await ctx.db.insert("authSessions", {
      userId: id,
      expirationTime: LINE_NOW + DAY_MS,
    });
    return { id, subject: `${id}|${session}` };
  });
}

// N206's flights, each applied as the server applies a flight after the latest.
function flyLine(pilotId: string, options: LineOptions) {
  let aircraft = demoSnapshot().aircraft[0];
  const flights: Flight[] = [];
  for (let i = 0; i < options.count; i++) {
    const input = lineInput(aircraft, pilotId, FIRST_FLIGHT + i * DAY_MS);
    if (options.withoutTach?.(i)) delete input.tachOn;
    flights.push({
      ...input,
      uuid: crypto.randomUUID(),
      authorId: pilotId,
      submittedAt: Date.parse(input.startTime) + HOUR_MS,
      status: "accepted",
      hobbsOff: aircraft.currentHobbs,
      tachOff: aircraft.currentTach,
    });
    aircraft = applyFlight(aircraft, input);
  }
  return { flights, aircraft };
}

function lineInput(a: Aircraft, pilotId: string, start: number): FlightInput {
  return {
    aircraftUuid: a.uuid,
    pilotId,
    startTime: new Date(start).toISOString(),
    hobbsOn: a.currentHobbs + FLIGHT_SECONDS,
    tachOn: a.currentTach + FLIGHT_SECONDS,
    landings: 1,
    cycles: 1,
    origin: "AAA",
    destination: "BBB",
    operation: "Private (Part 91)",
    flightRules: "VFR",
    remarks: "",
    discrepancy: "",
  };
}

// Logged two hours after `flight` with its closing readings (tach moved by
// `tachSeconds`), against the aircraft's current version: held as backdated.
async function submitHeld(
  admin: Admin,
  pilotId: string,
  aircraft: Aircraft,
  { flight, tachSeconds }: { flight: Flight; tachSeconds: number },
): Promise<FlightReview> {
  const input: FlightInput = {
    ...lineInput(aircraft, pilotId, Date.parse(flight.startTime) + 2 * HOUR_MS),
    hobbsOn: flight.hobbsOn,
    tachOn: (flight.tachOn ?? flight.tachOff!) + tachSeconds,
    remarks: "Late entry found in the paper log",
  };
  const uuid = crypto.randomUUID();
  const submitted = await admin.mutation(api.operations.submit, {
    operation: {
      programUuid: PROGRAM,
      kind: "flight",
      uuid,
      authorId: pilotId,
      baseVersion: aircraft.version,
      input,
    },
  });
  if (submitted?.status !== "review")
    throw new Error(`The late flight was ${submitted?.status}, not held.`);
  const reason = "Paper log checked against the tech log.";
  return { uuid, decision: "accept", reason, input };
}

function storedState(aircraft: Aircraft, flights: Flight[]): StoredState {
  const { currentHobbs, currentTach, landings, cycles, latestFlightAt } =
    aircraft;
  return {
    totals: { currentHobbs, currentTach, landings, cycles, latestFlightAt },
    flights: flights.map(({ uuid, status, startTime, hobbsOff, tachOff }) => ({
      uuid,
      status,
      startTime,
      hobbsOff,
      tachOff,
    })),
  };
}
