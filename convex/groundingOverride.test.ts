/**
 * Responsibility: Pins who may override a grounded aircraft at submission
 *   (ADR-0022), that the server agrees with the device's rule, what the
 *   flight and the change log record, and who is told in the daily digest.
 * Layer: Test. convex-test suite with a stubbed email provider; never
 *   shipped in the build.
 * Dependencies: convex/operations.ts (submit, snapshot), convex/alerts.ts
 *   (sendDigests), convex/memberships.ts, convex/schema.ts,
 *   src/domain/aircraftStatus.ts, src/data/demo.ts.
 */
import { convexTest } from "convex-test";
import { ConvexError } from "convex/values";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";
import { demoSnapshot } from "../src/data/demo";
import {
  canOverrideDispatch,
  OVERRIDE_REFUSAL,
} from "../src/domain/aircraftStatus";
import type { FlightInput, Permission } from "../src/domain/model";

const modules = import.meta.glob([
  "./**/*.ts",
  "./_generated/*.js",
  "!./**/*.test.ts",
  "!./**/*.d.ts",
]);
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const HOUR_SECONDS = 3600;
const REASON = "Inspected the alternator myself";
const SESSION_REFUSAL = "An active account and session are required.";
const OVERRIDE_TITLE = "N206DF grounding overridden by Mechanic Pilot";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

interface MemberOptions {
  programUuid?: string;
  programAdmin?: boolean;
  aircraftIds?: string[];
  /** A further group of the same program, over every aircraft. */
  alsoOnEvery?: Permission[];
  active?: boolean;
  sessionEnds?: number;
}

/**
 * Seeds the demo program, with its first aircraft grounded by an open report,
 * and a second program. Members: a flight-only pilot, a pilot who also holds
 * maintenance, a maintenance-only member, a program administrator, a pilot
 * of every aircraft with maintenance on another aircraft only, a maintenance
 * pilot of the other program, a disabled maintenance pilot, one whose
 * session has expired, and an administrator who also holds maintenance.
 * Everyone opts in to the digest.
 */
async function fixture() {
  const t = convexTest(schema, modules);
  const [a, second] = demoSnapshot().aircraft;
  const ids = await t.run(async (ctx) => {
    await ctx.db.insert("programs", demoSnapshot().programs![0]);
    await ctx.db.insert("programs", {
      ...demoSnapshot().programs![0],
      uuid: "other-program",
      name: "Other program",
    });
    await ctx.db.insert("aircraft", a);
    await ctx.db.insert("aircraft", second);
    await ctx.db.insert("discrepancies", {
      uuid: "alternator",
      aircraftUuid: a.uuid,
      description: "Alternator inoperative",
      status: "open",
      grounding: true,
      authorId: "someone",
      createdAt: Date.now() - DAY_MS,
    });
    const member = async (
      name: string,
      permissions: Permission[],
      options: MemberOptions = {},
    ) => {
      const { programUuid = "demo-program", active = true } = options;
      const groupId = await ctx.db.insert("groups", {
        programUuid,
        name: name + " group",
        programAdmin: options.programAdmin ?? false,
        aircraftIds: options.aircraftIds ?? [],
        permissions: ["read", ...permissions],
      });
      const groupIds = [groupId];
      if (options.alsoOnEvery)
        groupIds.push(
          await ctx.db.insert("groups", {
            programUuid,
            name: name + " flying group",
            aircraftIds: [],
            permissions: ["read", ...options.alsoOnEvery],
          }),
        );
      const userId = await ctx.db.insert("users", {
        name,
        email: name.replaceAll(" ", ".").toLowerCase() + "@example.test",
        active,
        isAdmin: false,
        emailAlerts: true,
        groupIds,
        activeProgramUuid: programUuid,
      });
      const session = await ctx.db.insert("authSessions", {
        userId,
        expirationTime: options.sessionEnds ?? Date.now() + DAY_MS,
      });
      return { userId, groupId, subject: `${userId}|${session}` };
    };
    const mx: Permission[] = ["flight", "discrepancy", "maintenance"];
    return {
      pilot: await member("Line Pilot", ["flight", "discrepancy"]),
      mechanicPilot: await member("Mechanic Pilot", mx),
      mechanic: await member("Shop Mechanic", ["maintenance"]),
      admin: await member("Program Admin", [], { programAdmin: true }),
      otherAircraft: await member("Other Aircraft Mechanic", ["maintenance"], {
        aircraftIds: [second.uuid],
        alsoOnEvery: ["flight", "discrepancy"],
      }),
      outsider: await member("Other Mechanic", mx, {
        programUuid: "other-program",
      }),
      disabled: await member("Disabled Mechanic", mx, { active: false }),
      expired: await member("Expired Mechanic", mx, {
        sessionEnds: Date.now() - HOUR_MS,
      }),
      adminMechanic: await member("Admin Mechanic", ["maintenance"], {
        programAdmin: true,
      }),
    };
  });
  // Accounts inserted directly predate the memberships index; backfill it.
  await t.mutation(internal.memberships.backfill, {});
  const as = (who: keyof typeof ids) =>
    t.withIdentity({ subject: ids[who].subject });
  const flight = (authorId: Id<"users">, dispatchOverrideReason?: string) => ({
    programUuid: "demo-program",
    kind: "flight" as const,
    uuid: crypto.randomUUID(),
    authorId,
    baseVersion: 0,
    dispatchOverrideReason,
    input: flightInput(a, authorId),
  });
  const flights = () => t.run((ctx) => ctx.db.query("flights").collect());
  return { t, a, ids, as, flight, flights };
}

