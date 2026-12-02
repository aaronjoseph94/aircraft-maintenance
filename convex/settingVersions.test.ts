/**
 * Responsibility: Pins the setting-version helper: one version and one audit
 *   row per save in one transaction, with its reason, before and after; the
 *   payload as its schema parses it, refused unwritten when it does not fit;
 *   the stale-save refusal, also between two concurrent saves; inserts only;
 *   the history depth read; the administrators-only version list; and that
 *   no other module touches the tables.
 * Layer: Test. convex-test suite; never shipped in the build.
 * Dependencies: convex/settingVersions.ts, convex/schema.ts, zod,
 *   src/domain (settingVersions, rejection), every convex module (as raw
 *   text).
 */
import { convexTest } from "convex-test";
import { ConvexError } from "convex/values";
import { expect, it } from "vitest";
import { z, ZodError } from "zod";
import schema from "./schema";
import {
  appendVersion,
  latestVersion,
  listVersions,
  loadSettingHistory,
} from "./settingVersions";
import {
  SETTING_HISTORY_DEPTH,
  SETTING_KEYS,
  SETTING_VERSION_LIST_MAX,
  settingTable,
} from "../src/domain/settingVersions";
import { STALE_RECORD_MESSAGE } from "../src/domain/rejection";
import type { MutationCtx } from "./_generated/server";
import type { Id } from "./_generated/dataModel";

const modules = import.meta.glob([
  "./**/*.ts",
  "./_generated/*.js",
  "!./**/*.test.ts",
  "!./**/*.d.ts",
]);
const HELPER_SOURCE = import.meta.glob<string>("./settingVersions.ts", {
  query: "?raw",
  import: "default",
  eager: true,
})["./settingVersions.ts"];
const OTHER_SOURCES = import.meta.glob<string>(
  [
    "./**/*.ts",
    "!./**/*.test.ts",
    "!./**/*.d.ts",
    "!./_generated/**",
    "!./schema.ts",
    "!./settingVersions.ts",
  ],
  { query: "?raw", import: "default", eager: true },
);
const BANNER_TOW = { id: "banner-tow", label: "Banner tow", retired: false };
const RETIRED_TOW = { ...BANNER_TOW, retired: true };
const TYPES = z.object({
  types: z.array(
    z.object({ id: z.string(), label: z.string(), retired: z.boolean() }),
  ),
});
const LABELS = z.array(z.string());
const RETIRE_REASON = "Sold the tow hook";
const LISTS = [["A"], ["A", "B"], ["A", "B", "C"]];
const SESSION_MS = 86_400_000;

it("appends version 1 and its audit row in one transaction", async () => {
  const t = convexTest(schema, modules);
  const startedAt = Date.now();
  const { root, version } = await t.run(async (ctx) => {
    const root = await insertUser(ctx, true);
    const version = await appendVersion(ctx, "flightType", {
      expectedVersion: 0,
      savedBy: root,
      reason: RETIRE_REASON,
      schema: TYPES,
      payload: { types: [RETIRED_TOW] },
      action: "flightType.retired",
      before: BANNER_TOW,
      after: RETIRED_TOW,
    });
    return { root, version };
  });
  const finishedAt = Date.now();
  const { rows, audit } = await readRows(t);
  expect(version).toBe(1);
  expect(rows).toEqual([
    expect.objectContaining({
      version: 1,
      savedBy: root,
      reason: RETIRE_REASON,
      payload: JSON.stringify({ types: [RETIRED_TOW] }),
    }),
  ]);
  expect(rows[0].savedAt).toBeGreaterThanOrEqual(startedAt);
  expect(rows[0].savedAt).toBeLessThanOrEqual(finishedAt);
  expect(audit).toEqual([
    expect.objectContaining({
      actorId: root,
      action: "flightType.retired",
      entityUuid: "flight-type",
      reason: RETIRE_REASON,
      before: JSON.stringify(BANNER_TOW),
      after: JSON.stringify(RETIRED_TOW),
    }),
  ]);
  expect(audit[0]).not.toHaveProperty("programUuid");
});

