/**
 * Responsibility: Pins which flights accepting a held flight loads: a window
 *   when the stored history checks out, and every flight of the aircraft for
 *   each case the bounded replay cannot trust, with what the full replay
 *   stores either way.
 * Layer: Test. convex-test suite; never shipped in the build.
 * Dependencies: convex/schema.ts, convex/workingSet.ts (through the review),
 *   tests/fixtures/flightLine.ts.
 *
 * Each case damages a consistent history the way older rows might be, then
 * accepts a held flight from the oldest part of it.
 */
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import schema from "./schema";
import {
  acceptHeld,
  seedFlightLine,
  LINE_NOW,
  type FlightLine,
} from "../tests/fixtures/flightLine";

const modules = import.meta.glob([
  "./**/*.ts",
  "./_generated/*.js",
  "!./**/*.test.ts",
  "!./**/*.d.ts",
]);
const FLIGHTS = 40;
// Held after the fifth flight, or after the next-to-last one, where the
// window reaches the latest flight.
const EARLY = 4;
const LATE = FLIGHTS - 2;
// The reads of a window: the reviewed flight, the checkpoint, the next one
// and the review's other records, far fewer than the aircraft's flights.
const WINDOW_READS = 20;
const HOUR_SECONDS = 3600;
const HOUR_MS = 3_600_000;
const SEED_TIMEOUT_MS = 30_000;

beforeEach(() => {
  vi.useFakeTimers({ now: LINE_NOW, toFake: ["Date"] });
});
afterEach(() => vi.useRealTimers());

describe("accepting a held flight", () => {
  it(
    "reads a window when the stored history checks out",
    async () => {
      const accepted = await acceptHeld(await line(EARLY));
      expect(accepted.documents).toBeLessThan(WINDOW_READS);
      expect(accepted.stored).toEqual(accepted.expected);
    },
    SEED_TIMEOUT_MS,
  );

  it.each([
    ["a counter change does not say what it changed", EARLY, addLegacyChange],
    ["the checkpoint has no starting readings", EARLY, dropCheckpointStart],
    ["a flight after it does not replay to its start", EARLY, staleNextStart],
    ["the latest flight does not end on the totals", LATE, raiseStoredTach],
    ["a flight lacks its start column", EARLY, dropStartColumn],
    ["the latest flight time names no flight", LATE, moveLatestFlightTime],
  ])(
    "reads every flight when %s",
    async (_case, heldAfter, damage) => {
      const seeded = await line(heldAfter);
      await damage(seeded, heldAfter);
      const accepted = await acceptHeld(seeded);
      expect(accepted.documents).toBeGreaterThanOrEqual(FLIGHTS);
      expect(accepted.stored).toEqual(accepted.expected);
    },
    SEED_TIMEOUT_MS,
  );
});

function line(heldAfter: number): Promise<FlightLine> {
  return seedFlightLine(convexTest(schema, modules), {
    count: FLIGHTS,
    heldAfter,
  });
}

// Stored before 2026-11-03: every counter, with no record of what changed.
async function addLegacyChange({ t, aircraftUuid }: FlightLine) {
  await patchAircraft({ t, aircraftUuid }, (a) => ({
    counterEvents: [
      {
        at: new Date(Date.parse(a.latestFlightAt!) + HOUR_MS).toISOString(),
        meter: a.meter,
        adjustmentSeconds: a.adjustmentSeconds,
        currentHobbs: a.currentHobbs,
        currentTach: a.currentTach,
        cycles: a.cycles,
        landings: a.landings,
      },
    ],
  }));
}

async function dropCheckpointStart(seeded: FlightLine, heldAfter: number) {
  await patchFlight(seeded, heldAfter, () => ({ hobbsOff: undefined }));
}

async function staleNextStart(seeded: FlightLine, heldAfter: number) {
  await patchFlight(seeded, heldAfter + 1, (f) => ({
    hobbsOff: f.hobbsOff! - HOUR_SECONDS,
  }));
}

async function raiseStoredTach(seeded: FlightLine) {
  await patchAircraft(seeded, (a) => ({
    currentTach: a.currentTach + HOUR_SECONDS,
  }));
}

// A row written before the derived columns, which the start index cannot find.
async function dropStartColumn(seeded: FlightLine) {
  await patchFlight(seeded, 1, () => ({ startedAt: undefined }));
}

async function moveLatestFlightTime(seeded: FlightLine) {
  await patchAircraft(seeded, (a) => ({
    latestFlightAt: new Date(
      Date.parse(a.latestFlightAt!) + HOUR_MS,
    ).toISOString(),
  }));
}

async function patchAircraft(
  { t, aircraftUuid }: Pick<FlightLine, "t" | "aircraftUuid">,
  change: (a: NonNullable<Awaited<ReturnType<typeof aircraftRow>>>) => object,
) {
  await t.run(async (ctx) => {
    const row = await aircraftRow(ctx, aircraftUuid);
    await ctx.db.patch(row!._id, change(row!));
  });
}

async function patchFlight(
  { t, flights }: FlightLine,
  index: number,
  change: (f: FlightLine["flights"][number]) => object,
) {
  await t.run(async (ctx) => {
    const row = await ctx.db
      .query("flights")
      .withIndex("uuid", (q) => q.eq("uuid", flights[index].uuid))
      .unique();
    await ctx.db.patch(row!._id, change(row!));
  });
}

function aircraftRow(
  ctx: Parameters<Parameters<FlightLine["t"]["run"]>[0]>[0],
  aircraftUuid: string,
) {
  return ctx.db
    .query("aircraft")
    .withIndex("uuid", (q) => q.eq("uuid", aircraftUuid))
    .unique();
}
