/**
 * Responsibility: Pins that no administrator can remove their own Flight
 *   Program administrator access, through member access, a group edit or a
 *   group deletion, so a program never loses its administrators that way.
 * Layer: Test. convex-test suite; never shipped in the build.
 * Dependencies: convex/programUsers.ts, convex/admin.ts,
 *   convex/groupDeletion.ts, convex/schema.ts, src/domain/accountRules,
 *   src/data/demo.ts (fixture).
 */
import { convexTest } from "convex-test";
import { ConvexError } from "convex/values";
import { expect, it } from "vitest";
import schema from "./schema";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { demoSnapshot } from "../src/data/demo";
import { OWN_ADMINISTRATION_REQUIRED } from "../src/domain/accountRules";

const modules = import.meta.glob([
  "./**/*.ts",
  "./_generated/*.js",
  "!./**/*.test.ts",
  "!./**/*.d.ts",
]);

const PROGRAM = "home";

async function fixture() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    await ctx.db.insert("programs", {
      ...demoSnapshot().programs![0],
      uuid: PROGRAM,
    });
    const group = (name: string, programAdmin: boolean) =>
      ctx.db.insert("groups", {
        programUuid: PROGRAM,
        name,
        programAdmin,
        aircraftIds: [],
        permissions: ["read"],
      });
    const admins = await group("Administrators", true);
    const deputies = await group("Deputies", true);
    const crew = await group("Crew", false);
    const user = async (
      name: string,
      isAdmin: boolean,
      groupIds: Id<"groups">[],
    ) => {
      const id = await ctx.db.insert("users", {
        name,
        email: `${name}@example.test`,
        active: true,
        isAdmin,
        groupIds,
        activeProgramUuid: PROGRAM,
      });
      const session = await ctx.db.insert("authSessions", {
        userId: id,
        expirationTime: Date.now() + 86400000,
      });
      return { id, identity: { subject: `${id}|${session}` } };
    };
    return {
      admins,
      deputies,
      crew,
      solo: await user("solo", false, [admins, crew]),
      system: await user("system", true, []),
    };
  });
  await t.mutation(internal.memberships.backfill, {});
  return {
    t,
    ids,
    solo: t.withIdentity(ids.solo.identity),
    system: t.withIdentity(ids.system.identity),
  };
}

type Fixture = Awaited<ReturnType<typeof fixture>>;
type Caller = Fixture["solo"];

// Every way the solo administrator could end their own administrator access.
function selfRemovals({ ids }: Fixture) {
  const scope = { programUuid: PROGRAM, userId: ids.solo.id };
  const adminGroup = {
    id: ids.admins,
    programUuid: PROGRAM,
    name: "Administrators",
    aircraftIds: [],
    allAircraft: true,
    permissions: ["read" as const],
  };
  return {
    "removing their program access": (as: Caller) =>
      as.mutation(api.programUsers.updateAccess, {
        ...scope,
        groupIds: [],
        remove: true,
      }),
    "leaving out their administrator group": (as: Caller) =>
      as.mutation(api.programUsers.updateAccess, {
        ...scope,
        groupIds: [ids.crew],
        remove: false,
      }),
    "unticking administrator on their group": (as: Caller) =>
      as.mutation(api.admin.saveGroup, { ...adminGroup, programAdmin: false }),
    "making their group a board group": (as: Caller) =>
      as.mutation(api.admin.saveGroup, { ...adminGroup, board: true }),
    "reviewing the deletion of their group": (as: Caller) =>
      as.query(api.groupDeletion.preview, {
        id: ids.admins,
        programUuid: PROGRAM,
      }),
    "deleting their group": (as: Caller) =>
      as.mutation(api.groupDeletion.remove, {
        id: ids.admins,
        programUuid: PROGRAM,
        expected: "",
      }),
  };
}

// The rows a refused change must leave as they were.
const state = ({ t, ids }: Fixture) =>
  t.run(async (ctx) => ({
    user: (await ctx.db.get(ids.solo.id))!.groupIds,
    group: await ctx.db.get(ids.admins),
    audit: await ctx.db.query("audit").collect(),
  }));

async function expectRefusedUnchanged(f: Fixture, as: Caller) {
  const before = await state(f);
  for (const [name, attempt] of Object.entries(selfRemovals(f))) {
    const error = await attempt(as).then(
      () => new Error(`Expected a refusal for ${name}.`),
      (e: unknown) => e,
    );
    expect(error, name).toBeInstanceOf(ConvexError);
    expect((error as ConvexError<string>).data, name).toBe(
      OWN_ADMINISTRATION_REQUIRED,
    );
  }
  expect(await state(f)).toEqual(before);
}

it("refuses removing your own last administrator access while another administrator remains", async () => {
  const f = await fixture();
  await f.t.run(async (ctx) => {
    const other = await ctx.db.insert("users", {
      name: "Other administrator",
      active: true,
      isAdmin: false,
      groupIds: [f.ids.admins],
    });
    await ctx.db.insert("memberships", {
      userId: other,
      groupId: f.ids.admins,
      programUuid: PROGRAM,
    });
  });
  await expectRefusedUnchanged(f, f.solo);
});

it("refuses leaving a Flight Program with no administrator", async () => {
  const f = await fixture();
  // No other account administers the program: not a member, not a system
  // administrator.
  await f.t.run((ctx) => ctx.db.patch(f.ids.system.id, { isAdmin: false }));
  await expectRefusedUnchanged(f, f.solo);
});

it("lets an administrator drop one administrator group while another keeps their access", async () => {
  const f = await fixture();
  await f.t.run((ctx) =>
    ctx.db.patch(f.ids.solo.id, {
      groupIds: [f.ids.admins, f.ids.deputies, f.ids.crew],
    }),
  );
  await f.solo.mutation(api.programUsers.updateAccess, {
    programUuid: PROGRAM,
    userId: f.ids.solo.id,
    groupIds: [f.ids.deputies, f.ids.crew],
    remove: false,
  });
  expect((await state(f)).user).toEqual([f.ids.deputies, f.ids.crew]);
});

it("lets a system administrator remove the last program administrator, since they still administer the program", async () => {
  const f = await fixture();
  await f.system.mutation(api.programUsers.updateAccess, {
    programUuid: PROGRAM,
    userId: f.ids.solo.id,
    groupIds: [],
    remove: true,
  });
  expect((await state(f)).user).toEqual([]);
});
