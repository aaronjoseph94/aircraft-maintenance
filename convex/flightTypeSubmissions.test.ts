/**
 * Responsibility: Pins how submitting and reviewing a flight check its type
 *   of operation against the install's stored list on the server: the four
 *   standard types on an install that never changed its list, a type retired
 *   while an entry waited, an install's own type and a label it does not
 *   list, a review keeping or changing a type, stored flights left as
 *   logged by a replay, and a stored list that cannot be read.
 * Layer: Test. convex-test suite; never shipped in the build.
 * Dependencies: convex/operations.ts (submit, reviewFlight),
 *   convex/flightTypes.ts (repair),
 *   convex/settingVersions.ts, convex/schema.ts, convex/values,
 *   convex/server (types), src/domain (flightTypes, settingVersions, model),
 *   src/data/demo.ts (fixture).
 */
import { convexTest, type TestConvex } from "convex-test";
import type { FunctionArgs } from "convex/server";
import { ConvexError } from "convex/values";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import schema from "./schema";
import { appendVersion, latestVersion } from "./settingVersions";
import { demoSnapshot } from "../src/data/demo";
import {
  applyFlightTypeCommand,
  DEFAULT_FLIGHT_TYPES,
  flightTypeListFrom,
  flightTypeListSchema,
  type FlightTypeCommand,
  type FlightTypeList,
} from "../src/domain/flightTypes";
import { FLIGHT_OPERATIONS, type FlightInput } from "../src/domain/model";
import {
  SettingPayloadError,
  settingTable,
} from "../src/domain/settingVersions";

const modules = import.meta.glob([
  "./**/*.ts",
  "./_generated/*.js",
  "!./**/*.test.ts",
  "!./**/*.d.ts",
]);
const PROGRAM = "demo-program";
const OPENING = demoSnapshot().aircraft[0];
// An aircraft of another Flight Program, which no review here may name.
const ELSEWHERE = {
  ...OPENING,
  uuid: "aircraft-elsewhere",
  programUuid: "another-program",
};
const NOW = Date.parse("2026-12-01T12:00:00Z");
const FIRST_START = Date.parse("2026-11-30T08:00:00Z");
const HOUR_MS = 3_600_000;
const HOUR_SECONDS = 3600;
const SESSION_MS = 86_400_000;
const [PRIVATE, TRAINING, COMMERCIAL, FERRY] = FLIGHT_OPERATIONS;
const RETIRE_FERRY: FlightTypeCommand[] = [
  { action: "retire", id: "maintenance-ferry" },
];
const FERRY_RETIRED =
  "“Maintenance/ferry” is retired. Choose a current type of operation.";
const COMMERCIAL_NOT_LISTED =
  "“Commercial (Part 135)” is not a type of operation on this install. Edit the entry and choose one from the list.";
const BANNER_TOW = "Banner tow";
const BANNER_TOW_NOT_LISTED =
  "“Banner tow” is not a type of operation on this install. Edit the entry and choose one from the list.";
const RESENT_WITH_CHANGES =
  "This entry was already received with different details, which were not saved. Check the flight log, then discard this copy or log the flight again.";

type Db = TestConvex<typeof schema>;
type Member = { id: Id<"users">; subject: string };
type Entry = FunctionArgs<typeof api.operations.submit>["operation"];
type FlightEntry = Extract<Entry, { kind: "flight" }>;
type Operation = FlightInput["operation"];
interface Fixture {
  t: Db;
  /** A system administrator, who reviews flights. */
  admin: Member;
  pilot: Member;
  /** A member who may only read the aircraft. */
  observer: Member;
}

// The demo program and its first aircraft, with one member of each kind.
async function fixture(): Promise<Fixture> {
  const t = convexTest(schema, modules);
  const people = await t.run(async (ctx) => {
    await ctx.db.insert("programs", demoSnapshot().programs![0]);
    await ctx.db.insert("aircraft", OPENING);
    const pilots = await addGroup(ctx, ["read", "flight", "discrepancy"]);
    const observers = await addGroup(ctx, ["read"]);
    await ctx.db.insert("aircraft", ELSEWHERE);
    return {
      admin: await signIn(ctx),
      pilot: await signIn(ctx, [pilots]),
      observer: await signIn(ctx, [observers]),
    };
  });
  return { t, ...people };
}