function flightInput(
  a: ReturnType<typeof demoSnapshot>["aircraft"][number],
  pilotId: string,
): FlightInput {
  return {
    aircraftUuid: a.uuid,
    pilotId,
    startTime: new Date(Date.now() - HOUR_MS).toISOString(),
    hobbsOn: a.currentHobbs + HOUR_SECONDS,
    landings: 1,
    cycles: 1,
    origin: "AAA",
    destination: "BBB",
    operation: "Private (Part 91)",
    flightRules: "VFR",
    remarks: "",
    discrepancy: "",
  };
}

// The refusal's message: a ConvexError's data, else a plain Error's message
// (the session refusal is a plain Error by design, convex/access.ts).
async function refusal(promise: Promise<unknown>) {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  if (error instanceof ConvexError) return String(error.data);
  expect(error).toBeInstanceOf(Error);
  return (error as Error).message;
}

type Fixture = Awaited<ReturnType<typeof fixture>>;
type Who = keyof Fixture["ids"];

function submitOverride(f: Fixture, who: Who) {
  return f.as(who).mutation(api.operations.submit, {
    operation: f.flight(f.ids[who].userId, REASON),
  });
}

describe("who may override a grounded aircraft", () => {
  it("lets a pilot with maintenance access override, storing the snapshot", async () => {
    const f = await fixture();
    const operation = f.flight(f.ids.mechanicPilot.userId, REASON);
    const before = Date.now();
    expect(
      await f.as("mechanicPilot").mutation(api.operations.submit, {
        operation,
      }),
    ).toEqual({ status: "accepted" });
    const state = await f.t.run(async (ctx) => ({
      flight: (await ctx.db.query("flights").collect())[0],
      audit: await ctx.db.query("audit").collect(),
      report: (await ctx.db.query("discrepancies").collect())[0],
    }));
    expect(state.flight.dispatchOverride).toEqual({
      by: f.ids.mechanicPilot.userId,
      name: "Mechanic Pilot",
      reason: REASON,
      at: expect.any(Number),
      items: [
        {
          kind: "discrepancy",
          label: "Open discrepancy: Alternator inoperative",
          entityUuid: "alternator",
        },
      ],
    });
    expect(state.flight.dispatchOverride!.at).toBeGreaterThanOrEqual(before);
    const row = state.audit.find(
      (e) => e.action === "flight.dispatch_override",
    );
    expect(row).toMatchObject({
      entityUuid: operation.uuid,
      aircraftUuid: operation.input.aircraftUuid,
      reason: REASON,
    });
    expect(JSON.parse(row!.after!)).toEqual(state.flight.dispatchOverride);
    // The override resolves nothing: the report stays open and grounding.
    expect(state.report).toMatchObject({ status: "open", grounding: true });
  });

  it("lets a program administrator override", async () => {
    const f = await fixture();
    expect(await submitOverride(f, "admin")).toEqual({ status: "accepted" });
  });

  it.each<Who>(["pilot", "otherAircraft"])(
    "refuses %s with the override refusal and stores nothing",
    async (who) => {
      const f = await fixture();
      expect(await refusal(submitOverride(f, who))).toBe(OVERRIDE_REFUSAL);
      expect(await f.flights()).toEqual([]);
    },
  );

  it("refuses a maintenance user of another program", async () => {
    const f = await fixture();
    expect(await refusal(submitOverride(f, "outsider"))).toBe(
      "Flight Program changed. Reopen the form in the correct program.",
    );
    expect(await f.flights()).toEqual([]);
  });

  it.each<Who>(["disabled", "expired"])(
    "refuses the %s account before any rule runs",
    async (who) => {
      const f = await fixture();
      expect(await refusal(submitOverride(f, who))).toBe(SESSION_REFUSAL);
      expect(await f.flights()).toEqual([]);
    },
  );

  it("keeps the 10-character minimum for maintenance too", async () => {
    const f = await fixture();
    expect(
      await refusal(
        f.as("mechanicPilot").mutation(api.operations.submit, {
          operation: f.flight(f.ids.mechanicPilot.userId, "  too short "),
        }),
      ),
    ).toBe("Explain the dispatch override in 10–1000 characters.");
  });

  it("records one flight and one change-log row for a resent entry", async () => {
    const f = await fixture();
    const operation = f.flight(f.ids.mechanicPilot.userId, REASON);
    const submit = () =>
      f.as("mechanicPilot").mutation(api.operations.submit, { operation });
    await submit();
    expect(await submit()).toEqual({ status: "accepted" });
    const audit = await f.t.run((ctx) => ctx.db.query("audit").collect());
    expect(
      audit.filter((e) => e.action === "flight.dispatch_override"),
    ).toHaveLength(1);
  });
});

