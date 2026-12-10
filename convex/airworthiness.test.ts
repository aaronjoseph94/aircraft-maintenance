/**
 * Responsibility: Pins AD records: atomic saves, maintenance access, version
 *   checks, compliance and its correction, an AD uuid another Flight Program
 *   holds, the change-log rows an import writes, that keeping a stale draft
 *   never puts back a due point a later compliance moved, the work order an
 *   entry names, the earliest completion date, and that a correction in any
 *   order moves the due only when the entry setting it changes in a value the
 *   action's intervals count from (once per request id), with the sample
 *   program's due-setting entries.
 * Layer: Test. convex-test suite; never shipped in the build.
 * Dependencies: convex/airworthiness, convex/operations, convex/workOrders,
 *   convex/sampleProgram, src/data/demo, src/domain/airworthiness,
 *   src/domain/adCompliance, src/domain/recordMerge, src/domain/keepMineRules,
 *   tests/fixtures/workOrders.
 */
import { convexTest } from "convex-test";
import { makeFunctionReference } from "convex/server";
import { it, expect } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";
import type { MutationCtx } from "./_generated/server";
import { demoSnapshot } from "../src/data/demo";
import {
  adAuditRecord,
  adSchema,
  adTaskStatus,
  blankAD,
  blankADTask,
  type AD,
} from "../src/domain/airworthiness";
import {
  effectiveCompliance,
  lastCompliance,
} from "../src/domain/adCompliance";
import { mergeKeepMine } from "../src/domain/recordMerge";
import { AD_KEEP_MINE } from "../src/domain/keepMineRules";
import { workOrderCommand } from "../tests/fixtures/workOrders";
const modules = import.meta.glob([
  "./**/*.ts",
  "./_generated/*.js",
  "!./**/*.test.ts",
  "!./**/*.d.ts",
]);
it("persists AD records atomically and enforces maintenance access and version checks", async () => {
  const t = convexTest(schema, modules),
    s = demoSnapshot();
  const identities = await t.run(async (ctx) => {
    for (const a of s.aircraft) await ctx.db.insert("aircraft", a);
    await ctx.db.insert("programs", s.programs![0]);
    async function user(maintenance: boolean) {
      const group = await ctx.db.insert("groups", {
        programUuid: "demo-program",
        name: "AD testers",
        aircraftIds: [s.aircraft[0].uuid],
        permissions: maintenance ? ["read", "maintenance"] : ["read"],
      });
      const id = await ctx.db.insert("users", {
        active: true,
        isAdmin: false,
        name: "Tester",
        groupIds: [group],
        activeProgramUuid: "demo-program",
      });
      const session = await ctx.db.insert("authSessions", {
        userId: id,
        expirationTime: Date.now() + 86400000,
      });
      return { subject: `${id}|${session}` };
    }
    return { editor: await user(true), reader: await user(false) };
  });
  const editor = t.withIdentity(identities.editor),
    reader = t.withIdentity(identities.reader);
  const r = blankAD(s.aircraft[0].uuid);
  r.source.number = "2026-01-01";
  r.source.subject = "Inspect";
  const args = {
    programUuid: "demo-program",
    payload: JSON.stringify({ kind: "save", record: r }),
  };
  await expect(reader.mutation(api.airworthiness.save, args)).rejects.toThrow(
    "permission",
  );
  await editor.mutation(api.airworthiness.save, args);
  await expect(editor.mutation(api.airworthiness.save, args)).rejects.toThrow(
    "changed",
  );
  const docs = await t.run((ctx) => ctx.db.query("airworthiness").collect());
  expect(docs).toHaveLength(1);
  expect(JSON.parse(docs[0].payload).version).toBe(1);
  // Due-limit edits are recorded with the values before and after.
  const saved = JSON.parse(docs[0].payload);
  saved.applicability = "Applicable";
  saved.reviewRequired = false;
  saved.tasks = [
    {
      ...blankADTask(),
      description: "Inspect fittings",
      recurrence: "One-time",
      dueHours: 2300,
    },
  ];
  await editor.mutation(api.airworthiness.save, {
    programUuid: "demo-program",
    payload: JSON.stringify({ kind: "save", record: saved }),
  });
  const applicable = JSON.parse(
    (await t.run((ctx) => ctx.db.query("airworthiness").first()))!.payload,
  );
  applicable.tasks[0].dueHours = 3000;
  // Changing a decided AD is a correction and needs a reason (issue #21).
  await expect(
    editor.mutation(api.airworthiness.save, {
      programUuid: "demo-program",
      payload: JSON.stringify({ kind: "save", record: applicable }),
    }),
  ).rejects.toThrow("reason");
  await editor.mutation(api.airworthiness.save, {
    programUuid: "demo-program",
    payload: JSON.stringify({
      kind: "save",
      record: applicable,
      reason: "Due hours corrected from paragraph (g)",
    }),
  });
  const audits = (await t.run((ctx) => ctx.db.query("audit").collect())).filter(
    (a) => a.action === "ad.save",
  );
  expect(audits).toHaveLength(3);
  expect(audits[0].before).toBeUndefined();
  expect(JSON.parse(audits[0].after!)).toMatchObject({
    uuid: r.uuid,
    source: { number: "2026-01-01" },
    version: 1,
  });
  expect(JSON.parse(audits[2].before!)).toMatchObject({
    version: 2,
    applicability: "Applicable",
    tasks: [{ dueHours: 2300 }],
  });
  expect(JSON.parse(audits[2].after!)).toMatchObject({
    version: 3,
    tasks: [{ dueHours: 3000 }],
  });
  expect(audits[1].reason).toBeUndefined();
  expect(audits[2].reason).toBe("Due hours corrected from paragraph (g)");
  await expect(
    reader.mutation(api.faa.command, {
      programUuid: "demo-program",
      payload: JSON.stringify({
        kind: "configure",
        aircraftUuid: r.aircraftUuid,
        enabled: true,
        terms: ["441"],
      }),
    }),
  ).rejects.toThrow("permission");
  await editor.mutation(api.faa.command, {
    programUuid: "demo-program",
    payload: JSON.stringify({
      kind: "configure",
      aircraftUuid: r.aircraftUuid,
      enabled: true,
      terms: ["441"],
    }),
  });
  expect(
    await t.run((ctx) => ctx.db.query("faaMonitors").collect()),
  ).toHaveLength(1);
});

