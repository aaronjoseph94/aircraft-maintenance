/**
 * Responsibility: Pins what an administrator can still do with a board group
 *   stored before board groups were retired (ADR-0026): delete it, and add it
 *   to or remove it from a member, but never create or edit one.
 * Layer: Test. convex-test suite; never shipped in the build.
 * Dependencies: convex/admin.ts, convex/groupDeletion.ts,
 *   tests/fixtures (sampleRoles, retiredBoardGroups).
 *
 * `saveGroup` refuses to make these rows, so the suite inserts them as the
 * four stored shapes of tests/fixtures/retiredBoardGroups.ts. A refusal must
 * leave every row and the change log as they were.
 */
import { describe, expect, it } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import {
  RETIRED_BOARD_KINDS,
  retiredBoardFields,
  type RetiredBoardKind,
} from "../tests/fixtures/retiredBoardGroups";
import {
  addMember,
  OWNED_AIRCRAFT,
  PROGRAM,
  seedSampleRoles,
} from "../tests/fixtures/sampleRoles";

const NO_NEW = "Board groups are no longer available.";
const NO_EDIT =
  "Board groups no longer grant access. Delete this group instead of editing it.";
const NOT_ADMIN = "Administrator permission required for this Flight Program.";
const STALE =
  "This group or its members changed. Close this dialog and review deletion again.";

async function seedWorld() {
  const world = await seedSampleRoles();
  const stored = await world.t.run(async (ctx) => {
    const ids = {} as Record<RetiredBoardKind, Id<"groups">>;
    for (const kind of RETIRED_BOARD_KINDS)
      ids[kind] = await ctx.db.insert(
        "groups",
        retiredBoardFields(kind, PROGRAM, OWNED_AIRCRAFT),
      );
    return ids;
  });
  return { ...world, stored };
}

type World = Awaited<ReturnType<typeof seedWorld>>;

function formOf(id: Id<"groups"> | undefined, extra: object = {}) {
  return {
    ...(id ? { id } : {}),
    programUuid: PROGRAM,
    name: "Board",
    aircraftIds: [],
    allAircraft: true,
    permissions: ["read" as const],
    ...extra,
  };
}

const refusal = (message: string) => ({ name: "ConvexError", data: message });

function savedCount(world: World) {
  return world.t.run(
    async (ctx) =>
      (await ctx.db.query("audit").collect()).filter(
        (row) => row.action === "group.saved",
      ).length,
  );
}

function groupRows(world: World) {
  return world.t.run((ctx) => ctx.db.query("groups").collect());
}

describe("saveGroup with a retired board group", () => {
  it.each(["manager", "root"] as const)(
    "refuses a new group that says board: true, for %s, and writes nothing",
    async (who) => {
      const world = await seedWorld();
      const rows = await groupRows(world);
      const audited = await savedCount(world);
      await expect(
        world[who].mutation(
          api.admin.saveGroup,
          formOf(undefined, { board: true }),
        ),
      ).rejects.toMatchObject(refusal(NO_NEW));
      expect(await groupRows(world)).toEqual(rows);
      expect(await savedCount(world)).toBe(audited);
    },
  );

  it.each(RETIRED_BOARD_KINDS)(
    "refuses every edit of the stored group %s, however the form says it, and changes nothing",
    async (kind) => {
      const world = await seedWorld();
      const rows = await groupRows(world);
      const audited = await savedCount(world);
      for (const who of ["manager", "root"] as const)
        for (const extra of [{}, { board: false }, { board: true }])
          await expect(
            world[who].mutation(
              api.admin.saveGroup,
              formOf(world.stored[kind], extra),
            ),
          ).rejects.toMatchObject(refusal(NO_EDIT));
      expect(await groupRows(world)).toEqual(rows);
      expect(await savedCount(world)).toBe(audited);
    },
  );

  it("gives a member who is not an administrator the permission refusal, not the board one", async () => {
    const world = await seedWorld();
    for (const who of ["observer", "pilot", "retiredBoard"] as const)
      for (const form of [
        formOf(undefined, { board: true }),
        formOf(world.stored.B1),
      ])
        await expect(
          world[who].mutation(api.admin.saveGroup, form),
        ).rejects.toMatchObject(refusal(NOT_ADMIN));
  });

  // An administrator of another program must not learn that a board group
  // exists in this one: the answer is the one a plain group gets.
  it("answers an administrator of another program as it does for a plain group", async () => {
    const world = await seedWorld();
    const other = await world.t.run(async (ctx) => {
      const group = await ctx.db.insert("groups", {
        programUuid: "other-program",
        name: "Other administrators",
        programAdmin: true,
        aircraftIds: [],
        permissions: ["read"],
      });
      return addMember(ctx, "other admin", [group]);
    });
    const client = world.t.withIdentity({ subject: other.subject });
    const outcome = (form: ReturnType<typeof formOf>) =>
      client.mutation(api.admin.saveGroup, form).then(
        () => "saved",
        (e: { data?: unknown }) => e.data,
      );
    const plain = await outcome(formOf(world.groups.pilots));
    for (const form of [
      formOf(world.stored.B1),
      formOf(world.stored.B2),
      formOf(undefined, { board: true }),
    ]) {
      const answered = await outcome(form);
      expect(answered).not.toMatch(/board/i);
      if (form.id) expect(answered).toBe(plain);
    }
    expect(plain).not.toBe("saved");
  });

  it("still makes and edits an ordinary group, which never stores a board flag", async () => {
    const world = await seedWorld();
    const id = await world.manager.mutation(
      api.admin.saveGroup,
      formOf(undefined, { name: "Line crew" }),
    );
    await world.manager.mutation(
      api.admin.saveGroup,
      formOf(id, { name: "Line crew 2", board: false }),
    );
    const row = (await groupRows(world)).find((g) => g._id === id);
    expect(row).toMatchObject({ name: "Line crew 2", permissions: ["read"] });
    expect(row).not.toHaveProperty("board");
  });
});

