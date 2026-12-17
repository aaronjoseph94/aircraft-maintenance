/**
 * Responsibility: Pins saving a closed work order through the normal save:
 *   what is stored, each refusal's message, the revision it appends, and that
 *   no other record changes.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/domain/workOrders.ts, ./workOrderCorrection, ./logbook,
 *   ./rejection, src/data/demo.ts (seed), tests/fixtures/workOrders.ts.
 */
import { describe, expect, it } from "vitest";
import { demoSnapshot } from "../data/demo";
import { workOrderCommand } from "../../tests/fixtures/workOrders";
import { logbookText } from "./logbook";
import { Rejection } from "./rejection";
import type { Snapshot } from "./model";
import {
  newWorkTask,
  saveWorkOrder,
  auditedOrder,
  workOrderAuditFacts,
  workOrderFieldsSchema,
  workOrderSchema,
  WORK_ORDER_PAYLOAD_MAX_BYTES,
  type WorkOrder,
  type WorkOrderCommand,
} from "./workOrders";

const NOW = Date.parse("2026-10-02T12:00:00Z");
const RELEASE = "Original release";
type Save = Extract<WorkOrderCommand, { action: "save" }>;

// An order for the first demo inspection, chosen for the logbook entry, opened
// and closed (completed or cancelled), so closing records inspection
// compliance in the snapshot.
function closedCase(status: "completed" | "cancelled" = "completed") {
  const s = demoSnapshot();
  const command = workOrderCommand();
  command.tasks = [
    {
      ...newWorkTask(
        { kind: "inspection", uuid: s.inspections[0].uuid },
        s.inspections[0].description,
      ),
      includeInLogbook: true,
    },
  ];
  const open = saveWorkOrder(s, command, NOW);
  const done = status === "completed";
  const order = saveWorkOrder(
    s,
    {
      ...command,
      version: open.version,
      tasks: open.tasks.map((t) => ({
        ...t,
        status: done ? ("completed" as const) : ("cancelled" as const),
      })),
      fields: {
        ...workOrderFieldsSchema.parse(open),
        status,
        completionDate: "2026-10-02",
        releaseOutcome: done ? RELEASE : "",
      },
    },
    NOW,
  );
  return { s, order };
}

// The save a form sends for an order it changed nothing in, with a reason.
function correction(order: WorkOrder, over: Partial<Save> = {}): Save {
  return {
    action: "save",
    uuid: order.uuid,
    version: order.version,
    fields: workOrderFieldsSchema.parse(order),
    componentUuids: order.componentReadings.map((r) => r.componentUuid),
    tasks: order.tasks,
    reason: "Corrected transcription",
    ...over,
  };
}

function withFields(order: WorkOrder, fields: Partial<WorkOrder>): Save {
  return correction(order, {
    fields: { ...workOrderFieldsSchema.parse(order), ...fields },
  });
}

function refusal(s: Snapshot, command: WorkOrderCommand, at = NOW + 1000) {
  const before = structuredClone(s);
  try {
    saveWorkOrder(s, command, at);
  } catch (error) {
    expect(error).toBeInstanceOf(Rejection);
    expect(s).toEqual(before);
    return (error as Error).message;
  }
  throw new Error("Expected a refusal.");
}

