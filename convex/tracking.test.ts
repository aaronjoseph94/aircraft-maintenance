/**
 * Responsibility: Pins flight tracking's server side: who may look up a
 *   position, the switch, the shared cache, the budget and refunds, that the
 *   key never leaves the server, who may change the settings, the fleet's
 *   positions and Refresh positions, who gets a stored route, and the
 *   snapshot's tracking part.
 * Layer: Test. convex-test suite with the provider stubbed; never shipped.
 * Dependencies: convex (collections, tracking, trackingFleet,
 *   trackingSettings, operations), tests/fixtures/trackingWorld.ts,
 *   src/domain (model, tracking, trackingProviders).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./_generated/api";
import { flightColumns } from "./collections";
import type { Flight } from "../src/domain/model";
import {
  DEFAULT_TRACKING_SETTINGS,
  TRACKING_OFF_MESSAGE,
} from "../src/domain/tracking";
import { TRACKING_UNAVAILABLE_MESSAGE } from "../src/domain/trackingProviders";
import {
  OTHER_AIRCRAFT,
  OWNED,
  PROGRAM,
  SECOND,
  TEST_KEY,
  restoreWorld,
  seedTrackingWorld,
  stubProvider,
  switchOn,
  type Role,
  type TrackingWorld,
} from "../tests/fixtures/trackingWorld";

const DENIED = "You do not have permission to see tracking for this aircraft.";
const ADMIN_ONLY = "Administrator permission required.";
const SESSION_REQUIRED = "An active account and session are required.";
const STALE_PROGRAM =
  "Flight Program changed. Reopen the form in the correct program.";
const FIVE_MINUTES = 5 * 60_000;
const DAY_MS = 86_400_000;
const FLIGHT = "stored-route-flight";

let world: TrackingWorld;

beforeEach(async () => {
  world = await seedTrackingWorld();
});
afterEach(restoreWorld);

const locate = (role: Role, aircraftUuid = OWNED, programUuid = PROGRAM) =>
  world.as(role).action(api.tracking.locate, { aircraftUuid, programUuid });
const usage = () =>
  world.t.run((ctx) => ctx.db.query("trackingUsage").collect());
const later = (ms: number) => vi.setSystemTime(Date.now() + ms);

describe("locate", () => {
  it("refuses everything while tracking is off, before any call", async () => {
    const fetcher = stubProvider();
    await expect(locate("pilot")).rejects.toThrow(TRACKING_OFF_MESSAGE);
    expect(fetcher).not.toHaveBeenCalled();
  });

  describe("once switched on", () => {
    beforeEach(() => switchOn(world));

    it("asks FlightAware's host once, with the key in its header only, then serves the cache", async () => {
      const fetcher = stubProvider();
      const first = await locate("pilot");
      expect(first).toMatchObject({ aircraftUuid: OWNED, altitudeFt: 8500 });
      expect(fetcher).toHaveBeenCalledTimes(1);
      const [url, init] = fetcher.mock.calls[0];
      expect(String(url).startsWith("https://aeroapi.flightaware.com/")).toBe(
        true,
      );
      expect(String(url)).not.toContain(TEST_KEY);
      expect(new Headers(init?.headers).get("x-apikey")).toBe(TEST_KEY);
      expect(init?.redirect).toBe("error");
      await expect(locate("admin")).resolves.toEqual(first);
      expect(fetcher).toHaveBeenCalledTimes(1);
      later(FIVE_MINUTES);
      await locate("admin");
      expect(fetcher).toHaveBeenCalledTimes(2);
    });

    it("refuses who may not track the aircraft, worded alike for another program's", async () => {
      const fetcher = stubProvider();
      await expect(locate("untracked")).rejects.toThrow(DENIED);
      await expect(locate("owner")).rejects.toThrow(DENIED);
      // A retired board group gives no program, so its member is refused as
      // one with no group is: the program the client names is not theirs.
      await expect(locate("retiredBoard")).rejects.toThrow(STALE_PROGRAM);
      await expect(locate("pilot", OTHER_AIRCRAFT)).rejects.toThrow(DENIED);
      await expect(locate("pilot", "no-such-aircraft")).rejects.toThrow(DENIED);
      await expect(
        world.t.action(api.tracking.locate, {
          aircraftUuid: OWNED,
          programUuid: PROGRAM,
        }),
      ).rejects.toThrow(SESSION_REQUIRED);
      await expect(locate("pilot", OWNED, "other-program")).rejects.toThrow(
        STALE_PROGRAM,
      );
      expect(fetcher).not.toHaveBeenCalled();
    });

    it("makes a person wait a minute between uncached lookups", async () => {
      stubProvider();
      await locate("pilot", OWNED);
      await expect(locate("pilot", SECOND)).rejects.toThrow(
        "Wait a minute before another tracking lookup.",
      );
      later(61_000);
      await expect(locate("pilot", SECOND)).resolves.not.toBeNull();
    });

    it("refunds a call the key was refused for, and keeps one that may have run", async () => {
      stubProvider(401, "Bad key: placeholder");
      await expect(locate("pilot")).rejects.toThrow(
        TRACKING_UNAVAILABLE_MESSAGE,
      );
      expect((await usage()).reduce((sum, u) => sum + u.spent, 0)).toBe(0);
      later(61_000);
      stubProvider(500, "internal detail");
      const failure = await locate("pilot").catch((error: Error) => error);
      expect(String(failure)).not.toContain("internal detail");
      expect((await usage()).reduce((sum, u) => sum + u.spent, 0)).toBe(50_000);
    });

    it("reads an answer that is not JSON, or out of range, as no position", async () => {
      stubProvider(200, "<html>nope</html>");
      await expect(locate("pilot")).rejects.toThrow(
        TRACKING_UNAVAILABLE_MESSAGE,
      );
      later(61_000 + FIVE_MINUTES);
      stubProvider(
        200,
        JSON.stringify({
          flights: [
            {
              last_position: {
                latitude: 123,
                longitude: 0,
                timestamp: new Date().toISOString(),
              },
            },
          ],
        }),
      );
      await expect(locate("pilot", SECOND)).resolves.toBeNull();
    });
  });
});

describe("the settings and keys", () => {
  it("lets only a system administrator save a key or settings", async () => {
    for (const role of ["pilot", "owner", "outsider"] as const) {
      await expect(
        world.as(role).action(api.trackingSettings.replaceKey, {
          provider: "flightaware",
          key: TEST_KEY,
          version: 0,
        }),
      ).rejects.toThrow(ADMIN_ONLY);
      await expect(
        world.as(role).mutation(api.trackingSettings.saveSettings, {
          settings: { ...DEFAULT_TRACKING_SETTINGS, enabled: true },
        }),
      ).rejects.toThrow(ADMIN_ONLY);
    }
  });

  it("seals the key, audits without it, and never sends it to a browser", async () => {
    await switchOn(world);
    const stored = await world.t.run((ctx) =>
      ctx.db.query("trackingSettings").unique(),
    );
    expect(stored?.flightawareKey).toMatch(/^enc:v2:/);
    expect(stored?.flightawareKey).not.toContain(TEST_KEY);
    const audit = await world.t.run((ctx) => ctx.db.query("audit").collect());
    expect(audit.map((a) => a.action)).toEqual(
      expect.arrayContaining([
        "tracking.key.updated",
        "tracking.settings.updated",
      ]),
    );
    expect(JSON.stringify(audit)).not.toContain(TEST_KEY);
    const snapshot = await world.as("admin").query(api.operations.snapshot, {});
    expect(snapshot?.tracking?.status).toMatchObject({
      enabled: true,
      configured: true,
    });
    expect(JSON.stringify(snapshot)).not.toContain(stored?.flightawareKey);
  });

  it("refuses a budget worth more than $50", async () => {
    await expect(
      world.as("admin").mutation(api.trackingSettings.saveSettings, {
        settings: { ...DEFAULT_TRACKING_SETTINGS, monthlyBudget: 51 },
      }),
    ).rejects.toThrow("The monthly tracking budget can't be more than $50.");
  });

  it("takes only whole credits as the budget of a credit provider", async () => {
    const credits = {
      ...DEFAULT_TRACKING_SETTINGS,
      provider: "flightradar24" as const,
    };
    const save = (monthlyBudget: number, version: number) =>
      world.as("admin").mutation(api.trackingSettings.saveSettings, {
        settings: { ...credits, monthlyBudget, version },
      });
    await expect(save(49.5, 0)).rejects.toThrow(
      "Enter the monthly budget as a whole number of credits.",
    );
    await save(30_000, 0);
    const status = (await world.as("admin").query(api.operations.snapshot, {}))
      ?.tracking?.status;
    expect(status).toMatchObject({ unit: "credits", monthlyBudget: 30_000 });
  });
});

describe("the snapshot's tracking part", () => {
  beforeEach(() => switchOn(world));

  it("gives the status to system administrators only, positions to who may track", async () => {
    stubProvider();
    await locate("pilot");
    const pilot = await world.as("pilot").query(api.operations.snapshot, {});
    expect(pilot?.tracking?.status).toBeUndefined();
    expect(pilot?.tracking?.positions.map((p) => p.aircraftUuid)).toEqual([
      OWNED,
    ]);
    const untracked = await world
      .as("untracked")
      .query(api.operations.snapshot, {});
    expect(untracked?.tracking?.positions ?? []).toEqual([]);
    const owner = await world.as("owner").query(api.operations.snapshot, {});
    expect(owner?.tracking).toBeUndefined();
  });
});

describe("All aircraft and Refresh positions", () => {
  beforeEach(() => switchOn(world));

  const positions = (role: Role) =>
    world.as(role).query(api.trackingFleet.positions, {});

  it("lists only aircraft the caller may read, without ids, and never calls a provider", async () => {
    const fetcher = stubProvider();
    await locate("pilot");
    fetcher.mockClear();
    const admin = await positions("admin");
    expect(admin.map((r) => r.registration)).toEqual([
      "N206DF",
      "N208DF",
      "N900OP",
    ]);
    expect((await positions("pilot")).map((r) => r.registration)).toEqual([
      "N206DF",
      "N208DF",
    ]);
    expect((await positions("outsider")).map((r) => r.registration)).toEqual([
      "N900OP",
    ]);
    expect(await positions("untracked")).toEqual([]);
    expect(await positions("owner")).toEqual([]);
    expect(await positions("retiredBoard")).toEqual([]);
    expect(JSON.stringify(admin)).not.toContain(OWNED);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("refuses a whole refresh when one aircraft is not the caller's to track", async () => {
    const fetcher = stubProvider();
    await expect(
      world.as("pilot").action(api.trackingFleet.refresh, {
        aircraftUuids: [OWNED, OTHER_AIRCRAFT],
        programUuid: PROGRAM,
      }),
    ).rejects.toThrow(DENIED);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("refuses a refresh to who may read but not track", async () => {
    const fetcher = stubProvider();
    for (const role of ["untracked", "owner"] as const)
      await expect(
        world.as(role).action(api.trackingFleet.refresh, {
          aircraftUuids: [OWNED],
          programUuid: PROGRAM,
        }),
      ).rejects.toThrow(DENIED);
    await expect(
      world.as("retiredBoard").action(api.trackingFleet.refresh, {
        aircraftUuids: [OWNED],
        programUuid: PROGRAM,
      }),
    ).rejects.toThrow(STALE_PROGRAM);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("refreshes each aircraft once, as one lookup of the person", async () => {
    const fetcher = stubProvider();
    const results = await world.as("pilot").action(api.trackingFleet.refresh, {
      aircraftUuids: [OWNED, SECOND, OWNED],
      programUuid: PROGRAM,
    });
    expect(results.map((r) => r.outcome)).toEqual(["looked-up", "looked-up"]);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});

describe("a stored route", () => {
  beforeEach(async () => {
    await switchOn(world);
    await seedStoredRoute();
  });

  const route = (role: Role) =>
    world
      .as(role)
      .action(api.tracking.route, { flightUuid: FLIGHT, programUuid: PROGRAM });

  it("is served free to who may track, and refused to who may not", async () => {
    const fetcher = stubProvider();
    await expect(route("pilot")).resolves.toMatchObject({ found: true });
    for (const role of ["untracked", "owner"] as const)
      await expect(route(role)).rejects.toThrow(DENIED);
    await expect(route("retiredBoard")).rejects.toThrow(STALE_PROGRAM);
    expect(fetcher).not.toHaveBeenCalled();
  });
});

async function seedStoredRoute() {
  const now = Date.now();
  const flight: Flight = {
    uuid: FLIGHT,
    aircraftUuid: OWNED,
    authorId: "pilot",
    pilotId: "pilot",
    submittedAt: now - DAY_MS,
    status: "accepted",
    startTime: new Date(now - DAY_MS).toISOString(),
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
  await world.t.run(async (ctx) => {
    await ctx.db.insert("flights", { ...flight, ...flightColumns(flight) });
    await ctx.db.insert("flightTracks", {
      flightUuid: FLIGHT,
      aircraftUuid: OWNED,
      programUuid: PROGRAM,
      provider: "flightaware",
      fetchedAt: now,
      found: true,
      legs: [],
    });
  });
}
