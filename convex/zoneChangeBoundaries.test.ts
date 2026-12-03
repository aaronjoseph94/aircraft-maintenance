/**
 * Responsibility: Pins what a system administrator's records zone change
 *   moves on the server: the year in new work order and job card numbers
 *   (never a repeated number), overdue alerts, the FAA key's renewal date
 *   and the board's quarter. Each change goes through recordsTimeZone:set.
 * Layer: Test. convex-test suite with a stubbed Resend and FAA; never shipped.
 * Dependencies: vitest, convex/_generated, convex/collections.ts,
 *   convex/faaCredentials.ts, convex/secrets.ts, convex/settingVersions.ts,
 *   src/data/demo.ts, src/domain/faaSearch.ts, tests/fixtures
 *   (alertProgram, taskCards, workOrders).
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { decode } from "./collections";
import { FAA_SECRET } from "./faaCredentials";
import { sealSecret } from "./secrets";
import { latestVersion } from "./settingVersions";
import { demoSnapshot } from "../src/data/demo";
import { blankSearch, searchAssets } from "../src/domain/faaSearch";
import {
  DEMO_PROGRAM,
  seedAlertProgram,
  sentEmails,
  stubResend,
} from "../tests/fixtures/alertProgram";
import { taskCardCommand } from "../tests/fixtures/taskCards";
import { workOrderCommand } from "../tests/fixtures/workOrders";

const CHICAGO = "America/Chicago";
const AUCKLAND = "Pacific/Auckland";
const DAY_MS = 86_400_000;
// Seals the stored FAA key, as saving one does.
const CREDENTIALS_KEY = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=";
const RENEW_KEY = "Renew the FAA API key before searching.";
const FUTURE_RENEWAL = "The renewal date must be in the future.";
const RESEND_HOST = "api.resend.com";
const FAA_HOST = "drs.faa.gov";

// Each case sets its own zones; nothing the shell exports may reach the
// server, and no request may leave the test.
beforeEach(() => {
  vi.stubEnv("RECORDS_TIME_ZONE", "");
  vi.stubEnv("RESEND_API_KEY", "");
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>().mockRejectedValue(new Error("No network in tests")),
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

type World = Awaited<ReturnType<typeof seedWorld>>;
type StubbedWorld = World & { request: ReturnType<typeof stubResend> };

it("numbers an order at 23:30 on 31 December with that year", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-01-01T05:30:00Z"));
  const world = await seedWorld();
  await setZone(world, CHICAGO);
  const before = await saveOrder(world);
  vi.setSystemTime(new Date("2027-01-01T06:00:00Z"));
  const after = await saveOrder(world);
  expect([before, after]).toEqual(["WO-2026-0001", "WO-2027-0001"]);
});

it("never reuses a number when the zone moves back and forth across New Year", async () => {
  expect(await numbersAcrossNewYear(saveOrder)).toEqual([
    "WO-2026-0007",
    "WO-2027-0001",
    "WO-2026-0008",
    "WO-2027-0002",
  ]);
});

it("does the same for job cards", async () => {
  expect(await numbersAcrossNewYear(saveCard)).toEqual([
    "TC-2026-0007",
    "TC-2027-0001",
    "TC-2026-0008",
    "TC-2027-0002",
  ]);
});

it("skips a whole date across the date line", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  // 23:30 on 30 Dec in Pago Pago (UTC-11); 00:30 on 1 Jan in Kiritimati
  // (UTC+14): 31 December never comes.
  vi.setSystemTime(new Date("2026-12-31T10:30:00Z"));
  const world = await seedWorld();
  await setZone(world, "Pacific/Pago_Pago");
  expect(await saveOrder(world)).toBe("WO-2026-0001");
  await setZone(world, "Pacific/Kiritimati");
  expect(await saveOrder(world)).toBe("WO-2027-0001");
});

it("makes an item due today overdue at once on an eastward change", async () => {
  const world = await overdueAfterEastwardChange();
  expect(await overdueClaims(world)).toHaveLength(1);
});

it("characterizes current behaviour: a westward change re-sends an overdue alert once", async () => {
  const world = await overdueAfterEastwardChange();
  // Back to Chicago, 14:00 on 1 Dec: due today again, so the check that
  // the change schedules ends the overdue alert's occurrence.
  await setZone(world, CHICAGO);
  await world.t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(await overdueClaims(world)).toEqual([]);
  const sent = emailsToAdmin(world);
  // Midnight on 2 Dec in Chicago: overdue again, and sent again, once.
  vi.setSystemTime(new Date("2026-12-02T06:00:00Z"));
  await world.t.action(internal.urgentAlerts.daily, {});
  await world.t.finishAllScheduledFunctions(vi.runAllTimers);
  await world.t.action(internal.urgentAlerts.daily, {});
  await world.t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(await overdueClaims(world)).toHaveLength(1);
  expect(emailsToAdmin(world) - sent).toBe(1);
});

it("refuses an FAA search on the key's renewal date, and allows it after a westward change", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  // 02:00 on 2 Dec in UTC; 20:00 on 1 Dec in Chicago.
  vi.setSystemTime(new Date("2026-12-02T02:00:00Z"));
  const world = await seedWorld();
  await storeFaaKey(world, "2026-12-02");
  await setZone(world, "UTC");
  const request = stubFaa();
  await expect(search(world)).rejects.toThrow(RENEW_KEY);
  expect(request).not.toHaveBeenCalled();
  await setZone(world, CHICAGO);
  await expect(search(world)).resolves.toEqual([]);
  expect(request).toHaveBeenCalled();
});

it("refuses a renewal date equal to the records date", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  // 20:00 on 1 Dec in Chicago; 15:00 on 2 Dec in Auckland and 02:00 on 2 Dec
  // in UTC, so only the zone in force decides.
  vi.setSystemTime(new Date("2026-12-02T02:00:00Z"));
  const world = await seedWorld();
  await storeFaaKey(world, "2099-01-01");
  await setZone(world, CHICAGO);
  stubFaa();
  await renew(world, "2026-12-02");
  await setZone(world, AUCKLAND);
  await expect(renew(world, "2026-12-02")).rejects.toThrow(FUTURE_RENEWAL);
});

it("turns the board's quarter at the records zone's midnight", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  // 21:00 on 31 Dec 2026 in New York, the default, on a server whose own
  // clock reads UTC: already 1 Jan 2027 there.
  vi.setSystemTime(new Date("2027-01-01T02:00:00Z"));
  vi.stubEnv("TZ", "UTC");
  const world = await seedWorld();
  const period = async () => {
    const view = await world.board.query(api.operations.snapshot, {});
    const { year, quarterLabel } = view!.boardCosts![0];
    return { year, quarterLabel };
  };
  expect(await period()).toEqual({ year: 2026, quarterLabel: "Q4 2026" });
  await setZone(world, AUCKLAND);
  expect(await period()).toEqual({ year: 2027, quarterLabel: "Q1 2027" });
  await setZone(world, CHICAGO);
  expect(await period()).toEqual({ year: 2026, quarterLabel: "Q4 2026" });
});

/**
 * The alert world (two programs, an overdue inspection each) plus a system
 * administrator, a technician with maintenance on the demo program's first
 * aircraft, and a board member, all signed in.
 */