describe("saving a closed work order", () => {
  it("stores every correctable field, with a reason, as a revision (W1, W4, W10)", () => {
    const { s, order } = closedCase();
    const task = { ...order.tasks[0], notes: "N", partsDelay: "P" };
    const command = correction(order, {
      fields: {
        ...workOrderFieldsSchema.parse(order),
        dateOpened: "2026-02-01",
        supervisor: "New supervisor",
        scope: "New scope",
        priority: "urgent",
        completionDate: "2026-10-01",
        releaseOutcome: "New release",
      },
      tasks: [{ ...task, maintenanceReference: "AMM 5-10" }],
      workPerformed: "Corrected wording",
    });
    const saved = saveWorkOrder(s, command, NOW + 1000);
    expect(saved).toMatchObject({
      status: "completed",
      dateOpened: "2026-02-01",
      supervisor: "New supervisor",
      scope: "New scope",
      priority: "urgent",
      completionDate: "2026-10-01",
      releaseOutcome: "New release",
      revisedWorkPerformed: "Corrected wording",
      version: order.version + 1,
    });
    expect(saved.tasks[0]).toMatchObject({
      notes: "N",
      partsDelay: "P",
      maintenanceReference: "AMM 5-10",
      status: "completed",
    });
    expect(saved.closeout).toEqual(order.closeout);
    expect(saved.revisions).toEqual([
      {
        number: 1,
        recordedAt: NOW + 1000,
        authorId: s.user.id,
        authorName: s.user.name,
        reason: "Corrected transcription",
        previousRecord: JSON.stringify(order),
      },
    ]);
    expect(s.workOrders!.find((w) => w.uuid === order.uuid)).toEqual(saved);
  });

  it("treats a cancelled order the same, without completion requirements (W15)", () => {
    const { s, order } = closedCase("cancelled");
    const saved = saveWorkOrder(
      s,
      withFields(order, { releaseOutcome: "", completionDate: "" }),
      NOW + 1000,
    );
    expect(saved).toMatchObject({ status: "cancelled", completionDate: "" });
    expect(saved.revisions).toHaveLength(1);
  });

  it("requires a reason: missing, empty or spaces (W2)", () => {
    const { s, order } = closedCase();
    const changed = { supervisor: "Someone else" };
    for (const reason of [undefined, "", "   "])
      expect(refusal(s, { ...withFields(order, changed), reason })).toBe(
        "A reason is required to change a closed work order.",
      );
  });

  it("refuses a status change with its own text, first (W6)", () => {
    const { s, order } = closedCase();
    const reopen = withFields(order, { status: "open", scope: "Also changed" });
    expect(refusal(s, reopen)).toBe(
      "A closed work order's status cannot change.",
    );
  });

  it("refuses anything else outside the allowed fields, storing nothing (W5)", () => {
    const { s, order } = closedCase();
    const [task] = order.tasks;
    const changes: Save[] = [
      correction(order, { tasks: [{ ...task, status: "requested" }] }),
      correction(order, { tasks: [{ ...task, description: "Different" }] }),
      correction(order, { tasks: [{ ...task, includeInLogbook: false }] }),
      correction(order, { tasks: [] }),
      correction(order, { componentUuids: ["engine"] }),
      correction(order, {
        completionReadings: {
          totalSeconds: 1,
          hobbs: 1,
          tach: 1,
          landings: 1,
          cycles: 1,
        },
      }),
    ];
    for (const command of changes)
      expect(refusal(s, command)).toBe(
        "Only the header, item notes, parts delay, manual reference and work performed wording can change on a closed work order.",
      );
  });

  it("refuses a changed number and a changed aircraft first (W18)", () => {
    const { s, order } = closedCase();
    expect(refusal(s, withFields(order, { number: "WO-9999" }))).toBe(
      "A work order number cannot change after the order is saved.",
    );
    const other = s.aircraft[1].uuid;
    expect(refusal(s, withFields(order, { aircraftUuid: other }))).toBe(
      "A work order cannot change aircraft.",
    );
  });

  it("refuses a save that changes nothing (W9)", () => {
    const { s, order } = closedCase();
    expect(refusal(s, correction(order))).toBe(
      "Change at least one field before saving a revision.",
    );
    expect(
      refusal(
        s,
        correction(order, { workPerformed: order.closeout!.workPerformed }),
      ),
    ).toBe("Change at least one field before saving a revision.");
  });

  it("keeps a completed order's release, completion date and wording (W7)", () => {
    const { s, order } = closedCase();
    expect(refusal(s, withFields(order, { releaseOutcome: "" }))).toBe(
      "A completed work order requires a release statement.",
    );
    expect(refusal(s, withFields(order, { completionDate: "" }))).toBe(
      "Complete or cancel every task and enter a completion date and release outcome before closing.",
    );
    expect(refusal(s, correction(order, { workPerformed: "" }))).toBe(
      "A completed work order requires a description of the work performed.",
    );
  });

  it("lets wording stored blank before closing stay blank (W7)", () => {
    const { s, order } = closedCase();
    const blank = {
      ...order,
      closeout: { ...order.closeout!, workPerformed: "" },
    };
    s.workOrders = [blank];
    const saved = saveWorkOrder(
      s,
      withFields(blank, { supervisor: "Someone else" }),
      NOW + 1000,
    );
    expect(saved.supervisor).toBe("Someone else");
    expect(saved.revisedWorkPerformed).toBeUndefined();
  });

  it("refuses dates in the future and a completion before opening (W8)", () => {
    const { s, order } = closedCase();
    expect(refusal(s, withFields(order, { dateOpened: "2026-10-05" }))).toBe(
      "Date opened cannot be in the future.",
    );
    expect(
      refusal(s, withFields(order, { completionDate: "2025-12-31" })),
    ).toBe("Completion date must be between opening and today.");
  });

  it("refuses a stale version (W13) and a user without maintenance (W3)", () => {
    const { s, order } = closedCase();
    const stale = withFields(order, { supervisor: "A" });
    expect(refusal(s, { ...stale, version: order.version - 1 })).toMatch(
      /changed/,
    );
    s.user.isAdmin = false;
    s.user.groupIds = [];
    s.groups = [];
    expect(refusal(s, stale)).toBe("Work order maintenance access denied.");
  });

  it("still refuses to add work to a closed order", () => {
    const { s, order } = closedCase();
    const add: WorkOrderCommand = {
      action: "add",
      uuid: order.uuid,
      version: order.version,
      source: { kind: "manual", uuid: "x" },
    };
    expect(refusal(s, add)).toBe("This work order is closed.");
  });

  it("numbers revisions 1..n and keeps each previous record whole (W10)", () => {
    const { s, order } = closedCase();
    let current = order;
    const records: WorkOrder[] = [];
    for (let n = 1; n <= 10; n++) {
      records.push(current);
      current = saveWorkOrder(
        s,
        withFields(current, { supervisor: `Supervisor ${n}` }),
        NOW + n,
      );
    }
    expect(current.revisions!.map((r) => r.number)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10,
    ]);
    current.revisions!.forEach((revision, index) => {
      const { revisions: _history, ...before } = records[index];
      const stored = JSON.parse(revision.previousRecord);
      expect(stored.revisions).toBeUndefined();
      expect(workOrderSchema.parse(stored)).toEqual(
        workOrderSchema.parse(before),
      );
    });
  });

  it("refuses the 101st revision and drops nothing (W11)", () => {
    const { s, order } = closedCase();
    let current = order;
    for (let n = 1; n <= 100; n++)
      current = saveWorkOrder(
        s,
        withFields(current, { supervisor: `Supervisor ${n}` }),
        NOW + n,
      );
    expect(current.revisions).toHaveLength(100);
    const next = withFields(current, { supervisor: "One too many" });
    expect(refusal(s, next)).toBe(
      "This work order has reached 100 revisions. No further corrections can be saved.",
    );
    expect(s.workOrders!.find((w) => w.uuid === order.uuid)).toEqual(current);
  });

  it("refuses a correction that would outgrow the order document (W12)", () => {
    const { s, order } = closedCase();
    const filler = "x".repeat(WORK_ORDER_PAYLOAD_MAX_BYTES - 1000);
    const full: WorkOrder = {
      ...order,
      revisions: [
        {
          number: 1,
          recordedAt: NOW,
          authorId: s.user.id,
          authorName: s.user.name,
          reason: "Earlier",
          previousRecord: filler,
        },
      ],
    };
    s.workOrders = [full];
    expect(refusal(s, withFields(full, { supervisor: "Later" }))).toBe(
      "This work order's correction history is full. No further corrections can be saved.",
    );
  });

  it("counts bytes, not characters, against the bound (W12)", () => {
    const { s, order } = closedCase();
    const text = "é".repeat(WORK_ORDER_PAYLOAD_MAX_BYTES / 2 - 1000);
    const full: WorkOrder = {
      ...order,
      revisions: [
        {
          number: 1,
          recordedAt: NOW,
          authorId: s.user.id,
          authorName: s.user.name,
          reason: "Earlier",
          previousRecord: text,
        },
      ],
    };
    s.workOrders = [full];
    expect(refusal(s, withFields(full, { supervisor: "Later" }))).toMatch(
      /correction history is full/,
    );
  });

  // An order closed before the logbook selection and manual reference existed
  // carries neither on its items; the form still sends it back unchanged.
  it("reads an order with no optional item fields as unchanged, and corrects its notes", () => {
    const { s, order } = closedCase("cancelled");
    const bare = {
      ...order,
      tasks: order.tasks.map(
        ({ includeInLogbook: _a, logbookPhrase: _b, ...task }) => task,
      ),
    };
    s.workOrders = [bare];
    expect(refusal(s, correction(bare))).toBe(
      "Change at least one field before saving a revision.",
    );
    const noted = correction(bare, {
      tasks: bare.tasks.map((t) => ({ ...t, notes: "Late note" })),
    });
    expect(saveWorkOrder(s, noted, NOW + 1000).tasks[0].notes).toBe(
      "Late note",
    );
  });

  it("shows the corrected wording in the logbook entry, once", () => {
    const { s, order } = closedCase();
    const saved = saveWorkOrder(
      s,
      correction(order, { workPerformed: "Corrected account" }),
      NOW + 1000,
    );
    const text = logbookText(s, saved, "maintenance", {
      name: "Tech",
      licenseNumber: "123",
      certificateType: "A&P",
    });
    expect(text).toContain("Revision 1");
    expect(text).toContain("Corrected account");
    expect(text).not.toContain(order.closeout!.workPerformed);
  });
});