describe("the device and the server agree", () => {
  // Everyone here may log flights on the aircraft, so only the override
  // decides the outcome.
  it.each<Who>(["pilot", "mechanicPilot", "admin", "otherAircraft"])(
    "gives %s the same answer from the synced copy as at submission",
    async (who) => {
      const f = await fixture();
      const copy = await f.as(who).query(api.operations.snapshot, {});
      const device = canOverrideDispatch(copy!, f.a.uuid);
      const accepted = await submitOverride(f, who).then(
        () => true,
        () => false,
      );
      expect(accepted).toBe(device);
    },
  );

  it("refuses at sync an override made offline before maintenance was removed", async () => {
    const f = await fixture();
    const copy = await f.as("mechanicPilot").query(api.operations.snapshot, {});
    expect(canOverrideDispatch(copy!, f.a.uuid)).toBe(true);
    const pilotGroup = await f.t.run(async (ctx) => {
      const id = await ctx.db.insert("groups", {
        programUuid: "demo-program",
        name: "Pilots only",
        aircraftIds: [],
        permissions: ["read", "flight", "discrepancy"],
      });
      await ctx.db.patch(f.ids.mechanicPilot.userId, { groupIds: [id] });
      return id;
    });
    expect(pilotGroup).toBeTruthy();
    await f.t.mutation(internal.memberships.backfill, {});
    expect(await refusal(submitOverride(f, "mechanicPilot"))).toBe(
      OVERRIDE_REFUSAL,
    );
    expect(await f.flights()).toEqual([]);
  });
});