it("leaves the reason and before off both rows when the save gives none", async () => {
  const t = convexTest(schema, modules);
  await t.run((ctx) =>
    appendVersion(ctx, "flightType", {
      expectedVersion: 0,
      savedBy: "system",
      schema: TYPES,
      payload: { types: [BANNER_TOW] },
      action: "flightType.added",
      after: BANNER_TOW,
    }),
  );
  const { rows, audit } = await readRows(t);
  expect(rows[0]).not.toHaveProperty("reason");
  expect(audit[0]).not.toHaveProperty("reason");
  expect(audit[0]).not.toHaveProperty("before");
  expect(audit[0]).toMatchObject({ after: JSON.stringify(BANNER_TOW) });
});

it("stores the payload as its schema gives it, and refuses one that does not fit before writing", async () => {
  const t = convexTest(schema, modules);
  const trimmed = z.object({ labels: z.array(z.string().trim()) });
  const save = (ctx: MutationCtx, payload: unknown) =>
    appendVersion(ctx, "flightType", {
      expectedVersion: 0,
      savedBy: "system",
      schema: trimmed,
      payload,
      action: "flightType.added",
    });
  const refused = await t.run(async (ctx) => {
    const error = await save(ctx, { labels: "A" }).catch((e: unknown) => e);
    const versions = await ctx.db.query("flightTypeVersions").collect();
    const audit = await ctx.db.query("audit").collect();
    return {
      zodError: error instanceof ZodError,
      written: versions.length + audit.length,
    };
  });
  expect(refused).toEqual({ zodError: true, written: 0 });
  await t.run((ctx) => save(ctx, { labels: [" A "], unknownKey: true }));
  const { rows } = await readRows(t);
  expect(rows.map((r) => r.payload)).toEqual([
    JSON.stringify({ labels: ["A"] }),
  ]);
});

it("refuses a stale expected version with the stale-save message, writing nothing", async () => {
  const t = convexTest(schema, modules);
  await t.run((ctx) => saveList(ctx, 0, ["A"]));
  for (const expectedVersion of [0, 2]) {
    const refused = t.run((ctx) => saveList(ctx, expectedVersion, ["B"]));
    await expect(refused).rejects.toBeInstanceOf(ConvexError);
    await expect(refused).rejects.toMatchObject({
      data: STALE_RECORD_MESSAGE,
    });
  }
  expect(await countRows(t)).toEqual({ versions: 1, audit: 1 });
});

it("stores one of two saves made against the same version, refusing the other", async () => {
  const t = convexTest(schema, modules);
  const results = await Promise.allSettled([
    t.run((ctx) => saveList(ctx, 0, ["A"])),
    t.run((ctx) => saveList(ctx, 0, ["B"])),
  ]);
  const saved = results.filter((r) => r.status === "fulfilled");
  const refused = results.filter((r) => r.status === "rejected");
  expect(saved.map((r) => r.value)).toEqual([1]);
  expect(refused.map((r) => r.reason)).toEqual([
    expect.objectContaining({ data: STALE_RECORD_MESSAGE }),
  ]);
  expect(await countRows(t)).toEqual({ versions: 1, audit: 1 });
});

it("keeps neither row when the mutation fails after the append", async () => {
  const t = convexTest(schema, modules);
  const failed = t.run(async (ctx) => {
    await saveList(ctx, 0, ["A"]);
    throw new Error("A later step failed.");
  });
  await expect(failed).rejects.toThrow("A later step failed.");
  expect(await countRows(t)).toEqual({ versions: 0, audit: 0 });
});

