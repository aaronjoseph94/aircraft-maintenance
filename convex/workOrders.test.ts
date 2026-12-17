/**
 * Responsibility: Pins work orders on the server: saving, close-out and the
 *   change-log rows of the components it changes, revisions, component
 *   corrections, job-card copies and archiving with their derived columns,
 *   the attachments of an open order, a closed order saved with a reason
 *   (a correction, audited as a revision), the refusals users see, that keeping a
 *   stale edit leaves another person's task progress in place, and
 *   numbering from the number rows in the records time zone's year.
 * Layer: Test. convex-test suite; never shipped in the build.
 * Dependencies: convex/workOrders.ts, convex/admin.ts, convex/taskCards.ts,
 *   convex/schema.ts, convex/collections.ts, convex/recordNumbers.ts,
 *   src/domain/recordsTimeZone.ts, src/domain/workOrders.ts,
 *   src/domain/recordMerge.ts, src/domain/keepMineRules.ts, src/data/demo.ts,
 *   tests/fixtures (workOrders, taskCards, derivedColumns, recordsSettings).
 */
import { convexTest } from "convex-test";
import { describe, it, expect, vi, afterEach } from "vitest";
import schema from "./schema";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { demoSnapshot } from "../src/data/demo";
import { MAX_ATTACHMENTS } from "./attachments";
import {
  workOrderFieldsSchema,
  workOrderSchema,
} from "../src/domain/workOrders";
import { decode, encode } from "./collections";
import { syncRecordNumber } from "./recordNumbers";
import { midnightInZone } from "../src/domain/recordsTimeZone";
import { insertZoneRow } from "../tests/fixtures/recordsSettings";
import { LATER_WORK_REVIEW } from "../src/domain/workOrderComponentCorrections";
import { logbookRecordText } from "../src/domain/logbook";
import { auditActionLabel } from "../src/domain/auditHistory";
import { mergeKeepMine } from "../src/domain/recordMerge";
import {
  WORK_ORDER_KEEP_MINE,
  workOrderEdit,
} from "../src/domain/keepMineRules";
import {
  workOrderComponent,
  workOrderCommand,
} from "../tests/fixtures/workOrders";
import {
  expectDerivedColumns,
  expectRecordNumbers,
  forgetDerivedColumns,
} from "../tests/fixtures/derivedColumns";
const modules = import.meta.glob([
  "./**/*.ts",
  "./_generated/*.js",
  "!./**/*.test.ts",
  "!./**/*.d.ts",
]);
const PROGRAM = "demo-program";
// Corrections of one small order in the change-log size test.
const CORRECTIONS = 60;
// How much longer a later row may be than the first: wording and names.
const ROW_GROWTH_FACTOR = 1.2;
// The most the newest 250 rows of those corrections may hold: an eighth of
// the 16 MiB read limit a snapshot lives under.
const NEWEST_ROWS_BUDGET_BYTES = 2 * 1024 * 1024;
const HOUR_SECONDS = 3600;
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const HALF_HOUR_MS = 1_800_000;
const PDF = new TextEncoder().encode("%PDF-1.4 test").buffer;

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

const today = () => new Date().toISOString().slice(0, 10);

/**
 * Seeds the demo fleet, program and inspections, with a technician (read and
 * maintenance) and a reader, each in a group for the first aircraft only.
 */
async function fixture() {
  const t = convexTest(schema, modules);
  const identities = await t.run(async (ctx) => {
    const s = demoSnapshot();
    for (const a of s.aircraft) await ctx.db.insert("aircraft", a);
    await ctx.db.insert("programs", s.programs![0]);
    for (const i of s.inspections) await ctx.db.insert("inspections", i);
    const makeUser = async (permissions: ("read" | "maintenance")[]) => {
      const group = await ctx.db.insert("groups", {
        programUuid: PROGRAM,
        name: permissions.join(","),
        aircraftIds: [s.aircraft[0].uuid],
        permissions,
      });
      const user = await ctx.db.insert("users", {
        name: "Tech",
        active: true,
        isAdmin: false,
        groupIds: [group],
      });
      const session = await ctx.db.insert("authSessions", {
        userId: user,
        expirationTime: Date.now() + DAY_MS,
      });
      return { subject: `${user}|${session}` };
    };
    return {
      tech: await makeUser(["read", "maintenance"]),
      reader: await makeUser(["read"]),
    };
  });
  return {
    t,
    tech: t.withIdentity(identities.tech),
    reader: t.withIdentity(identities.reader),
  };
}
it("persists work orders and audit entries; rejects unauthorized, stale and cross-aircraft writes", async () => {
  const { t, tech, reader } = await fixture();
  const command = workOrderCommand();
  const args = {
    programUuid: PROGRAM,
    payload: JSON.stringify(command),
  };
  await expect(reader.mutation(api.workOrders.save, args)).rejects.toThrow();
  await expect(t.mutation(api.workOrders.save, args)).rejects.toThrow();
  await tech.mutation(api.workOrders.save, args);
  const snapshot = await tech.query(api.operations.snapshot, {});
  expect(snapshot?.workOrders).toHaveLength(1);
  expect(snapshot?.workOrders?.[0].aircraft.registration).toBe(
    demoSnapshot().aircraft[0].registration,
  );
  expect(snapshot?.audit.some((a) => a.action === "workOrder.save")).toBe(true);
  // The row names the aircraft's program (none before T12's final round).
  expect(
    snapshot?.audit.find((a) => a.action === "workOrder.save")?.programUuid,
  ).toBe(PROGRAM);
  await expect(tech.mutation(api.workOrders.save, args)).rejects.toThrow(
    "changed",
  );
  await expect(
    tech.mutation(api.workOrders.save, {
      ...args,
      payload: JSON.stringify({
        ...command,
        version: 1,
        fields: {
          ...command.fields,
          aircraftUuid: demoSnapshot().aircraft[1].uuid,
        },
      }),
    }),
  ).rejects.toThrow();
  await expect(
    tech.mutation(api.workOrders.save, { ...args, programUuid: "wrong" }),
  ).rejects.toThrow("Program changed");
});
it("keeps a task's progress saved meanwhile when a stale supervisor edit is kept", async () => {
  const { tech } = await fixture();
  const task = {
    uuid: crypto.randomUUID(),
    source: { kind: "manual" as const, uuid: crypto.randomUUID() },
    description: "Inspect cabin fittings",
    status: "requested" as const,
    notes: "",
    partsDelay: "",
  };
  const opened = { ...workOrderCommand(), tasks: [task] };
  const save = (command: object) =>
    tech.mutation(api.workOrders.save, {
      programUuid: PROGRAM,
      payload: JSON.stringify(command),
    });
  const stored = async () =>
    (await tech.query(api.operations.snapshot, {}))!.workOrders![0];
  await save(opened);
  const loaded = workOrderEdit(await stored());
  const delayed = {
    ...task,
    status: "parts-delay" as const,
    partsDelay: "Awaiting replacement fitting",
  };
  await save({ ...opened, version: 1, tasks: [delayed] });
  const theirs = workOrderEdit(await stored());
  const mine = { ...loaded, supervisor: "Second supervisor" };
  const merge = mergeKeepMine(
    { base: loaded, mine, theirs },
    { rules: WORK_ORDER_KEEP_MINE },
  );
  const merged = merge.merged!;
  await save({
    ...opened,
    version: theirs.version,
    fields: workOrderFieldsSchema.parse(merged),
    tasks: merged.tasks,
  });
  const kept = await stored();
  expect(kept.supervisor).toBe("Second supervisor");
  expect(kept.tasks[0]).toMatchObject({
    status: "parts-delay",
    partsDelay: "Awaiting replacement fitting",
  });
});
it("saves once per request id, which the order never stores: a replay writes nothing", async () => {
  const { t, tech } = await fixture();
  const command = { ...workOrderCommand(), requestUuid: crypto.randomUUID() };
  const args = { programUuid: PROGRAM, payload: JSON.stringify(command) };
  const stored = () =>
    t.run(async (ctx) => ({
      workOrders: await ctx.db.query("workOrders").collect(),
      audit: await ctx.db.query("audit").collect(),
      commandRequests: await ctx.db.query("commandRequests").collect(),
    }));
  expect(await tech.mutation(api.workOrders.save, args)).toBe(command.uuid);
  const saved = await stored();
  expect(saved.commandRequests).toMatchObject([
    { uuid: command.requestUuid, payload: args.payload },
  ]);
  expect(JSON.parse(saved.workOrders[0].payload)).not.toHaveProperty(
    "requestUuid",
  );
  // ADR-0003: a replay succeeds with no payload, where a resave of version 0
  // is refused as stale.
  await expect(tech.mutation(api.workOrders.save, args)).resolves.toBeNull();
  expect(await stored()).toEqual(saved);
  await expect(
    tech.mutation(api.workOrders.save, {
      ...args,
      payload: JSON.stringify({ ...command, version: 1 }),
    }),
  ).rejects.toMatchObject({ data: "Request identifier already used." });
});

