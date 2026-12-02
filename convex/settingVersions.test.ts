/**
 * Responsibility: Pins the setting-version helper: one version and one audit
 *   row per save in one transaction, the stale-save refusal, inserts only,
 *   the history depth read, and that no other module touches the tables.
 * Layer: Test. convex-test suite; never shipped in the build.
 * Dependencies: convex/settingVersions.ts, convex/schema.ts,
 *   src/domain (settingVersions, rejection), convex/*.ts (as raw text).
 */
import { convexTest } from "convex-test";
import { ConvexError } from "convex/values";
import { expect, it } from "vitest";
import schema from "./schema";
import {
  appendVersion,
  latestVersion,
  loadSettingHistory,
} from "./settingVersions";
import {
  SETTING_HISTORY_DEPTH,
  SETTING_KEYS,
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
  ["./*.ts", "!./*.test.ts", "!./schema.ts", "!./settingVersions.ts"],
  { query: "?raw", import: "default", eager: true },
);
const BANNER_TOW = { id: "banner-tow", label: "Banner tow", retired: false };
const LISTS = [["A"], ["A", "B"], ["A", "B", "C"]];

it("appends version 1 and its audit row in one transaction", async () => {
  const t = convexTest(schema, modules);
  const { root, version } = await t.run(async (ctx) => {
    const root = await insertAdmin(ctx);
    const version = await appendVersion(ctx, "flightType", {
      expectedVersion: 0,
      savedBy: root,
      payload: { types: [BANNER_TOW] },
      action: "flightType.added",
      after: BANNER_TOW,
    });
    return { root, version };
  });
  const { rows, audit } = await t.run(async (ctx) => ({
    rows: await ctx.db.query("flightTypeVersions").collect(),
    audit: await ctx.db.query("audit").collect(),
  }));
  expect(version).toBe(1);
  expect(rows).toEqual([
    expect.objectContaining({
      version: 1,
      savedAt: expect.any(Number),
      savedBy: root,
      payload: JSON.stringify({ types: [BANNER_TOW] }),
    }),
  ]);
  expect(audit).toEqual([
    expect.objectContaining({
      actorId: root,
      action: "flightType.added",
      entityUuid: "flight-type",
      after: JSON.stringify(BANNER_TOW),
    }),
  ]);
  expect(audit[0]).not.toHaveProperty("programUuid");
  expect(audit[0]).not.toHaveProperty("before");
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

it("loads SETTING_HISTORY_DEPTH rows per setting, newest first", async () => {
  const t = convexTest(schema, modules);
  for (const [index, labels] of LISTS.entries())
    await t.run((ctx) => saveList(ctx, index, labels));
  await t.run((ctx) =>
    appendVersion(ctx, "gettingStarted", {
      expectedVersion: 0,
      savedBy: "system",
      payload: { hidden: true },
      action: "gettingStarted.hidden",
    }),
  );
  const history = await t.run((ctx) => loadSettingHistory(ctx));
  expect(Object.keys(history).sort()).toEqual(["flightType", "gettingStarted"]);
  expect(history.flightType?.map((r) => r.version)).toEqual(
    [3, 2, 1].slice(0, SETTING_HISTORY_DEPTH.flightType),
  );
  expect(history.gettingStarted?.map((r) => r.version)).toEqual([1]);
});

it("lets no other server module name a versions table, and never patches, replaces or deletes one", () => {
  expect(OTHER_SOURCES).toHaveProperty("./access.ts");
  const tables = SETTING_KEYS.map(settingTable);
  const naming = Object.entries(OTHER_SOURCES)
    .filter(([, source]) =>
      tables.some((table) => new RegExp(`["'\`]${table}["'\`]`).test(source)),
    )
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
    payload: labels,
    action: "flightType.added",
  });
}

function insertAdmin(ctx: MutationCtx): Promise<Id<"users">> {
  return ctx.db.insert("users", {
    active: true,
    isAdmin: true,
    name: "Root",
    email: "root@example.test",
    groupIds: [],
  });
}

async function countRows(t: ReturnType<typeof convexTest>) {
  return t.run(async (ctx) => ({
    versions: (await ctx.db.query("flightTypeVersions").collect()).length,
    audit: (await ctx.db.query("audit").collect()).length,
  }));
}