function addGroup(ctx: MutationCtx, permissions: Doc<"groups">["permissions"]) {
  return ctx.db.insert("groups", {
    programUuid: PROGRAM,
    name: permissions.join(", "),
    aircraftIds: [OPENING.uuid],
    permissions,
  });
}

// A signed-in member of the groups, or a system administrator given none.
async function signIn(ctx: MutationCtx, groupIds?: Id<"groups">[]) {
  const id = await ctx.db.insert("users", {
    name: groupIds ? "Member" : "Admin",
    active: true,
    isAdmin: !groupIds,
    activeProgramUuid: PROGRAM,
    groupIds: groupIds ?? [],
  });
  const session = await ctx.db.insert("authSessions", {
    userId: id,
    expirationTime: NOW + SESSION_MS,
  });
  return { id, subject: `${id}|${session}` };
}

// The aircraft, its flights and the change log: what a refused or failed
// call must leave as it was.
function records({ t }: Fixture) {
  return t.run(async (ctx) => ({
    aircraft: (await ctx.db
      .query("aircraft")
      .withIndex("uuid", (q) => q.eq("uuid", OPENING.uuid))
      .unique())!,
    flights: await ctx.db.query("flights").collect(),
    audit: await ctx.db.query("audit").collect(),
  }));
}