async function seedWorld() {
  const world = await seedAlertProgram();
  const aircraftIds = [world.ids.aircraftUuid];
  const subjects = await world.t.run(async (ctx) => ({
    root: await signedIn(ctx, true, []),
    tech: await signedIn(ctx, false, [
      await ctx.db.insert("groups", {
        programUuid: DEMO_PROGRAM,
        name: "Technicians",
        aircraftIds,
        permissions: ["read", "maintenance"],
      }),
    ]),
    board: await signedIn(ctx, false, [
      await ctx.db.insert("groups", {
        programUuid: DEMO_PROGRAM,
        name: "Board (read-only)",
        board: true,
        aircraftIds: [],
        permissions: ["read"],
      }),
    ]),
  }));
  await world.t.mutation(internal.memberships.backfill, {});
  const as = (subject: string) => world.t.withIdentity({ subject });
  return {
    ...world,
    root: as(subjects.root),
    tech: as(subjects.tech),
    board: as(subjects.board),
  };
}

async function signedIn(
  ctx: MutationCtx,
  isAdmin: boolean,
  groupIds: Id<"groups">[],
): Promise<string> {
  const userId = await ctx.db.insert("users", {
    active: true,
    isAdmin,
    name: isAdmin ? "Root" : "Member",
    activeProgramUuid: DEMO_PROGRAM,
    groupIds,
  });
  const session = await ctx.db.insert("authSessions", {
    userId,
    expirationTime: Date.now() + DAY_MS,
  });
  return `${userId}|${session}`;
}

async function setZone(world: World, timeZone: string): Promise<void> {
  const current = await world.t.run((ctx) =>
    latestVersion(ctx, "recordsTimeZone"),
  );
  await world.root.mutation(api.recordsTimeZone.set, {
    timeZone,
    reason: "Base moved",
    version: current?.version ?? 0,
  });
}

// Six numbers in Chicago, then the seventh at 06:00 on 31 Dec there (already
// 01:00 on 1 Jan in Auckland), then the zone moves east, west and east.
async function numbersAcrossNewYear(
  save: (world: World) => Promise<string>,
): Promise<string[]> {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-31T12:00:00Z"));
  const world = await seedWorld();
  await setZone(world, CHICAGO);
  for (let n = 0; n < 6; n++) await save(world);
  const numbers = [await save(world)];
  for (const zone of [AUCKLAND, CHICAGO, AUCKLAND]) {
    await setZone(world, zone);
    numbers.push(await save(world));
  }
  return numbers;
}