it("lets maintenance record and correct AD compliance, writing the correction's change-log row", async () => {
  const t = convexTest(schema, modules),
    s = demoSnapshot();
  const identities = await t.run(async (ctx) => {
    for (const a of s.aircraft) await ctx.db.insert("aircraft", a);
    await ctx.db.insert("programs", s.programs![0]);
    async function user(programAdmin: boolean) {
      const group = await ctx.db.insert("groups", {
        programUuid: "demo-program",
        name: programAdmin ? "Administrators" : "Maintenance",
        programAdmin,
        aircraftIds: [],
        permissions: programAdmin ? ["read"] : ["read", "maintenance"],
      });
      const id = await ctx.db.insert("users", {
        active: true,
        isAdmin: false,
        name: programAdmin ? "Program admin" : "Mechanic",
        groupIds: [group],
        activeProgramUuid: "demo-program",
      });
      const session = await ctx.db.insert("authSessions", {
        userId: id,
        expirationTime: Date.now() + 86400000,
      });
      return { subject: `${id}|${session}` };
    }
    return { mechanic: await user(false), admin: await user(true) };
  });
  const mechanic = t.withIdentity(identities.mechanic),
    admin = t.withIdentity(identities.admin);
  const send = (as: typeof admin, command: object) =>
    as.mutation(api.airworthiness.save, {
      programUuid: "demo-program",
      payload: JSON.stringify(command),
    });
  const stored = async () =>
    adSchema.parse(
      JSON.parse(
        (await t.run((ctx) => ctx.db.query("airworthiness").first()))!.payload,
      ),
    );
  const r = blankAD(s.aircraft[0].uuid);
  r.source.number = "2026-07-07";
  r.source.subject = "Inspect fittings";
  r.applicability = "Applicable";
  r.reviewRequired = false;
  r.tasks = [
    {
      ...blankADTask(),
      description: "Inspect fittings",
      recurrence: "Recurring",
      intervalHours: 100,
      dueHours: 2400,
    },
  ];
  await send(mechanic, { kind: "save", record: r });
  const original = {
    uuid: crypto.randomUUID(),
    taskUuid: r.tasks[0].uuid,
    date: "2026-01-02",
    hours: 2340,
    cycles: null,
    method: "Inspected per paragraph (g)",
    serviceBulletin: "",
    terminatedBy: "",
    workOrderUuid: "",
    mechanic: "Mechanic",
    certificate: "A&P 123",
    evidence: "Logbook page 4",
    recordedAt: 0,
    recordedBy: "",
  };
  // Recording new compliance keeps maintenance permission.
  await send(mechanic, {
    kind: "comply",
    uuid: r.uuid,
    version: 1,
    entry: original,
  });
  expect((await stored()).tasks[0].dueHours).toBe(2440);
  const correction = {
    kind: "correct",
    uuid: r.uuid,
    version: 2,
    corrects: original.uuid,
    reason: "Hours copied from the wrong logbook page",
    entry: { ...original, uuid: crypto.randomUUID(), hours: 2330 },
  };
  await expect(
    send(mechanic, { ...correction, reason: " " }),
  ).rejects.toThrow();
  expect((await stored()).history).toHaveLength(1);
  await send(mechanic, correction);
  const corrected = await stored();
  expect(corrected.history).toHaveLength(2);
  expect(corrected.history[0]).toMatchObject({
    uuid: original.uuid,
    hours: 2340,
  });
  expect(corrected.history[1]).toMatchObject({
    corrects: original.uuid,
    correctionReason: "Hours copied from the wrong logbook page",
    hours: 2330,
  });
  expect(corrected.tasks[0].dueHours).toBe(2430);
  const [entry] = (
    await t.run((ctx) => ctx.db.query("audit").collect())
  ).filter((a) => a.action === "ad.correct");
  expect(entry.actorId).toBe(identities.mechanic.subject.split("|")[0]);
  expect(entry.reason).toBe("Hours copied from the wrong logbook page");
  expect(JSON.parse(entry.before!)).toMatchObject({
    tasks: [{ dueHours: 2440 }],
    complianceEntries: 1,
  });
  expect(JSON.parse(entry.after!)).toMatchObject({
    tasks: [{ dueHours: 2430 }],
    complianceEntries: 2,
    latestCompliance: { corrects: original.uuid, hours: 2330 },
  });
  // A Flight Program administrator can correct it too, as before.
  await send(admin, {
    ...correction,
    version: 3,
    reason: "Second look at the logbook",
    entry: { ...original, uuid: crypto.randomUUID(), hours: 2320 },
  });
  expect((await stored()).tasks[0].dueHours).toBe(2420);
});

