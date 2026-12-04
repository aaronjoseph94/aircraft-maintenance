/**
 * Responsibility: Pins administration's refusals, their messages and class,
 *   account emails, account names and group names trimmed as stored, group
 *   names unique within a Flight Program, where the administrator flag is
 *   written and that only the setup-code claim grants it literally, and the
 *   list of administrators no change-log row granted.
 * Layer: Test. convex-test suite; never shipped in the build.
 * Dependencies: convex/admin.ts, convex/setupCode.ts, convex/audit.ts,
 *   convex/access.ts, convex/schema.ts, the server's own sources (as text),
 *   src/domain/accountRules, src/domain/setupCode,
 *   src/data/demo.ts and tests/fixtures/setupClaim.ts (fixtures).
 */
import { convexTest } from "convex-test";
import { expect, it } from "vitest";
import schema from "./schema";
import * as adminModule from "./admin";
import { MAX_FLAG_ROWS_PER_ACTION } from "./admin";
import { api, internal } from "./_generated/api";
import { audit } from "./access";
import { demoSnapshot } from "../src/data/demo";
import { GROUP_NAME_TAKEN } from "../src/domain/accountRules";
import { generateSetupCode, SETUP_HAS_ACCOUNTS } from "../src/domain/setupCode";
import {
  claimArgs,
  FIRST_ADMIN,
  openSetup,
} from "../tests/fixtures/setupClaim";
import type { Id } from "./_generated/dataModel";

const modules = import.meta.glob([
  "./**/*.ts",
  "./_generated/*.js",
  "!./**/*.test.ts",
  "!./**/*.d.ts",
]);

const SERVER_SOURCES = import.meta.glob<string>(
  ["./**/*.ts", "!./**/*.test.ts", "!./**/*.d.ts", "!./_generated/**"],
  { query: "?raw", import: "default", eager: true },
);

const isComment = (line: string) => /^\s*(\*|\/\/|\/\*)/.test(line);