describe("who is told of an override", () => {
  it("emails administrators and maintenance once, never the overrider, a flight-only pilot, another aircraft's or program's people, or a disabled account", async () => {
    const f = await fixture();
    await submitOverride(f, "mechanicPilot");
    const request = stubResend();
    await f.t.action(internal.alerts.sendDigests, {});
    // An expired session ends sign-in, not membership: that mechanic is told.
    expect(recipientsOf(request)).toEqual([
      "admin.mechanic@example.test",
      "expired.mechanic@example.test",
      "program.admin@example.test",
      "shop.mechanic@example.test",
    ]);
    const emails = overrideEmails(request);
    const both = emails.find((e) => e.to[0] === "admin.mechanic@example.test");
    expect(both!.text.split(OVERRIDE_TITLE)).toHaveLength(2);
    expect(emails[0].text).toContain(REASON);
    expect(emails[0].text).toContain(
      "Open discrepancy: Alternator inoperative",
    );
    // Keyed by the flight: the next digest does not list it again.
    request.mockClear();
    await f.t.action(internal.alerts.sendDigests, {});
    expect(recipientsOf(request)).toEqual([]);
  });

  it("lists an override that waited offline for weeks, stamped when it synced", async () => {
    const f = await fixture();
    const operation = f.flight(f.ids.mechanicPilot.userId, REASON);
    operation.input.startTime = new Date(
      Date.now() - 20 * DAY_MS,
    ).toISOString();
    await f.as("mechanicPilot").mutation(api.operations.submit, { operation });
    const request = stubResend();
    await f.t.action(internal.alerts.sendDigests, {});
    expect(recipientsOf(request)).toContain("program.admin@example.test");
  });

  // The server reads overrides one day beyond the 7-day alert window; a
  // shorter read would let forgetCleared drop alerts devices still show.
  it("still sends an override 6 days old to a digest that has not listed it", async () => {
    expect(await overrideRecipientsAfter(6)).toContain(
      "program.admin@example.test",
    );
  });

  it("drops an override once it is older than the 7-day alert window", async () => {
    expect(await overrideRecipientsAfter(9)).toEqual([]);
  });

  it("is not urgent: submitting the override sends no immediate email", async () => {
    const f = await fixture();
    vi.useFakeTimers();
    const request = stubResend();
    await submitOverride(f, "mechanicPilot");
    await f.t.finishAllScheduledFunctions(vi.runAllTimers);
    // The urgent check ran: the grounding itself went out at once.
    expect(request.mock.calls.length).toBeGreaterThan(0);
    expect(recipientsOf(request)).toEqual([]);
  });
});

// Overrides now, then runs the first digest the given number of days later.
async function overrideRecipientsAfter(days: number) {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.now() });
  const f = await fixture();
  await submitOverride(f, "mechanicPilot");
  vi.setSystemTime(Date.now() + days * DAY_MS);
  const request = stubResend();
  await f.t.action(internal.alerts.sendDigests, {});
  return recipientsOf(request);
}

function stubResend() {
  vi.stubEnv("RESEND_API_KEY", "re_test");
  vi.stubEnv("RESEND_FROM", "Maintenance Records <alerts@example.test>");
  vi.stubEnv("SITE_URL", "https://app.example.test");
  const request = vi
    .fn<typeof fetch>()
    .mockImplementation(
      async () => new Response(JSON.stringify({ id: "1" }), { status: 200 }),
    );
  vi.stubGlobal("fetch", request);
  return request;
}

function overrideEmails(
  request: ReturnType<typeof stubResend>,
): { to: string[]; text: string }[] {
  return request.mock.calls
    .map(([, init]) => JSON.parse(String(init?.body)))
    .filter((body) => String(body.text).includes(OVERRIDE_TITLE));
}

// Who was emailed the override alert, sorted.
function recipientsOf(request: ReturnType<typeof stubResend>) {
  return overrideEmails(request)
    .map((body) => body.to[0])
    .sort();
}