it("refuses an AD uuid another Flight Program holds, and writes nothing", async () => {
  const t = convexTest(schema, modules),
    s = demoSnapshot();
  const r = blankAD(s.aircraft[0].uuid);
  r.source.number = "2026-01-01";
  r.source.subject = "Inspect";
  const subject = await t.run(async (ctx) => {
    for (const a of s.aircraft) await ctx.db.insert("aircraft", a);
    await ctx.db.insert("programs", s.programs![0]);
    await ctx.db.insert("airworthiness", {
      uuid: r.uuid,
      aircraftUuid: "other-aircraft",
      programUuid: "other",
      payload: "{}",
    });
    const id = await ctx.db.insert("users", {
      active: true,
      isAdmin: true,
      name: "Administrator",
      groupIds: [],
      activeProgramUuid: "demo-program",
    });
    const session = await ctx.db.insert("authSessions", {
      userId: id,
      expirationTime: Date.now() + 86400000,
    });
    return `${id}|${session}`;
  });
  const stored = () =>
    t.run(async (ctx) => ({
      ads: await ctx.db.query("airworthiness").collect(),
      audit: await ctx.db.query("audit").collect(),
    }));
  const before = await stored();
  await expect(
    t.withIdentity({ subject }).mutation(api.airworthiness.save, {
      programUuid: "demo-program",
      payload: JSON.stringify({ kind: "save", record: r }),
    }),
  ).rejects.toThrow("Record belongs to another Flight Program.");
  expect(await stored()).toEqual(before);
});

// Characterizes current behaviour (ADR-0027, rule C2): who may correct
// compliance changes, the tenant handling does not.
it("refuses a compliance correction on another Flight Program's AD, without maintenance, or with maintenance on another aircraft only, writing nothing", async () => {
  const t = convexTest(schema, modules),
    s = demoSnapshot();
  const aircraftUuid = s.aircraft[0].uuid;
  const ad = trackedAD(aircraftUuid);
  const foreign = { ...trackedAD("other-aircraft"), programUuid: "other" };
  const subjects = await t.run(async (ctx) => {
    for (const a of s.aircraft) await ctx.db.insert("aircraft", a);
    await ctx.db.insert("programs", s.programs![0]);
    await ctx.db.insert("airworthiness", {
      uuid: foreign.uuid,
      aircraftUuid: "other-aircraft",
      programUuid: "other",
      payload: JSON.stringify(foreign),
    });
    return {
      mechanic: await memberOf(ctx, ["read", "maintenance"]),
      reader: await memberOf(ctx, ["read"]),
      // Maintenance on another aircraft of the same program only.
      elsewhere: await memberOf(
        ctx,
        ["read", "maintenance"],
        [s.aircraft[1].uuid],
      ),
    };
  });
  const send = (subject: string, command: object) =>
    t.withIdentity({ subject }).mutation(api.airworthiness.save, {
      programUuid: "demo-program",
      payload: JSON.stringify(command),
    });
  await send(subjects.mechanic, { kind: "save", record: ad });
  const entry = complianceAt(ad.tasks[0].uuid, 2300);
  await send(subjects.mechanic, {
    kind: "comply",
    uuid: ad.uuid,
    version: 1,
    entry,
  });
  const correction = (uuid: string) => ({
    kind: "correct",
    uuid,
    version: 2,
    corrects: entry.uuid,
    reason: "Hours copied from the wrong logbook page",
    entry: { ...entry, uuid: crypto.randomUUID(), hours: 2290 },
  });
  const stored = () =>
    t.run(async (ctx) => ({
      ads: await ctx.db.query("airworthiness").collect(),
      audit: await ctx.db.query("audit").collect(),
    }));
  const before = await stored();
  await expect(
    send(subjects.reader, correction(ad.uuid)),
  ).rejects.toMatchObject({
    data: "Aircraft maintenance permission required.",
  });
  await expect(
    send(subjects.elsewhere, correction(ad.uuid)),
  ).rejects.toMatchObject({
    data: "Aircraft maintenance permission required.",
  });
  await expect(
    send(subjects.mechanic, correction(foreign.uuid)),
  ).rejects.toMatchObject({ data: "AD not found." });
  expect(await stored()).toEqual(before);
});