async function fixture() {
  const t = convexTest(schema, modules);
  const ids = await t.run(async (ctx) => {
    for (const uuid of ["home", "other"])
      await ctx.db.insert("programs", {
        ...demoSnapshot().programs![0],
        uuid,
        name: uuid,
      });
    await ctx.db.insert("aircraft", {
      ...demoSnapshot().aircraft[0],
      uuid: "foreign-plane",
      registration: "N999OT",
      programUuid: "other",
      program: "other",
    });
    const group = (
      name: string,
      programAdmin: boolean,
      permissions: ("read" | "flight")[],
    ) =>
      ctx.db.insert("groups", {
        programUuid: "home",
        name,
        programAdmin,
        aircraftIds: [],
        permissions,
      });
    const managers = await group("Managers", true, ["read"]);
    const crew = await group("Crew", false, ["read", "flight"]);
    const gone = await group("Removed", false, ["read"]);
    await ctx.db.delete(gone);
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
        activeProgramUuid: "home",
      });
      const session = await ctx.db.insert("authSessions", {
        userId: id,
        expirationTime: Date.now() + 86400000,
      });
      return { id, identity: { subject: `${id}|${session}` } };
    };
    const removedUser = await ctx.db.insert("users", {
      name: "Removed",
      active: true,
      isAdmin: false,
      groupIds: [],
    });
    await ctx.db.delete(removedUser);
    return {
      managers,
      crew,
      gone,
      removedUser,
      noEmail: await ctx.db.insert("users", {
        name: "No email",
        active: true,
        isAdmin: false,
        groupIds: [],
      }),
      system: await user("system", true, []),
      manager: await user("manager", false, [managers]),
      member: await user("member", false, [crew]),
    };
  });
  return {
    t,
    ids,
    system: t.withIdentity(ids.system.identity),
    manager: t.withIdentity(ids.manager.identity),
    member: t.withIdentity(ids.member.identity),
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

it("shows every administration refusal to the user as a ConvexError", async () => {
  const { ids, system, manager, member } = await fixture();
  const user = { id: ids.member.id, active: true, isAdmin: false };
  const group = {
    programUuid: "home",
    name: "Line crew",
    aircraftIds: [],
    allAircraft: true,
    permissions: ["read" as const],
  };
  const shown: [string, () => Promise<unknown>][] = [
    [
      "A valid email and name are required.",
      () =>
        system.action(api.admin.createUser, {
          email: "not-an-email",
          name: "New user",
          password: "Tarmac-sunrise gauge 4417",
        }),
    ],
    [
      "Account not found.",
      () =>
        system.action(api.admin.resetPassword, {
          id: ids.noEmail,
          password: "Tarmac-sunrise gauge 4417",
        }),
    ],
    [
      "User not found.",
      () =>
        system.mutation(api.admin.updateUser, {
          ...user,
          id: ids.removedUser,
          groupIds: [],
        }),
    ],
    [
      "Keep at least one active administrator.",
      () =>
        system.mutation(api.admin.updateUser, {
          ...user,
          id: ids.system.id,
          groupIds: [],
        }),
    ],
    [
      "Group not found.",
      () =>
        system.mutation(api.admin.updateUser, {
          ...user,
          groupIds: [ids.gone],
        }),
    ],
    [
      "Flight Program not found.",
      () =>
        system.mutation(api.admin.updateUser, {
          ...user,
          groupIds: [],
          programUuids: ["missing"],
        }),
    ],
    [
      "Permission groups must belong to the selected Flight Programs.",
      () =>
        system.mutation(api.admin.updateUser, {
          ...user,
          groupIds: [ids.crew],
          programUuids: ["other"],
        }),
    ],
    [
      "Select an existing permission group for this Flight Program.",
      () =>
        system.mutation(api.admin.updateUser, {
          ...user,
          groupIds: [],
          programUuids: ["other"],
        }),
    ],
    [
      "Enter a name of up to 150 characters.",
      () =>
        system.mutation(api.admin.updateUser, {
          ...user,
          groupIds: [ids.crew],
          name: "x".repeat(151),
        }),
    ],
    [
      "Administrator permission required for this Flight Program.",
      () => member.mutation(api.admin.saveGroup, group),
    ],
    [
      "Flight Program changed. Reopen the form in the correct program.",
      () =>
        manager.mutation(api.admin.saveGroup, {
          ...group,
          programUuid: "other",
        }),
    ],
    [
      "Group not found.",
      () => system.mutation(api.admin.saveGroup, { ...group, id: ids.gone }),
    ],
    [
      "Group name is required.",
      () => system.mutation(api.admin.saveGroup, { ...group, name: " " }),
    ],
    [
      "Write permissions also require read access.",
      () =>
        system.mutation(api.admin.saveGroup, {
          ...group,
          permissions: ["flight"],
        }),
    ],
    [
      "Select a Flight Program for this group.",
      () =>
        system.mutation(api.admin.saveGroup, {
          ...group,
          programUuid: "missing",
        }),
    ],
    [
      "Group aircraft must belong to its Flight Program.",
      () =>
        system.mutation(api.admin.saveGroup, {
          ...group,
          allAircraft: false,
          aircraftIds: ["foreign-plane"],
        }),
    ],
    [
      "Group aircraft must belong to its Flight Program.",
      () =>
        system.mutation(api.admin.saveGroup, {
          ...group,
          allAircraft: false,
          aircraftIds: ["no-such-aircraft"],
        }),
    ],
  ];
  for (const [message, run] of shown)
    expect(await refusal(run()), message).toMatchObject({
      name: "ConvexError",
      data: message,
    });
});

it("counts an account name after trimming, as it is stored", async () => {
  const { t, ids, system } = await fixture();
  const password = "Tarmac-sunrise gauge 4417";
  const padded = (length: number) => ` ${"x".repeat(length)} `;
  const created = await system.action(api.admin.createUser, {
    email: "new@example.test",
    name: padded(150),
    password,
  });
  const member = { id: ids.member.id, active: true, isAdmin: false };
  await system.mutation(api.admin.updateUser, {
    ...member,
    groupIds: [ids.crew],
    name: padded(150),
  });
  const names = await t.run(async (ctx) => [
    (await ctx.db.get(created as Id<"users">))?.name,
    (await ctx.db.get(ids.member.id))?.name,
  ]);
  expect(names).toEqual(["x".repeat(150), "x".repeat(150)]);
  const tooLong = [
    system.action(api.admin.createUser, {
      email: "long@example.test",
      name: padded(151),
      password,
    }),
    system.mutation(api.admin.updateUser, {
      ...member,
      groupIds: [ids.crew],
      name: padded(151),
    }),
  ];
  expect(await Promise.all(tooLong.map(refusal))).toMatchObject([
    { data: "A valid email and name are required." },
    { data: "Enter a name of up to 150 characters." },
  ]);
});

it("trims an account email typed with spaces around it, as sign-in does", async () => {
  const password = "Tarmac-sunrise gauge 4417";
  const first = convexTest(schema, modules);
  const { code } = await openSetup(first);
  await first.mutation(
    api.setupCode.claim,
    claimArgs(code, { email: " First@Example.test " }),
  );
  const { t, system } = await fixture();
  await system.action(api.admin.createUser, {
    email: "  Spaced@Example.test ",
    name: "Spaced",
    password,
  });
  const logins = async (run: typeof t) =>
    (await run.run((ctx) => ctx.db.query("authAccounts").collect())).map(
      (a) => a.providerAccountId,
    );
  expect(await logins(first)).toEqual(["first@example.test"]);
  expect(await logins(t)).toEqual(["spaced@example.test"]);
});

it("resets the password of a login stored with spaces around its email", async () => {
  const { t, system } = await fixture();
  const email = " legacy@example.test ";
  const id = await t.run(async (ctx) => {
    const userId = await ctx.db.insert("users", {
      name: "Legacy",
      email,
      active: true,
      isAdmin: false,
      groupIds: [],
    });
    await ctx.db.insert("authAccounts", {
      userId,
      provider: "password",
      providerAccountId: email,
      secret: "old hash",
    });
    return userId;
  });
  await system.action(api.admin.resetPassword, {
    id,
    password: "Tarmac-sunrise gauge 4417",
  });
  const login = await t.run((ctx) => ctx.db.query("authAccounts").unique());
  expect(login).toMatchObject({ providerAccountId: email });
  expect(login?.secret).not.toBe("old hash");
});

it("counts a group name after trimming, as it is stored", async () => {
  const { t, system } = await fixture();
  const save = (name: string) =>
    system.mutation(api.admin.saveGroup, {
      programUuid: "home",
      name,
      aircraftIds: [],
      allAircraft: true,
      permissions: ["read"],
    });
  const padded = (length: number) => ` ${"x".repeat(length)} `;
  const id = await save(padded(100));
  expect((await t.run((ctx) => ctx.db.get(id)))?.name).toBe("x".repeat(100));
  expect(await refusal(save(padded(101)))).toMatchObject({
    name: "ConvexError",
    data: "Group name is required.",
  });
});

it("refuses a group name already used in its Flight Program, in any case", async () => {
  const { t, ids, system, manager } = await fixture();
  const fields = {
    programUuid: "home",
    aircraftIds: [],
    allAircraft: true,
    permissions: ["read" as const],
  };
  const groupCount = () =>
    t.run(async (ctx) => (await ctx.db.query("groups").collect()).length);
  const before = await groupCount();
  for (const attempt of [
    () => system.mutation(api.admin.saveGroup, { ...fields, name: " crew " }),
    () =>
      manager.mutation(api.admin.saveGroup, { ...fields, name: "MANAGERS" }),
    () =>
      manager.mutation(api.admin.saveGroup, {
        ...fields,
        id: ids.crew,
        name: "Managers",
      }),
  ])
    expect(await refusal(attempt())).toMatchObject({
      name: "ConvexError",
      data: GROUP_NAME_TAKEN,
    });
  expect(await groupCount()).toBe(before);
  // Another program may use the name, a group may change its own name's
  // case, and a save that keeps a group's own name passes even beside a
  // duplicate stored before this check.
  await system.mutation(api.admin.saveGroup, {
    ...fields,
    programUuid: "other",
    name: "Crew",
  });
  await manager.mutation(api.admin.saveGroup, {
    ...fields,
    id: ids.crew,
    name: "CREW",
  });
  expect((await t.run((ctx) => ctx.db.get(ids.crew)))?.name).toBe("CREW");
  await t.run((ctx) =>
    ctx.db.insert("groups", {
      programUuid: "home",
      name: "CREW",
      programAdmin: false,
      aircraftIds: [],
      permissions: ["read"],
    }),
  );
  await manager.mutation(api.admin.saveGroup, {
    ...fields,
    id: ids.crew,
    name: "Crew",
    permissions: ["read", "flight"],
  });
  expect((await t.run((ctx) => ctx.db.get(ids.crew)))?.name).toBe("Crew");
});

// Every file that writes the administrator flag as an object key, shorthand
// or computed key (a validator, a patch, an audit row, a view), with how many
// times and why it may; only these files may name it in a string. A new file
// or a new key fails until someone checks the grant is audited, and a spread
// of validated args needs an `isAdmin` validator. A tripwire, not the control:
// it misses a key computed from a variable built without the literal, a
// `v.any()` argument copied into a user, and a changed value on a counted line
// of an allowed file. The refusal and audit tests are the control.
const ADMIN_FLAG_KEYS: Record<string, { keys: number; reason: string }> = {
  "./setupCode.ts": {
    keys: 3,
    reason: "The claim grants the new account and audits user.created.",
  },
  "./admin.ts": {
    keys: 6,
    reason:
      "updateUser writes the administrator's choice and audits " +
      "user.permissions_changed; createUser stores false; the rest read it.",
  },
  "./programUsers.ts": {
    keys: 3,
    reason: "Flight Program accounts are always stored false.",
  },
  "./costLedger.ts": { keys: 1, reason: "A member that is never stored." },
  "./access.ts": { keys: 1, reason: "The member view of the stored flag." },
  "./schema.ts": { keys: 1, reason: "The column's type." },
};
const ADMIN_FLAG_KEY =
  /(?<![.\w])["']?isAdmin["']?\s*(?=[:,}])|\[\s*["'`]isAdmin["'`]\s*\]/;