it("uploads authorized maintenance attachments and prevents uploads after closing", async () => {
  const { tech, reader } = await fixture();
  const command = workOrderCommand();
  await tech.mutation(api.workOrders.save, {
    programUuid: PROGRAM,
    payload: JSON.stringify(command),
  });
  const file = {
    programUuid: PROGRAM,
    workOrderUuid: command.uuid,
    name: "maintenance.pdf",
    type: "application/pdf",
    bytes: PDF,
  };
  await expect(reader.action(api.workOrders.upload, file)).rejects.toThrow();
  await tech.action(api.workOrders.upload, file);
  const snapshot = await tech.query(api.operations.snapshot, {});
  expect(snapshot?.workOrderAttachments).toMatchObject([
    { name: "maintenance.pdf", workOrderUuid: command.uuid },
  ]);
  expect(snapshot?.workOrderAttachments?.[0]).not.toHaveProperty("url");
  await tech.mutation(api.workOrders.save, {
    programUuid: PROGRAM,
    payload: JSON.stringify({
      ...command,
      version: 1,
      fields: { ...command.fields, status: "cancelled" },
    }),
  });
  await expect(tech.action(api.workOrders.upload, file)).rejects.toThrow(
    "closed",
  );
});

it("refuses an attachment whose first bytes are not its declared type, storing nothing", async () => {
  const { t, tech, reader } = await fixture();
  const command = workOrderCommand();
  await tech.mutation(api.workOrders.save, {
    programUuid: PROGRAM,
    payload: JSON.stringify(command),
  });
  const renamed = {
    programUuid: PROGRAM,
    workOrderUuid: command.uuid,
    name: "invoice.pdf",
    type: "application/pdf",
    bytes: new TextEncoder().encode("<html><body>invoice</body></html>").buffer,
  };
  // Like the type check, it runs before any permission check.
  for (const client of [tech, reader])
    await expect(
      client.action(api.workOrders.upload, renamed),
    ).rejects.toMatchObject({
      name: "ConvexError",
      data: "This file's contents do not match its type. Choose a PDF, JPEG or PNG file.",
    });
  await t.run(async (ctx) => {
    expect(await ctx.db.query("workOrderFiles").collect()).toEqual([]);
    expect(await ctx.db.system.query("_storage").collect()).toEqual([]);
  });
});

it("prepares independent source template copies for each work order and prevents premature item completion", async () => {
  vi.useFakeTimers();
  const { t, tech } = await fixture();
  const { taskCardCommand } = await import("../tests/fixtures/taskCards");
  const task = taskCardCommand();
  task.fields.inspectionUuid = "demo-insp-1";
  await tech.mutation(api.taskCards.save, {
    programUuid: PROGRAM,
    payload: JSON.stringify(task),
  });
  const { newWorkTask } = await import("../src/domain/workOrders");
  const first = workOrderCommand();
  first.tasks = [
    newWorkTask({ kind: "inspection", uuid: "demo-insp-1" }, "Inspection"),
  ];
  const args = (command: unknown) => ({
    programUuid: PROGRAM,
    payload: JSON.stringify(command),
  });
  await tech.mutation(api.workOrders.save, args(first));
  await t.finishAllScheduledFunctions(() => vi.runAllTimers());
  let snapshot = (await tech.query(api.operations.snapshot))!;
  expect(snapshot.taskCards).toHaveLength(2);
  const copy = snapshot.taskCards!.find((c) => c.workOrderUuid === first.uuid)!;
  expect(copy).toMatchObject({
    sourceTaskCardUuid: task.uuid,
    status: "ready",
    completionDate: "",
    technicianSignoff: null,
  });
  const before = snapshot.workOrders![0];
  await expect(
    tech.mutation(
      api.workOrders.save,
      args({
        ...first,
        version: before.version,
        tasks: before.tasks.map((t) => ({ ...t, status: "completed" })),
      }),
    ),
  ).rejects.toThrow("sign off every");
  const second = workOrderCommand();
  second.tasks = [
    newWorkTask({ kind: "inspection", uuid: "demo-insp-1" }, "Inspection"),
  ];
  await tech.mutation(api.workOrders.save, args(second));
  await t.finishAllScheduledFunctions(() => vi.runAllTimers());
  snapshot = (await tech.query(api.operations.snapshot))!;
  expect(snapshot.taskCards).toHaveLength(3);
  expect(
    snapshot
      .taskCards!.filter((c) => c.workOrderUuid)
      .every((c) => c.uuid !== task.uuid),
  ).toBe(true);
  expect(
    snapshot.audit.some((a) => a.action === "taskCard.created_from_template"),
  ).toBe(true);
  expect(
    snapshot.workOrders!.find((w) => w.uuid === first.uuid)!.tasks[0].status,
  ).toBe("requested");
});

it("closes an order with atomic compliance persistence and a frozen logbook snapshot using the user's license", async () => {
  const { t, tech, reader } = await fixture();
  const command = workOrderCommand();
  const inspectionId = demoSnapshot().inspections[0].uuid;
  await t.run(async (ctx) => {
    const doc = await ctx.db
      .query("inspections")
      .withIndex("uuid", (q) => q.eq("uuid", inspectionId))
      .unique();
    await ctx.db.patch(doc!._id, {
      intervalSeconds: 100 * HOUR_SECONDS,
      intervalMonths: 12,
      lastDate: "2025-01-01",
    });
  });
  // An approved certificate on file, as an administrator leaves it.
  await t.run(async (ctx) => {
    const id = (await tech.query(
      api.operations.signedInUser,
      {},
    )) as Id<"users">;
    await ctx.db.patch(id, {
      certifications: [
        {
          kind: "mechanic",
          number: "CERT-42",
          issuedOn: "",
          airframe: true,
          powerplant: true,
        },
      ],
    });
  });
  const { newWorkTask, workOrderFieldsSchema } =
    await import("../src/domain/workOrders");
  // Chosen for the logbook entry, as closing requires.
  command.tasks = [
    {
      ...newWorkTask(
        { kind: "inspection", uuid: inspectionId },
        "Routine inspection",
      ),
      includeInLogbook: true,
    },
  ];
  await tech.mutation(api.workOrders.save, {
    programUuid: PROGRAM,
    payload: JSON.stringify(command),
  });
  const before = (await tech.query(api.operations.snapshot, {}))!;
  const order = before.workOrders![0];
  const completion = {
    ...command,
    version: order.version,
    fields: {
      ...workOrderFieldsSchema.parse(order),
      status: "completed",
      completionDate: today(),
      releaseOutcome: "Recorded disposition",
    },
    tasks: order.tasks.map((item) => ({ ...item, status: "completed" })),
  };
  await expect(
    reader.mutation(api.workOrders.save, {
      programUuid: PROGRAM,
      payload: JSON.stringify(completion),
    }),
  ).rejects.toThrow();
  await tech.mutation(api.workOrders.save, {
    programUuid: PROGRAM,
    payload: JSON.stringify(completion),
  });
  const after = (await tech.query(api.operations.snapshot, {}))!;
  const closed = after.workOrders![0];
  expect(closed.closeout!.completedBy).toMatchObject({
    licenseNumber: "CERT-42",
    certificateType: "A&P",
  });
  const inspection = after.inspections.find((i) => i.uuid === inspectionId)!;
  expect(inspection.lastDate).toBe(completion.fields.completionDate);
  expect(inspection.dueSeconds).toBe(
    closed.closeout!.aircraft.totalSeconds + 100 * HOUR_SECONDS,
  );
  expect(
    after.audit.some(
      (a) =>
        a.action === "inspection.complete" && a.entityUuid === inspectionId,
    ),
  ).toBe(true);
  // The completion names the aircraft's program (none before Batch 296).
  expect(
    after.audit.find((a) => a.action === "inspection.complete")?.programUuid,
  ).toBe(PROGRAM);
  await expect(
    tech.mutation(api.workOrders.save, {
      programUuid: PROGRAM,
      payload: JSON.stringify({ ...completion, version: closed.version }),
    }),
  ).rejects.toThrow("closed");
  expect((await tech.query(api.operations.snapshot, {}))!.inspections).toEqual(
    after.inspections,
  );
});

