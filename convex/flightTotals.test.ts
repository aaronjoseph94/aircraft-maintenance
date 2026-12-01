/**
 * Responsibility: Pins the flight-totals reconcile on stored rows: nothing
 *   reported for a history the app stored, each differing total and
 *   starting reading reported across pages, an aircraft without start
 *   columns reported unchecked, and nothing written.
 * Layer: Test. convex-test suite; never shipped in the build.
 * Dependencies: convex/flightTotals.ts, convex/schema.ts, src/data/demo.ts,
 *   tests/fixtures/flightLine.ts.
 */
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { internal } from "./_generated/api";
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
    "reports each differing total and starting reading, and changes nothing",
    async () => {
      const seeded = await line();
      const { aircraft, flights } = await workspaceOf(
        seeded.t,
        seeded.aircraftUuid,
      );
      const a = aircraft[0];
      const tenth = flights[10];
      await seeded.t.run(async (ctx) => {
        await ctx.db.patch(a._id, {
          landings: a.landings + 7,
          currentHobbs: a.currentHobbs + HOUR_SECONDS,
        });
        await ctx.db.patch(tenth._id, { tachOff: tenth.tachOff! - TENTH_HOUR });
      });
      const damaged = await workspaceOf(seeded.t, seeded.aircraftUuid);
      expect(await reconcile(seeded)).toEqual({
        differing: 1,
        aircraft: [
          {
            uuid: a.uuid,
            registration: a.registration,
            differing: 3,
            first: [
              {
                flightUuid: tenth.uuid,
                field: "tachOff",
                stored: tenth.tachOff! - TENTH_HOUR,
                replayed: tenth.tachOff,
              },
              {
                field: "currentHobbs",
                stored: a.currentHobbs + HOUR_SECONDS,
                replayed: a.currentHobbs,
              },
              {
                field: "landings",
                stored: a.landings + 7,
                replayed: a.landings,
              },
            ],
          },
        ],
      });
      expect(console.error).toHaveBeenCalledWith(
        "Aircraft totals differ from a replay of their flights.",
        { aircraft: 1, first: [a.registration] },
      );
      expect(await workspaceOf(seeded.t, seeded.aircraftUuid)).toEqual(damaged);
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

function line(): Promise<FlightLine> {
  return seedFlightLine(convexTest(schema, modules), {
    count: FLIGHTS,
    heldAfter: 4,
  });
}

function reconcile({ t }: FlightLine) {
  return t.action(internal.flightTotals.reconcile, { pageSize: PAGE_SIZE });
}