it("only inserts: three saves leave versions 3, 2 and 1 with their own payloads", async () => {
  const t = convexTest(schema, modules);
  for (const [index, labels] of LISTS.entries())
    await t.run((ctx) => saveList(ctx, index, labels));
  const { rows, latest } = await t.run(async (ctx) => ({
    rows: await ctx.db
      .query("flightTypeVersions")
      .withIndex("version")
      .order("desc")
      .collect(),
    latest: await latestVersion(ctx, "flightType"),
  }));
  expect(rows.map((r) => [r.version, JSON.parse(r.payload)])).toEqual([
    [3, ["A", "B", "C"]],
    [2, ["A", "B"]],
    [1, ["A"]],
  ]);
  expect(latest).toEqual({
    version: 3,
    savedAt: rows[0].savedAt,
    savedBy: "system",
    reason: "Reason 3",
    payload: JSON.stringify(["A", "B", "C"]),
  });
  expect(await t.run((ctx) => latestVersion(ctx, "branding"))).toBeNull();
});

it("loads SETTING_HISTORY_DEPTH rows per setting, newest first, with no session", async () => {
  const t = convexTest(schema, modules);
  for (const [index, labels] of LISTS.entries())
    await t.run((ctx) => saveList(ctx, index, labels));
  await t.run((ctx) =>
    appendVersion(ctx, "gettingStarted", {
      expectedVersion: 0,
      savedBy: "system",
      schema: z.object({ hidden: z.boolean() }),
      payload: { hidden: true },
      action: "gettingStarted.hidden",
    }),
  );
  // The install profile reads this for every role, so it must not require
  // a session, let alone a system administrator.
  const history = await t.run((ctx) => loadSettingHistory(ctx));
  // While every depth is 1 this cannot tell SETTING_HISTORY_DEPTH from a
  // depth of 1 written into the read: raising a depth must add a case that
  // expects more than one row.
  expect(Object.keys(history).sort()).toEqual(["flightType", "gettingStarted"]);
  expect(history.flightType?.map((r) => r.version)).toEqual(
    [3, 2, 1].slice(0, SETTING_HISTORY_DEPTH.flightType),
  );
  expect(history.gettingStarted?.map((r) => r.version)).toEqual([1]);
});

it("lists a setting's versions newest first, at most the limit", async () => {
  const t = convexTest(schema, modules);
  const labels = ["A", "B", "C", "D", "E"];
  for (const index of labels.keys())
    await t.run((ctx) => saveList(ctx, index, labels.slice(0, index + 1)));
  const root = await signIn(t, true);
  const { listed, neverSaved } = await root.run(async (ctx) => ({
    listed: await listVersions(ctx, "flightType", 3),
    neverSaved: await listVersions(ctx, "branding", 3),
  }));
  expect(listed.map((r) => [r.version, JSON.parse(r.payload)])).toEqual([
    [5, ["A", "B", "C", "D", "E"]],
    [4, ["A", "B", "C", "D"]],
    [3, ["A", "B", "C"]],
  ]);
  expect(listed[0]).toEqual({
    version: 5,
    savedAt: expect.any(Number),
    savedBy: "system",
    reason: "Reason 5",
    payload: JSON.stringify(labels),
  });
  expect(neverSaved).toEqual([]);
});

it("refuses a list limit outside 1 to SETTING_VERSION_LIST_MAX with a RangeError naming the setting", async () => {
  const t = convexTest(schema, modules);
  await t.run((ctx) => saveList(ctx, 0, ["A"]));
  const root = await signIn(t, true);
  const list = (limit: number) =>
    root.run((ctx) => listVersions(ctx, "flightType", limit));
  expect(SETTING_VERSION_LIST_MAX).toBe(100);
  expect(await list(SETTING_VERSION_LIST_MAX)).toHaveLength(1);
  for (const limit of [0, -1, 2.5, Number.NaN, SETTING_VERSION_LIST_MAX + 1]) {
    const refused = list(limit);
    await expect(refused).rejects.toBeInstanceOf(RangeError);
    await expect(refused).rejects.toThrow(
      `A flightType version list takes 1 to 100 versions, not ${limit}.`,
    );
  }
});