// A close-out never freezes a placeholder as the work performed: closing needs
// a task or job card chosen for the entry (docs/logbook-entries.md). A blank
// close-out stored before that rule stays as stored.
it("refuses to close an order with no work for its logbook entry, and leaves a blank close-out stored before as it is", async () => {
  const { t, tech } = await fixture();
  const { newWorkTask } = await import("../src/domain/workOrders");
  const command = workOrderCommand();
  command.tasks = [
    newWorkTask({ kind: "manual", uuid: "manual" }, "Inspect cabin fittings"),
  ];
  const save = (payload: unknown) =>
    tech.mutation(api.workOrders.save, {
      programUuid: PROGRAM,
      payload: JSON.stringify(payload),
    });
  const closing = (includeInLogbook: boolean) => ({
    ...command,
    version: 1,
    fields: {
      ...command.fields,
      status: "completed",
      completionDate: today(),
      releaseOutcome: "Approved for return to service.",
    },
    tasks: command.tasks.map((task) => ({
      ...task,
      status: "completed",
      notes: "Performed per AMM 05-20",
      includeInLogbook,
    })),
  });
  const stored = () =>
    t.run(async (ctx) => ({
      workOrders: await ctx.db.query("workOrders").collect(),
      inspections: await ctx.db.query("inspections").collect(),
      audit: await ctx.db.query("audit").collect(),
    }));
  await save(command);
  const open = await stored();
  expect(await refusal(save(closing(false)))).toMatchObject({
    name: "ConvexError",
    data: "Include a completed task or job card in the log book entry before closing.",
  });
  expect(await stored()).toEqual(open);
  await save(closing(true));
  const [row] = (await stored()).workOrders;
  const closed = decode("workOrders", [row])[0];
  expect(closed.closeout!.workPerformed).toContain(
    "Task #1 Inspect cabin fittings",
  );
  const blank = { ...closed.closeout!, workPerformed: "" };
  await t.run((ctx) =>
    ctx.db.replace(
      row._id,
      encode("workOrders", { ...closed, closeout: blank }),
    ),
  );
  const legacy = await t.run((ctx) => ctx.db.get(row._id));
  await save(workOrderCommand());
  const snapshot = (await tech.query(api.operations.snapshot, {}))!;
  expect(await t.run((ctx) => ctx.db.get(row._id))).toEqual(legacy);
  const order = snapshot.workOrders!.find((w) => w.uuid === command.uuid)!;
  expect(order.closeout!.workPerformed).toBe("");
  expect(logbookRecordText(snapshot, order)).toContain(
    "\nWork performed:\nNo description of the work performed was recorded.\n",
  );
});

it("persists personal logbook phrases and rejects invalid or unauthenticated updates", async () => {
  const { t, tech, reader } = await fixture();
  await tech.mutation(api.admin.saveLogbookPhrases, {
    phrases: [" Inspected ", "Operationally checked"],
  });
  expect(
    (await tech.query(api.operations.snapshot, {}))?.user.logbookPhrases,
  ).toEqual(["Inspected", "Operationally checked"]);
  expect(
    (await reader.query(api.operations.snapshot, {}))?.user.logbookPhrases,
  ).toBeUndefined();
  await expect(
    t.mutation(api.admin.saveLogbookPhrases, { phrases: ["Repaired"] }),
  ).rejects.toThrow();
  await expect(
    tech.mutation(api.admin.saveLogbookPhrases, {
      phrases: ["Repaired", "repaired"],
    }),
  ).rejects.toThrow();
  expect(
    (await tech.query(api.operations.snapshot, {}))?.user.logbookPhrases,
  ).toEqual(["Inspected", "Operationally checked"]);
});

it("saves personal release statements and rejects invalid or unauthenticated changes", async () => {
  const { t, tech, reader } = await fixture();
  const statements = [{ label: " Maintenance ", text: " Work reviewed. " }];
  await tech.mutation(api.admin.saveReleaseStatements, { statements });
  expect(
    (await tech.query(api.operations.snapshot, {}))?.user.releaseStatements,
  ).toEqual([{ label: "Maintenance", text: "Work reviewed." }]);
  expect(
    (await reader.query(api.operations.snapshot, {}))?.user.releaseStatements,
  ).toBeUndefined();
  await expect(
    t.mutation(api.admin.saveReleaseStatements, { statements }),
  ).rejects.toThrow();
  await expect(
    tech.mutation(api.admin.saveReleaseStatements, {
      statements: [{ label: "Empty", text: " " }],
    }),
  ).rejects.toThrow();
  await tech.mutation(api.admin.saveReleaseStatements, {
    statements: [
      { label: "Edited", text: "Edited statement." },
      { label: "New", text: "New statement." },
    ],
  });
  expect(
    (await tech.query(api.operations.snapshot, {}))?.user.releaseStatements,
  ).toHaveLength(2);
});

it("commits component resets and movement history with closeout and rejects repeat closure", async () => {
  const { t, tech } = await fixture();
  const component = { ...workOrderComponent(), programUuid: PROGRAM };
  await t.run(async (ctx) => {
    await ctx.db.insert("management", {
      uuid: component.uuid,
      kind: component.kind,
      aircraftUuid: component.aircraftUuid,
      programUuid: component.programUuid,
      payload: JSON.stringify(component),
    });
  });
  const cmd = workOrderCommand();
  cmd.componentUuids = [component.uuid];
  await tech.mutation(api.workOrders.save, {
    programUuid: PROGRAM,
    payload: JSON.stringify(cmd),
  });
  const completion = {
    ...cmd,
    version: 1,
    fields: {
      ...cmd.fields,
      status: "completed",
      completionDate: today(),
      releaseOutcome: "Reviewed",
    },
    componentWork: [
      {
        componentUuid: component.uuid,
        version: component.version,
        action: "both",
        description: "Repair and overhaul completed",
        reference: "AMM 72",
      },
    ],
  };
  const args = {
    programUuid: PROGRAM,
    payload: JSON.stringify(completion),
  };
  await tech.mutation(api.workOrders.save, args);
  const after = await tech.query(api.operations.snapshot, {});
  const c = after!.management!.find((r) => r.uuid === component.uuid);
  expect(c).toMatchObject({
    timeSinceOverhaul: 0,
    timeSinceRepair: 0,
    version: component.version + 1,
  });
  expect(
    after!.management!.filter((r) => r.kind === "componentMovement"),
  ).toHaveLength(2);
  expect(after!.workOrders![0].closeout!.componentWork![0]).toMatchObject({
    action: "both",
    reference: "AMM 72",
  });
  const rows = await t.run((ctx) =>
    ctx.db
      .query("audit")
      .withIndex("entity", (q) => q.eq("entityUuid", component.uuid))
      .collect(),
  );
  const number = after!.workOrders![0].number;
  expect(rows.map((r) => [r.action, r.reason])).toEqual([
    [
      "component.closeout",
      `Component work recorded at close-out of work order ${number}.`,
    ],
  ]);
  expect(JSON.parse(rows[0].after!)).toMatchObject({ timeSinceOverhaul: 0 });
  await expect(
    tech.mutation(api.workOrders.save, {
      ...args,
      payload: JSON.stringify({ ...completion, version: 2 }),
    }),
  ).rejects.toThrow("closed");
  expect((await tech.query(api.operations.snapshot, {}))!.management).toEqual(
    after!.management,
  );
});

it("persists closed-order revisions and their reasons without changing inspections", async () => {
  const { t, tech, reader } = await fixture();
  const { newWorkTask } = await import("../src/domain/workOrders");
  const command = workOrderCommand();
  // Chosen for the logbook entry, as closing requires.
  const check = {
    ...newWorkTask({ kind: "manual", uuid: "manual" }, "Cabin check"),
    includeInLogbook: true,
  };
  command.tasks = [check];
  const send = (payload: unknown) =>
    tech.mutation(api.workOrders.save, {
      programUuid: PROGRAM,
      payload: JSON.stringify(payload),
    });
  await send(command);
  await send({
    ...command,
    version: 1,
    tasks: [{ ...check, status: "completed" }],
    fields: {
      ...command.fields,
      status: "completed",
      completionDate: today(),
      releaseOutcome: "Original",
    },
  });
  const original = await tech.query(api.operations.snapshot, {});
  const revision = {
    action: "revise",
    uuid: command.uuid,
    version: 2,
    reason: "Typo correction",
    fields: {
      supervisor: "Tech",
      scope: "Corrected scope",
      releaseOutcome: "Corrected release",
      workPerformed: "Corrected wording",
    },
  };
  await expect(
    reader.mutation(api.workOrders.save, {
      programUuid: PROGRAM,
      payload: JSON.stringify(revision),
    }),
  ).rejects.toThrow();
  await send(revision);
  const result = await tech.query(api.operations.snapshot, {});
  expect(result?.workOrders?.[0].revisions?.[0].reason).toBe("Typo correction");
  expect(result?.workOrders?.[0].closeout).toEqual(
    original?.workOrders?.[0].closeout,
  );
  expect(result?.inspections).toEqual(original?.inspections);
  const audit = await t.run((ctx) => ctx.db.query("audit").collect());
  expect(audit.find((a) => a.action === "workOrder.revise")?.reason).toBe(
    "Typo correction",
  );
  await expect(send(revision)).rejects.toThrow("changed");
});

