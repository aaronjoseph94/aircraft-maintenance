/**
 * Responsibility: Pins how the server picks the records time zone: the
 *   newest stored version, else RECORDS_TIME_ZONE, else US Eastern, and the
 *   state naming its source; the fallback for a damaged or unknown stored
 *   zone; that an install with no stored zone keeps the dates the
 *   environment-only reader gives; and the fixture's saves.
 * Layer: Test. convex-test suite; never shipped in the build.
 * Dependencies: convex/recordsZone.ts, convex/recordsDate.ts, convex/schema,
 *   convex/_generated, src/domain/recordsTimeZone.ts,
 *   tests/fixtures/recordsSettings.ts.
 */
import { convexTest, type TestConvex } from "convex-test";
import { afterEach, expect, it, vi } from "vitest";
import schema from "./schema";
import { internal } from "./_generated/api";
import * as environmentOnly from "./recordsDate";
import {
  environmentZone,
  recordsDate,
  recordsMidnight,
  recordsZone,
  recordsZoneState,
} from "./recordsZone";
import { dateInZone } from "../src/domain/recordsTimeZone";
import { insertZoneRow } from "../tests/fixtures/recordsSettings";

const modules = import.meta.glob([
  "./**/*.ts",
  "./_generated/*.js",
  "!./**/*.test.ts",
  "!./**/*.d.ts",
]);

// 20:00 on 10 Nov in New York, 14:00 on 11 Nov in Auckland, 01:00 UTC.
const EVENING = Date.parse("2026-11-11T01:00:00Z");

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it("reads the newest row over RECORDS_TIME_ZONE", async () => {
  vi.stubEnv("RECORDS_TIME_ZONE", "Pacific/Auckland");
  const t = convexTest(schema, modules);
  await insertZoneRow(t, "America/New_York");
  await insertZoneRow(t, "America/Chicago");
  const zone = await t.run((ctx) => recordsZone(ctx));
  expect(zone).toBe("America/Chicago");
  // 19:00 on 10 Nov in Chicago.
  expect(await t.run((ctx) => recordsDate(ctx, EVENING))).toBe("2026-11-10");
});

it("reads RECORDS_TIME_ZONE while no row exists", async () => {
  vi.stubEnv("RECORDS_TIME_ZONE", "Pacific/Auckland");
  const t = convexTest(schema, modules);
  expect(await t.run((ctx) => recordsDate(ctx, EVENING))).toBe(
    dateInZone("Pacific/Auckland", EVENING),
  );
  expect(environmentZone()).toEqual({
    zone: "Pacific/Auckland",
    source: "environment",
  });
});

it("falls back to the default for an unset or invalid variable", () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubEnv("RECORDS_TIME_ZONE", "");
  expect(environmentZone()).toEqual({
    zone: "America/New_York",
    source: "default",
    problem: "unset",
  });
  expect(error).not.toHaveBeenCalled();
  vi.stubEnv("RECORDS_TIME_ZONE", "Nowhere/Special");
  expect(environmentZone()).toEqual({
    zone: "America/New_York",
    source: "default",
    problem: "invalid",
  });
  expect(error).toHaveBeenCalledOnce();
  expect(error).toHaveBeenCalledWith(
    "RECORDS_TIME_ZONE is not an IANA time zone; using",
    "America/New_York",
  );
});

it("keeps any name Intl accepts in RECORDS_TIME_ZONE, as before", () => {
  // The stored setting refuses these, but a deployment set to one must not
  // move to New York when the stored reader replaces the environment's.
  for (const zone of ["US/Central", "america/chicago", "Etc/UTC"]) {
    vi.stubEnv("RECORDS_TIME_ZONE", zone);
    expect(environmentZone()).toEqual({ zone, source: "environment" });
  }
});

it("falls back to RECORDS_TIME_ZONE for a damaged row, logging only its key and version", async () => {
  vi.stubEnv("RECORDS_TIME_ZONE", "Pacific/Auckland");
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  const t = convexTest(schema, modules);
  await insertRawRow(t, "{not json");
  expect(await t.run((ctx) => recordsDate(ctx, EVENING))).toBe("2026-11-11");
  // The message alone: the error's cause would carry the payload.
  expect(error.mock.calls).toEqual([
    ["The stored recordsTimeZone setting, version 1, cannot be read."],
  ]);
});

it("falls back to RECORDS_TIME_ZONE when a stored zone is no longer known", async () => {
  vi.stubEnv("RECORDS_TIME_ZONE", "America/Denver");
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  const t = convexTest(schema, modules);
  await insertRawRow(
    t,
    JSON.stringify({ timeZone: "Nowhere/Special", confirmed: true }),
  );
  expect(await t.run((ctx) => recordsZone(ctx))).toBe("America/Denver");
  expect(error.mock.calls).toEqual([
    ["The stored recordsTimeZone setting, version 1, cannot be read."],
  ]);
});