it("lists payloads as stored, so a damaged row comes back with the rest", async () => {
  const t = convexTest(schema, modules);
  await t.run((ctx) => saveList(ctx, 0, ["A"]));
  await t.run((ctx) =>
    ctx.db.insert("flightTypeVersions", {
      version: 2,
      savedAt: Date.now(),
      savedBy: "system",
      payload: "{not json",
    }),
  );
  const root = await signIn(t, true);
  const listed = await root.run((ctx) =>
    listVersions(ctx, "flightType", SETTING_VERSION_LIST_MAX),
  );
  expect(listed.map((r) => [r.version, r.payload])).toEqual([
    [2, "{not json"],
    [1, JSON.stringify(["A"])],
  ]);
});

it("lists a setting's versions only for a system administrator", async () => {
  const t = convexTest(schema, modules);
  await t.run((ctx) => saveList(ctx, 0, ["A"]));
  const list = (ctx: MutationCtx) => listVersions(ctx, "flightType", 1);
  await expect(t.run(list)).rejects.toMatchObject({
    name: "Error",
    message: "An active account and session are required.",
  });
  const pilot = await signIn(t, false);
  await expect(pilot.run(list)).rejects.toMatchObject({
    name: "ConvexError",
    data: "Administrator permission required.",
  });
});

it("lets no other server module name a versions table, and never patches, replaces or deletes one", () => {
  expect(OTHER_SOURCES).toHaveProperty("./access.ts");
  const tables = SETTING_KEYS.map(settingTable);
  // A module could reach a table without its literal name, through the
  // domain's settingTable or a template that builds the name.
  const namesTable = (source: string) =>
    tables.some((table) => new RegExp(`["'\`]${table}["'\`]`).test(source)) ||
    /\bsettingTable\b/.test(source) ||
    /Versions`/.test(source);
  const naming = Object.entries(OTHER_SOURCES)
    .filter(([, source]) => namesTable(source))
    .map(([path]) => path);
  expect(naming).toEqual([]);
  expect(HELPER_SOURCE).toContain("ctx.db.insert(");
  expect(HELPER_SOURCE).not.toMatch(/\.(patch|replace|delete)\(/);
});

// A flight-type list save by "system" against `expectedVersion`, with a
// reason that names the version it makes.
function saveList(ctx: MutationCtx, expectedVersion: number, labels: string[]) {
  return appendVersion(ctx, "flightType", {
    expectedVersion,
    savedBy: "system",
    reason: `Reason ${expectedVersion + 1}`,
    schema: LABELS,
    payload: labels,
    action: "flightType.added",
  });
}

function insertUser(ctx: MutationCtx, isAdmin: boolean): Promise<Id<"users">> {
  return ctx.db.insert("users", {
    active: true,
    isAdmin,
    name: isAdmin ? "Root" : "Member",
    email: "root@example.test",
    groupIds: [],
  });
}

function readRows(t: ReturnType<typeof convexTest>) {
  return t.run(async (ctx) => ({
    rows: await ctx.db.query("flightTypeVersions").collect(),
    audit: await ctx.db.query("audit").collect(),
  }));
}

async function signIn(t: ReturnType<typeof convexTest>, isAdmin: boolean) {
  const subject = await t.run(async (ctx) => {
    const userId = await insertUser(ctx, isAdmin);
    const sessionId = await ctx.db.insert("authSessions", {
      userId,
      expirationTime: Date.now() + SESSION_MS,
    });
    return `${userId}|${sessionId}`;
  });
  return t.withIdentity({ subject });
}

async function countRows(t: ReturnType<typeof convexTest>) {
  return t.run(async (ctx) => ({
    versions: (await ctx.db.query("flightTypeVersions").collect()).length,
    audit: (await ctx.db.query("audit").collect()).length,
  }));
}