// A component AD follows its component: the correction needs maintenance on
// the aircraft the component is installed on now (ADR-0027, rule C2).
it("corrects a component AD's compliance for a member with maintenance on the aircraft its component is installed on, and refuses one on another aircraft once it moves, writing nothing", async () => {
  const t = convexTest(schema, modules),
    s = demoSnapshot();
  const [first, second] = s.aircraft;
  const engine = {
    uuid: "engine-1",
    version: 1,
    kind: "component" as const,
    aircraftUuid: first.uuid,
    componentType: "Engine",
    partNumber: "PN1",
    serial: "SN1",
    manufacturer: "Example",
    notes: "",
    trackTime: true,
    trackCycles: true,
    trackCalendar: false,
    installed: true,
    installedSeconds: first.currentHobbs,
    installedCycles: first.cycles,
    timeSinceNew: 360_000,
    timeSinceOverhaul: null,
    timeSinceRepair: null,
    cyclesSinceNew: 10,
    serviceDaysBase: 0,
  };
  const ad = trackedAD(first.uuid);
  ad.componentUuid = engine.uuid;
  ad.source.section = "Engine";
  const entry = complianceAt(ad.tasks[0].uuid, 90);
  ad.history = [{ ...entry, recordedAt: 1, recordedBy: "someone" }];
  ad.version = 1;
  const mechanic = await t.run(async (ctx) => {
    for (const a of s.aircraft) await ctx.db.insert("aircraft", a);
    await ctx.db.insert("programs", s.programs![0]);
    await ctx.db.insert("management", {
      uuid: engine.uuid,
      programUuid: "demo-program",
      kind: "component",
      aircraftUuid: first.uuid,
      payload: JSON.stringify(engine),
    });
    await ctx.db.insert("airworthiness", {
      uuid: ad.uuid,
      aircraftUuid: first.uuid,
      programUuid: "demo-program",
      payload: JSON.stringify(ad),
    });
    return memberOf(ctx, ["read", "maintenance"], [first.uuid]);
  });
  const correct = (version: number, hours: number) =>
    t.withIdentity({ subject: mechanic }).mutation(api.airworthiness.save, {
      programUuid: "demo-program",
      payload: JSON.stringify({
        kind: "correct",
        uuid: ad.uuid,
        version,
        corrects: entry.uuid,
        reason: "Hours copied from the wrong logbook page",
        entry: { ...entry, uuid: crypto.randomUUID(), hours },
      }),
    });
  const stored = () =>
    t.run(async (ctx) => ({
      ads: await ctx.db.query("airworthiness").collect(),
      audit: await ctx.db.query("audit").collect(),
    }));

  await correct(1, 80);
  const done = await stored();
  expect(done.audit.map((a) => a.action)).toEqual(["ad.correct"]);
  expect(JSON.parse(done.ads[0].payload).tasks[0].dueHours).toBe(180);

  // The engine is installed on the other aircraft now.
  await t.run(async (ctx) => {
    const row = (await ctx.db.query("management").first())!;
    await ctx.db.patch(row._id, {
      aircraftUuid: second.uuid,
      payload: JSON.stringify({ ...engine, aircraftUuid: second.uuid }),
    });
  });
  const before = await stored();
  await expect(correct(2, 70)).rejects.toMatchObject({
    data: "Aircraft maintenance permission required.",
  });
  expect(await stored()).toEqual(before);
});

// Between the 2,200 h the compliance gives and a value no entry produces.
const HAND_SET_HOURS = 2250;
const HAND_SET_DATE = "2026-09-01";
it("corrects entries out of order, once per request id, and refuses a correction that leaves the due without a counter, writing nothing", async () => {
  const t = convexTest(schema, modules),
    s = demoSnapshot();
  const mechanic = await t.run(async (ctx) => {
    for (const a of s.aircraft) await ctx.db.insert("aircraft", a);
    await ctx.db.insert("programs", s.programs![0]);
    return memberOf(ctx, ["read", "maintenance"]);
  });
  const send = (command: object) =>
    t.withIdentity({ subject: mechanic }).mutation(api.airworthiness.save, {
      programUuid: "demo-program",
      payload: JSON.stringify(command),
    });
  const ad = trackedAD(s.aircraft[0].uuid);
  Object.assign(ad.tasks[0], { intervalDays: 365, dueHours: 2100 });
  const taskUuid = ad.tasks[0].uuid;
  const first = { ...complianceAt(taskUuid, 2000), date: "2026-01-10" };
  const second = { ...complianceAt(taskUuid, 2100), date: "2026-03-10" };
  await send({ kind: "save", record: ad });
  await send({ kind: "comply", uuid: ad.uuid, version: 1, entry: first });
  await send({ kind: "comply", uuid: ad.uuid, version: 2, entry: second });
  const correction = (
    version: number,
    original: typeof first,
    change: Partial<Record<"hours" | "date", number | string | null>>,
    requestUuid?: string,
  ) => ({
    kind: "correct",
    uuid: ad.uuid,
    version,
    corrects: original.uuid,
    reason: "Checked against the logbook",
    entry: { ...original, uuid: crypto.randomUUID(), ...change },
    requestUuid,
  });
  const correct = (...args: Parameters<typeof correction>) =>
    send(correction(...args));
  const stored = () =>
    t.run(async (ctx) => ({
      ads: await ctx.db.query("airworthiness").collect(),
      audit: (await ctx.db.query("audit").collect()).filter(
        (a) => a.action === "ad.correct",
      ),
    }));
  const due = async () => {
    const row = (await stored()).ads[0];
    const task = adSchema.parse(JSON.parse(row.payload)).tasks[0];
    return [task.dueHours, task.dueDate];
  };
  expect(await due()).toEqual([2200, "2027-03-10"]);
  // The limit is moved by hand after the last compliance, as the AD screen
  // allows; a correction that leaves the setter alone must not undo it.
  await t.run(async (ctx) => {
    const row = (await ctx.db.query("airworthiness").first())!;
    const moved = adSchema.parse(JSON.parse(row.payload));
    moved.tasks[0].dueHours = HAND_SET_HOURS;
    await ctx.db.patch(row._id, { payload: JSON.stringify(moved) });
  });

  // Row 2: the older entry is corrected; the later one still sets the due.
  const requestUuid = crypto.randomUUID();
  const replayed = correction(3, first, { hours: 1990 }, requestUuid);
  await send(replayed);
  const afterFirst = await stored();
  expect(afterFirst.audit).toHaveLength(1);
  expect(await due()).toEqual([HAND_SET_HOURS, "2027-03-10"]);
  await expect(send(replayed)).resolves.toBeNull();
  expect(await stored()).toEqual(afterFirst);

  // Row 7: the entry that sets the due may not lose the counter it needs.
  const counter = "Record the counter needed to calculate the next due.";
  await expect(correct(4, second, { hours: null })).rejects.toMatchObject({
    data: counter,
  });
  expect(await stored()).toEqual(afterFirst);

  // Row 8, then row 9: an entry stored without hours cannot become the setter.
  await correct(4, first, { hours: null });
  expect(await due()).toEqual([HAND_SET_HOURS, "2027-03-10"]);
  const beforeRefusal = await stored();
  await expect(
    correct(5, second, { date: "2026-01-05" }),
  ).rejects.toMatchObject({
    data: "This correction would make the entry of 2026-01-10 set the next due, and it lacks the hours the interval needs. Correct that entry first.",
  });
  expect(await stored()).toEqual(beforeRefusal);

  // Row 3: once that entry has its hours, the later-dated entry sets the due.
  await correct(5, first, { hours: 2000 });
  await correct(6, second, { date: "2026-01-05" });
  expect(await due()).toEqual([2100, "2027-01-10"]);
  const final = await stored();
  expect(final.audit).toHaveLength(4);
  expect(JSON.parse(final.audit[3].before!).tasks[0].dueHours).toBe(
    HAND_SET_HOURS,
  );
  expect(JSON.parse(final.audit[3].after!).tasks[0].dueHours).toBe(2100);
});

