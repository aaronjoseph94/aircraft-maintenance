/**
 * Responsibility: Pins the server's spending limits on paid tracking calls:
 *   the monthly budget and program share, the refresh and daily caps, the
 *   in-flight hold (in a lookup and a refresh), the switch inside the
 *   reservation, and a billed call whose body fails.
 * Layer: Test. convex-test suite with the provider stubbed; never shipped.
 * Dependencies: convex (tracking, trackingFleet, trackingBudget),
 *   tests/fixtures/trackingWorld.ts, src/data/demo.ts, src/domain
 *   (tracking, trackingProviders).
 *
 * The domain predicates have their own tests; these fail when the server
 * stops calling them, and each checks that no provider was asked.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import { demoSnapshot } from "../src/data/demo";
import {
  LOOKUP_IN_PROGRESS_MESSAGE,
  PERSON_DAILY_LIMIT_MESSAGE,
  REFRESH_LIMIT_MESSAGE,
  TRACKING_OFF_MESSAGE,
  budgetUsedUpMessage,
  shareUsedUpMessage,
  trackingMonth,
} from "../src/domain/tracking";
import { TRACKING_UNAVAILABLE_MESSAGE } from "../src/domain/trackingProviders";
import {
  OTHER_PROGRAM,
  OWNED,
  PROGRAM,
  SECOND,
  restoreWorld,
  samplePosition,
  seedTrackingWorld,
  stubProvider,
  switchOn,
  type TrackingWorld,
} from "../tests/fixtures/trackingWorld";

// The default budget, $50, in the stored millionths of a dollar.
const BUDGET_MILLIONTHS = 50_000_000;
// One FlightAware position call at its default price, $0.05.
const POSITION_MILLIONTHS = 50_000;
const FIVE_MINUTES = 5 * 60_000;

let world: TrackingWorld;

beforeEach(async () => {
  world = await seedTrackingWorld();
});
afterEach(restoreWorld);

const locate = () =>
  world
    .as("pilot")
    .action(api.tracking.locate, { aircraftUuid: OWNED, programUuid: PROGRAM });
const later = (ms: number) => vi.setSystemTime(Date.now() + ms);

describe("the monthly budget and program share", () => {
  beforeEach(() => switchOn(world));

  it("refuses a call once the whole budget is spent, before any request", async () => {
    await spend(OTHER_PROGRAM, BUDGET_MILLIONTHS);
    const fetcher = stubProvider();
    await expect(locate()).rejects.toThrow(
      budgetUsedUpMessage(trackingMonth(Date.now())),
    );
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("refuses a call once the program's share is spent, before any request", async () => {
    // Both seeded programs have aircraft, so each holds half the budget.
    await spend(PROGRAM, BUDGET_MILLIONTHS / 2);
    const fetcher = stubProvider();
    await expect(locate()).rejects.toThrow(
      shareUsedUpMessage(trackingMonth(Date.now())),
    );
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe("a person's lookups", () => {
  beforeEach(() => switchOn(world));

  it("refuses a refresh of 11 aircraft, before any request", async () => {
    const extra = await seedAircraft(9);
    const fetcher = stubProvider();
    await expect(
      world.as("pilot").action(api.trackingFleet.refresh, {
        aircraftUuids: [OWNED, SECOND, ...extra],
        programUuid: PROGRAM,
      }),
    ).rejects.toThrow(REFRESH_LIMIT_MESSAGE);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("refuses the 31st uncached lookup of a day, before any request", async () => {
    const fetcher = stubProvider();
    await locate();
    await world.t.run(async (ctx) => {
      const row = await ctx.db
        .query("trackingLookups")
        .withIndex("subject", (q) =>
          q.eq("subject", `person:${world.ids.pilot.userId}`),
        )
        .unique();
      await ctx.db.patch(row!._id, { lookups: 30 });
    });
    fetcher.mockClear();
    later(FIVE_MINUTES);
    await expect(locate()).rejects.toThrow(PERSON_DAILY_LIMIT_MESSAGE);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("holds an aircraft another person is looking up, before any request", async () => {
    await world.t.run((ctx) =>
      ctx.db.insert("trackingLookups", {
        subject: `aircraft:${OWNED}`,
        startedAt: Date.now(),
      }),
    );
    const fetcher = stubProvider();
    await expect(locate()).rejects.toThrow(LOOKUP_IN_PROGRESS_MESSAGE);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("holds it in a refresh too, asking only about the others", async () => {
    await world.t.run((ctx) =>
      ctx.db.insert("trackingLookups", {
        subject: `aircraft:${OWNED}`,
        startedAt: Date.now(),
      }),
    );
    const fetcher = stubProvider();
    const results = await world.as("pilot").action(api.trackingFleet.refresh, {
      aircraftUuids: [OWNED, SECOND],
      programUuid: PROGRAM,
    });
    expect(results[0]).toEqual({
      aircraftUuid: OWNED,
      outcome: "refused",
      message: LOOKUP_IN_PROGRESS_MESSAGE,
    });
    expect(results[1]).toMatchObject({ aircraftUuid: SECOND });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});

describe("the reservation itself", () => {
  it("refuses while tracking is off, whatever checked it before", async () => {
    await expect(
      world.as("pilot").mutation(internal.trackingBudget.reserve, {
        aircraftUuid: OWNED,
        programUuid: PROGRAM,
        call: "position",
        lookup: true,
      }),
    ).rejects.toThrow(TRACKING_OFF_MESSAGE);
  });

  it("keeps the charge and the hold when a body breaks off after a 200", async () => {
    await switchOn(world);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(brokenBody(), { status: 200 })),
    );
    const failure = await locate().catch((error: Error) => error);
    expect(String(failure)).toContain(TRACKING_UNAVAILABLE_MESSAGE);
    expect(String(failure)).not.toContain("connection reset");
    const usage = await world.t.run((ctx) =>
      ctx.db.query("trackingUsage").collect(),
    );
    expect(usage.reduce((sum, u) => sum + u.spentUsd, 0)).toBe(
      POSITION_MILLIONTHS,
    );
    const markers = await world.t.run((ctx) =>
      ctx.db.query("trackingLookups").collect(),
    );
    expect(markers.map((m) => m.subject)).toContain(`aircraft:${OWNED}`);
  });
});

function spend(programUuid: string, spentUsd: number) {
  return world.t.run((ctx) =>
    ctx.db.insert("trackingUsage", {
      month: trackingMonth(Date.now()),
      provider: "flightaware",
      programUuid,
      spent: 0,
      spentUsd,
    }),
  );
}

async function seedAircraft(count: number): Promise<string[]> {
  const [model] = demoSnapshot().aircraft;
  const uuids = Array.from({ length: count }, (_, i) => `extra-${i}`);
  await world.t.run(async (ctx) => {
    for (const [i, uuid] of uuids.entries())
      await ctx.db.insert("aircraft", {
        ...model,
        uuid,
        registration: `N${700 + i}XT`,
      });
  });
  return uuids;
}

// A provider that sends the first bytes of a success, then drops the line.
function brokenBody(): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(
        new TextEncoder().encode(samplePosition().slice(0, 10)),
      );
      controller.error(new TypeError("connection reset"));
    },
  });
}