describe("revising a completed order's work performed wording", () => {
  // An order completed with "Cabin check" in its logbook entry, a revision of
  // it to the given wording and supervisor, and a way to blank its stored
  // close-out wording as a record closed before wording was required.
  async function completedOrder() {
    const { t, tech } = await fixture();
    const { newWorkTask } = await import("../src/domain/workOrders");
    const command = workOrderCommand();
    const check = {
      ...newWorkTask({ kind: "manual", uuid: "manual" }, "Cabin check"),
      includeInLogbook: true,
    };
    command.tasks = [check];
    const send = (payload: unknown) =>
      tech.mutation(api.workOrders.save, {
        programUuid: PROGRAM,
        payload: JSON.stringify(payload),
      });
    await send(command);
    await send({
      ...command,
      version: 1,
      tasks: [{ ...check, status: "completed" }],
      fields: {
        ...command.fields,
        status: "completed",
        completionDate: today(),
        releaseOutcome: "Returned to service",
      },
    });
    const revise = (
      workPerformed: string,
      supervisor = command.fields.supervisor,
    ) =>
      send({
        action: "revise",
        uuid: command.uuid,
        version: 2,
        reason: "Typo correction",
        fields: {
          supervisor,
          scope: command.fields.scope,
          releaseOutcome: "Returned to service",
          workPerformed,
        },
      });
    const blankStoredWording = async () => {
      const [row] = await t.run((ctx) => ctx.db.query("workOrders").collect());
      const [closed] = decode("workOrders", [row]);
      const closeout = { ...closed.closeout!, workPerformed: "" };
      await t.run((ctx) =>
        ctx.db.replace(row._id, encode("workOrders", { ...closed, closeout })),
      );
    };
    const order = async () =>
      (await tech.query(api.operations.snapshot, {}))!.workOrders![0];
    return { t, revise, blankStoredWording, order };
  }

  it("refuses to clear recorded wording to blank or spaces, and writes nothing", async () => {
    const { t, revise } = await completedOrder();
    const stored = () =>
      t.run(async (ctx) => ({
        workOrders: await ctx.db.query("workOrders").collect(),
        audit: await ctx.db.query("audit").collect(),
      }));
    const closed = await stored();
    for (const blank of ["", " \n\t "])
      expect(await refusal(revise(blank)), JSON.stringify(blank)).toMatchObject(
        {
          name: "ConvexError",
          data: "A completed work order requires a description of the work performed.",
        },
      );
    expect(await stored()).toEqual(closed);
  });

  it("saves other wording as a revision that keeps the earlier wording", async () => {
    const { revise, order } = await completedOrder();
    await revise("Inspected cabin; no defects found.");
    const revised = await order();
    expect(revised.revisedWorkPerformed).toBe(
      "Inspected cabin; no defects found.",
    );
    expect(revised.closeout?.workPerformed).toContain("Cabin check");
    expect(revised.revisions).toHaveLength(1);
  });

  // Requiring wording to fix another field would invite invented text in the
  // record; the entry already says no description was recorded.
  it("keeps a stored blank close-out blank when a revision corrects only the supervisor", async () => {
    const { revise, blankStoredWording, order } = await completedOrder();
    await blankStoredWording();
    await revise("", "Corrected supervisor");
    expect(await order()).toMatchObject({
      supervisor: "Corrected supervisor",
      revisedWorkPerformed: "",
      closeout: { workPerformed: "" },
      revisions: [expect.objectContaining({ number: 1 })],
    });
  });

  it("adds wording to a stored blank close-out", async () => {
    const { revise, blankStoredWording, order } = await completedOrder();
    await blankStoredWording();
    await revise("Inspected cabin; no defects found.");
    expect(await order()).toMatchObject({
      revisedWorkPerformed: "Inspected cabin; no defects found.",
      closeout: { workPerformed: "" },
    });
  });
});

it("atomically corrects component tracking, retains original movements and audits the correction", async () => {
  const { t, tech, reader } = await fixture();
  const component = { ...workOrderComponent(), programUuid: PROGRAM };
  await t.run((ctx) =>
    ctx.db.insert("management", {
      uuid: component.uuid,
      programUuid: PROGRAM,
      aircraftUuid: component.aircraftUuid,
      kind: "component",
      payload: JSON.stringify(component),
    }),
  );
  const cmd = workOrderCommand();
  cmd.componentUuids = [component.uuid];
  const send = (payload: unknown) =>
    tech.mutation(api.workOrders.save, {
      programUuid: PROGRAM,
      payload: JSON.stringify(payload),
    });
  await send(cmd);
  await send({
    ...cmd,
    version: 1,
    fields: {
      ...cmd.fields,
      status: "completed",
      completionDate: today(),
      releaseOutcome: "Reviewed",
    },
    componentWork: [
      {
        componentUuid: component.uuid,
        version: component.version,
        action: "overhaul",
        description: "Bench work",
        reference: "",
      },
    ],
  });
  const before = (await tech.query(api.operations.snapshot, {}))!;
  const order = before.workOrders![0];
  const current = before.management!.find((r) => r.uuid === component.uuid)!;
  const correction = {
    action: "correctComponent",
    uuid: order.uuid,
    version: order.version,
    aircraftVersion: before.aircraft.find(
      (a) => a.uuid === component.aircraftUuid,
    )!.version,
    reason: "Repair was performed, not overhaul",
    choice: {
      componentUuid: component.uuid,
      version: current.version,
      action: "repair",
      description: "Bench repair",
      reference: "",
    },
  };
  await expect(
    reader.mutation(api.workOrders.save, {
      programUuid: PROGRAM,
      payload: JSON.stringify(correction),
    }),
  ).rejects.toThrow();
  await send(correction);
  const after = (await tech.query(api.operations.snapshot, {}))!;
  expect(after.workOrders![0].closeout).toEqual(order.closeout);
  expect(after.workOrders![0].componentCorrections).toHaveLength(1);
  expect(
    after.management!.find((r) => r.uuid === component.uuid),
  ).toMatchObject({
    timeSinceRepair: 0,
    timeSinceOverhaul:
      order.closeout!.componentWork![0].before.timeSinceOverhaul,
  });
  expect(
    after.management!.find(
      (r) => r.kind === "componentMovement" && r.action === "OVERHAUL",
    ),
  ).toHaveProperty("supersededByCorrection");
  expect(
    after.audit.find((a) => a.action === "workOrder.correctComponent")?.reason,
  ).toBe(correction.reason);
  await expect(send(correction)).rejects.toThrow("changed");
  expect((await tech.query(api.operations.snapshot, {}))!.management).toEqual(
    after.management,
  );
});

// A component correction dates its movements and calendar overhaul date from
// the order's completion date. After the date was corrected it would write
// them under the corrected date, before the engine was installed, so it waits
// until the date is set back; then it works as before.
it("refuses a component close-out correction while the order's completion date differs from the close-out's, and allows it once set back (N1)", async () => {
  const { t, tech } = await fixture();
  const component = { ...workOrderComponent(), programUuid: PROGRAM };
  await t.run((ctx) =>
    ctx.db.insert("management", {
      uuid: component.uuid,
      programUuid: PROGRAM,
      aircraftUuid: component.aircraftUuid,
      kind: "component",
      payload: JSON.stringify(component),
    }),
  );
  const cmd = workOrderCommand();
  cmd.componentUuids = [component.uuid];
  const send = (payload: unknown) =>
    tech.mutation(api.workOrders.save, {
      programUuid: PROGRAM,
      payload: JSON.stringify(payload),
    });
  await send(cmd);
  await send({
    ...cmd,
    version: 1,
    fields: {
      ...cmd.fields,
      status: "completed",
      completionDate: today(),
      releaseOutcome: "Reviewed",
    },
    componentWork: [
      {
        componentUuid: component.uuid,
        version: component.version,
        action: "overhaul",
        description: "Bench work",
        reference: "",
      },
    ],
  });
  const snapshot = () => tech.query(api.operations.snapshot, {});
  const closedOn = today();
  const moveDate = async (completionDate: string, dateOpened: string) => {
    const order = (await snapshot())!.workOrders![0];
    await send({
      action: "save",
      uuid: order.uuid,
      version: order.version,
      fields: {
        ...workOrderFieldsSchema.parse(order),
        completionDate,
        dateOpened,
      },
      componentUuids: [component.uuid],
      tasks: [],
      reason: "Date correction",
    });
  };
  await moveDate("2025-12-31", "2025-12-01");
  const corrected = (await snapshot())!;
  const order = corrected.workOrders![0];
  const correctComponent = async () => {
    const live = (await snapshot())!;
    const current = live.management!.find((r) => r.uuid === component.uuid)!;
    return send({
      action: "correctComponent",
      uuid: order.uuid,
      version: live.workOrders![0].version,
      aircraftVersion: live.aircraft.find(
        (a) => a.uuid === component.aircraftUuid,
      )!.version,
      reason: "Repair was performed, not overhaul",
      choice: {
        componentUuid: component.uuid,
        version: current.version,
        action: "repair",
        description: "Bench repair",
        reference: "",
      },
    });
  };
  expect(await refusal(correctComponent())).toMatchObject({
    name: "ConvexError",
    data: `This work order's completion date was corrected after close-out, which dated its records ${closedOn}. Set the completion date back to ${closedOn} with Save correction, correct the component work, then change the date again.`,
  });
  const untouched = await snapshot();
  expect(untouched!.management).toEqual(corrected.management);
  expect(untouched!.workOrders![0]).toEqual(order);
  await moveDate(closedOn, "2026-01-01");
  await correctComponent();
  const done = (await snapshot())!;
  expect(done.workOrders![0].componentCorrections).toHaveLength(1);
  // Dated with the close-out's own date, as without a date correction.
  const written = done.management!.filter(
    (r) =>
      r.kind === "componentMovement" &&
      (r.action === "REPAIR" || r.action === "CORRECTION"),
  );
  expect(written.length).toBeGreaterThan(0);
  for (const movement of written)
    expect(movement).toMatchObject({ date: closedOn });
});