// ADR-0027: limits are recalculated only when a correction moves a value the
// due is worked out from, so a correction to the setter's evidence text keeps
// limits a person shortened by hand.
it("keeps limits changed by hand through a note-only correction of the entry that sets the due, and recalculates them after an hours or date correction", async () => {
  const t = convexTest(schema, modules),
    s = demoSnapshot();
  const mechanic = await t.run(async (ctx) => {
    for (const a of s.aircraft) await ctx.db.insert("aircraft", a);
    await ctx.db.insert("programs", s.programs![0]);
    return memberOf(ctx, ["read", "maintenance"]);
  });
  const send = (command: object) =>
    t.withIdentity({ subject: mechanic }).mutation(api.airworthiness.save, {
      programUuid: "demo-program",
      payload: JSON.stringify(command),
    });
  const ad = trackedAD(s.aircraft[0].uuid);
  Object.assign(ad.tasks[0], { intervalDays: 365, dueHours: 2100 });
  const taskUuid = ad.tasks[0].uuid;
  const first = { ...complianceAt(taskUuid, 2000), date: "2026-01-10" };
  const second = { ...complianceAt(taskUuid, 2100), date: "2026-03-10" };
  await send({ kind: "save", record: ad });
  await send({ kind: "comply", uuid: ad.uuid, version: 1, entry: first });
  await send({ kind: "comply", uuid: ad.uuid, version: 2, entry: second });
  const stored = async () => {
    const row = (await t.run((ctx) => ctx.db.query("airworthiness").first()))!;
    return adSchema.parse(JSON.parse(row.payload));
  };
  const shortenByHand = () =>
    t.run(async (ctx) => {
      const row = (await ctx.db.query("airworthiness").first())!;
      const moved = adSchema.parse(JSON.parse(row.payload));
      Object.assign(moved.tasks[0], {
        dueHours: HAND_SET_HOURS,
        dueDate: HAND_SET_DATE,
      });
      await ctx.db.patch(row._id, { payload: JSON.stringify(moved) });
    });
  const limits = async () => {
    const { dueHours, dueDate } = (await stored()).tasks[0];
    return [dueHours, dueDate];
  };
  const correct = async (change: object) => {
    await send({
      kind: "correct",
      uuid: ad.uuid,
      version: (await stored()).version,
      corrects: second.uuid,
      reason: "Checked against the logbook",
      entry: { ...second, uuid: crypto.randomUUID(), ...change },
    });
  };

  await shortenByHand();
  await correct({ evidence: "Logbook page 43" });
  expect(await limits()).toEqual([HAND_SET_HOURS, HAND_SET_DATE]);
  expect((await stored()).history).toHaveLength(3);
  await correct({ hours: 2090 });
  expect(await limits()).toEqual([2190, "2027-03-10"]);
  await shortenByHand();
  await correct({ date: "2026-03-11" });
  expect(await limits()).toEqual([2200, "2027-03-11"]);
});

