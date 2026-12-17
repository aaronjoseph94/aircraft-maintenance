/**
 * Responsibility: Pins the server's reads of stored tracking: what
 *   `trackingSnapshot` gives before the domain scopes it, and that a
 *   position past its provider's storage limit is never shown.
 * Layer: Test. convex-test suite over the stored cache; never shipped.
 * Dependencies: convex (operations, programContext, trackingFleet,
 *   trackingSnapshot), tests/fixtures/trackingWorld.ts, src/domain
 *   (trackingTypes).
 *
 * The domain's `scopeTracking` filters the snapshot again, so these call
 * the server step directly: a check removed there fails here.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { api } from "./_generated/api";
import { context } from "./programContext";
import { trackingSnapshot } from "./trackingSnapshot";
import type {
  TrackingPosition,
  TrackingProvider,
} from "../src/domain/trackingTypes";
import {
  OWNED,
  PROGRAM,
  restoreWorld,
  seedTrackingWorld,
  switchOn,
  type Role,
  type TrackingWorld,
} from "../tests/fixtures/trackingWorld";

const DAY_MS = 86_400_000;
// Flightradar24's storage rules keep a position at most 30 days (ADR-0021).
const FR24_LIMIT_MS = 30 * DAY_MS;

let world: TrackingWorld;

beforeEach(async () => {
  world = await seedTrackingWorld();
  await switchOn(world);
});
afterEach(restoreWorld);

const serverSnapshot = (role: Role) =>
  world
    .as(role)
    .run(async (ctx) => trackingSnapshot(ctx, await context(ctx), Date.now()));

describe("trackingSnapshot on the server", () => {
  it("gives the status to system administrators only", async () => {
    expect((await serverSnapshot("admin"))?.status).toBeDefined();
    expect((await serverSnapshot("pilot"))?.status).toBeUndefined();
  });

  it("gives positions only of aircraft the caller may track", async () => {
    await storePosition("flightaware", Date.now());
    const pilot = await serverSnapshot("pilot");
    expect(pilot?.positions.map((p) => p.aircraftUuid)).toEqual([OWNED]);
    for (const role of ["untracked", "owner", "retiredBoard"] as const)
      expect((await serverSnapshot(role))?.positions ?? []).toEqual([]);
  });
});

describe("a position past its provider's storage limit", () => {
  it("is withheld from the snapshot and All aircraft though no sweep ran", async () => {
    await storePosition("flightradar24", Date.now() - FR24_LIMIT_MS);
    const snapshot = await world.as("pilot").query(api.operations.snapshot, {});
    expect(snapshot?.tracking?.positions ?? []).toEqual([]);
    const fleet = await world
      .as("pilot")
      .query(api.trackingFleet.positions, {});
    expect(fleet.find((r) => r.registration === "N206DF")?.position).toBeNull();
  });

  it("is shown up to the limit, and always for a provider without one", async () => {
    await storePosition("flightradar24", Date.now() - FR24_LIMIT_MS + DAY_MS);
    const fresh = await world.as("pilot").query(api.operations.snapshot, {});
    expect(fresh?.tracking?.positions).toHaveLength(1);
    await world.t.run(async (ctx) => {
      for (const row of await ctx.db.query("trackingPositions").collect())
        await ctx.db.delete(row._id);
    });
    await storePosition("flightaware", Date.now() - 2 * FR24_LIMIT_MS);
    const kept = await world.as("pilot").query(api.trackingFleet.positions, {});
    expect(
      kept.find((r) => r.registration === "N206DF")?.position,
    ).not.toBeNull();
  });
});

function storePosition(provider: TrackingProvider, fetchedAt: number) {
  const position: TrackingPosition = {
    aircraftUuid: OWNED,
    latitude: 38.9,
    longitude: -104.5,
    reportedAt: new Date(fetchedAt).toISOString(),
    provider,
    fetchedAt,
  };
  return world.t.run((ctx) =>
    ctx.db.insert("trackingPositions", {
      aircraftUuid: OWNED,
      programUuid: PROGRAM,
      checkedAt: fetchedAt,
      found: true,
      position,
    }),
  );
}
