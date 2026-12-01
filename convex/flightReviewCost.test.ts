/**
 * Responsibility: Pins that accepting a held flight reads the same with ten
 *   times the aircraft's flight history around it, and stores what replaying
 *   every flight stores.
 * Layer: Test. convex-test suite; never shipped in the build.
 * Dependencies: convex/operations.ts (submit, reviewFlight), convex/schema.ts,
 *   convex/collections.ts (flightColumns, decodeFlight), src/data/demo.ts
 *   (fixture), src/domain/model.ts (types), tests/fixtures/flightHistory.ts.
 *
 * The load test measured this review growing by about 410 documents a year
 * until it passed Convex's one second (docs/history-paging.md, S9). The
 * counts are convex-test's transaction metrics, as in historyCost.test.ts.
 */
import { convexTest, type TestConvex } from "convex-test";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { api } from "./_generated/api";
import type { MutationCtx } from "./_generated/server";
import schema from "./schema";
import { reviewFlight } from "./operations";
import { decodeFlight, flightColumns } from "./collections";
import { demoSnapshot } from "../src/data/demo";
import type { Aircraft, Flight, FlightInput } from "../src/domain/model";
import type { FlightReview } from "../src/domain/flightReview";
import { reviewInFull } from "../tests/fixtures/flightHistory";

const modules = import.meta.glob([
  "./**/*.ts",
  "./_generated/*.js",
  "!./**/*.test.ts",
  "!./**/*.d.ts",
]);
const NOW = Date.parse("2026-12-01T12:00:00Z");
const FIRST_FLIGHT = Date.parse("2024-01-01T09:00:00Z");
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const FLIGHT_SECONDS = 3600;
// One history and ten times it; the held flight sits after the first tenth,
// so the flights before it and after it both grow tenfold.
const BASE_FLIGHTS = 30;
const SCALES = [1, 10] as const;
const HELD_AFTER_SHARE = 0.1;
const SEED_TIMEOUT_MS = 60_000;

type Handler = (ctx: MutationCtx, args: object) => Promise<unknown>;

interface Measured {
  documents: number;
  indexRanges: number;
  landings: number;
  currentHobbs: number;
  /** What the review stored, and what the full replay stores. */
  stored: StoredState;
  expected: StoredState;
}

/** The aircraft's totals and each flight's status and starting readings. */
interface StoredState {
  totals: Partial<Aircraft>;
  flights: Partial<Flight>[];
}

const measured = new Map<number, Measured>();

beforeAll(async () => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  for (const scale of SCALES) measured.set(scale, await measure(scale));
}, SEED_TIMEOUT_MS);

afterAll(() => vi.useRealTimers());

it("reads the same with ten times the flight history", () => {
  const [one, ten] = SCALES.map((scale) => measured.get(scale)!);
  expect(ten.documents).toBe(one.documents);
  expect(ten.indexRanges).toBe(one.indexRanges);
});

it("stores what replaying every flight stores", () => {
  for (const scale of SCALES) {
    const { stored, expected } = measured.get(scale)!;
    expect(stored).toEqual(expected);
  }
});

it("adds the held flight's landing and leaves the meters at the latest flight", () => {
  for (const scale of SCALES) {
    const flights = BASE_FLIGHTS * scale;
    const opening = demoSnapshot().aircraft[0];
    expect(measured.get(scale)).toMatchObject({
      landings: opening.landings + flights + 1,
      currentHobbs: opening.currentHobbs + flights * FLIGHT_SECONDS,
    });
  }
});