// ADR-0027: limits are recalculated only when the entry that sets the due
// would give other limits than before. Here the action repeats by hours alone,
// so a cycles or date correction must not replace limits set by hand.
it("keeps limits set by hand through a correction of a counter or date the action has no interval for, so the item stays Overdue, and recalculates them after an hours correction", async () => {
  const { second, stored, limits, status, correct } = await handSetRig();
  expect(await status()).toBe("Overdue");
  await correct(second, { cycles: 7 });
  expect(await limits()).toEqual([HAND_SET_HOURS, HAND_SET_DATE]);
  expect(await status()).toBe("Overdue");
  await correct(second, { date: "2026-03-11" });
  expect(await limits()).toEqual([HAND_SET_HOURS, HAND_SET_DATE]);
  expect(await status()).toBe("Overdue");
  expect((await stored()).history).toHaveLength(4);
  await correct(second, { hours: 2290 });
  expect(await limits()).toEqual([2390, ""]);
});

// The same rule where another entry takes over the setting: it gives other
// limits only when it differs in what the action counts from.
it("keeps limits set by hand when another entry takes over the setting and gives the same limits, and recalculates them when it gives other limits", async () => {
  const { first, second, stored, limits, status, correct } = await handSetRig();
  // The first entry, dated past the second at the same hours: it now sets the
  // due, and an hours-only action gives 2,400 h from either.
  await correct(first, { date: "2026-03-11", hours: 2300 });
  expect(await limits()).toEqual([HAND_SET_HOURS, HAND_SET_DATE]);
  expect(await status()).toBe("Overdue");
  expect((await stored()).history).toHaveLength(3);
  // The second entry, dated past it at other hours, takes the setting back.
  await correct(second, { date: "2026-04-01", hours: 2310 });
  expect(await limits()).toEqual([2410, ""]);
});

it("has the due set by the last entry of every sample program action", async () => {
  const t = convexTest(schema, modules);
  await t.run((ctx) =>
    ctx.db.insert("users", {
      name: "Admin",
      email: "admin@example.test",
      active: true,
      isAdmin: true,
      groupIds: [],
      activeProgramUuid: "real-program",
    }),
  );
  await t.mutation(makeFunctionReference<"mutation">("sampleProgram:seed"), {
    email: "admin@example.test",
  });
  const rows = await t.run((ctx) => ctx.db.query("airworthiness").collect());
  const ads = rows.map((row) => adSchema.parse(JSON.parse(row.payload)));
  expect(ads.length).toBeGreaterThan(0);
  for (const r of ads)
    for (const task of r.tasks) {
      const own = effectiveCompliance(r).filter(
        (h) => h.taskUuid === task.uuid,
      );
      expect(lastCompliance(r, task.uuid)).toBe(own.at(-1));
    }
});

it("writes one ad.import row per changed AD, in the order of the entries", async () => {
  const t = convexTest(schema, modules),
    s = demoSnapshot();
  const aircraftUuid = s.aircraft[0].uuid;
  const subject = await administrator(t, s);
  const source = (number: string, subject = "Inspect") => ({
    ...blankAD(aircraftUuid).source,
    number,
    subject,
  });
  const importADs = (...sources: ReturnType<typeof source>[]) =>
    t.withIdentity({ subject }).mutation(api.airworthiness.save, {
      programUuid: "demo-program",
      payload: JSON.stringify({
        kind: "import",
        aircraftUuid,
        entries: sources.map((s) => ({ source: s, componentUuid: "" })),
      }),
    });
  const stored = () =>
    t.run(async (ctx) => ({
      ads: (await ctx.db.query("airworthiness").collect()).map((d) =>
        adSchema.parse(JSON.parse(d.payload)),
      ),
      rows: (await ctx.db.query("audit").collect()).map((a) => ({
        action: a.action,
        entityUuid: a.entityUuid,
        programUuid: a.programUuid,
        aircraftUuid: a.aircraftUuid,
        reason: a.reason,
        before: a.before && JSON.parse(a.before),
        after: a.after && JSON.parse(a.after),
      })),
    }));
  const row = (after: AD, before?: AD) => ({
    action: "ad.import",
    entityUuid: after.uuid,
    programUuid: "demo-program",
    aircraftUuid,
    reason: undefined,
    before: before && adAuditRecord(before),
    after: adAuditRecord(after),
  });
  const byNumber = (ads: AD[], number: string) =>
    ads.find((r) => r.source.number === number)!;

  await expect(
    importADs(source("2026-02-02"), source("2026-01-01")),
  ).resolves.toBe(2);
  const first = await stored();
  const [later, earlier] = ["2026-02-02", "2026-01-01"].map((n) =>
    byNumber(first.ads, n),
  );
  expect(first.rows).toEqual([row(later), row(earlier)]);

  await expect(
    importADs(source("2026-02-02"), source("2026-01-01", "Inspect again")),
  ).resolves.toBe(1);
  const second = await stored();
  expect(second.rows).toEqual([
    ...first.rows,
    row(byNumber(second.ads, "2026-01-01"), earlier),
  ]);
});