// An order of many items with long notes, the last one `last` characters
// long, optionally already holding one small revision.
function heavyCase(last: number, revised: boolean, items = 23) {
  const { s, order } = closedCase();
  const [task] = order.tasks;
  const item = (n: number, length: number) => ({
    ...task,
    uuid: crypto.randomUUID(),
    source: { kind: "manual" as const, uuid: `m${n}` },
    notes: "n".repeat(length),
  });
  const tasks = [
    ...Array.from({ length: items }, (_, n) => item(n, 9400)),
    item(items, last),
  ];
  const revisions = revised
    ? [
        {
          number: 1,
          recordedAt: NOW,
          authorId: s.user.id,
          authorName: s.user.name,
          reason: "Earlier",
          previousRecord: "{}",
        },
      ]
    : undefined;
  const heavy = { ...order, tasks, revisions };
  s.workOrders = [heavy];
  return { s, heavy };
}

// The refusal text of a correction of the heavy order, or "" when stored.
function heavyOutcome(last: number, revised: boolean) {
  const { s, heavy } = heavyCase(last, revised);
  try {
    saveWorkOrder(s, withFields(heavy, { supervisor: "Later" }), NOW + 1000);
    return "";
  } catch (error) {
    return (error as Error).message;
  }
}

// The longest last note that still lets one correction be stored.
function largestStorable(revised: boolean) {
  let [ok, bad] = [0, 10_000];
  while (bad - ok > 1) {
    const mid = Math.floor((ok + bad) / 2);
    if (heavyOutcome(mid, revised) === "") ok = mid;
    else bad = mid;
  }
  return ok;
}

