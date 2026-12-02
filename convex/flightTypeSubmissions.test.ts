/**
 * Responsibility: Pins how submitting and reviewing a flight treat its type
 *   of operation on the server: the four standard types on an install that
 *   never changed its list, and stored flights left as logged when a review
 *   replays them.
 * Layer: Test. convex-test suite; never shipped in the build.
 * Dependencies: convex/operations.ts (submit, reviewFlight),
 *   convex/settingVersions.ts, convex/schema.ts, convex/server (types),
 *   src/domain (flightTypes, model), src/data/demo.ts (fixture).
 */
import { convexTest } from "convex-test";
import type { FunctionArgs } from "convex/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";
import { appendVersion, latestVersion } from "./settingVersions";
import { demoSnapshot } from "../src/data/demo";
import {
  applyFlightTypeCommand,
  flightTypeListFrom,
  flightTypeListSchema,
  type FlightTypeCommand,
} from "../src/domain/flightTypes";
import { FLIGHT_OPERATIONS, type FlightInput } from "../src/domain/model";

const modules = import.meta.glob([
  "./**/*.ts",
  "./_generated/*.js",
  "!./**/*.test.ts",
  "!./**/*.d.ts",
]);
const PROGRAM = "demo-program";
const NOW = Date.parse("2026-12-01T12:00:00Z");
const FIRST_START = Date.parse("2026-11-30T08:00:00Z");
const HOUR_MS = 3_600_000;
const HOUR_SECONDS = 3600;
const SESSION_MS = 86_400_000;
const REVIEW_REASON = "Checked against the paper log";
const [PRIVATE, TRAINING, COMMERCIAL, FERRY] = FLIGHT_OPERATIONS;

type Member = { id: Id<"users">; subject: string };
type FlightEntry = Extract<
  FunctionArgs<typeof api.operations.submit>["operation"],
  { kind: "flight" }
>;

/**
 * Seeds the demo program and its first aircraft with a system administrator
 * and a pilot, and helpers to queue, submit and review flights and to change
 * the install's flight types as an administrator's commands would.
 */
async function fixture() {
  const t = convexTest(schema, modules);
  const opening = demoSnapshot().aircraft[0];
  const people = await t.run(async (ctx) => {
    await ctx.db.insert("programs", demoSnapshot().programs![0]);
    await ctx.db.insert("aircraft", opening);
    const signIn = async (isAdmin: boolean, groupIds: Id<"groups">[]) => {
      const id = await ctx.db.insert("users", {
        name: isAdmin ? "Admin" : "Pilot",
        active: true,
        isAdmin,
        activeProgramUuid: PROGRAM,
        groupIds,
      });
      const session = await ctx.db.insert("authSessions", {
        userId: id,
        expirationTime: NOW + SESSION_MS,
      });
      return { id, subject: `${id}|${session}` };
    };
    const pilots = await ctx.db.insert("groups", {
      programUuid: PROGRAM,
      name: "Pilots",
      aircraftIds: [opening.uuid],
      permissions: ["read", "flight", "discrepancy"],
    });
    return {
      admin: await signIn(true, []),
      pilot: await signIn(false, [pilots]),
    };
  });
  const as = (who: Member) => t.withIdentity({ subject: who.subject });
  const storedAircraft = async () =>
    (await t.run((ctx) =>
      ctx.db
        .query("aircraft")
        .withIndex("uuid", (q) => q.eq("uuid", opening.uuid))
        .unique(),
    ))!;
  let queued = 0;
  // The pilot's next leg: two hours after the last one queued here, and an
  // hour on the Hobbs past the aircraft as stored.
  const nextEntry = async (
    operation: FlightInput["operation"],
  ): Promise<FlightEntry> => {
    const stored = await storedAircraft();
    const start = FIRST_START + queued++ * 2 * HOUR_MS;
    return {
      programUuid: PROGRAM,
      kind: "flight",
      uuid: crypto.randomUUID(),
      authorId: people.pilot.id,
      baseVersion: stored.version,
      input: {
        aircraftUuid: opening.uuid,
        pilotId: people.pilot.id,
        startTime: new Date(start).toISOString(),
        hobbsOn: stored.currentHobbs + HOUR_SECONDS,
        landings: 1,
        cycles: 1,
        origin: "AAA",
        destination: "BBB",
        operation,
        flightRules: "VFR",
        remarks: "",
        discrepancy: "",
      },
    };
  };
  // An entry found late: dated before every leg queued here and half an hour
  // past the opening Hobbs, so the server holds it once a leg is stored.
  const lateEntry = async (
    operation: FlightInput["operation"],
  ): Promise<FlightEntry> => {
    const entry = await nextEntry(operation);
    const input = {
      ...entry.input,
      startTime: new Date(FIRST_START - HOUR_MS).toISOString(),
      hobbsOn: opening.currentHobbs + HOUR_SECONDS / 2,
    };
    return { ...entry, input };
  };
  const submit = (who: Member, operation: FlightEntry) =>
    as(who).mutation(api.operations.submit, { operation });
  const review = (
    who: Member,
    uuid: string,
    input: FlightInput,
    decision: "accept" | "reject" = "accept",
  ) =>
    as(who).mutation(api.operations.reviewFlight, {
      requestUuid: crypto.randomUUID(),
      programUuid: PROGRAM,
      uuid,
      decision,
      reason: REVIEW_REASON,
      input,
    });
  // Saves one version of the list per command, as the administrator.
  const changeList = (commands: FlightTypeCommand[]) =>
    t.run(async (ctx) => {
      for (const command of commands) {
        const current = await latestVersion(ctx, "flightType");
        const change = applyFlightTypeCommand(
          flightTypeListFrom(current),
          command,
        );
        await appendVersion(ctx, "flightType", {
          expectedVersion: current?.version ?? 0,
          savedBy: people.admin.id,
          reason: change.reason,
          schema: flightTypeListSchema,
          payload: change.list,
          action: change.action,
          before: change.before,
          after: change.after,
        });
      }
    });
  const storedFlights = () => t.run((ctx) => ctx.db.query("flights").collect());
  return {
    ...people,
    opening,
    nextEntry,
    lateEntry,
    submit,
    review,
    changeList,
    storedAircraft,
    storedFlights,
  };
}