it("archives a signed task copy without signer approval, preserving signatures, evidence, and audit history", async () => {
  vi.useFakeTimers();
  const { t, tech, reader } = await fixture();
  const { taskCardCommand } = await import("../tests/fixtures/taskCards");
  const { newWorkTask } = await import("../src/domain/workOrders");
  const source = {
    kind: "inspection" as const,
    uuid: demoSnapshot().inspections[0].uuid,
  };
  const template = taskCardCommand();
  template.fields.inspectionUuid = source.uuid;
  await tech.mutation(api.taskCards.save, {
    programUuid: PROGRAM,
    payload: JSON.stringify(template),
  });
  const command = workOrderCommand();
  command.tasks = [newWorkTask(source, "Inspection")];
  await tech.mutation(api.workOrders.save, {
    programUuid: PROGRAM,
    payload: JSON.stringify(command),
  });
  await t.finishAllScheduledFunctions(() => vi.runAllTimers());
  const before = (await tech.query(api.operations.snapshot, {}))!;
  const order = before.workOrders!.find((item) => item.uuid === command.uuid)!;
  const copy = before.taskCards!.find(
    (card) => card.workOrderUuid === order.uuid,
  )!;
  // Seed an already-signed record from another signer, with an attachment.
  const signature = {
    userId: "original-signer",
    name: "Original signer",
    at: Date.now(),
  };
  copy.status = "completed";
  copy.completionDate = today();
  copy.technicianSignoff = signature;
  copy.inspectionSignoff = {
    ...signature,
    userId: "inspector",
    name: "Inspector",
  };
  copy.actualWork = "Completed inspection";
  const attachment = await t.run(async (ctx) => {
    const doc = await ctx.db
      .query("taskCards")
      .withIndex("uuid", (q) => q.eq("uuid", copy.uuid))
      .unique();
    await ctx.db.patch(doc!._id, { payload: JSON.stringify(copy) });
    const storageId = await ctx.storage.store(
      new Blob(["evidence"], { type: "text/plain" }),
    );
    const id = await ctx.db.insert("taskEvidence", {
      taskCardUuid: copy.uuid,
      storageId,
      name: "record.txt",
      size: 8,
      uploadedAt: Date.now(),
      category: "supporting-document",
    });
    return { id, storageId };
  });
  const args = {
    programUuid: PROGRAM,
    payload: JSON.stringify({ ...command, version: order.version, tasks: [] }),
  };
  await expect(reader.mutation(api.workOrders.save, args)).rejects.toThrow();
  await tech.mutation(api.workOrders.save, args);
  const after = (await tech.query(api.operations.snapshot, {}))!;
  expect(
    after.workOrders!.find((item) => item.uuid === order.uuid)!.tasks,
  ).toHaveLength(0);
  expect(after.taskCards!.some((card) => card.uuid === copy.uuid)).toBe(false);
  expect(
    after.archivedTaskCards!.find((card) => card.uuid === copy.uuid),
  ).toEqual(copy);
  expect(
    after.workOrders!.find((item) => item.uuid === order.uuid)!
      .archivedTasks![0].task,
  ).toEqual(order.tasks[0]);
  expect(
    after.taskEvidence!.some(
      (file) => file.taskCardUuid === copy.uuid && !("url" in file),
    ),
  ).toBe(true);
  await t.run(async (ctx) => {
    expect(await ctx.db.get(attachment.id)).not.toBeNull();
    expect(await ctx.storage.get(attachment.storageId)).not.toBeNull();
  });
  await expect(
    tech.mutation(api.taskCards.save, {
      programUuid: PROGRAM,
      payload: JSON.stringify({
        action: "sign",
        uuid: copy.uuid,
        version: copy.version,
        kind: "technician",
      }),
    }),
  ).rejects.toThrow("read-only");

  expect(after.taskCards!.some((card) => card.uuid === template.uuid)).toBe(
    true,
  );
  expect(
    after.audit.some((entry) => entry.action === "taskCard.archived_with_task"),
  ).toBe(true);
  await expectDerivedColumns(t, "workOrders", [order.uuid]);
  await expectDerivedColumns(t, "taskCards", [template.uuid]);
  await expectDerivedColumns(t, "archivedTaskCards", [copy.uuid]);
  await expectRecordNumbers(t, "workOrders", [order.uuid]);
  await expectRecordNumbers(t, "taskCards", [template.uuid]);
  await expectRecordNumbers(t, "archivedTaskCards", [copy.uuid]);
  await expect(tech.mutation(api.workOrders.save, args)).rejects.toThrow(
    "changed",
  );
});

// The error a run rejects with.
const refusal = (run: Promise<unknown>) =>
  run.then(
    () => {
      throw new Error("Expected a refusal.");
    },
    (error: unknown) => error,
  );

async function openOrderWithAttachment() {
  const f = await fixture();
  const command = workOrderCommand();
  const save = (payload: unknown) =>
    f.tech.mutation(api.workOrders.save, {
      programUuid: PROGRAM,
      payload: JSON.stringify(payload),
    });
  await save(command);
  const file = {
    programUuid: PROGRAM,
    workOrderUuid: command.uuid,
    name: "maintenance.pdf",
    type: "application/pdf",
    bytes: PDF,
  };
  await f.tech.action(api.workOrders.upload, file);
  const attachment = await f.t.run(
    async (ctx) => (await ctx.db.query("workOrderFiles").first())!,
  );
  return { ...f, command, save, file, attachment };
}

it("files an upload under its work order's aircraft, which the snapshot reads files by", async () => {
  const { command, attachment } = await openOrderWithAttachment();
  expect(attachment).toMatchObject({
    workOrderUuid: command.uuid,
    aircraftUuid: command.fields.aircraftUuid,
  });
});

it("shows the work order's own refusals to the user as ConvexErrors", async () => {
  const { t, tech, command, save, file, attachment } =
    await openOrderWithAttachment();
  const missing = crypto.randomUUID();
  const revise = {
    action: "revise",
    uuid: missing,
    version: 0,
    reason: "Typo correction",
    fields: {
      supervisor: "Tech",
      scope: "Corrected scope",
      releaseOutcome: "",
      workPerformed: "",
    },
  };
  const shown: [string, () => Promise<unknown>][] = [
    ["Work order not found.", () => save(revise)],
    [
      "Work order not found.",
      () =>
        tech.action(api.workOrders.upload, { ...file, workOrderUuid: missing }),
    ],
  ];
  for (const [message, run] of shown)
    expect(await refusal(run()), message).toMatchObject({
      name: "ConvexError",
      data: message,
    });
  await save({
    ...command,
    version: 1,
    fields: { ...command.fields, status: "cancelled" },
  });
  const closed = "This work order is closed.";
  for (const run of [
    () => tech.action(api.workOrders.upload, file),
    () =>
      tech.mutation(internal.workOrders.finishUpload, {
        programUuid: PROGRAM,
        workOrderUuid: command.uuid,
        storageId: attachment.storageId,
        name: "late.pdf",
        size: 1,
      }),
    () =>
      tech.mutation(api.workOrders.removeFile, {
        id: attachment._id,
        programUuid: PROGRAM,
      }),
  ])
    expect(await refusal(run())).toMatchObject({
      name: "ConvexError",
      data: closed,
    });
  await t.run((ctx) => ctx.db.delete(attachment._id));
  expect(
    await refusal(
      tech.mutation(api.workOrders.removeFile, {
        id: attachment._id,
        programUuid: PROGRAM,
      }),
    ),
  ).toMatchObject({ name: "ConvexError", data: "Attachment not found." });
  expect(
    await refusal(
      tech.action(api.workOrders.upload, { ...file, type: "text/plain" }),
    ),
  ).toMatchObject({
    name: "ConvexError",
    data: "Choose a PDF, JPEG or PNG file up to 7 MiB.",
  });
});

