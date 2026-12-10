/**
 * Responsibility: Pins the Flight Program context check, who its role refusal
 *   refuses (each rule on its own, by role), which groups and aircraft the
 *   context holds, and what the scoped loaders read beyond their index:
 *   unassigned, removed-component and settings rows, and the History list's
 *   limit and order.
 * Layer: Test. convex-test suite; never shipped in the build.
 * Dependencies: convex/programContext.ts, convex/schema.ts, src/data/demo.ts
 *   (fixture).
 *
 * convex-test does not redact errors as production does, so the refusals are
 * checked by class: only a ConvexError keeps its message in production.
 */
import { convexTest } from "convex-test";
import { it, expect } from "vitest";
import { ConvexError } from "convex/values";
import schema from "./schema";
import type { Doc } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { demoSnapshot } from "../src/data/demo";
import {
  AUDIT_LIMIT,
  auditDocs,
  checkContext,
  context,
  costDocs,
  inspectionDocs,
  managementDocs,
  roleContext,
  roleRefusal,
} from "./programContext";

const modules = import.meta.glob([
  "./**/*.ts",
  "./_generated/*.js",
  "!./**/*.test.ts",
  "!./**/*.d.ts",
]);
const PROGRAM = "demo-program";
const STALE = "Flight Program changed. Reopen the form in the correct program.";

async function fixture() {
  const t = convexTest(schema, modules);
  const s = demoSnapshot();
  const identities = await t.run(async (ctx) => {
    await ctx.db.insert("programs", s.programs![0]);
    for (const a of s.aircraft) await ctx.db.insert("aircraft", a);
    const group = (owner: boolean) =>
      ctx.db.insert("groups", {
        programUuid: PROGRAM,
        name: owner ? "Owners" : "Maintenance",
        owner,
        aircraftIds: [],
        permissions: ["read"],
      });
    const user = async (isAdmin: boolean, groupIds: string[]) => {
      const id = await ctx.db.insert("users", {
        name: "User",
        active: true,
        isAdmin,
        activeProgramUuid: PROGRAM,
        groupIds: groupIds.map((g) => ctx.db.normalizeId("groups", g)!),
      });
      const session = await ctx.db.insert("authSessions", {
        userId: id,
        expirationTime: Date.now() + 86400000,
      });
      return { subject: `${id}|${session}` };
    };
    return {
      member: await user(false, [await group(false)]),
      owner: await user(false, [await group(true)]),
      unassigned: await user(false, []),
      admin: await user(true, []),
    };
  });
  const check =
    (identity: { subject: string } | undefined) => (expected?: string) => {
      const as = identity ? t.withIdentity(identity) : t;
      return as.run(async (ctx) => {
        await checkContext(ctx, expected);
        return null;
      });
    };
  return {
    t,
    member: check(identities.member),
    owner: check(identities.owner),
    unassigned: check(identities.unassigned),
    admin: check(identities.admin),
    signedOut: check(undefined),
  };
}

// The error a run rejects with.
const refusal = (run: Promise<unknown>) =>
  run.then(
    () => {
      throw new Error("Expected a refusal.");
    },
    (error: unknown) => error,
  );

it("passes a member or administrator acting in their active program", async () => {
  const f = await fixture();
  expect(await f.member(PROGRAM)).toBeNull();
  expect(await f.admin(PROGRAM)).toBeNull();
});

it("refuses as a ConvexError, permission first, then owner access, then a stale program", async () => {
  const f = await fixture();
  // Unassigned has no read permission and no active program: both apply.
  expect(await refusal(f.unassigned(PROGRAM))).toMatchObject({
    name: "ConvexError",
    data: "Flight Program permission denied.",
  });
  expect(await refusal(f.owner("another-program"))).toMatchObject({
    name: "ConvexError",
    data: "Aircraft owner access is read-only.",
  });
  expect(await refusal(f.member("another-program"))).toMatchObject({
    name: "ConvexError",
    data: STALE,
  });
  expect(await refusal(f.admin(undefined))).toMatchObject({ data: STALE });
});

it("refuses a missing session with a plain Error", async () => {
  const f = await fixture();
  const error = await refusal(f.signedOut(PROGRAM));
  expect(error).toMatchObject({
    message: "An active account and session are required.",
  });
  expect(error).not.toBeInstanceOf(ConvexError);
});

