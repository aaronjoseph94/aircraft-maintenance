/**
 * Responsibility: Seeds a convex-test deployment for the flight-tracking
 *   suites: two Flight Programs, their aircraft, a signed-in member for each
 *   role, tracking switched on with a test key, and a stubbed provider.
 * Layer: Test. Fixture for convex-test suites; never shipped.
 * Dependencies: convex-test, vitest, convex/schema.ts, convex/_generated,
 *   src/data/demo.ts (seed), src/domain/tracking.ts,
 *   tests/fixtures/alertProgram.ts (modules).
 *
 * No test reaches a real provider: fetch is replaced by a mock that answers
 * with a FlightAware-shaped sample, and the key is a placeholder.
 */
import { convexTest, type TestConvex } from "convex-test";
import { vi } from "vitest";
import schema from "../../convex/schema";
import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { demoSnapshot } from "../../src/data/demo";
import type { Permission } from "../../src/domain/model";
import { DEFAULT_TRACKING_SETTINGS } from "../../src/domain/tracking";
import { modules } from "./alertProgram";

const DAY_MS = 86_400_000;

/** The demo program, whose members track its aircraft. */
export const PROGRAM = "demo-program";
/** A second program with its own aircraft. */
export const OTHER_PROGRAM = "other-program";
/** The demo program's aircraft the pilot tracks. */
export const OWNED = "demo-206";
/** A second aircraft of the demo program. */
export const SECOND = "demo-208";
/** The other program's aircraft. */
export const OTHER_AIRCRAFT = "other-900";
/** A placeholder provider key: long enough for the key rules, never real. */
export const TEST_KEY = "placeholder-key-0123456789";

// Any 32 bytes do: the tests seal and open with the same key.
const TEST_ENCRYPTION_KEY = btoa(
  String.fromCharCode(...Array.from({ length: 32 }, (_, i) => i)),
);

/** The signed-in members the world seeds. */
export type Role =
  "admin" | "pilot" | "untracked" | "owner" | "retiredBoard" | "outsider";

type Convex = TestConvex<typeof schema>;

interface MemberSeed {
  programUuid: string;
  isAdmin?: boolean;
  permissions: Permission[];
  owner?: boolean;
  board?: boolean;
  aircraftIds?: string[];
}

const MEMBERS: Record<Role, MemberSeed> = {
  admin: { programUuid: PROGRAM, isAdmin: true, permissions: ["read"] },
  pilot: { programUuid: PROGRAM, permissions: ["read", "tracking"] },
  untracked: {
    programUuid: PROGRAM,
    permissions: ["read", "flight", "maintenance"],
  },
  owner: {
    programUuid: PROGRAM,
    permissions: ["read"],
    owner: true,
    aircraftIds: [OWNED],
  },
  retiredBoard: { programUuid: PROGRAM, permissions: ["read"], board: true },
  outsider: { programUuid: OTHER_PROGRAM, permissions: ["read", "tracking"] },
};

/**
 * Seeds the tracking world: the demo program with its first two aircraft,
 * the other program with one, and a member with a session for each role.
 *
 * @returns The deployment, a client per role, and each role's user id.
 */
export async function seedTrackingWorld() {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.stubEnv("CREDENTIALS_ENCRYPTION_KEY", TEST_ENCRYPTION_KEY);
  const t: Convex = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    const demo = demoSnapshot();
    const [first, second] = demo.aircraft;
    await ctx.db.insert("programs", demo.programs![0]);
    await ctx.db.insert("programs", {
      ...demo.programs![0],
      uuid: OTHER_PROGRAM,
      name: "Other program",
    });
    await ctx.db.insert("aircraft", first);
    await ctx.db.insert("aircraft", second);
    await ctx.db.insert("aircraft", {
      ...second,
      uuid: OTHER_AIRCRAFT,
      registration: "N900OP",
      programUuid: OTHER_PROGRAM,
    });
    const seeded = {} as Record<Role, { userId: Id<"users">; subject: string }>;
    for (const [role, seed] of Object.entries(MEMBERS) as [Role, MemberSeed][])
      seeded[role] = await seedMember(ctx, role, seed);
    return seeded;
  });
  await t.mutation(internal.memberships.backfill, {});
  const as = (role: Role) => t.withIdentity({ subject: ids[role].subject });
  return { t, ids, as };
}

/** The seeded world, as {@link seedTrackingWorld} returns it. */
export type TrackingWorld = Awaited<ReturnType<typeof seedTrackingWorld>>;

/**
 * Adds a signed-in member of the demo program who holds no group: what a
 * retired board group's only member must be indistinguishable from
 * (ADR-0026).
 *
 * @param world - The seeded world, or any world built on it.
 * @returns A client signed in as that member.
 */
export async function addNoGroupMember(world: Pick<TrackingWorld, "t">) {
  const subject = await world.t.run(async (ctx) => {
    const userId = await ctx.db.insert("users", {
      active: true,
      isAdmin: false,
      name: "no group",
      email: "no-group@example.test",
      groupIds: [],
      activeProgramUuid: PROGRAM,
    });
    const session = await ctx.db.insert("authSessions", {
      userId,
      expirationTime: Date.now() + DAY_MS,
    });
    return `${userId}|${session}`;
  });
  return world.t.withIdentity({ subject });
}

/** Undoes the fixture's fake clock, environment and fetch stub. */
export function restoreWorld() {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
}

/**
 * Switches tracking on as a system administrator would: FlightAware, the
 * test key, the default budget and prices.
 */
export async function switchOn(world: TrackingWorld) {
  const admin = world.as("admin");
  await admin.action(api.trackingSettings.replaceKey, {
    provider: "flightaware",
    key: TEST_KEY,
    version: 0,
  });
  await admin.mutation(api.trackingSettings.saveSettings, {
    settings: { ...DEFAULT_TRACKING_SETTINGS, enabled: true, version: 1 },
  });
}

/**
 * Replaces fetch with a mock answering every request like FlightAware's
 * position search: one airborne aircraft, reported a minute ago.
 *
 * @param status - The HTTP status to answer with.
 * @param body - The answer's text; a sample position by default.
 * @returns The fetch mock, to inspect the requests made.
 */
export function stubProvider(status = 200, body = samplePosition()) {
  const request = vi
    .fn<typeof fetch>()
    .mockImplementation(async () => new Response(body, { status }));
  vi.stubGlobal("fetch", request);
  return request;
}

/** A FlightAware position answer, reported a minute before now. */
export function samplePosition(): string {
  return JSON.stringify({
    flights: [
      {
        last_position: {
          latitude: 38.9123,
          longitude: -104.5,
          altitude: 85,
          groundspeed: 142,
          heading: 174,
          timestamp: new Date(Date.now() - 60_000).toISOString(),
        },
      },
    ],
  });
}

async function seedMember(
  ctx: Parameters<Parameters<Convex["run"]>[0]>[0],
  role: Role,
  seed: MemberSeed,
) {
  const groupId = await ctx.db.insert("groups", {
    programUuid: seed.programUuid,
    name: `${role} group`,
    aircraftIds: seed.aircraftIds ?? [],
    permissions: seed.permissions,
    ...(seed.owner && { owner: true }),
    ...(seed.board && { board: true }),
  });
  const userId = await ctx.db.insert("users", {
    active: true,
    isAdmin: seed.isAdmin === true,
    name: role,
    email: `${role}@example.test`,
    groupIds: [groupId],
    activeProgramUuid: seed.programUuid,
  });
  const session = await ctx.db.insert("authSessions", {
    userId,
    expirationTime: Date.now() + DAY_MS,
  });
  return { userId, subject: `${userId}|${session}` };
}