it("checks the Flight Program before it looks up the order or the attachment", async () => {
  const { t, tech, file, attachment } = await openOrderWithAttachment();
  await t.run((ctx) => ctx.db.delete(attachment._id));
  const elsewhere = { programUuid: "another-program" };
  for (const run of [
    () =>
      tech.action(api.workOrders.upload, {
        ...file,
        ...elsewhere,
        workOrderUuid: crypto.randomUUID(),
      }),
    () =>
      tech.mutation(api.workOrders.removeFile, {
        id: attachment._id,
        ...elsewhere,
      }),
  ])
    expect(await refusal(run())).toMatchObject({
      name: "ConvexError",
      data: "Flight Program changed. Reopen the form in the correct program.",
    });
});

it("removes an attachment from an open work order with its unused file, audited", async () => {
  const { t, tech, reader, command, attachment } =
    await openOrderWithAttachment();
  const remove = { id: attachment._id, programUuid: PROGRAM };
  await expect(
    reader.mutation(api.workOrders.removeFile, remove),
  ).rejects.toThrow();
  await tech.mutation(api.workOrders.removeFile, remove);
  await t.run(async (ctx) => {
    expect(await ctx.db.query("workOrderFiles").collect()).toEqual([]);
    expect(await ctx.storage.get(attachment.storageId)).toBeNull();
    const audit = await ctx.db.query("audit").collect();
    expect(
      audit.find((a) => a.action === "workOrder.attachment_removed"),
    ).toMatchObject({
      entityUuid: command.uuid,
      before: JSON.stringify({ name: "maintenance.pdf" }),
    });
  });
});

it("deletes the stored file when filing it is refused", async () => {
  const { t, tech, file, attachment } = await openOrderWithAttachment();
  await t.run(async (ctx) => {
    for (let i = 1; i < MAX_ATTACHMENTS; i++)
      await ctx.db.insert("workOrderFiles", {
        workOrderUuid: file.workOrderUuid,
        storageId: attachment.storageId,
        name: `copy-${i}.pdf`,
        size: 1,
        uploadedAt: 0,
      });
  });
  const stored = () =>
    t.run(
      async (ctx) => (await ctx.db.system.query("_storage").collect()).length,
    );
  const before = await stored();
  await expect(tech.action(api.workOrders.upload, file)).rejects.toThrow(
    `maximum of ${MAX_ATTACHMENTS} attachments`,
  );
  expect(await stored()).toBe(before);
});

// Numbering reads the number rows (ADR-0013), not every order, and keeps the
// scan's rules.
it("numbers a blank order as the program scan did: the year's first free number, a gap reused, any case and any aircraft taken", async () => {
  vi.useFakeTimers({ now: Date.UTC(2026, 5, 1, 12), toFake: ["Date"] });
  const { t, tech } = await fixture();
  const other = workOrderCommand();
  await t.run(async (ctx) => {
    const row = encode(
      "workOrders",
      workOrderSchema.parse({
        ...other.fields,
        number: "WO-2026-0003",
        aircraftUuid: demoSnapshot().aircraft[1].uuid,
        uuid: other.uuid,
        version: 1,
        recordedAt: Date.now(),
        createdBy: "admin",
        aircraft: {
          registration: "N2",
          make: "Cessna",
          model: "208",
          serial: "2",
          totalSeconds: 0,
          hobbs: 0,
          tach: 0,
          meter: "hobbs",
          cycles: 0,
        },
        componentReadings: [],
        tasks: [],
      }),
    );
    await ctx.db.insert("workOrders", row);
    await syncRecordNumber(ctx, "workOrders", row);
  });
  const save = async (number: string) => {
    const saved = workOrderCommand();
    saved.fields.number = number;
    await tech.mutation(api.workOrders.save, {
      programUuid: PROGRAM,
      payload: JSON.stringify(saved),
    });
    return saved.uuid;
  };
  const numberOf = async (uuid: string) => {
    const row = await t.run((ctx) =>
      ctx.db
        .query("workOrders")
        .withIndex("uuid", (q) => q.eq("uuid", uuid))
        .unique(),
    );
    return decode("workOrders", [row!])[0].number;
  };
  // A saved number never changes, so the gap is the one numbers entered
  // ahead of the sequence leave.
  const first = await save("");
  const second = await save("WO-SPECIAL");
  await save("wo-2026-0004");
  const gap = await save("");
  const next = await save("");
  expect(await Promise.all([first, second, gap, next].map(numberOf))).toEqual([
    "WO-2026-0001",
    "WO-SPECIAL",
    "WO-2026-0002",
    "WO-2026-0005",
  ]);
  await expect(save("wo-2026-0001")).rejects.toThrow(
    "Work order number already exists in this program.",
  );
  await expect(save("wo-2026-0003")).rejects.toThrow(
    "Work order number already exists in this program.",
  );
  await expectRecordNumbers(t, "workOrders", [first, second, gap, next]);
});

// The year is the records time zone's (decision of 23 Nov 2026), not UTC's:
// Chicago's New Year's Eve evening is already 1 January in UTC. The times
// come from the zone's own midnight, whatever its offset in the tz data.
it("numbers a blank order with the year of the records time zone, and never renumbers one", async () => {
  const newYear = midnightInZone("America/Chicago", "2027-01-01");
  vi.useFakeTimers({ now: newYear - 12 * HOUR_MS, toFake: ["Date"] });
  const { t, tech } = await fixture();
  await insertZoneRow(t, "America/Chicago");
  const save = async (uuid?: string) => {
    const command = workOrderCommand();
    const saved = {
      ...command,
      uuid: uuid ?? command.uuid,
      version: uuid ? 1 : 0,
    };
    await tech.mutation(api.workOrders.save, {
      programUuid: PROGRAM,
      payload: JSON.stringify(saved),
    });
    return saved.uuid;
  };
  const numberOf = async (uuid: string) => {
    const row = await t.run((ctx) =>
      ctx.db
        .query("workOrders")
        .withIndex("uuid", (q) => q.eq("uuid", uuid))
        .unique(),
    );
    return decode("workOrders", [row!])[0].number;
  };
  const noon = await save();
  vi.setSystemTime(newYear - HALF_HOUR_MS);
  const lastHalfHour = await save();
  vi.setSystemTime(newYear + HALF_HOUR_MS);
  const firstHalfHour = await save();
  await save(noon);
  const uuids = [noon, lastHalfHour, firstHalfHour];
  expect(await Promise.all(uuids.map(numberOf))).toEqual([
    "WO-2026-0001",
    "WO-2026-0002",
    "WO-2027-0001",
  ]);
  await expectRecordNumbers(t, "workOrders", uuids);
});

// docs/work-orders.md: "A number, once saved, never changes." Logbook entries,
// the records package and attachments name the order by it.
it("refuses to change a saved work order's number, even its case, and writes nothing", async () => {
  vi.useFakeTimers({ now: Date.UTC(2026, 5, 1, 12), toFake: ["Date"] });
  const { t, tech } = await fixture();
  const command = workOrderCommand();
  const save = (number: string, version: number) =>
    tech.mutation(api.workOrders.save, {
      programUuid: PROGRAM,
      payload: JSON.stringify({
        ...command,
        version,
        fields: { ...command.fields, number },
      }),
    });
  const stored = () =>
    t.run(async (ctx) => ({
      workOrders: await ctx.db.query("workOrders").collect(),
      audit: await ctx.db.query("audit").collect(),
      recordNumbers: await ctx.db.query("recordNumbers").collect(),
    }));
  await save("", 0);
  const saved = await stored();
  for (const renamed of ["RENAMED-X", "wo-2026-0001"])
    expect(await refusal(save(renamed, 1))).toMatchObject({
      name: "ConvexError",
      data: "A work order number cannot change after the order is saved.",
    });
  expect(await stored()).toEqual(saved);
  await save("WO-2026-0001", 1);
  await save("", 2);
  const row = (await stored()).workOrders[0];
  expect(decode("workOrders", [row])[0]).toMatchObject({
    number: "WO-2026-0001",
    version: 3,
  });
  await expectRecordNumbers(t, "workOrders", [command.uuid]);
});