// The pilot's next leg: two hours after the aircraft's latest flight and an
// hour on the Hobbs past its stored reading.
async function nextEntry(f: Fixture, operation: Operation) {
  const { aircraft } = await records(f);
  const latest = aircraft.latestFlightAt
    ? Date.parse(aircraft.latestFlightAt)
    : FIRST_START - 2 * HOUR_MS;
  const entry: FlightEntry = {
    programUuid: PROGRAM,
    kind: "flight",
    uuid: crypto.randomUUID(),
    authorId: f.pilot.id,
    baseVersion: aircraft.version,
    input: {
      aircraftUuid: OPENING.uuid,
      pilotId: f.pilot.id,
      startTime: new Date(latest + 2 * HOUR_MS).toISOString(),
      hobbsOn: aircraft.currentHobbs + HOUR_SECONDS,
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
  return entry;
}

// An entry found late: dated before the first leg and half an hour past the
// opening Hobbs, so the server holds it once a leg is stored.
async function lateEntry(f: Fixture, operation: Operation) {
  const entry = await nextEntry(f, operation);
  const startTime = new Date(FIRST_START - HOUR_MS).toISOString();
  const hobbsOn = OPENING.currentHobbs + HOUR_SECONDS / 2;
  return { ...entry, input: { ...entry.input, startTime, hobbsOn } };
}

function retyped(entry: FlightEntry, operation: Operation): FlightEntry {
  return { ...entry, input: { ...entry.input, operation } };
}

function submit({ t }: Fixture, who: Member, operation: Entry) {
  return t
    .withIdentity({ subject: who.subject })
    .mutation(api.operations.submit, { operation });
}

function review(
  { t }: Fixture,
  who: Member,
  { uuid, input }: FlightEntry,
  decision: "accept" | "reject" = "accept",
) {
  return t
    .withIdentity({ subject: who.subject })
    .mutation(api.operations.reviewFlight, {
      requestUuid: crypto.randomUUID(),
      programUuid: PROGRAM,
      uuid,
      decision,
      reason: "Checked against the paper log",
      input,
    });
}

// Saves one version of the list per command, as the administrator's saves do.
function changeList({ t, admin }: Fixture, commands: FlightTypeCommand[]) {
  return t.run(async (ctx) => {
    for (const command of commands) {
      const current = await latestVersion(ctx, "flightType");
      const list = flightTypeListFrom(current);
      const change = applyFlightTypeCommand(list, command);
      await appendVersion(ctx, "flightType", {
        expectedVersion: current?.version ?? 0,
        savedBy: admin.id,
        reason: change.reason,
        schema: flightTypeListSchema,
        payload: change.list,
        action: change.action,
        before: change.before,
        after: change.after,
      });
    }
  });
}

// Stores a row no save could write: appendVersion parses every payload.
function damageList({ t, admin }: Fixture) {
  return t.run(async (ctx) => {
    const current = await latestVersion(ctx, "flightType");
    await ctx.db.insert(settingTable("flightType"), {
      version: (current?.version ?? 0) + 1,
      savedAt: NOW,
      savedBy: admin.id,
      payload: "not json",
    });
  });
}

// Saves a whole list over a damaged newest version through the operator's
// repair, the only save that can leave a list without a standard type.
async function repairList({ t }: Fixture, list: FlightTypeList) {
  const current = await t.run((ctx) => latestVersion(ctx, "flightType"));
  await t.mutation(internal.flightTypes.repair, {
    list: JSON.stringify(list),
    version: current?.version ?? 0,
    reason: "Restored from the change log",
  });
}

// The error a call was refused or failed with.
function errorOf(call: Promise<unknown>) {
  return call.then(
    () => {
      throw new Error("Expected the call to fail.");
    },
    (error: unknown) => error,
  );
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
  for (const operation of FLIGHT_OPERATIONS) {
    const entry = await nextEntry(f, operation);
    expect(await submit(f, f.pilot, entry)).toEqual({ status: "accepted" });
  }
  const { flights } = await records(f);
  expect(flights.map((flight) => flight.operation)).toEqual([
    ...FLIGHT_OPERATIONS,
  ]);
});

it("files the problem report a flight carries once its type is checked", async () => {
  const f = await fixture();
  await changeList(f, RETIRE_FERRY);
  const entry = await nextEntry(f, FERRY);
  const reporting = {
    ...entry,
    input: { ...entry.input, discrepancy: "Nose strut is low." },
  };
  expect(await submit(f, f.pilot, reporting)).toEqual({ status: "accepted" });
  const reports = await f.t.run((ctx) =>
    ctx.db.query("discrepancies").collect(),
  );
  expect(reports).toMatchObject([
    { flightUuid: entry.uuid, description: "Nose strut is low." },
  ]);
});

it("reviews a held flight to each of the four standard types on an install that never changed its list", async () => {
  const f = await fixture();
  await submit(f, f.pilot, await nextEntry(f, PRIVATE));
  const late = await lateEntry(f, TRAINING);
  expect(await submit(f, f.pilot, late)).toEqual({ status: "review" });
  for (const operation of [TRAINING, COMMERCIAL, FERRY, PRIVATE]) {
    await review(f, f.admin, retyped(late, operation));
    const { flights } = await records(f);
    expect(flights[1]).toMatchObject({ status: "accepted", operation });
  }
});

it("replays flights stored with the four standard labels after a later review", async () => {
  const f = await fixture();
  for (const operation of FLIGHT_OPERATIONS)
    await submit(f, f.pilot, await nextEntry(f, operation));
  const late = await lateEntry(f, FERRY);
  expect(await submit(f, f.pilot, late)).toEqual({ status: "review" });
  await changeList(f, [
    { action: "makeDefault", id: "commercial-135" },
    { action: "retire", id: "private-91" },
    { action: "retire", id: "training-61-141" },
    { action: "retire", id: "maintenance-ferry" },
  ]);
  await review(f, f.admin, late);
  // The late flight now comes first, so the replay runs through the four
  // stored legs after it and moves the first one's starting reading.
  const { flights, aircraft } = await records(f);
  expect(flights.map((flight) => [flight.operation, flight.status])).toEqual([
    [PRIVATE, "accepted"],
    [TRAINING, "accepted"],
    [COMMERCIAL, "accepted"],
    [FERRY, "accepted"],
    [FERRY, "accepted"],
  ]);
  expect(flights[0].hobbsOff).toBe(late.input.hobbsOn);
  expect(aircraft).toMatchObject({
    currentHobbs: OPENING.currentHobbs + 4 * HOUR_SECONDS,
    landings: OPENING.landings + 5,
  });
});

it("accepts a queued flight whose type was retired while it waited", async () => {
  const f = await fixture();
  const queued = await nextEntry(f, FERRY);
  await changeList(f, RETIRE_FERRY);
  expect(await submit(f, f.pilot, queued)).toEqual({ status: "accepted" });
  const { flights, audit } = await records(f);
  expect(flights).toMatchObject([{ uuid: queued.uuid, operation: FERRY }]);
  expect(audit.at(-1)).toMatchObject({
    action: "flight.created",
    entityUuid: queued.uuid,
  });
});

it("keeps a retired type when a held flight is reviewed", async () => {
  const f = await fixture();
  await submit(f, f.pilot, await nextEntry(f, PRIVATE));
  const late = await lateEntry(f, FERRY);
  await changeList(f, RETIRE_FERRY);
  expect(await submit(f, f.pilot, late)).toEqual({ status: "review" });
  const decisions = [
    ["reject", "rejected"],
    ["accept", "accepted"],
  ] as const;
  for (const [decision, status] of decisions) {
    await review(f, f.admin, late, decision);
    const { flights } = await records(f);
    expect(flights[1]).toMatchObject({ status, operation: FERRY });
  }
});

it("refuses changing a reviewed flight to a retired type, changing nothing, and takes one in use", async () => {
  const f = await fixture();
  await submit(f, f.pilot, await nextEntry(f, PRIVATE));
  const late = await lateEntry(f, PRIVATE);
  await submit(f, f.pilot, late);
  await changeList(f, RETIRE_FERRY);
  const before = await records(f);
  const error = await errorOf(review(f, f.admin, retyped(late, FERRY)));
  expect(error).toBeInstanceOf(ConvexError);
  expect(error).toMatchObject({ data: FERRY_RETIRED });
  expect(await records(f)).toEqual(before);
  await review(f, f.admin, retyped(late, TRAINING));
  const { flights } = await records(f);
  expect(flights[1]).toMatchObject({
    status: "accepted",
    operation: TRAINING,
  });
});

it("refuses a standard type the stored list lacks as a ConvexError, storing nothing", async () => {
  const f = await fixture();
  const types = DEFAULT_FLIGHT_TYPES.types.filter(
    (type) => type.label !== COMMERCIAL,
  );
  await damageList(f);
  await repairList(f, { ...DEFAULT_FLIGHT_TYPES, types });
  const before = await records(f);
  const queued = await nextEntry(f, COMMERCIAL);
  const error = await errorOf(submit(f, f.pilot, queued));
  expect(error).toBeInstanceOf(ConvexError);
  expect(error).toMatchObject({ data: COMMERCIAL_NOT_LISTED });
  expect(await records(f)).toEqual(before);
});

it("accepts a custom active type", async () => {
  const f = await fixture();
  await changeList(f, [{ action: "add", label: BANNER_TOW }]);
  const queued = await nextEntry(f, BANNER_TOW);
  expect(await submit(f, f.pilot, queued)).toEqual({ status: "accepted" });
  const late = await lateEntry(f, PRIVATE);
  expect(await submit(f, f.pilot, late)).toEqual({ status: "review" });
  await review(f, f.admin, retyped(late, BANNER_TOW));
  const { flights } = await records(f);
  expect(flights.map((flight) => [flight.operation, flight.status])).toEqual([
    [BANNER_TOW, "accepted"],
    [BANNER_TOW, "accepted"],
  ]);
});

it("refuses an unknown label as a ConvexError, storing nothing", async () => {
  const f = await fixture();
  await submit(f, f.pilot, await nextEntry(f, PRIVATE));
  const late = await lateEntry(f, PRIVATE);
  await submit(f, f.pilot, late);
  const before = await records(f);
  const refusals = [
    submit(f, f.pilot, await nextEntry(f, BANNER_TOW)),
    review(f, f.admin, retyped(late, BANNER_TOW)),
  ];
  for (const refused of refusals) {
    const error = await errorOf(refused);
    expect(error).toBeInstanceOf(ConvexError);
    expect(error).toMatchObject({ data: BANNER_TOW_NOT_LISTED });
  }
  expect(await records(f)).toEqual(before);
});

it("fails a new flight as a fault, storing nothing, until the stored list is repaired", async () => {
  const f = await fixture();
  const queued = await nextEntry(f, FERRY);
  await damageList(f);
  const before = await records(f);
  const error = await errorOf(submit(f, f.pilot, queued));
  expect(error).toBeInstanceOf(SettingPayloadError);
  expect(error).toMatchObject({ key: "flightType", version: 1 });
  // Not a refusal: production shows the device no reason, so the pilot is
  // never told to choose another type.
  expect(error).not.toBeInstanceOf(ConvexError);
  expect(await records(f)).toEqual(before);
  await repairList(f, DEFAULT_FLIGHT_TYPES);
  expect(await submit(f, f.pilot, queued)).toEqual({ status: "accepted" });
});

it("fails a review as a fault, changing nothing, until the stored list is repaired", async () => {
  const f = await fixture();
  await submit(f, f.pilot, await nextEntry(f, PRIVATE));
  const late = await lateEntry(f, PRIVATE);
  await submit(f, f.pilot, late);
  await damageList(f);
  const before = await records(f);
  const error = await errorOf(review(f, f.admin, late));
  expect(error).toBeInstanceOf(SettingPayloadError);
  expect(error).not.toBeInstanceOf(ConvexError);
  expect(await records(f)).toEqual(before);
  await repairList(f, DEFAULT_FLIGHT_TYPES);
  await review(f, f.admin, late);
  const { flights } = await records(f);
  expect(flights[1]).toMatchObject({ status: "accepted" });
});

it("refuses a caller without permission before it reads the list", async () => {
  const f = await fixture();
  await submit(f, f.pilot, await nextEntry(f, PRIVATE));
  const late = await lateEntry(f, PRIVATE);
  await submit(f, f.pilot, late);
  await damageList(f);
  const observed = {
    ...late,
    uuid: crypto.randomUUID(),
    authorId: f.observer.id,
  };
  expect(await errorOf(submit(f, f.observer, observed))).toMatchObject({
    data: "You do not have permission for this aircraft.",
  });
  expect(await errorOf(review(f, f.pilot, late))).toMatchObject({
    data: "Flight Program administrator required.",
  });
  // An administrator passes the reviewer check, so only the aircraft check
  // stands between this review and the list.
  const elsewhere = { ...late.input, aircraftUuid: ELSEWHERE.uuid };
  const outside = { ...late, input: elsewhere };
  expect(await errorOf(review(f, f.admin, outside))).toMatchObject({
    data: "You do not have permission for this aircraft.",
  });
});

it("refuses a resent flight whose type differs, storing nothing", async () => {
  const f = await fixture();
  const types = DEFAULT_FLIGHT_TYPES.types.filter(
    (type) => type.label !== COMMERCIAL,
  );
  await damageList(f);
  await repairList(f, { ...DEFAULT_FLIGHT_TYPES, types });
  const sent = await nextEntry(f, PRIVATE);
  await submit(f, f.pilot, sent);
  const before = await records(f);
  const error = await errorOf(submit(f, f.pilot, retyped(sent, COMMERCIAL)));
  expect(error).toBeInstanceOf(ConvexError);
  expect(error).toMatchObject({ data: RESENT_WITH_CHANGES });
  expect(await records(f)).toEqual(before);
});

it("answers a resent flight and files a problem report while the stored list cannot be read", async () => {
  const f = await fixture();
  const sent = await nextEntry(f, PRIVATE);
  await submit(f, f.pilot, sent);
  await damageList(f);
  expect(await submit(f, f.pilot, sent)).toEqual({ status: "accepted" });
  const report = await submit(f, f.pilot, {
    programUuid: PROGRAM,
    kind: "discrepancy",
    uuid: crypto.randomUUID(),
    authorId: f.pilot.id,
    aircraftUuid: OPENING.uuid,
    description: "Left landing light is intermittent.",
    grounding: true,
  });
  expect(report).toEqual({ status: "accepted" });
});
