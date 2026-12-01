/**
 * Responsibility: Pins that no administrator can remove their own
 *   administrator access: a program administrator's through member access, a
 *   group edit or a group deletion, a system administrator's through Edit
 *   access; and the changes to other accounts and groups that stay allowed.
 * Layer: Test. convex-test suite; never shipped in the build.
 * Dependencies: convex/programUsers.ts, convex/admin.ts,
 *   convex/groupDeletion.ts, convex/schema.ts, src/domain/accountRules,
 *   src/data/demo.ts (fixture).
 */
import { convexTest } from "convex-test";
import { ConvexError } from "convex/values";
import { describe, expect, it } from "vitest";
import schema from "./schema";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { demoSnapshot } from "../src/data/demo";
import {
  OWN_ADMINISTRATION_REQUIRED,
  OWN_SYSTEM_ADMINISTRATION_REQUIRED,
} from "../src/domain/accountRules";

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
    // What the group form sends when Board is ticked: a board group cannot
    // keep administrator rights.
    "making their group a board group": (as: Caller) =>
      as.mutation(api.admin.saveGroup, {
        ...adminGroup,
        programAdmin: false,
        board: true,
      }),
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

it("keeps the administrator group as it was when its holder tries to make it a board group", async () => {
  const f = await fixture();
  const group = {
    id: f.ids.admins,
    programUuid: PROGRAM,
    name: "Administrators",
    aircraftIds: [],
    allAircraft: true,
    permissions: ["read" as const],
    board: true,
  };
  // Keeping administrator rights on a board group is the board rule's
  // refusal; dropping them is the self-lockout refusal.
  await expect(
    f.solo.mutation(api.admin.saveGroup, { ...group, programAdmin: true }),
  ).rejects.toThrow(
    "Board groups are read-only: remove administrator and write permissions.",
  );
  await expect(
    f.solo.mutation(api.admin.saveGroup, { ...group, programAdmin: false }),
  ).rejects.toThrow(OWN_ADMINISTRATION_REQUIRED);
  const stored = await f.t.run((ctx) => ctx.db.get(f.ids.admins));
  expect(stored).toMatchObject({ programAdmin: true });
  expect(stored?.board).toBeUndefined();
});

// The demo checks in this order too, so both give one message.
it("names the self-lockout first for a group edit that also takes unknown aircraft and a used name", async () => {
  const f = await fixture();
  const before = await state(f);
  await expect(
    f.solo.mutation(api.admin.saveGroup, {
      id: f.ids.admins,
      programUuid: PROGRAM,
      name: "Crew",
      programAdmin: false,
      aircraftIds: ["unknown-aircraft"],
      allAircraft: false,
      permissions: ["read"],
    }),
  ).rejects.toMatchObject({ data: OWN_ADMINISTRATION_REQUIRED });
  expect(await state(f)).toEqual(before);
});

it("lets an administrator remove another administrator while staying one, and audits it", async () => {
  const f = await fixture();
  const deputy = await addAccount(f, "deputy", false, [f.ids.admins]);
  await f.solo.mutation(api.programUsers.updateAccess, {
    programUuid: PROGRAM,
    userId: deputy,
    groupIds: [],
    remove: true,
  });
  expect((await f.t.run((ctx) => ctx.db.get(deputy)))?.groupIds).toEqual([]);
  expect(await auditRows(f)).toEqual([
    {
      action: "user.program_access_changed",
      actorId: f.ids.solo.id,
      entityUuid: deputy,
    },
  ]);
});

it("lets a system administrator remove a program administrator group from their own account", async () => {
  const f = await fixture();
  await f.t.run((ctx) =>
    ctx.db.patch(f.ids.system.id, { groupIds: [f.ids.admins] }),
  );
  await f.t.mutation(internal.memberships.backfill, {});
  await f.system.mutation(api.programUsers.updateAccess, {
    programUuid: PROGRAM,
    userId: f.ids.system.id,
    groupIds: [],
    remove: true,
  });
  expect(
    (await f.t.run((ctx) => ctx.db.get(f.ids.system.id)))?.groupIds,
  ).toEqual([]);
});

