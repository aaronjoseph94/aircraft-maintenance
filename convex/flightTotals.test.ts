/**
 * Responsibility: Pins the flight-totals reconcile on stored rows: nothing
 *   reported for a history the app stored, each of the nine totals and a
 *   differing starting reading reported apart across pages, an aircraft
 *   without start columns reported unchecked, and no row of any table
 *   written.
 * Layer: Test. convex-test suite; never shipped in the build.
 * Dependencies: convex/flightTotals.ts, convex/schema.ts, src/data/demo.ts,
 *   tests/fixtures/flightLine.ts.
 */
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { internal } from "./_generated/api";
import type { Doc, TableNames } from "./_generated/dataModel";
import schema from "./schema";
import { demoSnapshot } from "../src/data/demo";
import {
  seedFlightLine,
  workspaceOf,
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
// Pages of seven flights, so a reconcile crosses several.
const PAGE_SIZE = 7;
const HOUR_SECONDS = 3600;
const TENTH_HOUR = 360;
const TOTALS = [
  "currentHobbs",
  "currentTach",
  "currentCyclicHobbs",
  "currentFlightTimeLog",
  "landings",
  "cycles",
  "meter",
  "adjustmentSeconds",
  "latestFlightAt",
] as const;
// The time source and adjustment the aircraft was created with, which the
// stored ones are then checked against.
const RECORDED_SOURCE = {
  baselineMeter: "hobbs",
  baselineAdjustmentSeconds: 0,
} as const;
const SEED_TIMEOUT_MS = 30_000;

beforeEach(() => {
  vi.useFakeTimers({ now: LINE_NOW, toFake: ["Date"] });
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the flight-totals reconcile", () => {
  it(
    "reports nothing for a history the app stored, or an aircraft never flown",
    async () => {
      const seeded = await line();
      await seeded.t.run((ctx) =>
        ctx.db.insert("aircraft", demoSnapshot().aircraft[1]),
      );
      expect(await reconcile(seeded)).toEqual({ differing: 0, aircraft: [] });
      expect(console.error).not.toHaveBeenCalled();
    },
    SEED_TIMEOUT_MS,
  );

  it(
    "reports every differing total apart from the starting readings",
    async () => {
      const seeded = await line();
      const { aircraft, flights } = await workspaceOf(
        seeded.t,
        seeded.aircraftUuid,
      );
      const a = aircraft[0];
      const tenth = flights[10];
      const wrong = wrongTotals(a);
      await seeded.t.run(async (ctx) => {
        await ctx.db.patch(a._id, { ...wrong, ...RECORDED_SOURCE });
        await ctx.db.patch(tenth._id, { tachOff: tenth.tachOff! - TENTH_HOUR });
      });
      expect(await reconcile(seeded)).toEqual({
        differing: 1,
        aircraft: [
          {
            uuid: a.uuid,
            registration: a.registration,
            totals: TOTALS.map((field) => ({
              field,
              stored: wrong[field],
              replayed: a[field] ?? null,
            })),
            startingReadings: 1,
            firstStartingReadings: [
              {
                flightUuid: tenth.uuid,
                field: "tachOff",
                stored: tenth.tachOff! - TENTH_HOUR,
                replayed: tenth.tachOff,
              },
            ],
          },
        ],
      });
      expect(console.error).toHaveBeenCalledWith(
        "Aircraft totals differ from a replay of their flights.",
        { aircraft: 1, first: [a.registration] },
      );
    },
    SEED_TIMEOUT_MS,
  );

  it(
    "writes nothing to any table",
    async () => {
      const seeded = await line();
      const a = (await workspaceOf(seeded.t, seeded.aircraftUuid)).aircraft[0];
      await seeded.t.run((ctx) =>
        ctx.db.patch(a._id, { landings: a.landings + 7 }),
      );
      const before = await everyRow(seeded);
      expect((await reconcile(seeded)).differing).toBe(1);
      expect(await everyRow(seeded)).toEqual(before);
    },
    SEED_TIMEOUT_MS,
  );

  it(
    "reports an aircraft unchecked while a flight lacks its start column",
    async () => {
      const seeded = await line();
      const { aircraft, flights } = await workspaceOf(
        seeded.t,
        seeded.aircraftUuid,
      );
      await seeded.t.run((ctx) =>
        ctx.db.patch(flights[3]._id, { startedAt: undefined }),
      );
      const result = await reconcile(seeded);
      expect(result.aircraft).toEqual([
        expect.objectContaining({
          uuid: aircraft[0].uuid,
          unchecked: expect.stringContaining(
            "migrations:backfillHistoryColumns",
          ),
        }),
      ]);
    },
    SEED_TIMEOUT_MS,
  );
});

// Each of the nine totals stored wrong. A total the replay leaves unset (the
// collective hourmeter, the flight time log) is stored set.
function wrongTotals(a: Doc<"aircraft">) {
  return {
    currentHobbs: a.currentHobbs + HOUR_SECONDS,
    currentTach: a.currentTach + HOUR_SECONDS,
    currentCyclicHobbs: 500 * HOUR_SECONDS,
    currentFlightTimeLog: 700 * HOUR_SECONDS,
    landings: a.landings + 7,
    cycles: a.cycles + 7,
    meter: "tach" as const,
    adjustmentSeconds: a.adjustmentSeconds + TENTH_HOUR,
    latestFlightAt: new Date(
      Date.parse(a.latestFlightAt!) + HOUR_SECONDS * 1000,
    ).toISOString(),
  };
}

// Every row of every table, as JSON.
function everyRow({ t }: FlightLine) {
  return t.run(async (ctx) => {
    const tables = Object.keys(schema.tables) as TableNames[];
    const rows = await Promise.all(
      tables.map((table) => ctx.db.query(table).collect()),
    );
    return JSON.stringify(rows);
  });
}

function line(): Promise<FlightLine> {
  return seedFlightLine(convexTest(schema, modules), {
    count: FLIGHTS,
    heldAfter: 4,
  });
}

function reconcile({ t }: FlightLine) {
  return t.action(internal.flightTotals.reconcile, { pageSize: PAGE_SIZE });
}