describe("deleting a retired board group", () => {
  async function seedHolders(world: World) {
    return world.t.run(async (ctx) => ({
      only: await addMember(ctx, "holds-only", [world.stored.B1]),
      withPilots: await addMember(ctx, "holds-both", [
        world.stored.B1,
        world.groups.pilots,
      ]),
    }));
  }

  it("lists its members first, deletes it as any group and audits it", async () => {
    const world = await seedWorld();
    const holders = await seedHolders(world);
    const args = { id: world.stored.B1, programUuid: PROGRAM };
    const plan = await world.manager.query(api.groupDeletion.preview, args);
    expect(plan.name).toBe("Board (read-only)");
    expect(plan.users.map((u) => u.id).sort()).toEqual(
      [holders.only.id, holders.withPilots.id].sort(),
    );
    // Characterizes current behaviour: the review says the member whose only
    // group is the retired one loses access to the program, though the group
    // gave none (REFACTOR_ROADMAP.md).
    expect(plan.users.map((u) => u.losesProgramAccess).sort()).toEqual([
      false,
      true,
    ]);
    await world.manager.mutation(api.groupDeletion.remove, {
      ...args,
      expected: plan.expected,
    });
    const after = await world.t.run(async (ctx) => ({
      group: await ctx.db.get(world.stored.B1),
      only: (await ctx.db.get(holders.only.id))?.groupIds,
      both: (await ctx.db.get(holders.withPilots.id))?.groupIds,
      entries: (await ctx.db.query("audit").collect()).filter(
        (row) => row.action === "group.deleted",
      ),
    }));
    expect(after.group).toBeNull();
    expect(after.only).toEqual([]);
    expect(after.both).toEqual([world.groups.pilots]);
    expect(after.entries).toHaveLength(1);
    expect(after.entries[0].entityUuid).toBe(world.stored.B1);
    expect(JSON.parse(after.entries[0].before as string)).toMatchObject({
      board: true,
      name: "Board (read-only)",
    });
    const { removedMemberships } = JSON.parse(
      after.entries[0].after as string,
    ) as { removedMemberships: string[] };
    expect([...removedMemberships].sort()).toEqual(
      [holders.only.id, holders.withPilots.id].sort(),
    );
  });

  it("refuses a review that is out of date, and keeps the group", async () => {
    const world = await seedWorld();
    await seedHolders(world);
    await expect(
      world.manager.mutation(api.groupDeletion.remove, {
        id: world.stored.B1,
        programUuid: PROGRAM,
        expected: "[]",
      }),
    ).rejects.toMatchObject(refusal(STALE));
    expect(await world.t.run((ctx) => ctx.db.get(world.stored.B1))).not.toBe(
      null,
    );
  });
});

describe("a retired board group on a member's account", () => {
  const change = (world: World, groupIds: Id<"groups">[]) =>
    world.root.mutation(api.admin.updateUser, {
      id: world.ids.pilot,
      active: true,
      isAdmin: false,
      groupIds,
      programUuids: [PROGRAM],
    });
  const groupIdsOfPilot = async (world: World) =>
    (await world.t.run((ctx) => ctx.db.get(world.ids.pilot)))?.groupIds;

  it("can still be added beside a group that reads, and removed again", async () => {
    const world = await seedWorld();
    await change(world, [world.groups.pilots, world.stored.B2]);
    expect(await groupIdsOfPilot(world)).toEqual([
      world.groups.pilots,
      world.stored.B2,
    ]);
    await change(world, [world.groups.pilots]);
    expect(await groupIdsOfPilot(world)).toEqual([world.groups.pilots]);
  });

  it("is no read access, so a member given only that group is given Observers too", async () => {
    const world = await seedWorld();
    await change(world, [world.stored.B1]);
    expect(await groupIdsOfPilot(world)).toEqual([
      world.stored.B1,
      world.groups.observers,
    ]);
    await change(world, [world.groups.observers]);
    expect(await groupIdsOfPilot(world)).toEqual([world.groups.observers]);
  });
});
