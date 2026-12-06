/**
 * Responsibility: Pins Flightradar24 on the server: one batched call per
 *   refresh, its reservations and refunds (every one tried), its sealed key,
 *   positions only (no stored routes), and the daily sweep of its positions
 *   at 30 days.
 * Layer: Test. convex-test suite with Flightradar24 stubbed; never shipped.
 * Dependencies: convex (collections, tracking, trackingBudget, trackingFleet,
 *   trackingRetention, trackingSettings), src/data/demo.ts,
 *   tests/fixtures (trackingWorld, tracking), src/domain (tracking,
 *   trackingProviders, trackingTypes).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { ActionCtx } from "./_generated/server";
import { flightColumns } from "./collections";
import { callProviderFor } from "./tracking";
import type { Reservation } from "./trackingBudget";
import fr24Positions from "../tests/fixtures/tracking/flightradar24-positions.json";
import { demoSnapshot } from "../src/data/demo";
import {
  DEFAULT_TRACKING_SETTINGS,
  ROUTES_NOT_SERVED_MESSAGE,
  STORAGE_SWEEP_MS,
  TRACKING_OFF_MESSAGE,
} from "../src/domain/tracking";
import { TRACKING_UNAVAILABLE_MESSAGE } from "../src/domain/trackingProviders";
import type {
  TrackingPosition,
  TrackingProvider,
} from "../src/domain/trackingTypes";
import type { Flight } from "../src/domain/model";
import {
  OWNED,
  PROGRAM,
  SECOND as NOT_OWNED,
  TEST_KEY as KEY,
  restoreWorld,
  seedTrackingWorld,
  type TrackingWorld,
} from "../tests/fixtures/trackingWorld";

// The demo program's third aircraft, which the shared world leaves out.
const THIRD = "demo-182";
const FLIGHT = "fr24-flight";
// convex-test functions read the real clock, so ages are counted from the
// time each test starts.
let NOW: number;
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const LIVE = "https://fr24api.flightradar24.com/api/live/flight-positions/full";
// 8 credits a position, in the millionths the usage counter keeps.
const POSITION_CREDITS = 8_000_000;
// Explorer's 30,000 credits a month, $9.
const EXPLORER_CREDITS = 30_000;

let world: TrackingWorld;

beforeEach(async () => {
  world = await seedTrackingWorld();
  NOW = Date.now();
  await world.t.run(async (ctx) => {
    await ctx.db.insert("aircraft", demoSnapshot().aircraft[2]);
    const flight = acceptedFlight();
    await ctx.db.insert("flights", { ...flight, ...flightColumns(flight) });
  });
});
afterEach(restoreWorld);

const refresh = (aircraftUuids: string[]) =>
  world.as("pilot").action(api.trackingFleet.refresh, {
    aircraftUuids,
    programUuid: PROGRAM,
  });
const spent = async () =>
  (await world.t.run((ctx) => ctx.db.query("trackingUsage").collect())).reduce(
    (sum, row) => sum + row.spent,
    0,
  );
const markers = async () =>
  (
    await world.t.run((ctx) => ctx.db.query("trackingLookups").collect())
  ).filter((row) => !row.subject.startsWith("person:"));

describe("Refresh positions with Flightradar24", () => {
  beforeEach(() => switchOnFlightradar24(world));

  it("asks about every stale aircraft in one call, reserving 8 credits for each", async () => {
    const fetcher = stubFlightradar24({ body: fr24Positions });
    const results = await refresh([OWNED, NOT_OWNED, THIRD]);
    expect(fetcher).toHaveBeenCalledTimes(1);
    const [url, init] = fetcher.mock.calls[0];
    expect(String(url)).toBe(
      `${LIVE}?registrations=${encodeURIComponent("N206DF,N208DF,N182DF")}`,
    );
    expect(init?.headers).toMatchObject({
      Authorization: `Bearer ${KEY}`,
      "Accept-Version": "v1",
    });
    expect(init?.redirect).toBe("error");
    expect(results.map((r) => [r.aircraftUuid, r.outcome])).toEqual([
      [OWNED, "looked-up"],
      [NOT_OWNED, "looked-up"],
      [THIRD, "looked-up"],
    ]);
    const found = results.map((r) => ("position" in r ? r.position : "?"));
    expect(found[0]).toMatchObject({
      latitude: 38.9123,
      provider: "flightradar24",
    });
    expect(found[1]).toBeNull();
    expect(found[2]).toMatchObject({ latitude: 39.5701 });
    expect(found[2]).not.toHaveProperty("headingDeg");
    expect(await spent()).toBe(3 * POSITION_CREDITS);
    expect(await markers()).toEqual([]);
  });

  it("refunds every aircraft of the call when credits have run out (402), and refuses each", async () => {
    stubFlightradar24({ status: 402 });
    const results = await refresh([OWNED, NOT_OWNED]);
    expect(results).toEqual([
      {
        aircraftUuid: OWNED,
        outcome: "refused",
        message: TRACKING_UNAVAILABLE_MESSAGE,
      },
      {
        aircraftUuid: NOT_OWNED,
        outcome: "refused",
        message: TRACKING_UNAVAILABLE_MESSAGE,
      },
    ]);
    expect(await spent()).toBe(0);
    expect(await markers()).toEqual([]);
  });

  it("keeps every reservation when the call may have been billed (500)", async () => {
    stubFlightradar24({ status: 500 });
    const results = await refresh([OWNED, NOT_OWNED]);
    expect(results.map((r) => r.outcome)).toEqual(["refused", "refused"]);
    expect(await spent()).toBe(2 * POSITION_CREDITS);
    expect(await markers()).toHaveLength(2);
  });
});

describe("refunding a shared call", () => {
  it("tries every refund when one throws, then names the call's own failure", async () => {
    const reservation = (aircraftUuid: string): Reservation => ({
      aircraftUuid,
      month: "2026-11",
      provider: "flightradar24",
      programUuid: PROGRAM,
      amount: POSITION_CREDITS,
      usd: 2400,
    });
    const refunded: string[] = [];
    // No key stored, so the call fails before any request: refundable.
    const ctx = {
      runQuery: async () => null,
      runMutation: async (_fn: unknown, r: Reservation) => {
        refunded.push(r.aircraftUuid);
        if (r.aircraftUuid === NOT_OWNED) throw new Error("refund lost");
        return null;
      },
    } as unknown as ActionCtx;
    const failure = await callProviderFor(
      ctx,
      [reservation(OWNED), reservation(NOT_OWNED), reservation(THIRD)],
      "position",
      { registrations: ["N206DF", "N208DF", "N182DF"] },
    ).catch((error: unknown) => error);
    expect(refunded).toEqual([OWNED, NOT_OWNED, THIRD]);
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toBe(
      "Refunds failed after a failed flightradar24 position call (no request): 1 of 3.",
    );
    const causes = ((failure as Error).cause as AggregateError).errors;
    expect(causes.map((e: Error) => e.message)).toEqual([
      TRACKING_OFF_MESSAGE,
      "refund lost",
    ]);
  });
});

describe("Flightradar24 serves positions only", () => {
  beforeEach(() => switchOnFlightradar24(world));

  it("looks up one aircraft's position by its registration", async () => {
    const fetcher = stubFlightradar24({ body: fr24Positions });
    const position = await world.as("pilot").action(api.tracking.locate, {
      aircraftUuid: OWNED,
      programUuid: PROGRAM,
    });
    expect(String(fetcher.mock.calls[0][0])).toBe(
      `${LIVE}?registrations=N206DF`,
    );
    expect(position).toMatchObject({ aircraftUuid: OWNED, latitude: 38.9123 });
  });

  it("refuses a route lookup before any call or charge, and still serves a stored route", async () => {
    const fetcher = stubFlightradar24({ body: fr24Positions });
    const route = () =>
      world.as("pilot").action(api.tracking.route, {
        flightUuid: FLIGHT,
        programUuid: PROGRAM,
      });
    await expect(route()).rejects.toThrow(ROUTES_NOT_SERVED_MESSAGE);
    expect(fetcher).not.toHaveBeenCalled();
    expect(await spent()).toBe(0);

    const stored = {
      flightUuid: FLIGHT,
      aircraftUuid: OWNED,
      programUuid: PROGRAM,
      provider: "flightaware" as const,
      fetchedAt: NOW - DAY_MS,
      found: true,
      legs: [],
    };
    await world.t.run((ctx) => ctx.db.insert("flightTracks", stored));
    expect(await route()).toMatchObject({ provider: "flightaware" });
  });

  it("refuses to reserve a flights or track call, so a provider switched mid-route charges nothing", async () => {
    for (const call of ["flights", "track"] as const)
      await expect(
        world.as("pilot").mutation(internal.trackingBudget.reserve, {
          aircraftUuid: OWNED,
          flightUuid: FLIGHT,
          programUuid: PROGRAM,
          call,
          lookup: call === "flights",
        }),
      ).rejects.toThrow(ROUTES_NOT_SERVED_MESSAGE);
    expect(await spent()).toBe(0);
  });

  it("never appends a Flightradar24 route to the stored routes", async () => {
    const track = {
      flightUuid: FLIGHT,
      aircraftUuid: OWNED,
      provider: "flightradar24" as const,
      fetchedAt: NOW,
      found: false,
      legs: [],
    };
    await expect(
      world.t.mutation(internal.tracking.appendTrack, {
        programUuid: PROGRAM,
        track,
      }),
    ).rejects.toThrow("Routes from flightradar24 are never stored.");
    const routes = await world.t.run((ctx) =>
      ctx.db.query("flightTracks").collect(),
    );
    expect(routes).toEqual([]);
  });
});

describe("Flightradar24's settings and key", () => {
  it("seals its key like the others and keeps it out of the change log", async () => {
    await switchOnFlightradar24(world);
    const dump = await world.t.run(async (ctx) => ({
      row: await ctx.db.query("trackingSettings").unique(),
      log: JSON.stringify(await ctx.db.query("audit").collect()),
    }));
    expect(dump.row?.flightradar24Key).toMatch(/^enc:v2:/);
    expect(dump.row?.flightradar24Key).not.toContain(KEY);
    expect(dump.log).not.toContain(KEY);
  });

  it("keeps saved Flightradar24 prices when a form from before it saves", async () => {
    await switchOnFlightradar24(world);
    const custom = {
      ...DEFAULT_TRACKING_SETTINGS.prices.flightradar24,
      position: 9,
    };
    const admin = world.as("admin");
    await admin.mutation(api.trackingSettings.saveSettings, {
      settings: {
        ...flightradar24Settings(2),
        prices: { ...DEFAULT_TRACKING_SETTINGS.prices, flightradar24: custom },
      },
    });
    const { flightradar24: _absent, ...older } =
      DEFAULT_TRACKING_SETTINGS.prices;
    await admin.mutation(api.trackingSettings.saveSettings, {
      settings: { ...flightradar24Settings(3), prices: older },
    });
    const row = await world.t.run((ctx) =>
      ctx.db.query("trackingSettings").unique(),
    );
    expect(row?.settings.prices.flightradar24).toEqual(custom);
  });
});

describe("the storage-limit sweep", () => {
  it("clears Flightradar24 positions a day before 30 days, keeping the row and other providers' positions", async () => {
    const limit = 30 * DAY_MS - STORAGE_SWEEP_MS;
    await world.t.run(async (ctx) => {
      await ctx.db.insert(
        "trackingPositions",
        cached(OWNED, "flightradar24", limit),
      );
      await ctx.db.insert(
        "trackingPositions",
        cached(NOT_OWNED, "flightradar24", limit - HOUR_MS),
      );
      await ctx.db.insert(
        "trackingPositions",
        cached(THIRD, "flightaware", 400 * DAY_MS),
      );
    });
    expect(
      await world.t.mutation(internal.trackingRetention.expirePositions, {}),
    ).toBe(1);
    const rows = await world.t.run((ctx) =>
      ctx.db.query("trackingPositions").collect(),
    );
    const byAircraft = new Map(rows.map((r) => [r.aircraftUuid, r]));
    expect(byAircraft.get(OWNED)?.position).toBeUndefined();
    expect(byAircraft.get(OWNED)?.checkedAt).toBe(NOW - limit);
    expect(byAircraft.get(NOT_OWNED)?.position?.provider).toBe("flightradar24");
    expect(byAircraft.get(THIRD)?.position?.provider).toBe("flightaware");
  });
});

function flightradar24Settings(version: number) {
  return {
    ...DEFAULT_TRACKING_SETTINGS,
    enabled: true,
    provider: "flightradar24" as const,
    monthlyBudget: EXPLORER_CREDITS,
    version,
  };
}

async function switchOnFlightradar24(w: TrackingWorld) {
  const admin = w.as("admin");
  await admin.action(api.trackingSettings.replaceKey, {
    provider: "flightradar24",
    key: KEY,
    version: 0,
  });
  await admin.mutation(api.trackingSettings.saveSettings, {
    settings: flightradar24Settings(1),
  });
}

function acceptedFlight(): Flight {
  return {
    uuid: FLIGHT,
    aircraftUuid: OWNED,
    authorId: "pilot",
    pilotId: "pilot",
    submittedAt: NOW - DAY_MS,
    status: "accepted",
    startTime: new Date(NOW - DAY_MS).toISOString(),
    hobbsOn: 3600,
    landings: 1,
    cycles: 1,
    origin: "KAPA",
    destination: "KPUB",
    operation: "Private (Part 91)",
    flightRules: "VFR",
    remarks: "",
    discrepancy: "",
  };
}

function stubFlightradar24(answer: { body?: unknown; status?: number }) {
  const fetcher = vi.fn<typeof fetch>(async () =>
    answer.status
      ? new Response("{}", { status: answer.status })
      : new Response(JSON.stringify(answer.body)),
  );
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}

function cached(
  aircraftUuid: string,
  provider: TrackingProvider,
  ageMs: number,
) {
  const position: TrackingPosition = {
    aircraftUuid,
    latitude: 39.57,
    longitude: -104.85,
    reportedAt: "2026-10-30T12:00:00Z",
    provider,
    fetchedAt: NOW - ageMs,
  };
  return {
    aircraftUuid,
    programUuid: PROGRAM,
    checkedAt: NOW - ageMs,
    found: true,
    position,
  };
}
