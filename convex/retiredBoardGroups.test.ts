/**
 * Responsibility: Pins that a board group stored before board groups were
 *   retired (ADR-0026) grants nothing from the server: no program, aircraft,
 *   record, file link or call, alone or beside an owner, an ordinary or a
 *   pilot group; the answer is always what the same member gets with no group.
 * Layer: Test. convex-test suite; never shipped in the build.
 * Dependencies: convex/operations.ts, convex/auditHistory.ts,
 *   convex/history.ts, convex/alerts.ts, convex/fileLinks.ts,
 *   convex/tracking.ts, convex/assistant.ts, convex/programs.ts,
 *   convex/inspectionTemplates.ts, src/domain/model.ts,
 *   tests/fixtures (sampleRoles, fileLinks, retiredBoardGroups).
 *
 * Four stored shapes try one way each to still grant something (B1 to B4 in
 * tests/fixtures/retiredBoardGroups.ts); `saveGroup` refuses to create them,
 * so the suite inserts them directly. Every test is an equality against a
 * member who holds no group, or against the same member without the retired
 * group, so a rule that lets one shape through changes an answer here.
 */
import { describe, expect, it } from "vitest";
import { ConvexError } from "convex/values";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { FileRef } from "../src/domain/fileLinks";
import type { Snapshot } from "../src/domain/model";
import { openFile } from "../tests/fixtures/fileLinks";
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

const DENIED = "Flight Program permission denied.";
const WRONG_PROGRAM =
  "Flight Program changed. Reopen the form in the correct program.";
const OWNER_READ_ONLY = "Aircraft owner access is read-only.";
const NO_ACCESS = "Flight Program access denied.";
const OTHER_PROGRAM = "retired-board-other-program";
// The fields of a snapshot that name the member and the moment they read it;
// everything else is what their groups let them see.
const OWN = ["user", "members", "groups", "syncedAt", "authenticatedAt"];
const RECORD_LISTS = [
  "aircraft",
  "flights",
  "discrepancies",
  "inspections",
  "audit",
  "airworthiness",
  "management",
  "workOrders",
  "costs",
  "taskCards",
  "manuals",
  "aircraftFiles",
  "flightPlans",
  "checklists",
  "partsRequests",
  "purchaseOrders",
] as const;

type Outcome = { returned: unknown } | { refused: string };

// One member per retired shape holding only that group, one holding no group,
// and members holding the retired group beside a real one.
async function seedWorld() {
  const world = await seedSampleRoles();
  const { owners, observers, pilots } = world.groups;
  const people = await world.t.run(async (ctx) => {
    const retired = {} as Record<RetiredBoardKind, Id<"groups">>;
    for (const kind of RETIRED_BOARD_KINDS)
      retired[kind] = await ctx.db.insert(
        "groups",
        retiredBoardFields(kind, PROGRAM, OWNED_AIRCRAFT),
      );
    const alone = {} as Record<RetiredBoardKind, { subject: string }>;
    const beside = {} as Record<
      "owner" | "observer" | "pilot",
      Record<RetiredBoardKind, { subject: string }>
    >;
    beside.owner = { ...alone };
    beside.observer = { ...alone };
    beside.pilot = { ...alone };
    for (const kind of RETIRED_BOARD_KINDS) {
      const group = retired[kind];
      alone[kind] = await addMember(ctx, `only-${kind}`, [group]);
      beside.owner[kind] = await addMember(ctx, `owner-${kind}`, [
        owners,
        group,
      ]);
      beside.observer[kind] = await addMember(ctx, `observer-${kind}`, [
        observers,
        group,
      ]);
      beside.pilot[kind] = await addMember(ctx, `pilot-${kind}`, [
        pilots,
        group,
      ]);
    }
    const nobody = await addMember(ctx, "nobody", []);
    return { alone, beside, nobody, retired };
  });
  const as = (who: { subject: string }) => world.t.withIdentity(who);
  return {
    ...world,
    retired: people.retired,
    nobody: as(people.nobody),
    alone: (kind: RetiredBoardKind) => as(people.alone[kind]),
    beside: (role: keyof typeof people.beside, kind: RetiredBoardKind) =>
      as(people.beside[role][kind]),
  };
}

type World = Awaited<ReturnType<typeof seedWorld>>;
type Client = World["nobody"];

async function read(client: Client) {
  return (await client.query(api.operations.snapshot, {})) as Snapshot;
}

// The member's snapshot without the fields naming the member themselves.
function shared(s: Snapshot) {
  return Object.fromEntries(
    Object.entries(s).filter(([key]) => !OWN.includes(key)),
  );
}

async function settle(call: Promise<unknown>): Promise<Outcome> {
  try {
    return { returned: await call };
  } catch (error) {
    const message =
      error instanceof ConvexError ? String(error.data) : String(error);
    return { refused: message };
  }
}