it("applies an AD command once per request id: a replay returns nothing and writes nothing", async () => {
  const t = convexTest(schema, modules),
    s = demoSnapshot();
  const editor = t.withIdentity({ subject: await administrator(t, s) });
  const r = blankAD(s.aircraft[0].uuid);
  r.source.number = "2026-01-01";
  r.source.subject = "Inspect";
  const requestUuid = crypto.randomUUID();
  const args = (subject: string) => ({
    programUuid: "demo-program",
    payload: JSON.stringify({
      kind: "save",
      record: { ...r, source: { ...r.source, subject } },
      requestUuid,
    }),
  });
  const stored = () =>
    t.run(async (ctx) => ({
      ads: await ctx.db.query("airworthiness").collect(),
      audit: await ctx.db.query("audit").collect(),
      commandRequests: await ctx.db.query("commandRequests").collect(),
    }));

  await expect(
    editor.mutation(api.airworthiness.save, args("Inspect")),
  ).resolves.toBe(1);
  const saved = await stored();
  expect(saved.ads).toHaveLength(1);
  expect(saved.commandRequests).toMatchObject([
    { uuid: requestUuid, payload: args("Inspect").payload },
  ]);
  // Without the id this retry would be refused as stale ("AD changed.").
  // ADR-0003: a replay succeeds with no payload.
  await expect(
    editor.mutation(api.airworthiness.save, args("Inspect")),
  ).resolves.toBeNull();
  expect(await stored()).toEqual(saved);
  await expect(
    editor.mutation(api.airworthiness.save, args("Inspect again")),
  ).rejects.toMatchObject({ data: "Request identifier already used." });
  expect(await stored()).toEqual(saved);
});

it("keeps a later compliance's next due when a stale AD draft is kept", async () => {
  const t = convexTest(schema, modules),
    s = demoSnapshot();
  const editor = t.withIdentity({ subject: await administrator(t, s) });
  const send = (command: object) =>
    editor.mutation(api.airworthiness.save, {
      programUuid: "demo-program",
      payload: JSON.stringify(command),
    });
  const stored = async (): Promise<AD> =>
    JSON.parse(
      (await t.run((ctx) => ctx.db.query("airworthiness").first()))!.payload,
    );
  await send({ kind: "save", record: trackedAD(s.aircraft[0].uuid) });
  const loaded = await stored();
  await send({
    kind: "comply",
    uuid: loaded.uuid,
    version: loaded.version,
    entry: complianceAt(loaded.tasks[0].uuid, 2340),
  });
  const complied = await stored();
  expect(complied.tasks[0].dueHours).toBe(2440);
  const mine = structuredClone(loaded);
  mine.source.subject = "Inspect wing attachment fittings";
  const reason = "Subject wording corrected.";

  // The whole stale draft, re-sent at the current version, is refused.
  const stale = { ...mine, version: complied.version };
  await expect(
    send({ kind: "save", record: stale, reason }),
  ).rejects.toMatchObject({
    data: expect.stringMatching(
      /^Compliance was recorded on required action 1/,
    ),
  });
  expect(await stored()).toEqual(complied);

  // Keep mine sends only the subject over the current record.
  const merge = mergeKeepMine(
    { base: loaded, mine, theirs: complied },
    { rules: AD_KEEP_MINE },
  );
  await send({
    kind: "save",
    record: { ...merge.merged!, version: complied.version },
    reason,
  });
  const kept = await stored();
  expect(kept.source.subject).toBe("Inspect wing attachment fittings");
  expect(kept.tasks[0].dueHours).toBe(2440);
  expect(kept.history).toEqual(complied.history);
});

// An hours-only AD, complied at 2,000 h on 2026-01-10 and 2,300 h on
// 2026-03-10 by a member with maintenance, whose limits a person then set by
// hand to HAND_SET_HOURS and HAND_SET_DATE, which read Overdue on 2026-12-01.
async function handSetRig() {
  const t = convexTest(schema, modules),
    s = demoSnapshot();
  const mechanic = await t.run(async (ctx) => {
    for (const a of s.aircraft) await ctx.db.insert("aircraft", a);
    await ctx.db.insert("programs", s.programs![0]);
    return memberOf(ctx, ["read", "maintenance"]);
  });
  const send = (command: object) =>
    t.withIdentity({ subject: mechanic }).mutation(api.airworthiness.save, {
      programUuid: "demo-program",
      payload: JSON.stringify(command),
    });
  const ad = trackedAD(s.aircraft[0].uuid);
  const taskUuid = ad.tasks[0].uuid;
  const first = { ...complianceAt(taskUuid, 2000), date: "2026-01-10" };
  const second = { ...complianceAt(taskUuid, 2300), date: "2026-03-10" };
  await send({ kind: "save", record: ad });
  await send({ kind: "comply", uuid: ad.uuid, version: 1, entry: first });
  await send({ kind: "comply", uuid: ad.uuid, version: 2, entry: second });
  const stored = async () => {
    const row = (await t.run((ctx) => ctx.db.query("airworthiness").first()))!;
    return adSchema.parse(JSON.parse(row.payload));
  };
  await t.run(async (ctx) => {
    const row = (await ctx.db.query("airworthiness").first())!;
    const record = adSchema.parse(JSON.parse(row.payload));
    Object.assign(record.tasks[0], {
      dueHours: HAND_SET_HOURS,
      dueDate: HAND_SET_DATE,
    });
    await ctx.db.patch(row._id, { payload: JSON.stringify(record) });
  });
  return {
    first,
    second,
    stored,
    limits: async () => {
      const { dueHours, dueDate } = (await stored()).tasks[0];
      return [dueHours, dueDate];
    },
    status: async () => {
      const record = await stored();
      return adTaskStatus(s, record, record.tasks[0], "2026-12-01");
    },
    correct: async (of: { uuid: string }, change: object) => {
      await send({
        kind: "correct",
        uuid: ad.uuid,
        version: (await stored()).version,
        corrects: of.uuid,
        reason: "Checked against the logbook",
        entry: { ...of, uuid: crypto.randomUUID(), ...change },
      });
    },
  };
}