const ADMIN_FLAG_STRING = /["'`]isAdmin["'`]/;
const ADMIN_FLAG_TRUE = /(?<![.\w])["']?isAdmin["']?\s*[:=]\s*true\b/;

const codeLines = (source: string) =>
  source.split("\n").filter((line) => !isComment(line));

it("writes the administrator flag only in the files that audit or never grant it", () => {
  const keys = Object.fromEntries(
    Object.entries(SERVER_SOURCES)
      .map(([file, source]) => [
        file,
        codeLines(source).filter((line) => ADMIN_FLAG_KEY.test(line)).length,
      ])
      .filter(([, count]) => count !== 0),
  );

  expect(keys).toEqual(
    Object.fromEntries(
      Object.entries(ADMIN_FLAG_KEYS).map(([file, { keys }]) => [file, keys]),
    ),
  );
});

it("names the administrator flag in a string only in the allowed files", () => {
  const naming = Object.entries(SERVER_SOURCES)
    .filter(([, source]) =>
      codeLines(source).some((line) => ADMIN_FLAG_STRING.test(line)),
    )
    .map(([file]) => file);

  expect(naming.filter((file) => !(file in ADMIN_FLAG_KEYS))).toEqual([]);
});

it("writes a literal administrator grant only in the setup-code claim", () => {
  const granting = Object.entries(SERVER_SOURCES)
    .filter(([, source]) =>
      codeLines(source).some((line) => ADMIN_FLAG_TRUE.test(line)),
    )
    .map(([file]) => file);

  expect(granting).toEqual(["./setupCode.ts"]);
  expect(Object.keys(adminModule)).not.toContain("bootstrap");
});

it("lists active administrators whose newest flag change is not an audited grant", async () => {
  const t = convexTest(schema, modules);
  const { code } = await openSetup(t);
  await t.mutation(api.setupCode.claim, claimArgs(code));
  const ids = await t.run(async (ctx) => {
    const claimed = await ctx.db
      .query("users")
      .withIndex("email", (q) => q.eq("email", FIRST_ADMIN.email))
      .unique();
    const session = await ctx.db.insert("authSessions", {
      userId: claimed!._id,
      expirationTime: Date.now() + 86_400_000,
    });
    const user = (name: string, isAdmin: boolean, active = true) =>
      ctx.db.insert("users", {
        name,
        email: `${name}@example.test`,
        active,
        isAdmin,
        groupIds: [],
      });
    const flags = (isAdmin: boolean) => ({
      active: true,
      isAdmin,
      groupIds: [],
    });
    const legacy = await user("legacy", true);
    // The removed bootstrap audited its administrator as creating itself,
    // with no fields.
    await audit(ctx, legacy, "user.created", legacy);
    const legacyDemoted = await user("legacy-demoted", true);
    await audit(ctx, legacyDemoted, "user.created", legacyDemoted);
    await audit(ctx, claimed!._id, "user.permissions_changed", legacyDemoted, {
      before: flags(true),
      after: flags(false),
    });
    const edited = await user("edited", true);
    await audit(ctx, claimed!._id, "user.permissions_changed", edited, {
      before: flags(true),
      after: flags(true),
    });
    return {
      legacyDemoted,
      recorded: await user("recorded", true),
      claimer: { subject: `${claimed!._id}|${session}` },
      granted: await user("granted", false),
      demoted: await user("demoted", false),
      hand: await user("hand", true),
      edited,
      inactive: await user("inactive", true, false),
    };
  });
  const claimer = t.withIdentity(ids.claimer);
  const setAdministrator = (id: Id<"users">, isAdmin: boolean) =>
    claimer.mutation(api.admin.updateUser, {
      id,
      active: true,
      isAdmin,
      groupIds: [],
    });
  await setAdministrator(ids.granted, true);
  await setAdministrator(ids.demoted, true);
  await setAdministrator(ids.demoted, false);
  // Granted, demoted in Administration, then promoted by a direct table write.
  await t.run((ctx) => ctx.db.patch(ids.demoted, { isAdmin: true }));
  // As the break-glass runbook records a dashboard repair.
  await t.mutation(internal.audit.recordManualEntry, {
    actorEmail: FIRST_ADMIN.email,
    reason: "Break-glass repair",
    description: "Set isAdmin to true in the Convex dashboard.",
    entityUuid: ids.recorded,
    before: { isAdmin: false },
    after: { isAdmin: true },
  });

  expect(await t.query(internal.admin.unauditedAdministrators, {})).toEqual([
    {
      id: ids.legacyDemoted,
      email: "legacy-demoted@example.test",
      grantedBy: "none",
    },
    { id: ids.edited, email: "edited@example.test", grantedBy: "none" },
    {
      id: ids.recorded,
      email: "recorded@example.test",
      grantedBy: "manual_entry",
    },
    { id: ids.demoted, email: "demoted@example.test", grantedBy: "none" },
    { id: ids.hand, email: "hand@example.test", grantedBy: "none" },
  ]);
});

it("reports an administrator it cannot check within its read bound", async () => {
  const t = convexTest(schema, modules);
  const busy = await t.run(async (ctx) => {
    const id = await ctx.db.insert("users", {
      name: "Busy",
      email: "busy@example.test",
      active: true,
      isAdmin: true,
      groupIds: [],
    });
    const flags = { active: true, isAdmin: true, groupIds: [] };
    for (let row = 0; row <= MAX_FLAG_ROWS_PER_ACTION; row++)
      await audit(ctx, "someone", "user.permissions_changed", id, {
        before: flags,
        after: flags,
      });
    // Sign-ins are never read, however many there are.
    for (let row = 0; row < 3 * MAX_FLAG_ROWS_PER_ACTION; row++)
      await audit(ctx, id, "user.signed_in", id, {
        after: { method: "password" },
      });
    return id;
  });

  expect(await t.query(internal.admin.unauditedAdministrators, {})).toEqual([
    { id: busy, email: "busy@example.test", grantedBy: "not_checked" },
  ]);
});

it("never reads sign-ins when checking an administrator's grant", async () => {
  const t = convexTest(schema, modules);
  const { code } = await openSetup(t);
  await t.mutation(api.setupCode.claim, claimArgs(code));
  const { claimer, granted } = await t.run(async (ctx) => {
    const claimed = await ctx.db
      .query("users")
      .withIndex("email", (q) => q.eq("email", FIRST_ADMIN.email))
      .unique();
    const session = await ctx.db.insert("authSessions", {
      userId: claimed!._id,
      expirationTime: Date.now() + 86_400_000,
    });
    return {
      claimer: { subject: `${claimed!._id}|${session}` },
      granted: await ctx.db.insert("users", {
        name: "Granted",
        email: "granted@example.test",
        active: true,
        isAdmin: false,
        groupIds: [],
      }),
    };
  });
  await t.withIdentity(claimer).mutation(api.admin.updateUser, {
    id: granted,
    active: true,
    isAdmin: true,
    groupIds: [],
  });
  await t.run(async (ctx) => {
    for (let row = 0; row < 3 * MAX_FLAG_ROWS_PER_ACTION; row++)
      await audit(ctx, granted, "user.signed_in", granted, {
        after: { method: "password" },
      });
  });

  expect(await t.query(internal.admin.unauditedAdministrators, {})).toEqual([]);
});

// The removed bootstrap's self-created row counts as an audited grant, so
// the deploy key must not be able to write a new one.
it("refuses to record an account as creating itself", async () => {
  const t = convexTest(schema, modules);
  const id = await t.run((ctx) =>
    ctx.db.insert("users", {
      name: "Self",
      email: "self@example.test",
      active: true,
      isAdmin: true,
      groupIds: [],
    }),
  );

  expect(
    await refusal(
      t.mutation(internal.admin.recordProvision, { actorId: id, userId: id }),
    ),
  ).toMatchObject({ data: "An account is never recorded as creating itself." });
  expect(await t.run((ctx) => ctx.db.query("audit").collect())).toEqual([]);
});

// An install set up before the setup code has administrators and no setupCode
// row: setup stays closed, writes nothing, and administration goes on.
it("keeps an install whose administrators predate the setup code working", async () => {
  const { t, system } = await fixture();
  const code = generateSetupCode();

  expect(await t.query(api.setupCode.status, {})).toBe("ready");
  expect(await t.mutation(api.setupCode.claim, claimArgs(code))).toEqual({
    ok: false,
    reason: "closed",
  });
  expect(await refusal(openSetup(t))).toMatchObject({
    data: SETUP_HAS_ACCOUNTS,
  });
  expect(await t.run((ctx) => ctx.db.query("setupCode").collect())).toEqual([]);
  const created = await system.action(api.admin.createUser, {
    email: "later@example.test",
    name: "Later",
    password: FIRST_ADMIN.password,
  });
  expect(
    await t.run((ctx) => ctx.db.get(created as Id<"users">)),
  ).toMatchObject({
    email: "later@example.test",
    active: true,
    isAdmin: false,
  });
});