// Flights here are dated at the end of November 2026, and a flight over a
// year old is held for review, so the server's clock is pinned.
beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
});
afterEach(() => {
  vi.useRealTimers();
});

it("accepts each of the four standard types on an install that never changed its list", async () => {
  const f = await fixture();
  for (const operation of FLIGHT_OPERATIONS)
    expect(await f.submit(f.pilot, await f.nextEntry(operation))).toEqual({
      status: "accepted",
    });
  expect((await f.storedFlights()).map((flight) => flight.operation)).toEqual([
    ...FLIGHT_OPERATIONS,
  ]);
});

it("reviews a held flight to each of the four standard types on an install that never changed its list", async () => {
  const f = await fixture();
  await f.submit(f.pilot, await f.nextEntry(PRIVATE));
  const late = await f.lateEntry(TRAINING);
  expect(await f.submit(f.pilot, late)).toEqual({ status: "review" });
  for (const operation of [TRAINING, COMMERCIAL, FERRY, PRIVATE]) {
    await f.review(f.admin, late.uuid, { ...late.input, operation });
    const [, reviewed] = await f.storedFlights();
    expect(reviewed).toMatchObject({ status: "accepted", operation });
  }
});

it("replays flights stored with the four standard labels after a later review", async () => {
  const f = await fixture();
  for (const operation of FLIGHT_OPERATIONS)
    await f.submit(f.pilot, await f.nextEntry(operation));
  const late = await f.lateEntry(FERRY);
  expect(await f.submit(f.pilot, late)).toEqual({ status: "review" });
  await f.changeList([
    { action: "makeDefault", id: "commercial-135" },
    { action: "retire", id: "private-91" },
    { action: "retire", id: "training-61-141" },
    { action: "retire", id: "maintenance-ferry" },
  ]);
  await f.review(f.admin, late.uuid, late.input);
  // The late flight now comes first, so the replay runs through the four
  // stored legs after it and moves the first one's starting reading.
  const flights = await f.storedFlights();
  expect(flights.map((flight) => [flight.operation, flight.status])).toEqual([
    [PRIVATE, "accepted"],
    [TRAINING, "accepted"],
    [COMMERCIAL, "accepted"],
    [FERRY, "accepted"],
    [FERRY, "accepted"],
  ]);
  expect(flights[0].hobbsOff).toBe(late.input.hobbsOn);
  expect(await f.storedAircraft()).toMatchObject({
    currentHobbs: f.opening.currentHobbs + 4 * HOUR_SECONDS,
    landings: f.opening.landings + 5,
  });
});