describe("the size bound tells the truth about what is full (W12)", () => {
  it("accepts a first correction up to the bound and says the order is too large past it, with its size", () => {
    const edge = largestStorable(false);
    expect(edge).toBeGreaterThan(0);
    expect(edge).toBeLessThan(10_000);
    expect(heavyOutcome(edge, false)).toBe("");
    const { heavy } = heavyCase(edge + 1, false);
    const bytes = new TextEncoder().encode(JSON.stringify(heavy)).length;
    // Past the edge the order is about half the bound, so the first words are
    // about whichever of the two is large; both texts are pinned below.
    expect(heavyOutcome(edge + 1, false)).toMatch(
      /^This (work order is too large to correct: it takes [\d,]+ bytes|correction is too large: with the record before it kept, the order would take [\d,]+ bytes)/,
    );
    expect(bytes).toBeGreaterThan(WORK_ORDER_PAYLOAD_MAX_BYTES / 2 - 1000);
  });

  it("tells an order too large for any correction its size, with separators", () => {
    const { s, heavy } = heavyCase(10_000, false);
    const bytes = new TextEncoder().encode(JSON.stringify(heavy)).length;
    expect(refusal(s, withFields(heavy, { supervisor: "Later" }))).toBe(
      `This work order is too large to correct: it takes ${bytes.toLocaleString("en-US")} bytes, and a correction keeps a copy of the record before it. An order and its history may take at most 450,000 bytes. Contact support.`,
    );
  });

  // The order alone would take a correction; the new wording is what is large.
  it("says the correction is too large, not the order, when shorter wording would fit", () => {
    const { s, heavy } = heavyCase(0, false, 18);
    const long = correction(heavy, { workPerformed: "w".repeat(100_000) });
    expect(refusal(s, long)).toMatch(
      /^This correction is too large: with the record before it kept, the order would take [\d,]+ bytes, and an order and its history may take at most 450,000 bytes\. Shorten the wording or notes and save again\.$/,
    );
    expect(
      saveWorkOrder(s, withFields(heavy, { supervisor: "Shorter" }), NOW + 1000)
        .supervisor,
    ).toBe("Shorter");
  });

  it("keeps saying the history is full once the order holds a revision", () => {
    const edge = largestStorable(true);
    expect(heavyOutcome(edge, true)).toBe("");
    expect(heavyOutcome(edge + 1, true)).toBe(
      "This work order's correction history is full. No further corrections can be saved.",
    );
  });
});

