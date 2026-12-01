/**
 * Responsibility: Pins what accepting a held flight costs: the same reads with
 *   ten times the aircraft's history around it, a bounded number of replays
 *   when a meter it moves is never read again, and what replaying every
 *   flight stores.
 * Layer: Test. convex-test suite; never shipped in the build.
 * Dependencies: convex/schema.ts, src/data/demo.ts, src/domain/flightReplay.ts
 *   (counted), tests/fixtures/flightLine.ts.
 *
 * The load test measured this review growing by about 410 documents a year
 * until it passed Convex's one second (docs/history-paging.md, S9). The
 * counts are convex-test's transaction metrics, as in historyCost.test.ts.
 */
import { convexTest } from "convex-test";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import schema from "./schema";
import { demoSnapshot } from "../src/data/demo";
import {
  acceptHeld,
  seedFlightLine,
  LINE_NOW,
  type Accepted,
} from "../tests/fixtures/flightLine";

// Counts the bounded replays the loader and the review run.
const replays = vi.hoisted(() => ({ count: 0 }));
vi.mock("../src/domain/flightReplay", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../src/domain/flightReplay")>();
  return {
    ...actual,
    replayFromCheckpoint: (
      ...args: Parameters<typeof actual.replayFromCheckpoint>
    ) => {
      replays.count++;
      return actual.replayFromCheckpoint(...args);
    },
  };
});

const modules = import.meta.glob([
  "./**/*.ts",
  "./_generated/*.js",
  "!./**/*.test.ts",
  "!./**/*.d.ts",
]);
const FLIGHT_SECONDS = 3600;
// One history and ten times it; the held flight sits after the first tenth,
// so the flights before it and after it both grow tenfold.
const BASE_FLIGHTS = 30;
const SCALES = [1, 10] as const;
const HELD_AFTER_SHARE = 0.1;
// Flights after the held one that never read its tach again: the loader
// once replayed after each of them, quadratic in their number.
const UNREAD_TACH_FLIGHTS = 400;
const TENTH_HOUR = 360;
const SEED_TIMEOUT_MS = 120_000;

const measured = new Map<number, Accepted>();
let unreadTach: Accepted & { replays: number };

beforeAll(async () => {
  vi.useFakeTimers({ now: LINE_NOW, toFake: ["Date"] });
  for (const scale of SCALES) measured.set(scale, await measure(scale));
  unreadTach = await measureUnreadTach();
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
    expect(measured.get(scale)!.aircraft).toMatchObject({
      landings: opening.landings + flights + 1,
      currentHobbs: opening.currentHobbs + flights * FLIGHT_SECONDS,
    });
  }
});

// A held flight logs tach after flight 1, and no later flight logs it, so
// the window runs to the latest flight. The loader asks the replay again only
// at doubling counts of later flights, once after the last, once after
// reading the latest instant whole, and the review asks once more.
it("replays a logarithmic number of times when a meter it moves is not read again", () => {
  const asks = Math.ceil(Math.log2(UNREAD_TACH_FLIGHTS)) + 1;
  expect(unreadTach.replays).toBeLessThanOrEqual(asks + 3);
  expect(unreadTach.documents).toBeGreaterThan(UNREAD_TACH_FLIGHTS);
  expect(unreadTach.stored).toEqual(unreadTach.expected);
});

function measure(scale: number): Promise<Accepted> {
  const count = BASE_FLIGHTS * scale;
  const heldAfter = Math.floor(count * HELD_AFTER_SHARE);
  return seedAndAccept({ count, heldAfter });
}

async function measureUnreadTach() {
  const accepted = await seedAndAccept({
    count: UNREAD_TACH_FLIGHTS + 2,
    heldAfter: 1,
    withoutTach: (i) => i > 1,
    heldTachSeconds: TENTH_HOUR,
  });
  return { ...accepted, replays: replays.count };
}

async function seedAndAccept(
  options: Parameters<typeof seedFlightLine>[1],
): Promise<Accepted> {
  const line = await seedFlightLine(convexTest(schema, modules), options);
  replays.count = 0;
  return acceptHeld(line);
}