async function saveOrder(world: World): Promise<string> {
  const command = workOrderCommand();
  await world.tech.mutation(api.workOrders.save, {
    programUuid: DEMO_PROGRAM,
    payload: JSON.stringify(command),
  });
  const row = await world.t.run((ctx) =>
    ctx.db
      .query("workOrders")
      .withIndex("uuid", (q) => q.eq("uuid", command.uuid))
      .unique(),
  );
  return decode("workOrders", [row!])[0].number;
}

async function saveCard(world: World): Promise<string> {
  const command = taskCardCommand();
  await world.tech.mutation(api.taskCards.save, {
    programUuid: DEMO_PROGRAM,
    payload: JSON.stringify(command),
  });
  const row = await world.t.run((ctx) =>
    ctx.db
      .query("taskCards")
      .withIndex("uuid", (q) => q.eq("uuid", command.uuid))
      .unique(),
  );
  return decode("taskCards", [row!])[0].cardNumber;
}

// The demo program's inspection falls due on 1 Dec. At 20:00Z that is 14:00
// in Chicago (due today, not urgent) and 09:00 on 2 Dec in Auckland
// (overdue). The change to Auckland schedules the urgent check at once.
async function overdueAfterEastwardChange(): Promise<StubbedWorld> {
  vi.useFakeTimers({ now: new Date("2026-12-01T20:00:00Z") });
  const world = await seedWorld();
  await world.t.run(async (ctx) => {
    for (const i of await ctx.db.query("inspections").collect())
      await ctx.db.patch(i._id, { dueDate: "2026-12-01" });
  });
  const request = stubResend();
  vi.stubGlobal("fetch", onlyHost(RESEND_HOST, request));
  await setZone(world, CHICAGO);
  await world.t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(await overdueClaims(world)).toEqual([]);
  await setZone(world, AUCKLAND);
  await world.t.finishAllScheduledFunctions(vi.runAllTimers);
  return { ...world, request };
}

// The demo administrator's claimed deliveries of the inspection's overdue
// alert.
async function overdueClaims(world: World) {
  const rows = await world.t.run((ctx) =>
    ctx.db.query("alertDeliveries").collect(),
  );
  return rows.filter(
    (row) =>
      row.userId === world.ids.a.userId &&
      row.key.includes("inspection-overdue"),
  );
}

// Emails to the demo program's administrator; the other program's has an
// inspection falling due the same day.
function emailsToAdmin(world: StubbedWorld) {
  return sentEmails(world.request).filter((email) =>
    email.to.includes("admin@example.test"),
  ).length;
}

async function storeFaaKey(world: World, expiresOn: string): Promise<void> {
  vi.stubEnv("CREDENTIALS_ENCRYPTION_KEY", CREDENTIALS_KEY);
  const key = await sealSecret("synthetic-key", FAA_SECRET);
  await world.t.run((ctx) =>
    ctx.db.insert("faaCredentials", {
      key,
      expiresOn,
      version: 1,
      updatedAt: 0,
    }),
  );
}

// A stubbed FAA answering each of its requests with no documents.
function stubFaa() {
  const request = vi
    .fn<typeof fetch>()
    .mockImplementation(
      async () =>
        new Response(
          JSON.stringify({ summary: { hasMoreItems: false }, documents: [] }),
        ),
    );
  vi.stubGlobal("fetch", onlyHost(FAA_HOST, request));
  return request;
}

// A fetch that passes requests to `host` on to `answer` and fails any other,
// so a stub never answers for a service it does not stand in for.
function onlyHost(host: string, answer: typeof fetch): typeof fetch {
  return (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    if (new URL(url).host !== host)
      return Promise.reject(new Error(`Unexpected request to ${url}`));
    return answer(input, init);
  };
}

function search(world: World) {
  const s = demoSnapshot();
  const aircraftUuid = world.ids.aircraftUuid;
  const input = blankSearch(aircraftUuid, searchAssets(s, aircraftUuid));
  input.emergency = false;
  return world.tech.action(api.faaSearch.search, {
    payload: JSON.stringify(input),
    programUuid: DEMO_PROGRAM,
  });
}

async function renew(world: World, expiresOn: string): Promise<void> {
  const stored = await world.t.run((ctx) =>
    ctx.db.query("faaCredentials").unique(),
  );
  await world.root.action(api.faaCredentials.replace, {
    key: "synthetic-test-key-000001",
    expiresOn,
    version: stored!.version,
  });
}