// One call of each kind a program's records are read or written through, so a
// retired group that let any one of them through is caught.
const PROGRAM_CALLS: {
  name: string;
  call: (client: Client) => Promise<unknown>;
  refusal: string;
}[] = [
  {
    name: "resolving a discrepancy",
    call: (c) =>
      c.mutation(api.operations.resolveDiscrepancy, {
        programUuid: PROGRAM,
        uuid: "any-report",
        resolution: "Fixed.",
      }),
    refusal: DENIED,
  },
  {
    name: "saving inspection templates",
    call: (c) =>
      c.mutation(api.inspectionTemplates.save, {
        programUuid: PROGRAM,
        payload: "[]",
      }),
    refusal: DENIED,
  },
  {
    name: "reading a page of the change log",
    call: (c) =>
      c.query(api.auditHistory.page, {
        programUuid: PROGRAM,
        cursor: null,
        numItems: 10,
      }),
    refusal: DENIED,
  },
  {
    name: "reading the flights of an aircraft",
    call: (c) =>
      c.query(api.history.flightsInRange, {
        programUuid: PROGRAM,
        aircraftUuid: OWNED_AIRCRAFT,
        from: 0,
        to: Date.now(),
      }),
    refusal: DENIED,
  },
  {
    name: "reading an aircraft's costs",
    call: (c) =>
      c.query(api.history.costReport, {
        programUuid: PROGRAM,
        aircraftUuid: OWNED_AIRCRAFT,
        from: "2026-01-01",
        to: "2026-12-31",
      }),
    refusal: DENIED,
  },
  {
    name: "reading alert keys",
    call: (c) => c.query(api.alerts.readKeys, { programUuid: PROGRAM }),
    refusal: DENIED,
  },
  {
    name: "looking up an aircraft's position",
    call: (c) =>
      c.action(api.tracking.locate, {
        programUuid: PROGRAM,
        aircraftUuid: OWNED_AIRCRAFT,
      }),
    refusal: WRONG_PROGRAM,
  },
  {
    name: "asking the assistant",
    call: (c) =>
      c.action(api.assistant.ask, {
        programUuid: PROGRAM,
        question: "Which aircraft are due?",
      }),
    refusal: DENIED,
  },
];

describe.each(RETIRED_BOARD_KINDS)(
  "a member whose only group is the retired board group %s",
  (kind) => {
    it("reads what a member with no group reads: no program, aircraft or record", async () => {
      const world = await seedWorld();
      const s = await read(world.alone(kind));
      expect(s.activeProgramUuid).toBeUndefined();
      expect(s.programs).toEqual([]);
      for (const list of RECORD_LISTS) expect(s[list] ?? [], list).toEqual([]);
      expect(s.tracking).toBeUndefined();
      expect(shared(s)).toEqual(shared(await read(world.nobody)));
    });

    it.each(PROGRAM_CALLS)(
      "is refused $name as a member with no group is",
      async ({ call, refusal }) => {
        const world = await seedWorld();
        const own = await settle(call(world.alone(kind)));
        expect(own).toEqual({ refused: refusal });
        expect(own).toEqual(await settle(call(world.nobody)));
      },
    );

    it("is given no link to any file of the program", async () => {
      const world = await seedWorld();
      const files = await filesOf(world);
      const asked = world.alone(kind);
      for (const file of files) {
        expect(await settle(openFile(asked, file, PROGRAM)), file.id).toEqual({
          refused: WRONG_PROGRAM,
        });
        expect(await settle(openFile(world.nobody, file, PROGRAM))).toEqual({
          refused: WRONG_PROGRAM,
        });
      }
    });

    it("adds nothing to an owner group: the owner reads the owner portal alone", async () => {
      const world = await seedWorld();
      const view = await read(world.beside("owner", kind));
      expect(shared(view)).toEqual(shared(await read(world.owner)));
      expect(view.aircraft.map((a) => a.uuid)).toEqual([OWNED_AIRCRAFT]);
      const history = (c: Client) =>
        settle(
          c.query(api.auditHistory.page, {
            programUuid: PROGRAM,
            cursor: null,
            numItems: 10,
          }),
        );
      expect(await history(world.beside("owner", kind))).toEqual({
        refused: OWNER_READ_ONLY,
      });
    });

    it("opens the owner beside it exactly the files the owner alone opens", async () => {
      const world = await seedWorld();
      const files = await filesOf(world);
      for (const file of files)
        expect(
          await settle(openFile(world.beside("owner", kind), file, PROGRAM)),
          file.id,
        ).toEqual(await settle(openFile(world.owner, file, PROGRAM)));
    });

    it("adds nothing to an ordinary group", async () => {
      const world = await seedWorld();
      const view = await read(world.beside("observer", kind));
      expect(view.aircraft.length).toBeGreaterThan(0);
      expect(shared(view)).toEqual(shared(await read(world.observer)));
    });

    it("adds no write to a pilot group", async () => {
      const world = await seedWorld();
      const view = await read(world.beside("pilot", kind));
      expect(shared(view)).toEqual(shared(await read(world.pilot)));
      const refused = (c: Client) =>
        settle(
          c.mutation(api.inspectionTemplates.save, {
            programUuid: PROGRAM,
            payload: "[]",
          }),
        );
      expect(await refused(world.beside("pilot", kind))).toEqual(
        await refused(world.pilot),
      );
    });
  },
);

