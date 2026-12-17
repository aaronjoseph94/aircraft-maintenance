/**
 * Responsibility: Pins what gettingStarted.facts reports and who may read it,
 *   and hiding the list for the whole install: each fact read live, a
 *   time zone or email from the deployment never counted, no key or other
 *   secret in the answer, system administrators only, and every hide or
 *   show audited and version-checked.
 * Layer: Test. convex-test suite with a stubbed fetch; never shipped.
 * Dependencies: convex-test, convex/gettingStarted.ts, convex/schema.ts,
 *   src/data/demo.ts, src/domain (gettingStarted, rejection),
 *   tests/fixtures/sampleRoles.ts.
 */
import { convexTest, type TestConvex } from "convex-test";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import schema from "./schema";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { demoSnapshot } from "../src/data/demo";
import {
  gettingStartedItems,
  type GettingStartedKey,
  type ServerGettingStartedFacts,
} from "../src/domain/gettingStarted";
import { STALE_RECORD_MESSAGE } from "../src/domain/rejection";
import { seedSampleRoles } from "../tests/fixtures/sampleRoles";

const modules = import.meta.glob([
  "./**/*.ts",
  "./_generated/*.js",
  "!./**/*.test.ts",
  "!./**/*.d.ts",
]);
const ENCRYPTION_KEY = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=";
// Built at run time so no literal looks like a credential to a secret
// scanner; "sentinel" marks it wherever it might leak.
const KEY = "re_test_fake_sentinel_" + "0".repeat(12);
// The bytes 0x20 to 0x3f: a second encryption key, built so no literal looks
// like a key to a secret scanner.
const OTHER_ENCRYPTION_KEY = btoa(
  String.fromCharCode(...Array.from({ length: 32 }, (_, i) => i + 32)),
);
const ENV_KEY = "re_test_fake_envsentinel_" + "0".repeat(12);
const SESSION_MS = 86_400_000;
const ADMIN_ONLY = "Administrator permission required.";
const NO_SESSION = "An active account and session are required.";
const NOT_ADMINS = [
  "observer",
  "pilot",
  "tech",
  "manager",
  "owner",
  "retiredBoard",
] as const;
const PROGRAM = demoSnapshot().programs![0];

type Convex = TestConvex<typeof schema>;