// Seeds the aircraft's history and a held flight, then accepts it inside one
// transaction, so the metrics are the review's own.
async function measure(scale: number): Promise<Measured> {
  const t = convexTest(schema, modules);
  const { admin, held } = await seedHistory(t, BASE_FLIGHTS * scale);
  const review: FlightReview = {
    uuid: held.uuid,
    decision: "accept",
    reason: "Paper log checked against the tech log.",
    input: held.input,
  };
  const full = reviewInFull(
    { ...demoSnapshot(), ...(await workspaceOf(t, held.input.aircraftUuid)) },
    review,
  );
  const reads = await admin.mutation(async (ctx) => {
    await (reviewFlight as unknown as { _handler: Handler })._handler(ctx, {
      ...review,
      programUuid: "demo-program",
      requestUuid: crypto.randomUUID(),
    });
    return ctx.meta.getTransactionMetrics();
  });
  const after = await workspaceOf(t, held.input.aircraftUuid);
  return {
    documents: reads.documentsRead.used,
    indexRanges: reads.databaseQueries.used,
    landings: after.aircraft[0].landings,
    currentHobbs: after.aircraft[0].currentHobbs,
    stored: storedState(after.aircraft[0], after.flights),
    expected: storedState(full.aircraft, full.flights),
  };
}

// The aircraft and its flights as the domain holds them.
function workspaceOf(t: TestConvex<typeof schema>, aircraftUuid: string) {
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

async function seedHistory(t: TestConvex<typeof schema>, count: number) {
  const opening = demoSnapshot().aircraft[0];
  const ids = await t.run(async (ctx) => {
    await ctx.db.insert("programs", demoSnapshot().programs![0]);
    const adminId = await ctx.db.insert("users", {
      name: "Admin",
      email: "admin@example.test",
      active: true,
      isAdmin: true,
      groupIds: [],
    });
    const session = await ctx.db.insert("authSessions", {
      userId: adminId,
      expirationTime: NOW + DAY_MS,
    });
    return { adminId, session };
  });
  const input = (i: number): FlightInput => ({
    aircraftUuid: opening.uuid,
    pilotId: ids.adminId,
    startTime: new Date(FIRST_FLIGHT + i * DAY_MS).toISOString(),
    hobbsOn: opening.currentHobbs + (i + 1) * FLIGHT_SECONDS,
    tachOn: opening.currentTach + (i + 1) * FLIGHT_SECONDS,
    landings: 1,
    cycles: 1,
    origin: "AAA",
    destination: "BBB",
    operation: "Private (Part 91)",
    flightRules: "VFR",
    remarks: "",
    discrepancy: "",
  });
  await t.run(async (ctx) => {
    for (let i = 0; i < count; i++) {
      const flight = {
        ...input(i),
        uuid: crypto.randomUUID(),
        authorId: ids.adminId,
        submittedAt: FIRST_FLIGHT + i * DAY_MS + HOUR_MS,
        status: "accepted" as const,
        hobbsOff: opening.currentHobbs + i * FLIGHT_SECONDS,
        tachOff: opening.currentTach + i * FLIGHT_SECONDS,
      };
      await ctx.db.insert("flights", { ...flight, ...flightColumns(flight) });
    }
    await ctx.db.insert("aircraft", {
      ...opening,
      currentHobbs: opening.currentHobbs + count * FLIGHT_SECONDS,
      currentTach: opening.currentTach + count * FLIGHT_SECONDS,
      landings: opening.landings + count,
      cycles: opening.cycles + count,
      latestFlightAt: input(count - 1).startTime,
      version: count,
    });
  });
  const admin = t.withIdentity({ subject: `${ids.adminId}|${ids.session}` });
  const before = input(Math.floor(count * HELD_AFTER_SHARE));
  // Logged late with the readings of the flight before it, as the load test
  // does: held as backdated.
  const heldInput: FlightInput = {
    ...before,
    startTime: new Date(Date.parse(before.startTime) + 2 * HOUR_MS)
      .toISOString()
      .replace(".000Z", "Z"),
    tachOn: before.tachOn,
    remarks: "Late entry found in the paper log",
  };
  const uuid = crypto.randomUUID();
  const submitted = await admin.mutation(api.operations.submit, {
    operation: {
      programUuid: "demo-program",
      kind: "flight",
      uuid,
      authorId: ids.adminId,
      baseVersion: count,
      input: heldInput,
    },
  });
  expect(submitted).toEqual({ status: "review" });
  return { admin, held: { uuid, input: heldInput } };
}