// Rows saved without a program are the unassigned
// records, which only a system administrator reads (by working in no
// program); no program's read set holds them.
it("reads only the program's records, and without a program only the unassigned ones", async () => {
  const f = await fixture();
  const uuids = await f.t.run(async (ctx) => {
    for (const [uuid, programUuid] of [
      ["mine", PROGRAM],
      ["legacy", undefined],
      ["theirs", "another-program"],
    ])
      await ctx.db.insert("management", {
        uuid: uuid!,
        programUuid,
        kind: "vendor",
        payload: "{}",
      });
    const of = async (program?: string) =>
      (await managementDocs(ctx, program)).map((d) => d.uuid);
    return { program: await of(PROGRAM), none: await of(undefined) };
  });
  expect(uuids).toEqual({ program: ["mine"], none: ["legacy"] });
});

it("adds each inspection of a removed component once", async () => {
  const f = await fixture();
  const [onAircraft] = demoSnapshot().inspections;
  const uuids = await f.t.run(async (ctx) => {
    const component = (uuid: string, aircraftUuid?: string) =>
      ctx.db.insert("management", {
        uuid,
        programUuid: PROGRAM,
        kind: "component",
        aircraftUuid,
        payload: "{}",
      });
    await component("removed");
    await component("installed", onAircraft.aircraftUuid);
    await ctx.db.insert("inspections", onAircraft);
    await ctx.db.insert("inspections", {
      ...onAircraft,
      uuid: "removed-inspection",
      aircraftUuid: "",
      componentUuid: "removed",
    });
    // On the aircraft and listed under a removed component too.
    await ctx.db.insert("inspections", {
      ...onAircraft,
      uuid: "both",
      componentUuid: "removed",
    });
    const management = await managementDocs(ctx, PROGRAM);
    const aircraft = [{ uuid: onAircraft.aircraftUuid }];
    return (await inspectionDocs(ctx, aircraft, management)).map((d) => d.uuid);
  });
  expect(uuids.sort()).toEqual(
    [onAircraft.uuid, "both", "removed-inspection"].sort(),
  );
});

it("reads the program's cost records by program, whichever aircraft they name", async () => {
  const f = await fixture();
  const uuids = await f.t.run(async (ctx) => {
    for (const [uuid, aircraftUuid, programUuid] of [
      ["cost", "demo-206", PROGRAM],
      ["settings", "", PROGRAM],
      ["departed", "sold-aircraft", PROGRAM],
      ["other-settings", "", "another-program"],
      ["paid-elsewhere", "demo-206", "another-program"],
    ])
      await ctx.db.insert("costs", {
        uuid,
        aircraftUuid,
        programUuid,
        payload: "{}",
      });
    const of = async (program?: string) =>
      (await costDocs(ctx, program)).map((d) => d.uuid);
    return { program: await of(PROGRAM), none: await of(undefined) };
  });
  expect(uuids).toEqual({
    program: ["cost", "departed", "settings"],
    none: [],
  });
});

it("keeps the History list to the newest AUDIT_LIMIT rows, each once", async () => {
  const f = await fixture();
  const at = await f.t.run(async (ctx) => {
    // Each row is both the program's and the aircraft's.
    for (let i = 0; i < AUDIT_LIMIT + 10; i++)
      await ctx.db.insert("audit", {
        uuid: `row-${i}`,
        programUuid: PROGRAM,
        aircraftUuid: "demo-206",
        actorId: "someone",
        at: i,
        action: "test",
        entityUuid: "record",
      });
    return (await auditDocs(ctx, PROGRAM, [{ uuid: "demo-206" }])).map(
      (d) => d.at,
    );
  });
  expect(at).toHaveLength(AUDIT_LIMIT);
  expect(at[0]).toBe(AUDIT_LIMIT + 9);
  expect(new Set(at).size).toBe(AUDIT_LIMIT);
  expect(at).toEqual([...at].sort((a, b) => b - a));
});

const OTHER_PROGRAM = "another-program";
const NO_READ = "Flight Program permission denied.";
const OWNER_READ_ONLY = "Aircraft owner access is read-only.";
const BOARD_READ_ONLY = "Board access is read-only.";