function trackedAD(aircraftUuid: string): AD {
  const record = blankAD(aircraftUuid);
  record.source.number = "2026-01-01";
  record.source.subject = "Inspect attachment fittings";
  record.applicability = "Applicable";
  record.reviewRequired = false;
  record.tasks = [
    {
      ...blankADTask(),
      description: "Inspect fittings per paragraph (g)",
      recurrence: "Recurring",
      dueHours: 2300,
      intervalHours: 100,
    },
  ];
  return record;
}

function complianceAt(taskUuid: string, hours: number) {
  return {
    uuid: crypto.randomUUID(),
    taskUuid,
    date: "2026-01-02",
    hours,
    cycles: null,
    method: "Inspected fittings; no defects",
    serviceBulletin: "",
    terminatedBy: "",
    workOrderUuid: "",
    mechanic: "A. Mechanic",
    certificate: "",
    evidence: "",
    recordedAt: 0,
    recordedBy: "",
  };
}

// A member of the demo program with the given permissions on the aircraft
// listed (every aircraft when none is), signed in; returns the identity
// subject.
async function memberOf(
  ctx: MutationCtx,
  permissions: ("read" | "maintenance")[],
  aircraftIds: string[] = [],
) {
  const group = await ctx.db.insert("groups", {
    programUuid: "demo-program",
    name: "AD members",
    aircraftIds,
    permissions,
  });
  const id = await ctx.db.insert("users", {
    active: true,
    isAdmin: false,
    name: "Member",
    groupIds: [group],
    activeProgramUuid: "demo-program",
  });
  const session = await ctx.db.insert("authSessions", {
    userId: id,
    expirationTime: Date.now() + 86400000,
  });
  return `${id}|${session}`;
}

// Stores the demo aircraft and program, and signs in a system administrator
// working in that program.
async function administrator(
  t: ReturnType<typeof convexTest>,
  s: ReturnType<typeof demoSnapshot>,
) {
  return t.run(async (ctx) => {
    for (const a of s.aircraft) await ctx.db.insert("aircraft", a);
    await ctx.db.insert("programs", s.programs![0]);
    const id = await ctx.db.insert("users", {
      active: true,
      isAdmin: true,
      name: "Administrator",
      groupIds: [],
      activeProgramUuid: "demo-program",
    });
    const session = await ctx.db.insert("authSessions", {
      userId: id,
      expirationTime: Date.now() + 86400000,
    });
    return `${id}|${session}`;
  });
}

// The save reads the work order an entry names by its uuid (ADR-0013).
it("accepts compliance under a work order of the AD's aircraft, and refuses one of another aircraft", async () => {
  const t = convexTest(schema, modules),
    s = demoSnapshot();
  const as = t.withIdentity({ subject: await administrator(t, s) });
  const send = (to: "workOrders" | "airworthiness", command: object) =>
    as.mutation(
      to === "workOrders" ? api.workOrders.save : api.airworthiness.save,
      { programUuid: "demo-program", payload: JSON.stringify(command) },
    );
  const onFirst = workOrderCommand();
  const onSecond = workOrderCommand();
  onSecond.fields.aircraftUuid = s.aircraft[1].uuid;
  await send("workOrders", onFirst);
  await send("workOrders", onSecond);
  const ad = trackedAD(s.aircraft[0].uuid);
  await send("airworthiness", { kind: "save", record: ad });
  const comply = (workOrderUuid: string, version: number) =>
    send("airworthiness", {
      kind: "comply",
      uuid: ad.uuid,
      version,
      entry: { ...complianceAt(ad.tasks[0].uuid, 2300), workOrderUuid },
    });
  await expect(comply(onSecond.uuid, 1)).rejects.toThrow(
    "Select an appropriate work order for this aircraft.",
  );
  await comply(onFirst.uuid, 1);
});

// No aircraft was maintained before the first powered flight, so an earlier
// completion date is a slipped year, such as 0026 for 2026.
it("refuses AD compliance dated before 17 December 1903, writing nothing, and takes that day", async () => {
  const t = convexTest(schema, modules),
    s = demoSnapshot();
  const as = t.withIdentity({ subject: await administrator(t, s) });
  const send = (command: object) =>
    as.mutation(api.airworthiness.save, {
      programUuid: "demo-program",
      payload: JSON.stringify(command),
    });
  const ad = trackedAD(s.aircraft[0].uuid);
  await send({ kind: "save", record: ad });
  const comply = (date: string, version = 1) =>
    send({
      kind: "comply",
      uuid: ad.uuid,
      version,
      entry: { ...complianceAt(ad.tasks[0].uuid, 2300), date },
    });
  const stored = () => t.run((ctx) => ctx.db.query("airworthiness").first());
  const before = await stored();
  for (const date of ["0026-01-02", "1900-01-01", "1903-12-16"])
    await expect(comply(date), date).rejects.toMatchObject({
      name: "ConvexError",
      data: "Completion date cannot be before 17 December 1903. Check the year.",
    });
  expect(await stored()).toEqual(before);
  await comply("1903-12-17");
  await comply("1950-01-01", 2);
});