describe("a retired board group that names another Flight Program", () => {
  it("adds no program to the selector of a member who reads only their own", async () => {
    const world = await seedWorld();
    const member = await world.t.run(async (ctx) => {
      const program = (await ctx.db.query("programs").first())!;
      const { _id, _creationTime, ...fields } = program;
      await ctx.db.insert("programs", {
        ...fields,
        uuid: OTHER_PROGRAM,
        name: "Another program",
      });
      const group = await ctx.db.insert(
        "groups",
        retiredBoardFields("B2", OTHER_PROGRAM, OWNED_AIRCRAFT),
      );
      return addMember(ctx, "pilot-and-other", [world.groups.pilots, group]);
    });
    const client = world.t.withIdentity(member);
    const view = await read(client);
    expect(view.programs?.map((p) => p.uuid)).toEqual([PROGRAM]);
    expect(shared(view)).toEqual(shared(await read(world.pilot)));
    await expect(
      client.mutation(api.programs.select, { programUuid: OTHER_PROGRAM }),
    ).rejects.toThrow(NO_ACCESS);
  });
});

describe("choosing groups for an account", () => {
  const READ_REQUIRED = "Select a group with read access.";
  const NO_OBSERVERS =
    "Select a permission group; Observers read-only access is unavailable.";
  const NO_PROGRAM_OBSERVERS =
    "Select an existing permission group for this Flight Program.";
  const newAccount = {
    programUuid: PROGRAM,
    email: "newcomer@example.test",
    name: "Newcomer",
    password: "test-password-12345",
  };

  it.each(RETIRED_BOARD_KINDS)(
    "does not count %s as read access when an existing account is added",
    async (kind) => {
      const world = await seedWorld();
      await expect(
        world.manager.mutation(api.programUsers.addExisting, {
          programUuid: PROGRAM,
          groupIds: [world.retired[kind]],
          email: "observer@example.test",
        }),
      ).rejects.toThrow(READ_REQUIRED);
    },
  );

  it.each(RETIRED_BOARD_KINDS)(
    "does not count %s as read access when a program access is replaced",
    async (kind) => {
      const world = await seedWorld();
      await expect(
        world.manager.mutation(api.programUsers.updateAccess, {
          programUuid: PROGRAM,
          userId: world.ids.observer,
          groupIds: [world.retired[kind]],
          remove: false,
        }),
      ).rejects.toThrow(READ_REQUIRED);
    },
  );

  it.each(RETIRED_BOARD_KINDS)(
    "adds Observers to a new account that is given only %s",
    async (kind) => {
      const world = await seedWorld();
      const id = await world.manager.action(api.programUsers.create, {
        ...newAccount,
        groupIds: [world.retired[kind]],
      });
      const user = await world.t.run((ctx) => ctx.db.get(id as Id<"users">));
      expect(user?.groupIds).toEqual([
        world.retired[kind],
        world.groups.observers,
      ]);
    },
  );

  it.each(RETIRED_BOARD_KINDS)(
    "adds Observers when an administrator gives an account only %s",
    async (kind) => {
      const world = await seedWorld();
      await world.root.mutation(api.admin.updateUser, {
        id: world.ids.pilot,
        active: true,
        isAdmin: false,
        groupIds: [world.retired[kind]],
        programUuids: [PROGRAM],
      });
      const user = await world.t.run((ctx) => ctx.db.get(world.ids.pilot));
      expect(user?.groupIds).toEqual([
        world.retired[kind],
        world.groups.observers,
      ]);
    },
  );

  it("never takes the retired board group named Observers for the Observers group", async () => {
    const world = await seedWorld();
    await world.t.run((ctx) => ctx.db.delete(world.groups.observers));
    await expect(
      world.manager.action(api.programUsers.create, {
        ...newAccount,
        groupIds: [],
      }),
    ).rejects.toThrow(NO_OBSERVERS);
    await expect(
      world.manager.action(api.programUsers.create, {
        ...newAccount,
        groupIds: [world.retired.B1],
      }),
    ).rejects.toThrow(NO_OBSERVERS);
    await expect(
      world.root.mutation(api.admin.updateUser, {
        id: world.ids.pilot,
        active: true,
        isAdmin: false,
        groupIds: [world.retired.B1],
        programUuids: [PROGRAM],
      }),
    ).rejects.toThrow(NO_PROGRAM_OBSERVERS);
  });
});

// Every file a manager may open: the aircraft photo, the aircraft's files and
// the manuals, so a link a retired member is given would be one worth having.
async function filesOf(world: World): Promise<FileRef[]> {
  const manager = await read(world.manager);
  const files: FileRef[] = [
    { kind: "aircraftPhoto", id: OWNED_AIRCRAFT },
    ...(manager.aircraftFiles ?? []).map((f) => ({
      kind: "aircraftFile" as const,
      id: f.uuid,
    })),
    ...(manager.manuals ?? []).map((m) => ({
      kind: "manual" as const,
      id: m.uuid,
    })),
  ];
  const opened = [];
  for (const file of files)
    opened.push(await openFile(world.manager, file, PROGRAM));
  expect(opened.filter((link) => link !== null).length).toBeGreaterThan(1);
  return files;
}