// Two programs. PROGRAM holds five groups (the member holds one), the other
// one group. Each account's stored program is PROGRAM, except `stale`, whose
// stored program is one it holds no group in.
async function roleFixture() {
  const t = convexTest(schema, modules);
  const s = demoSnapshot();
  const ids = await t.run(async (ctx) => {
    await ctx.db.insert("programs", s.programs![0]);
    await ctx.db.insert("programs", {
      ...s.programs![0],
      uuid: OTHER_PROGRAM,
      name: "Another program",
    });
    for (const a of s.aircraft) await ctx.db.insert("aircraft", a);
    await ctx.db.insert("aircraft", {
      ...s.aircraft[0],
      uuid: "elsewhere-aircraft",
      programUuid: OTHER_PROGRAM,
    });
    const group = (
      name: string,
      permissions: ("read" | "tracking")[],
      extra: { owner?: boolean; board?: boolean; programUuid?: string } = {},
    ) =>
      ctx.db.insert("groups", {
        programUuid: PROGRAM,
        name,
        aircraftIds: [],
        permissions,
        ...extra,
      });
    const maintenance = await group("Maintenance", ["read", "tracking"]);
    const owners = await group("Owners", ["read"], { owner: true });
    const board = await group("Board", ["read"], { board: true });
    const trackingOnly = await group("Tracking only", ["tracking"]);
    await group("Colleagues", ["read"]);
    await group("Elsewhere", ["read"], { programUuid: OTHER_PROGRAM });
    const user = (
      groupIds: (typeof maintenance)[],
      fields: { isAdmin?: boolean; active?: boolean; program?: string } = {},
    ) =>
      ctx.db.insert("users", {
        name: "User",
        active: fields.active ?? true,
        isAdmin: fields.isAdmin ?? false,
        activeProgramUuid: fields.program ?? PROGRAM,
        groupIds,
      });
    return {
      member: await user([maintenance]),
      owner: await user([owners]),
      board: await user([board]),
      readless: await user([trackingOnly]),
      unassigned: await user([]),
      admin: await user([], { isAdmin: true }),
      deactivatedAdmin: await user([], { isAdmin: true, active: false }),
      stale: await user([maintenance], { program: OTHER_PROGRAM }),
    };
  });
  type Who = keyof typeof ids;
  const as = <T>(who: Who, read: (ctx: QueryCtx, user: Doc<"users">) => T) =>
    t.run(async (ctx) => read(ctx, (await ctx.db.get(ids[who]))!));
  // Null for no refusal: a run's result is stored, and undefined is not.
  const refusalOf = (who: Who) =>
    as(
      who,
      async (ctx, user) => roleRefusal(await roleContext(ctx, user)) ?? null,
    );
  return { as, refusalOf };
}

it.each([
  ["a member of the program", "member", null],
  ["a system administrator who holds no read group", "admin", null],
  ["an aircraft owner", "owner", OWNER_READ_ONLY],
  ["a board member", "board", BOARD_READ_ONLY],
  ["a member whose groups give no read permission", "readless", NO_READ],
  ["an account with no group", "unassigned", NO_READ],
] as const)("roleRefusal judges %s", async (_who, who, expected) => {
  const f = await roleFixture();
  expect(await f.refusalOf(who)).toBe(expected);
});

// Characterizes current behaviour: the administrator's exemption is redundant
// for an active account, since programPermission already passes one. Only a
// deactivated administrator tells it apart, whom the session check stops
// before the refusal is asked, so this pins the exemption as written.
it("leaves an administrator to the session check, not the read check", async () => {
  const f = await roleFixture();
  expect(await f.refusalOf("deactivatedAdmin")).toBeNull();
});

it("lists a member's own groups and the active program's others, never another program's", async () => {
  const f = await roleFixture();
  const names = (who: "member" | "admin") =>
    f.as(who, async (ctx, user) =>
      (await roleContext(ctx, user)).groups.map((g) => g.name).sort(),
    );
  expect(await names("member")).toEqual([
    "Board",
    "Colleagues",
    "Maintenance",
    "Owners",
    "Tracking only",
  ]);
  expect(await names("admin")).toContain("Elsewhere");
});

it("loads the aircraft of the program the account works in, not the one stored", async () => {
  const f = await roleFixture();
  const uuids = await f.as("stale", async (ctx, user) =>
    (await context(ctx, user)).aircraft.map((a) => a.uuid).sort(),
  );
  expect(uuids).toEqual(
    demoSnapshot()
      .aircraft.map((a) => a.uuid)
      .sort(),
  );
});
