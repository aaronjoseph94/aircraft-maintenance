/**
 * Responsibility: Pins the hourly records-day tick: each daily job claimed
 *   once per records date, the digest then the urgent check, the mid-day
 *   zone change, adoption on the first tick, the "not adopted" line logged
 *   once per records day, and the hourly cron that replaced the daily ones.
 * Layer: Test. convex-test suite; never shipped in the build.
 * Dependencies: convex-test, convex/crons.ts, convex/schema.ts,
 *   convex/_generated, tests/fixtures (alertProgram, sampleRoles).
 *
 * Scheduled jobs are inspected, never run, so no email or push is attempted.
 */
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import crons from "./crons";
import schema from "./schema";
import { api, internal } from "./_generated/api";
import { modules } from "../tests/fixtures/alertProgram";
import { seedSampleRoles } from "../tests/fixtures/sampleRoles";

const CHICAGO = "America/Chicago";
const DIGEST = "alerts:sendDigests";
const URGENT = "urgentAlerts:daily";
const FAA = "faa:daily";
const TEN_MINUTES = 600_000;
const HOUR_MS = 3_600_000;
const NOT_ADOPTED = /not adopted/;

type Convex = ReturnType<typeof convexTest>;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("RECORDS_TIME_ZONE", CHICAGO);
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

function tickAt(t: Convex, at: string | number) {
  vi.setSystemTime(typeof at === "string" ? Date.parse(at) : at);
  return t.mutation(internal.recordsDay.tick, {});
}

// The records-day jobs scheduled so far, oldest first.
async function scheduled(t: Convex) {
  const jobs = await t.run((ctx) =>
    ctx.db.system.query("_scheduled_functions").collect(),
  );
  return jobs
    .filter((job) => [DIGEST, URGENT, FAA].includes(job.name))
    .map((job) => ({ name: job.name, at: job.scheduledTime }));
}

async function digests(t: Convex) {
  return (await scheduled(t)).filter((job) => job.name === DIGEST).length;
}

it("claims each job once per records date", async () => {
  const t = convexTest(schema, modules);
  await tickAt(t, "2026-12-01T12:02Z");
  await tickAt(t, "2026-12-01T14:02Z");
  await tickAt(t, "2026-12-01T14:02Z");
  expect(await digests(t)).toBe(1);
  const rows = await t.run((ctx) => ctx.db.query("recordsDayJobs").collect());
  expect(rows.map(({ job, lastDate }) => [job, lastDate]).sort()).toEqual([
    ["digest", "2026-12-01"],
    ["faaCheck", "2026-12-01"],
  ]);
});

it("stamps a job's row with the time only when the job ran", async () => {
  const t = convexTest(schema, modules);
  const runs = async () =>
    Object.fromEntries(
      (await t.run((ctx) => ctx.db.query("recordsDayJobs").collect())).map(
        (row) => [row.job, row.lastRunAt],
      ),
    );
  await tickAt(t, "2026-12-01T12:02Z");
  expect(await runs()).toEqual({ faaCheck: undefined, digest: undefined });
  await tickAt(t, "2026-12-01T14:02Z");
  expect(await runs()).toEqual({
    faaCheck: undefined,
    digest: Date.parse("2026-12-01T14:02Z"),
  });
});

it("schedules the FAA check, the digest, then the urgent check 10 minutes later", async () => {
  const t = convexTest(schema, modules);
  // Kolkata's first tick on deploy day runs both jobs at once.
  vi.stubEnv("RECORDS_TIME_ZONE", "Asia/Kolkata");
  const now = Date.parse("2026-12-01T04:02Z");
  await tickAt(t, now);
  expect(await scheduled(t)).toEqual([
    { name: FAA, at: now },
    { name: DIGEST, at: now },
    { name: URGENT, at: now + TEN_MINUTES },
  ]);
});

it("runs the mid-day change sequence", async () => {
  vi.setSystemTime(Date.parse("2026-12-01T12:00Z"));
  const roles = await seedSampleRoles();
  const { t } = roles;
  const set = (timeZone: string, version: number) =>
    roles.root.mutation(api.recordsTimeZone.set, {
      timeZone,
      reason: "Test",
      version,
    });
  await tickAt(t, "2026-12-01T12:02Z");
  await tickAt(t, "2026-12-01T14:02Z");
  expect(await digests(t)).toBe(1);

  vi.setSystemTime(Date.parse("2026-12-01T20:00Z"));
  await set("Pacific/Auckland", 1);
  await tickAt(t, "2026-12-01T21:02Z");
  expect(await digests(t)).toBe(2);

  vi.setSystemTime(Date.parse("2026-12-01T22:00Z"));
  await set(CHICAGO, 2);
  await tickAt(t, "2026-12-02T14:02Z");
  expect(await digests(t)).toBe(2);
  await tickAt(t, "2026-12-03T14:02Z");
  expect(await digests(t)).toBe(3);
});

it("adopts RECORDS_TIME_ZONE on its first tick, then plans in that zone", async () => {
  const t = convexTest(schema, modules);
  vi.stubEnv("RECORDS_TIME_ZONE", "US/Central");
  await tickAt(t, "2026-12-01T12:02Z");
  const versions = await t.run((ctx) =>
    ctx.db.query("recordsTimeZoneVersions").collect(),
  );
  expect(versions.map((row) => [row.savedBy, row.payload])).toEqual([
    ["system", JSON.stringify({ timeZone: CHICAGO, confirmed: false })],
  ]);
  expect(console.log).toHaveBeenCalledWith("Records-day jobs", {
    zone: CHICAGO,
    date: "2026-12-01",
    hour: 6,
    claimed: [],
  });
});

it("logs a zone it cannot adopt once per records day, not every tick", async () => {
  const t = convexTest(schema, modules);
  vi.stubEnv("RECORDS_TIME_ZONE", "+05:30");
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  const start = Date.parse("2026-12-01T00:02Z");
  for (let hour = 0; hour < 48; hour++) await tickAt(t, start + hour * HOUR_MS);
  const notAdopted = error.mock.calls.filter(([line]) =>
    NOT_ADOPTED.test(String(line)),
  );
  expect(notAdopted).toHaveLength(2);
  expect(await digests(t)).toBe(2);
  const versions = await t.run((ctx) =>
    ctx.db.query("recordsTimeZoneVersions").collect(),
  );
  expect(versions).toEqual([]);
});

it("runs the tick hourly at :02 in place of the daily UTC crons", () => {
  expect(crons.crons["Records-day jobs"]).toMatchObject({
    schedule: { type: "hourly", minuteUTC: 2 },
  });
  const names = Object.keys(crons.crons);
  for (const retired of [
    "FAA AD monitoring",
    "Maintenance alert email digest",
    "Urgent alert check",
  ])
    expect(names).not.toContain(retired);
});
