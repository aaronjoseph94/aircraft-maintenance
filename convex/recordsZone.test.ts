/**
 * Responsibility: Pins how the server picks the records time zone: the
 *   newest stored version, else RECORDS_TIME_ZONE, else US Eastern, and the
 *   state naming its source; the fallback for a damaged or unknown stored
 *   zone, logged once per server isolate; that an install with no stored
 *   zone keeps the dates RECORDS_TIME_ZONE gave; and the fixture's saves.
 * Layer: Test. convex-test suite; never shipped in the build.
 * Dependencies: convex/recordsZone.ts, convex/schema,
 *   convex/_generated, src/domain/recordsTimeZone.ts,
 *   tests/fixtures/recordsSettings.ts.
 */
import { convexTest, type TestConvex } from "convex-test";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import schema from "./schema";
import { internal } from "./_generated/api";
import {
  environmentZone,
  recordsDate,
  recordsMidnight,
  recordsZone,
  recordsZoneState,
} from "./recordsZone";
import { dateInZone, midnightInZone } from "../src/domain/recordsTimeZone";
import { insertZoneRow } from "../tests/fixtures/recordsSettings";

const modules = import.meta.glob([
  "./**/*.ts",
  "./_generated/*.js",
  "!./**/*.test.ts",
  "!./**/*.d.ts",
]);

// 20:00 on 10 Nov in New York, 14:00 on 11 Nov in Auckland, 01:00 UTC.
const EVENING = Date.parse("2026-11-11T01:00:00Z");
// The key and version alone: the payload may hold a contact person.
const DAMAGE_LOGGED = [
  "Stored setting cannot be read.",
  { key: "recordsTimeZone", version: 1 },
];
// Each raw row gets its own save time: a damaged row is logged once per
// server isolate, by key, version and save time, across every test here.
let rawSavedAt = 0;

// Cases without a stub of their own expect the variable unset, whatever the
// shell exports.
beforeEach(() => vi.stubEnv("RECORDS_TIME_ZONE", ""));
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
  expect(error.mock.calls).toEqual([DAMAGE_LOGGED]);
});

it("logs a damaged row once per server isolate, however often it is read", async () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  const t = convexTest(schema, modules);
  await insertRawRow(t, "{not json");
  for (let read = 0; read < 3; read++) await t.run((ctx) => recordsZone(ctx));
  expect(error.mock.calls).toEqual([DAMAGE_LOGGED]);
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
  expect(error.mock.calls).toEqual([DAMAGE_LOGGED]);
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

// The zones the environment-only reader used before the stored setting: the
// name as RECORDS_TIME_ZONE gives it when Intl accepts it, else US Eastern.
// An install with no stored zone must keep those dates (append-only records).
// The table pins which zone each setting resolves to; the arithmetic within a
// zone (daylight saving, skipped midnights) is pinned in
// src/domain/recordsTimeZone.test.ts.
const ZONE_BEFORE_THE_SETTING: Record<string, string> = {
  "": "America/New_York",
  "Pacific/Auckland": "Pacific/Auckland",
  "America/Chicago": "America/Chicago",
  "US/Central": "America/Chicago",
  "america/chicago": "America/Chicago",
  "+05:30": "+05:30",
  "Nowhere/Special": "America/New_York",
};

it("keeps the dates RECORDS_TIME_ZONE gave while no row exists", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const t = convexTest(schema, modules);
  const moments = [
    EVENING,
    Date.parse("2026-11-11T04:59:59Z"),
    Date.parse("2026-11-11T05:00:00Z"),
    Date.parse("2027-01-01T04:30:00Z"),
    Date.parse("2027-03-14T07:30:00Z"),
  ];
  for (const [setting, zone] of Object.entries(ZONE_BEFORE_THE_SETTING)) {
    vi.stubEnv("RECORDS_TIME_ZONE", setting);
    for (const now of moments) {
      const date = await t.run((ctx) => recordsDate(ctx, now));
      expect(date, `${setting} at ${now}`).toBe(dateInZone(zone, now));
      const midnight = await t.run((ctx) => recordsMidnight(ctx, date));
      expect(midnight).toBe(midnightInZone(zone, date));
    }
  }
});

it("gives the US Eastern date by default, not the UTC date", async () => {
  const t = convexTest(schema, modules);
  const dateAt = (iso: string) =>
    t.run((ctx) => recordsDate(ctx, Date.parse(iso)));
  // 23:59 and 00:00 Eastern Standard Time, then Daylight Time.
  expect(await dateAt("2026-11-11T04:59:59Z")).toBe("2026-11-10");
  expect(await dateAt("2026-11-11T05:00:00Z")).toBe("2026-11-11");
  expect(await dateAt("2026-07-01T03:59:59Z")).toBe("2026-06-30");
  expect(await dateAt("2026-07-01T04:00:00Z")).toBe("2026-07-01");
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
      savedAt: ++rawSavedAt,
      savedBy: "system",
      payload,
    }),
  );
}