// A component correction reads the later close-outs it checks from the closed
// index (ADR-0013); it must never pass a correction that a later close-out
// it did not read would have sent to manual review.
describe("a component correction and the close-outs after it", () => {
  // The corrected order, closed out with an overhaul of the engine, and a
  // correction of it to a repair.
  async function closedWithCorrection() {
    const { t, tech } = await fixture();
    const component = { ...workOrderComponent(), programUuid: PROGRAM };
    await t.run((ctx) =>
      ctx.db.insert("management", {
        uuid: component.uuid,
        programUuid: PROGRAM,
        aircraftUuid: component.aircraftUuid,
        kind: "component",
        payload: JSON.stringify(component),
      }),
    );
    const cmd = workOrderCommand();
    cmd.componentUuids = [component.uuid];
    const send = (payload: unknown) =>
      tech.mutation(api.workOrders.save, {
        programUuid: PROGRAM,
        payload: JSON.stringify(payload),
      });
    await send(cmd);
    await send({
      ...cmd,
      version: 1,
      fields: {
        ...cmd.fields,
        status: "completed",
        completionDate: today(),
        releaseOutcome: "Reviewed",
      },
      componentWork: [
        {
          componentUuid: component.uuid,
          version: component.version,
          action: "overhaul",
          description: "Bench work",
          reference: "",
        },
      ],
    });
    const before = (await tech.query(api.operations.snapshot, {}))!;
    const order = before.workOrders![0];
    const correction = {
      action: "correctComponent",
      uuid: order.uuid,
      version: order.version,
      aircraftVersion: before.aircraft[0].version,
      reason: "Repair was performed, not overhaul",
      choice: {
        componentUuid: component.uuid,
        version: before.management!.find((r) => r.uuid === component.uuid)!
          .version,
        action: "repair",
        description: "Bench repair",
        reference: "",
      },
    };
    // Copies of the corrected order, closed out `n` ms after it, with or
    // without its work on the engine.
    const later = (n: number, engine: boolean) =>
      t.run(async (ctx) => {
        const { componentWork, ...closeout } = order.closeout!;
        const copy = workOrderSchema.parse({
          ...order,
          uuid: crypto.randomUUID(),
          number: `WO-LATER-${n}`,
          closeout: {
            ...closeout,
            recordedAt: closeout.recordedAt + n,
            ...(engine ? { componentWork } : {}),
          },
        });
        await ctx.db.insert("workOrders", encode("workOrders", copy));
        return copy.uuid;
      });
    return { t, correct: () => send(correction), later };
  }

  it("sends the correction to review for a later close-out of the component on another order", async () => {
    const { correct, later } = await closedWithCorrection();
    await later(1, true);
    await expect(correct()).rejects.toThrow(LATER_WORK_REVIEW);
  });

  it("still sees a later close-out stored before the closing-time column", async () => {
    const { t, correct, later } = await closedWithCorrection();
    await forgetDerivedColumns(t, "workOrders", [await later(1, true)]);
    await expect(correct()).rejects.toThrow(LATER_WORK_REVIEW);
  });

  it("checks up to 200 later close-outs, and sends the correction to review past them", async () => {
    const many = await closedWithCorrection();
    for (let n = 1; n <= 200; n++) await many.later(n, false);
    await expect(many.correct()).resolves.toBeDefined();
    const more = await closedWithCorrection();
    for (let n = 1; n <= 201; n++) await more.later(n, false);
    await expect(more.correct()).rejects.toThrow(LATER_WORK_REVIEW);
  });
});

const PROGRAM_B = "demo-program-b";
const B_AIRCRAFT = "demo-aircraft-b";

// A member with read and maintenance on an aircraft of a second Flight
// Program, which copies the first's program and first aircraft.
async function memberOfProgramB(t: ReturnType<typeof convexTest>) {
  const subject = await t.run(async (ctx) => {
    const {
      _id: _p,
      _creationTime: _pc,
      ...program
    } = (await ctx.db.query("programs").first())!;
    const {
      _id: _a,
      _creationTime: _ac,
      ...aircraft
    } = (await ctx.db.query("aircraft").first())!;
    await ctx.db.insert("programs", {
      ...program,
      uuid: PROGRAM_B,
      name: "Program B",
    });
    await ctx.db.insert("aircraft", {
      ...aircraft,
      uuid: B_AIRCRAFT,
      registration: "N0B",
      programUuid: PROGRAM_B,
    });
    const group = await ctx.db.insert("groups", {
      programUuid: PROGRAM_B,
      name: "B technicians",
      aircraftIds: [B_AIRCRAFT],
      permissions: ["read", "maintenance"],
    });
    const user = await ctx.db.insert("users", {
      name: "B technician",
      active: true,
      isAdmin: false,
      groupIds: [group],
    });
    const session = await ctx.db.insert("authSessions", {
      userId: user,
      expirationTime: Date.now() + DAY_MS,
    });
    return `${user}|${session}`;
  });
  return t.withIdentity({ subject });
}