it("lets an administrator with two administrator groups take rights from one or delete it", async () => {
  const edited = await withTwoAdministratorGroups();
  await edited.solo.mutation(api.admin.saveGroup, {
    id: edited.ids.deputies,
    programUuid: PROGRAM,
    name: "Deputies",
    programAdmin: false,
    aircraftIds: [],
    allAircraft: true,
    permissions: ["read"],
  });
  expect(
    (await edited.t.run((ctx) => ctx.db.get(edited.ids.deputies)))
      ?.programAdmin,
  ).toBe(false);
  const deleted = await withTwoAdministratorGroups();
  const scope = { id: deleted.ids.deputies, programUuid: PROGRAM };
  const plan = await deleted.solo.query(api.groupDeletion.preview, scope);
  await deleted.solo.mutation(api.groupDeletion.remove, {
    ...scope,
    expected: plan.expected,
  });
  expect(
    (await deleted.t.run((ctx) => ctx.db.get(deleted.ids.solo.id)))?.groupIds,
  ).toEqual([deleted.ids.admins, deleted.ids.crew]);
});

describe("a system administrator's own account", () => {
  // Another active system administrator exists, so the last-administrator
  // rule does not apply; only the self-lockout rule can refuse.
  async function withSecondSystemAdministrator() {
    const f = await fixture();
    const other = await addAccount(f, "second", true, []);
    return { ...f, other };
  }

  const ownAccount = (f: Fixture) =>
    f.t.run(async (ctx) => ({
      user: await ctx.db.get(f.ids.system.id),
      audit: await ctx.db.query("audit").collect(),
    }));

  it("refuses removing their own administrator flag or disabling their own account", async () => {
    const f = await withSecondSystemAdministrator();
    const before = await ownAccount(f);
    for (const change of [
      { isAdmin: false, active: true },
      { isAdmin: true, active: false },
    ])
      await expect(
        f.system.mutation(api.admin.updateUser, {
          id: f.ids.system.id,
          groupIds: [],
          ...change,
        }),
      ).rejects.toMatchObject({
        name: "ConvexError",
        data: OWN_SYSTEM_ADMINISTRATION_REQUIRED,
      });
    expect(await ownAccount(f)).toEqual(before);
  });

  it("lets them demote another system administrator, and audits it", async () => {
    const f = await withSecondSystemAdministrator();
    await f.system.mutation(api.admin.updateUser, {
      id: f.other,
      groupIds: [],
      isAdmin: false,
      active: true,
    });
    expect(await f.t.run((ctx) => ctx.db.get(f.other))).toMatchObject({
      isAdmin: false,
      active: true,
    });
    expect(await auditRows(f)).toEqual([
      {
        action: "user.permissions_changed",
        actorId: f.ids.system.id,
        entityUuid: f.other,
      },
    ]);
  });
});

// An account holding the groups, with its membership rows.
async function addAccount(
  f: Fixture,
  name: string,
  isAdmin: boolean,
  groupIds: Id<"groups">[],
) {
  const id = await f.t.run((ctx) =>
    ctx.db.insert("users", {
      name,
      email: `${name}@example.test`,
      active: true,
      isAdmin,
      groupIds,
    }),
  );
  await f.t.mutation(internal.memberships.backfill, {});
  return id;
}

// The solo administrator holding both administrator groups and Crew.
async function withTwoAdministratorGroups() {
  const f = await fixture();
  await f.t.run((ctx) =>
    ctx.db.patch(f.ids.solo.id, {
      groupIds: [f.ids.admins, f.ids.deputies, f.ids.crew],
    }),
  );
  await f.t.mutation(internal.memberships.backfill, {});
  return f;
}

const auditRows = (f: Fixture) =>
  f.t.run(async (ctx) =>
    (await ctx.db.query("audit").collect()).map(
      ({ action, actorId, entityUuid }) => ({ action, actorId, entityUuid }),
    ),
  );