it("gives a records day's midnight in the stored zone", async () => {
  const t = convexTest(schema, modules);
  await insertZoneRow(t, "America/Chicago");
  expect(await t.run((ctx) => recordsMidnight(ctx, "2026-11-10"))).toBe(
    Date.parse("2026-11-10T06:00:00Z"),
  );
});

it("serves the zone to actions", async () => {
  const t = convexTest(schema, modules);
  await insertZoneRow(t, "America/Chicago");
  expect(await t.query(internal.recordsTimeZone.zone, {})).toBe(
    "America/Chicago",
  );
});

it("states a stored zone as stored, with its confirmation", async () => {
  vi.stubEnv("RECORDS_TIME_ZONE", "Pacific/Auckland");
  const t = convexTest(schema, modules);
  await insertZoneRow(t, "America/Chicago");
  expect(await t.run((ctx) => recordsZoneState(ctx))).toEqual({
    zone: "America/Chicago",
    source: "stored",
    confirmed: false,
    damaged: false,
  });
  await insertZoneRow(t, "America/Chicago", { confirmed: true });
  const state = await t.run((ctx) => recordsZoneState(ctx));
  expect(state.confirmed).toBe(true);
});

it("states the deployment's or the default zone while no row exists", async () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  const t = convexTest(schema, modules);
  vi.stubEnv("RECORDS_TIME_ZONE", "US/Central");
  expect(await t.run((ctx) => recordsZoneState(ctx))).toEqual({
    zone: "US/Central",
    source: "deployment",
    confirmed: false,
    damaged: false,
  });
  const byDefault = {
    zone: "America/New_York",
    source: "default",
    confirmed: false,
    damaged: false,
  };
  vi.stubEnv("RECORDS_TIME_ZONE", "");
  expect(await t.run((ctx) => recordsZoneState(ctx))).toEqual(byDefault);
  vi.stubEnv("RECORDS_TIME_ZONE", "Nowhere/Special");
  expect(await t.run((ctx) => recordsZoneState(ctx))).toEqual(byDefault);
  expect(error).toHaveBeenCalledOnce();
});

it("states a damaged row as damaged, with the zone the server falls back to", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const t = convexTest(schema, modules);
  await insertRawRow(
    t,
    JSON.stringify({ timeZone: "Nowhere/Special", confirmed: true }),
  );
  vi.stubEnv("RECORDS_TIME_ZONE", "America/Denver");
  expect(await t.run((ctx) => recordsZoneState(ctx))).toEqual({
    zone: "America/Denver",
    source: "deployment",
    confirmed: false,
    damaged: true,
  });
  vi.stubEnv("RECORDS_TIME_ZONE", "");
  expect(await t.run((ctx) => recordsZoneState(ctx))).toEqual({
    zone: "America/New_York",
    source: "default",
    confirmed: false,
    damaged: true,
  });
});

it("gives the environment-only reader's dates while no row exists", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const t = convexTest(schema, modules);
  const moments = [
    EVENING,
    Date.parse("2026-11-11T04:59:59Z"),
    Date.parse("2026-11-11T05:00:00Z"),
    Date.parse("2027-01-01T04:30:00Z"),
    Date.parse("2027-03-14T07:30:00Z"),
  ];
  const settings = [
    "",
    "Pacific/Auckland",
    "America/Chicago",
    "US/Central",
    "america/chicago",
    "+05:30",
    "Nowhere/Special",
  ];
  for (const setting of settings) {
    vi.stubEnv("RECORDS_TIME_ZONE", setting);
    for (const now of moments) {
      const date = await t.run((ctx) => recordsDate(ctx, now));
      expect(date, `${setting} at ${now}`).toBe(
        environmentOnly.recordsDate(now),
      );
      const midnight = await t.run((ctx) => recordsMidnight(ctx, date));
      expect(midnight).toBe(environmentOnly.recordsMidnight(date));
    }
  }
});

it("stores a person's save as the app does: from the zone in force", async () => {
  const t = convexTest(schema, modules);
  const person = await t.run((ctx) => ctx.db.insert("users", {}));
  await insertZoneRow(t, "America/Chicago", { savedBy: person });
  await insertZoneRow(t, "America/Chicago", { savedBy: person });
  const saved = await t.run(async (ctx) => ({
    rows: await ctx.db.query("recordsTimeZoneVersions").collect(),
    audit: await ctx.db.query("audit").collect(),
  }));
  expect(saved.rows.map((row) => JSON.parse(row.payload))).toEqual([
    {
      timeZone: "America/Chicago",
      confirmed: true,
      previousTimeZone: "America/New_York",
    },
    {
      timeZone: "America/Chicago",
      confirmed: true,
      previousTimeZone: "America/Chicago",
    },
  ]);
  expect(saved.audit.map((row) => row.action)).toEqual([
    "recordsTimeZone.changed",
    "recordsTimeZone.confirmed",
  ]);
});

async function insertRawRow(
  t: TestConvex<typeof schema>,
  payload: string,
): Promise<void> {
  await t.run((ctx) =>
    ctx.db.insert("recordsTimeZoneVersions", {
      version: 1,
      savedAt: Date.now(),
      savedBy: "system",
      payload,
    }),
  );
}