describe("the revise command meets the same limits", () => {
  function revise(
    order: WorkOrder,
  ): Extract<WorkOrderCommand, { action: "revise" }> {
    return {
      action: "revise",
      uuid: order.uuid,
      version: order.version,
      reason: "Fix",
      fields: {
        supervisor: "Changed",
        scope: order.scope,
        releaseOutcome: order.releaseOutcome,
        workPerformed: order.closeout!.workPerformed,
      },
    };
  }

  it("asks for a reason in the fork's words when it is blank or spaces, not with a parse error", () => {
    const { s, order } = closedCase();
    for (const reason of ["", "   "])
      expect(refusal(s, { ...revise(order), reason })).toBe(
        "A reason is required to change a closed work order.",
      );
  });

  it("names the 101st revision, not a parse error", () => {
    const { s, order } = closedCase();
    let current = order;
    for (let n = 1; n <= 100; n++) {
      const command = revise(current);
      command.fields.supervisor = `Supervisor ${n}`;
      current = saveWorkOrder(s, command, NOW + n);
    }
    expect(refusal(s, revise(current))).toBe(
      "This work order has reached 100 revisions. No further corrections can be saved.",
    );
  });

  it("refuses a revision that would outgrow the order, with the correction's texts", () => {
    const { s, order } = closedCase();
    const full: WorkOrder = {
      ...order,
      revisions: [
        {
          number: 1,
          recordedAt: NOW,
          authorId: s.user.id,
          authorName: s.user.name,
          reason: "Earlier",
          previousRecord: "x".repeat(WORK_ORDER_PAYLOAD_MAX_BYTES - 1000),
        },
      ],
    };
    s.workOrders = [full];
    expect(refusal(s, revise(full))).toMatch(/correction history is full/);
    const heavy = heavyCase(10_000, false);
    expect(refusal(heavy.s, revise(heavy.heavy))).toMatch(
      /too large to correct: it takes [\d,]+ bytes/,
    );
  });
});

describe("the order of refusals", () => {
  it("names a status change before close-out readings sent with it", () => {
    const { s, order } = closedCase();
    const reopen = {
      ...withFields(order, { status: "open" }),
      completionReadings: {
        totalSeconds: 1,
        hobbs: 1,
        tach: 1,
        landings: 1,
        cycles: 1,
      },
    };
    expect(refusal(s, reopen)).toBe(
      "A closed work order's status cannot change.",
    );
  });
});

describe("saving an open work order", () => {
  it("ignores and does not store a reason or wording (rule: open path unchanged)", () => {
    const s = demoSnapshot();
    const command = {
      ...workOrderCommand(),
      reason: "Why",
      workPerformed: "W",
    };
    const saved = saveWorkOrder(s, command, NOW);
    expect(saved.revisions).toBeUndefined();
    expect(saved.revisedWorkPerformed).toBeUndefined();
    expect(JSON.stringify(saved)).not.toContain('"reason"');
    expect(JSON.stringify(s.workOrders)).not.toContain("Why");
  });
});