beforeEach(() => {
  vi.stubEnv("RECORDS_TIME_ZONE", "");
  vi.stubEnv("RESEND_API_KEY", "");
  vi.stubEnv("RESEND_FROM", "");
  vi.stubEnv("CREDENTIALS_ENCRYPTION_KEY", ENCRYPTION_KEY);
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(
      async () => new Response(JSON.stringify({ id: "email-1" })),
    ),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it("reports an install with only its first administrator as nothing done", async () => {
  const { system } = await firstAdministratorOnly();
  const facts = await system.query(api.gettingStarted.facts, {});
  expect(facts).toEqual({
    organization: { done: false, name: null },
    recordsDefaults: {
      timeZone: "America/New_York",
      timeZoneConfirmed: false,
    },
    email: { source: "none", lastTestAccepted: false },
    legal: { privacyNotice: false, termsOfUse: false },
    programCount: 0,
    peopleAssigned: false,
    latestOffsiteCopy: null,
    hidden: false,
    version: 0,
  });
  expect(doneKeys(facts)).toEqual([]);
});

it("reports each fact as it becomes true", async () => {
  const { t, system, adminId } = await firstAdministratorOnly();
  const done = async () =>
    doneKeys(await system.query(api.gettingStarted.facts, {}));
  await system.mutation(api.organization.save, {
    organization: JSON.stringify({ name: "Skyline Aviation" }),
    version: 0,
  });
  expect(await done()).toEqual([]);
  await system.mutation(api.organization.save, {
    organization: JSON.stringify({
      name: "Skyline Aviation",
      address: { email: "ops@skyline.example" },
    }),
    version: 1,
  });
  expect(await done()).toEqual(["organization"]);
  await system.mutation(api.recordsTimeZone.set, {
    timeZone: "America/Chicago",
    reason: "Our base",
    version: 0,
  });
  expect(await done()).toEqual(["organization", "recordsDefaults"]);
  await system.action(api.emailSettings.save, {
    apiKey: KEY,
    fromAddress: "alerts@example.com",
    version: 0,
  });
  expect(await done()).toEqual(["organization", "recordsDefaults", "email"]);
  await publish(system, "privacyNotice");
  expect(await done()).toHaveLength(3);
  await publish(system, "termsOfUse");
  expect(await done()).toContain("privacyAndTerms");
  await t.run((ctx) => ctx.db.insert("programs", PROGRAM));
  expect(await done()).toContain("firstProgram");
  await t.run((ctx) => assign(ctx, adminId));
  expect(await done()).toContain("people");
  await t.mutation(internal.backups.recordOffsiteCopy, {
    completedAt: Date.now() - 60_000,
    objectKey: "daily/2026/12/03/records-20261203T084000Z.zip.age",
    bytes: 1024,
    sha256: "a".repeat(64),
    envUploaded: true,
  });
  expect(await done()).toEqual([
    "organization",
    "recordsDefaults",
    "email",
    "privacyAndTerms",
    "firstProgram",
    "people",
    "offsiteBackups",
  ]);
});

// ADR-0026: a retired board group assigns nobody to the program it names.
it("does not count a person who holds only a retired board group as assigned", async () => {
  const { t, system, adminId } = await firstAdministratorOnly();
  await t.run((ctx) => ctx.db.insert("programs", PROGRAM));
  await t.run(async (ctx) => {
    const groupId = await ctx.db.insert("groups", {
      programUuid: PROGRAM.uuid,
      name: "Board (read-only)",
      board: true,
      aircraftIds: [],
      permissions: ["read"],
    });
    await ctx.db.patch(adminId, { groupIds: [groupId] });
  });
  await t.mutation(internal.memberships.backfill, {});
  const facts = await system.query(api.gettingStarted.facts, {});
  expect(facts.peopleAssigned).toBe(false);
  await t.run((ctx) => assign(ctx, adminId));
  const assigned = await system.query(api.gettingStarted.facts, {});
  expect(assigned.peopleAssigned).toBe(true);
});

it("does not count email from the deployment's variables, and never returns a key", async () => {
  vi.stubEnv("RESEND_API_KEY", ENV_KEY);
  vi.stubEnv("RESEND_FROM", "alerts@example.com");
  const { system } = await firstAdministratorOnly();
  const environment = await system.query(api.gettingStarted.facts, {});
  expect(environment.email).toEqual({
    source: "environment",
    lastTestAccepted: false,
  });
  await system.action(api.emailSettings.save, {
    apiKey: KEY,
    fromAddress: "alerts@example.com",
    version: 0,
  });
  const saved = await system.query(api.gettingStarted.facts, {});
  expect(saved.email).toEqual({ source: "app", lastTestAccepted: true });
  for (const facts of [environment, saved]) {
    const text = JSON.stringify(facts);
    expect(text).not.toContain(KEY);
    expect(text).not.toContain(ENV_KEY);
    expect(text).not.toContain("sentinel");
  }
});

it("does not count a saved key that cannot be read", async () => {
  const { system } = await firstAdministratorOnly();
  await system.action(api.emailSettings.save, {
    apiKey: KEY,
    fromAddress: "alerts@example.com",
    version: 0,
  });
  // Restored without the key it was sealed under: only k2 is configured.
  vi.stubEnv("CREDENTIALS_ENCRYPTION_KEY", "");
  vi.stubEnv("CREDENTIALS_ENCRYPTION_KEYS", `k2=${OTHER_ENCRYPTION_KEY}`);
  vi.stubEnv("CREDENTIALS_ENCRYPTION_KEY_ID", "k2");
  const facts = await system.query(api.gettingStarted.facts, {});
  // The save's own test was accepted; the key still cannot be used.
  expect(facts.email).toEqual({
    source: "app",
    lastTestAccepted: false,
    keyUnreadable: true,
  });
  expect(JSON.stringify(facts)).not.toContain("sentinel");
});

it("reports email as not known, never done, while the encryption keys are misconfigured", async () => {
  const { system } = await firstAdministratorOnly();
  await system.action(api.emailSettings.save, {
    apiKey: KEY,
    fromAddress: "alerts@example.com",
    version: 0,
  });
  vi.stubEnv("CREDENTIALS_ENCRYPTION_KEYS", "not-a-keyring");
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  const facts = await system.query(api.gettingStarted.facts, {});
  expect(facts.email).toBeUndefined();
  expect(facts.organization).toEqual({ done: false, name: null });
  expect(doneKeys(facts)).not.toContain("email");
  expect(errors).toHaveBeenCalledWith("Email settings cannot be checked.", {
    setting: "emailSettings",
  });
  errors.mockRestore();
});

it("does not count a system administrator in no group as a person assigned", async () => {
  const { t, system, adminId } = await firstAdministratorOnly();
  await t.run((ctx) => ctx.db.insert("programs", PROGRAM));
  const people = async () =>
    (await system.query(api.gettingStarted.facts, {})).peopleAssigned;
  expect(await people()).toBe(false);
  const former = await t.run((ctx) =>
    ctx.db.insert("users", {
      name: "Former",
      active: false,
      isAdmin: false,
      groupIds: [],
    }),
  );
  await t.run((ctx) => assign(ctx, former));
  expect(await people()).toBe(false);
  // A group with no Flight Program is the unassigned records, not a program.
  const member = await t.run((ctx) =>
    ctx.db.insert("users", {
      name: "Unassigned",
      active: true,
      isAdmin: false,
      groupIds: [],
    }),
  );
  await t.run((ctx) => assign(ctx, member, null));
  expect(await people()).toBe(false);
  await t.run((ctx) => assign(ctx, adminId));
  expect(await people()).toBe(true);
});

it("refuses everyone but a system administrator", async () => {
  const roles = await seedSampleRoles();
  for (const role of NOT_ADMINS) {
    await expect(
      roles[role].query(api.gettingStarted.facts, {}),
    ).rejects.toThrow(ADMIN_ONLY);
    await expect(
      roles[role].mutation(api.gettingStarted.setHidden, {
        hidden: true,
        version: 0,
      }),
    ).rejects.toThrow(ADMIN_ONLY);
  }
  await expect(roles.t.query(api.gettingStarted.facts, {})).rejects.toThrow(
    NO_SESSION,
  );
  await expect(
    roles.t.mutation(api.gettingStarted.setHidden, {
      hidden: true,
      version: 0,
    }),
  ).rejects.toThrow(NO_SESSION);
  expect(await auditFor(roles.t)).toEqual([]);
  expect((await roles.root.query(api.gettingStarted.facts, {})).hidden).toBe(
    false,
  );
});

it("hides and shows the list for the whole install, auditing gettingStarted.hidden and gettingStarted.shown, and refuses a stale version", async () => {
  const roles = await seedSampleRoles();
  const hide = (hidden: boolean, version: number) =>
    roles.root.mutation(api.gettingStarted.setHidden, { hidden, version });
  expect(await hide(true, 0)).toBeNull();
  expect(await roles.root.query(api.gettingStarted.facts, {})).toMatchObject({
    hidden: true,
    version: 1,
  });
  await expect(hide(false, 0)).rejects.toThrow(STALE_RECORD_MESSAGE);
  await hide(false, 1);
  const audit = await auditFor(roles.t);
  expect(
    audit.map(({ action, actorId, programUuid, reason, before, after }) => ({
      action,
      actorId,
      programUuid,
      reason,
      before,
      after,
    })),
  ).toEqual([
    {
      action: "gettingStarted.hidden",
      actorId: roles.ids.root,
      programUuid: undefined,
      reason: undefined,
      before: JSON.stringify({ hidden: false }),
      after: JSON.stringify({ hidden: true }),
    },
    {
      action: "gettingStarted.shown",
      actorId: roles.ids.root,
      programUuid: undefined,
      reason: undefined,
      before: JSON.stringify({ hidden: true }),
      after: JSON.stringify({ hidden: false }),
    },
  ]);
  expect(await roles.root.query(api.gettingStarted.facts, {})).toMatchObject({
    hidden: false,
    version: 2,
  });
});

it("puts hidden in the install profile every role reads", async () => {
  const roles = await seedSampleRoles();
  await roles.root.mutation(api.gettingStarted.setHidden, {
    hidden: true,
    version: 0,
  });
  for (const role of ["root", ...NOT_ADMINS] as const) {
    const profile = await roles[role].query(api.installProfile.get, {});
    expect(profile?.gettingStarted).toEqual({ hidden: true });
    expect(profile?.versions.gettingStarted).toBe(1);
  }
});

async function firstAdministratorOnly(): Promise<{
  t: Convex;
  system: ReturnType<Convex["withIdentity"]>;
  adminId: Id<"users">;
}> {
  const t = convexTest(schema, modules);
  const { adminId, subject } = await t.run(async (ctx) => {
    const id = await ctx.db.insert("users", {
      name: "First Administrator",
      email: "first@example.test",
      active: true,
      isAdmin: true,
      groupIds: [],
    });
    const session = await ctx.db.insert("authSessions", {
      userId: id,
      expirationTime: Date.now() + SESSION_MS,
    });
    return { adminId: id, subject: `${id}|${session}` };
  });
  return { t, system: t.withIdentity({ subject }), adminId };
}

function doneKeys(facts: ServerGettingStartedFacts): GettingStartedKey[] {
  return gettingStartedItems({ ...facts, firstAircraft: undefined }, Date.now())
    .filter((item) => item.state === "done")
    .map((item) => item.key);
}

function publish(
  system: ReturnType<Convex["withIdentity"]>,
  kind: "privacyNotice" | "termsOfUse",
) {
  return system.mutation(api.legalTexts.publish, {
    kind,
    text: "We keep maintenance records for our aircraft.",
    reason: "First version",
    version: 0,
  });
}

// One group in a program (none: the unassigned records) with one member, as
// Administration saves it.
async function assign(
  ctx: MutationCtx,
  userId: Id<"users">,
  program: string | null = PROGRAM.uuid,
): Promise<void> {
  const programUuid = program ?? undefined;
  const groupId = await ctx.db.insert("groups", {
    programUuid,
    name: "Pilots",
    aircraftIds: [],
    permissions: ["read"],
  });
  await ctx.db.insert("memberships", { userId, groupId, programUuid });
}

function auditFor(t: Convex) {
  return t.run((ctx) =>
    ctx.db
      .query("audit")
      .withIndex("entity", (q) => q.eq("entityUuid", "getting-started"))
      .collect(),
  );
}