// A closed order is corrected through the normal save, with a reason. The
// server decides "closed" from the stored order, writes one revision and a
// workOrder.revise row, and changes no other record (ADR-0028).
describe("saving a closed work order with a reason", () => {
  const CHANGES_ONLY = "A reason is required to change a closed work order.";

  // An order completed with "Cabin check" in its logbook entry (version 2).
  async function completedOrder() {
    const f = await fixture();
    const { newWorkTask } = await import("../src/domain/workOrders");
    const command = workOrderCommand();
    const check = {
      ...newWorkTask({ kind: "manual", uuid: "manual" }, "Cabin check"),
      includeInLogbook: true,
    };
    command.tasks = [check];
    const send = (payload: unknown, who = f.tech) =>
      who.mutation(api.workOrders.save, {
        programUuid: PROGRAM,
        payload: JSON.stringify(payload),
      });
    await send(command);
    const closing = {
      ...command,
      version: 1,
      tasks: [{ ...check, status: "completed" }],
      fields: {
        ...command.fields,
        status: "completed",
        completionDate: today(),
        releaseOutcome: "Returned to service",
      },
    };
    await send(closing);
    const correction = (over: Record<string, unknown> = {}) => ({
      ...closing,
      version: 2,
      reason: "Typo correction",
      ...over,
    });
    // Every table but the three a correction writes: the order, its change-log
    // row and the command's request record.
    const written = ["workOrders", "audit", "commandRequests"];
    const tables = () =>
      f.t.run(async (ctx) =>
        Object.fromEntries(
          await Promise.all(
            Object.keys(schema.tables)
              .filter((name) => !written.includes(name))
              .map(async (name) => [
                name,
                await ctx.db.query(name as never).collect(),
              ]),
          ),
        ),
      );
    const order = async () =>
      (await f.tech.query(api.operations.snapshot, {}))!.workOrders![0];
    const audit = () => f.t.run((ctx) => ctx.db.query("audit").collect());
    return {
      ...f,
      command,
      check,
      closing,
      correction,
      send,
      tables,
      order,
      audit,
    };
  }

  it("stores the correction as a revision, audited as workOrder.revise with the reason and both records (W1, W19)", async () => {
    const { send, correction, order, audit } = await completedOrder();
    const before = await order();
    const rows = (await audit()).length;
    await send(
      correction({
        fields: { ...before, supervisor: "Corrected supervisor" },
        workPerformed: "Corrected wording",
      }),
    );
    const after = await order();
    expect(after).toMatchObject({
      supervisor: "Corrected supervisor",
      revisedWorkPerformed: "Corrected wording",
      version: 3,
    });
    expect(after.revisions).toHaveLength(1);
    expect(after.revisions![0]).toMatchObject({
      number: 1,
      reason: "Typo correction",
    });
    const added = (await audit()).slice(rows);
    expect(added).toHaveLength(1);
    const [row] = added;
    expect(row).toMatchObject({
      action: "workOrder.revise",
      reason: "Typo correction",
      entityUuid: before.uuid,
      programUuid: PROGRAM,
    });
    expect(JSON.parse(row.before!)).toMatchObject({
      supervisor: before.supervisor,
      version: 2,
    });
    expect(JSON.parse(row.after!)).toMatchObject({
      supervisor: "Corrected supervisor",
      version: 3,
    });
  });

  it("changes no record but the order, its change-log row and the command record (W14)", async () => {
    const { send, correction, order, tables } = await completedOrder();
    const before = await tables();
    expect(Object.keys(before).length).toBeGreaterThan(20);
    const stored = await order();
    await send(
      correction({
        fields: { ...stored, scope: "Corrected scope" },
        tasks: [{ ...stored.tasks[0], notes: "Corrected note" }],
      }),
    );
    expect(await tables()).toEqual(before);
    expect((await order()).tasks[0].notes).toBe("Corrected note");
  });

  // A row that repeated the order's revisions would hold 47 MiB across the
  // newest 250 rows after 87 corrections of one small order, past the 16 MiB
  // a snapshot may read.
  it("logs each correction with the order and not its revision history, so a run of them stays small (P1)", async () => {
    const { tech, send, correction, order, audit } = await completedOrder();
    let stored = await order();
    for (let n = 1; n <= CORRECTIONS; n++) {
      await send(
        correction({
          version: stored.version,
          fields: { ...stored, supervisor: `Supervisor ${n}` },
          reason: `Reason ${n}`,
        }),
      );
      stored = await order();
    }
    expect(stored.revisions).toHaveLength(CORRECTIONS);
    const rows = (await audit()).filter((r) => r.action === "workOrder.revise");
    expect(rows).toHaveLength(CORRECTIONS);
    const size = (r: (typeof rows)[number]) =>
      r.before!.length + r.after!.length;
    const sizes = rows.map(size);
    // The last row is no larger than the first plus the longer wording it logs.
    expect(Math.max(...sizes)).toBeLessThan(sizes[0] * ROW_GROWTH_FACTOR);
    expect(sizes.reduce((sum, n) => sum + n, 0)).toBeLessThan(
      NEWEST_ROWS_BUDGET_BYTES,
    );
    rows.forEach((row, index) => {
      const [before, after] = [JSON.parse(row.before!), JSON.parse(row.after!)];
      expect(before.revisions).toBeUndefined();
      expect(after.revisions).toBeUndefined();
      expect(after.version).toBe(before.version + 1);
      expect(row.reason).toBe(`Reason ${index + 1}`);
      expect(after.supervisor).toBe(`Supervisor ${index + 1}`);
    });
    // Every revision is still on the order, with its reason and whole record.
    expect(stored.revisions!.map((r) => r.reason)).toEqual(
      rows.map((r) => r.reason),
    );
    // History reads the rows, whatever they hold, through the snapshot.
    const snapshot = await tech.query(api.operations.snapshot, {});
    const logged = snapshot!.audit.filter(
      (a) => a.action === "workOrder.revise",
    );
    expect(logged.length).toBeGreaterThan(0);
    expect(auditActionLabel("workOrder.revise")).toBeTruthy();
  });

  it("refuses without a reason and writes nothing (W2)", async () => {
    const { send, correction, order, audit } = await completedOrder();
    const stored = await order();
    const rows = await audit();
    expect(
      await refusal(
        send(correction({ fields: { ...stored, scope: "X" }, reason: " " })),
      ),
    ).toMatchObject({ name: "ConvexError", data: CHANGES_ONLY });
    expect(await order()).toEqual(stored);
    expect(await audit()).toEqual(rows);
  });

  it("decides closed from the stored order: a payload that says open changes nothing (W6)", async () => {
    const { send, correction, order, audit } = await completedOrder();
    const stored = await order();
    const rows = await audit();
    const openLooking = correction({
      fields: { ...stored, status: "open", completionDate: "" },
    });
    expect(await refusal(send(openLooking))).toMatchObject({
      name: "ConvexError",
      data: "A closed work order's status cannot change.",
    });
    expect(await order()).toEqual(stored);
    expect(await audit()).toEqual(rows);
  });

  it("logs closing an open order as workOrder.save, never as a revision", async () => {
    const { audit } = await completedOrder();
    const actions = (await audit()).map((row) => row.action);
    expect(actions).toContain("workOrder.save");
    expect(actions).not.toContain("workOrder.revise");
  });

  it("refuses a locked change with the text that names what may change (W5)", async () => {
    const { send, correction, order } = await completedOrder();
    const stored = await order();
    const retitled = { ...stored.tasks[0], description: "Something else" };
    expect(
      await refusal(send(correction({ tasks: [retitled] }))),
    ).toMatchObject({
      name: "ConvexError",
      data: "Only the header, item notes, parts delay, manual reference and work performed wording can change on a closed work order.",
    });
  });

  it("refuses a reader and a maintenance member of another Flight Program with the text it gave before (W3)", async () => {
    const { t, reader, correction, order } = await completedOrder();
    const stored = await order();
    const change = correction({ fields: { ...stored, scope: "X" } });
    const denied = {
      name: "ConvexError",
      data: "Work order maintenance access denied.",
    };
    expect(
      await refusal(
        reader.mutation(api.workOrders.save, {
          programUuid: PROGRAM,
          payload: JSON.stringify(change),
        }),
      ),
    ).toMatchObject(denied);
    const memberB = await memberOfProgramB(t);
    const inB = {
      ...change,
      fields: { ...change.fields, aircraftUuid: B_AIRCRAFT },
    };
    expect(
      await refusal(
        memberB.mutation(api.workOrders.save, {
          programUuid: PROGRAM_B,
          payload: JSON.stringify(inB),
        }),
      ),
    ).toMatchObject(denied);
    expect(await order()).toEqual(stored);
  });

  it("refuses the same technician in another program's name", async () => {
    const { tech, correction, order } = await completedOrder();
    const stored = await order();
    expect(
      await refusal(
        tech.mutation(api.workOrders.save, {
          programUuid: "another-program",
          payload: JSON.stringify(
            correction({ fields: { ...stored, scope: "X" } }),
          ),
        }),
      ),
    ).toMatchObject({
      name: "ConvexError",
      data: "Flight Program changed. Reopen the form in the correct program.",
    });
  });

  it("refuses a revise command that would outgrow the order with a stated refusal, never the database's (M4)", async () => {
    const { t, send, order } = await completedOrder();
    const stored = await order();
    const [row] = await t.run((ctx) => ctx.db.query("workOrders").collect());
    const heavy = Array.from({ length: 24 }, (_, n) => ({
      ...stored.tasks[0],
      uuid: crypto.randomUUID(),
      source: { kind: "manual" as const, uuid: `m${n}` },
      notes: "n".repeat(10_000),
    }));
    await t.run((ctx) =>
      ctx.db.replace(
        row._id,
        encode("workOrders", {
          ...decode("workOrders", [row])[0],
          tasks: heavy,
        }),
      ),
    );
    const heavyOrder = await order();
    const revise = {
      action: "revise",
      uuid: stored.uuid,
      version: heavyOrder.version,
      reason: "Typo",
      fields: {
        supervisor: "Changed",
        scope: heavyOrder.scope,
        releaseOutcome: heavyOrder.releaseOutcome,
        workPerformed: heavyOrder.closeout!.workPerformed,
      },
    };
    const error = await refusal(send(revise));
    expect(error).toMatchObject({ name: "ConvexError" });
    expect((error as { data: string }).data).toMatch(
      /^This work order is too large to correct: it takes [\d,]+ bytes/,
    );
    expect(await order()).toEqual(heavyOrder);
  });

  it("asks a revise command with a blank reason for one in words, not a parse error (N7)", async () => {
    const { send, order, audit } = await completedOrder();
    const stored = await order();
    const rows = await audit();
    const revise = {
      action: "revise",
      uuid: stored.uuid,
      version: stored.version,
      reason: "   ",
      fields: {
        supervisor: "Changed",
        scope: stored.scope,
        releaseOutcome: stored.releaseOutcome,
        workPerformed: stored.closeout!.workPerformed,
      },
    };
    expect(await refusal(send(revise))).toMatchObject({
      name: "ConvexError",
      data: "A reason is required to change a closed work order.",
    });
    expect(await order()).toEqual(stored);
    expect(await audit()).toEqual(rows);
  });

  it("refuses the 101st revision with its message and keeps all 100 (W11)", async () => {
    const { t, send, correction, order } = await completedOrder();
    const stored = await order();
    const revisions = Array.from({ length: 100 }, (_, i) => ({
      number: i + 1,
      recordedAt: i,
      authorId: "a",
      authorName: "A",
      reason: "Earlier",
      previousRecord: "{}",
    }));
    const [row] = await t.run((ctx) => ctx.db.query("workOrders").collect());
    await t.run((ctx) =>
      ctx.db.replace(
        row._id,
        encode("workOrders", { ...decode("workOrders", [row])[0], revisions }),
      ),
    );
    expect(
      await refusal(
        send(correction({ fields: { ...stored, scope: "One too many" } })),
      ),
    ).toMatchObject({
      name: "ConvexError",
      data: "This work order has reached 100 revisions. No further corrections can be saved.",
    });
    expect((await order()).revisions).toEqual(revisions);
  });

  it("keeps files on a corrected order refused (W17)", async () => {
    const { tech, send, correction, order } = await completedOrder();
    const stored = await order();
    await send(correction({ fields: { ...stored, scope: "Corrected" } }));
    expect(
      await refusal(
        tech.action(api.workOrders.upload, {
          programUuid: PROGRAM,
          workOrderUuid: stored.uuid,
          name: "late.pdf",
          type: "application/pdf",
          bytes: PDF,
        }),
      ),
    ).toMatchObject({
      name: "ConvexError",
      data: "This work order is closed.",
    });
  });
});