describe("auditedOrder", () => {
  it("drops the revisions and nothing else, and keeps a missing order missing", () => {
    const { s, order } = closedCase();
    const saved = saveWorkOrder(
      s,
      correction(order, { workPerformed: "Corrected" }),
      NOW + 1000,
    );
    expect(saved.revisions).toHaveLength(1);
    const { revisions: _history, ...rest } = saved;
    expect(auditedOrder(saved)).toEqual(rest);
    expect(auditedOrder(saved)).not.toHaveProperty("revisions");
    expect(auditedOrder(undefined)).toBeUndefined();
  });
});

describe("workOrderAuditFacts", () => {
  it("logs a save of a closed order as a revision with its reason", () => {
    const { order } = closedCase();
    const command = withFields(order, { supervisor: "A" });
    expect(workOrderAuditFacts(command, order)).toEqual({
      action: "workOrder.revise",
      reason: "Corrected transcription",
    });
  });

  it("decides from the stored order, not from the command", () => {
    const { order } = closedCase();
    const looksOpen = withFields(order, { status: "open" });
    expect(workOrderAuditFacts(looksOpen, order).action).toBe(
      "workOrder.revise",
    );
    const open = { ...order, status: "open" as const };
    expect(workOrderAuditFacts(looksOpen, open)).toEqual({
      action: "workOrder.save",
      reason: undefined,
    });
    expect(workOrderAuditFacts(looksOpen, undefined).action).toBe(
      "workOrder.save",
    );
  });

  it("logs the reason trimmed, as the stored revision has it", () => {
    const { order } = closedCase();
    const command = {
      ...withFields(order, { supervisor: "A" }),
      reason: "  Why  ",
    };
    expect(workOrderAuditFacts(command, order).reason).toBe("Why");
  });

  it("keeps the other actions' names and reasons", () => {
    const { order } = closedCase();
    const revise: WorkOrderCommand = {
      action: "revise",
      uuid: order.uuid,
      version: order.version,
      reason: "R",
      fields: {
        supervisor: "",
        scope: "",
        releaseOutcome: "",
        workPerformed: "",
      },
    };
    expect(workOrderAuditFacts(revise, order)).toEqual({
      action: "workOrder.revise",
      reason: "R",
    });
  });
});

// A small deterministic generator, so a failure names its seed.
function random(seed: number) {
  let state = seed;
  return () =>
    (state = (state * 1664525 + 1013904223) % 4294967296) / 4294967296;
}

describe("a correction replays nothing (W14)", () => {
  it.each(Array.from({ length: 50 }, (_, run) => run + 1))(
    "leaves every other record equal (seed %i)",
    (seed) => {
      const next = random(seed);
      const { s, order } = closedCase();
      const before = structuredClone(s);
      const word = () => `w${Math.floor(next() * 1e6)}`;
      const edit: Partial<Save> = {
        fields: {
          ...workOrderFieldsSchema.parse(order),
          supervisor: word(),
          scope: word(),
          priority: (["routine", "high", "urgent"] as const)[
            Math.floor(next() * 3)
          ],
          releaseOutcome: word(),
        },
        tasks: order.tasks.map((t) => ({
          ...t,
          notes: word(),
          partsDelay: word(),
        })),
        workPerformed: word(),
      };
      const saved = saveWorkOrder(s, correction(order, edit), NOW + seed);
      const { workOrders: _orders, audit: _audit, ...rest } = s;
      const { workOrders: _was, audit: _auditBefore, ...restBefore } = before;
      expect(rest).toEqual(restBefore);
      expect(s.audit).toEqual(before.audit);
      expect(s.workOrders!.filter((w) => w.uuid !== order.uuid)).toEqual(
        before.workOrders!.filter((w) => w.uuid !== order.uuid),
      );
      expect(saved.closeout).toEqual(order.closeout);
      expect(saved.componentReadings).toEqual(order.componentReadings);
      expect(saved.tasks.map((t) => t.status)).toEqual(
        order.tasks.map((t) => t.status),
      );
    },
  );
});
