/**
 * Responsibility: Pins AD corrections: when a save needs a reason, who may
 *   append a compliance correction, what a correction is still refused for,
 *   the case table of which entry then sets the next due, new compliance
 *   judged against that entry, and stale one-time limits left by #42.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/domain/airworthiness.ts, ./adCompliance, ./components,
 *   ./model, ./readings, ./rejection, ./workOrders (type), src/data/demo.ts
 *   (seed).
 */
import { describe, it, expect } from "vitest";
import { demoSnapshot, demoWorkspace } from "../data/demo";
import { lastCompliance } from "./adCompliance";
import {
  adSaveIsCorrection,
  adStatus,
  adTaskStatus,
  applyADCommand,
  blankAD,
  blankADTask,
  clearInitialLimits,
  effectiveCompliance,
  initialLimitClearReason,
  staleInitialLimitNotice,
  staleInitialLimits,
  type AD,
  type ADCommand,
  type ADCompliance,
  type ADTask,
} from "./airworthiness";
import { MAX_ENTERED_COUNT } from "./readings";
import { componentSchema } from "./components";
import { Rejection } from "./rejection";
import { localDate, type Snapshot } from "./model";
import type { WorkOrder } from "./workOrders";

const DAY_MS = 86_400_000;
const today = localDate();
const daysAgo = (n: number) =>
  new Date(Date.parse(today + "T00:00:00Z") - n * DAY_MS)
    .toISOString()
    .slice(0, 10);
// A reviewed, applicable AD: repeat every 100 h, next due 2400 h. The demo
// aircraft reads 2341.2 h and 1894 cycles.
function setup() {
  const s = demoSnapshot();
  const r = blankAD(s.aircraft[0].uuid);
  r.source.number = "2026-01-01";
  r.source.subject = "Inspection";
  r.source.recurring = "Yes";
  r.applicability = "Applicable";
  r.reviewRequired = false;
  r.tasks = [
    {
      ...blankADTask(),
      description: "Inspect",
      intervalHours: 100,
      dueHours: 2400,
      recurrence: "Recurring",
    },
  ];
  applyADCommand(s, { kind: "save", record: r });
  return { s, r: s.airworthiness![0] };
}
const entry = (
  taskUuid: string,
  patch: Partial<ADCompliance> = {},
): ADCompliance => ({
  uuid: crypto.randomUUID(),
  taskUuid,
  date: daysAgo(10),
  hours: 2340,
  cycles: 1890,
  method: "Inspected per paragraph (g)",
  serviceBulletin: "",
  terminatedBy: "",
  workOrderUuid: "",
  mechanic: "Test mechanic",
  certificate: "12345",
  evidence: "Logbook page 42",
  recordedAt: 0,
  recordedBy: "",
  ...patch,
});
const current = (s: Snapshot) => s.airworthiness![0];
function comply(s: Snapshot, patch: Partial<ADCompliance> = {}) {
  const r = current(s);
  const e = entry(r.tasks[0].uuid, patch);
  applyADCommand(s, {
    kind: "comply",
    uuid: r.uuid,
    version: r.version,
    entry: e,
  });
  return e;
}
function correct(
  s: Snapshot,
  corrects: string,
  patch: Partial<ADCompliance>,
  reason = "Hours transcribed from the wrong logbook page",
) {
  const r = current(s);
  // Start from the entry's current values (any entry for an unknown id).
  const shown = effectiveCompliance(r);
  const original =
    shown.find(
      (h) => (h.corrects ?? h.uuid) === corrects || h.uuid === corrects,
    ) ?? shown[0];
  const { corrects: _c, correctionReason: _r, ...values } = original;
  return applyADCommand(s, {
    kind: "correct",
    uuid: r.uuid,
    version: r.version,
    corrects,
    reason,
    entry: { ...values, uuid: crypto.randomUUID(), ...patch },
  });
}
function asMaintenance(s: Snapshot) {
  s.groups = [
    ...s.groups,
    {
      id: "mx",
      name: "Maintenance",
      programUuid: "demo-program",
      aircraftIds: [],
      permissions: ["read", "maintenance"],
    },
  ];
  s.user = { ...s.user, isAdmin: false, groupIds: ["mx"] };
}
function asProgramAdmin(s: Snapshot) {
  s.groups = [
    ...s.groups,
    {
      id: "pa",
      name: "Administrators",
      programUuid: "demo-program",
      programAdmin: true,
      aircraftIds: [],
      permissions: ["read"],
    },
  ];
  s.user = { ...s.user, isAdmin: false, groupIds: ["pa"] };
}
// Maintenance on one aircraft only, or none: a group that reads but does not
// maintain.
function asMemberOf(s: Snapshot, aircraftIds: string[], maintains: boolean) {
  s.groups = [
    ...s.groups,
    {
      id: "member",
      name: "Member",
      programUuid: "demo-program",
      aircraftIds,
      permissions: maintains ? ["read", "maintenance"] : ["read"],
    },
  ];
  s.user = { ...s.user, isAdmin: false, groupIds: ["member"] };
}
function withWorkOrder(s: Snapshot, aircraftUuid: string, status: string) {
  const order = { uuid: "wo-x", aircraftUuid, status, tasks: [] };
  s.workOrders = [order as unknown as WorkOrder];
  return order.uuid;
}
/** One imported AD, awaiting its first review. */
function importForReview() {
  const s = demoSnapshot();
  applyADCommand(s, {
    kind: "import",
    aircraftUuid: s.aircraft[0].uuid,
    entries: [
      {
        componentUuid: "",
        source: { ...blankAD("").source, number: "2026-05-05", subject: "X" },
      },
    ],
  });
  return { s, imported: current(s) };
}

describe("AD correction reasons", () => {
  it("needs a reason to change an AD once its applicability is decided, but not for its first review", () => {
    const { s, imported } = importForReview();
    expect(adSaveIsCorrection(undefined)).toBe(false);
    expect(adSaveIsCorrection(imported)).toBe(false);
    // The first review decides applicability; it is not a correction.
    applyADCommand(s, {
      kind: "save",
      record: {
        ...imported,
        applicability: "Not applicable",
        reason: "Serial outside paragraph (c).",
        reviewRequired: false,
      },
    });
    const decided = current(s);
    expect(adSaveIsCorrection(decided)).toBe(true);
    const change = { ...decided, reason: "Serial outside paragraph (d)." };
    expect(() => applyADCommand(s, { kind: "save", record: change })).toThrow(
      "reason for changing",
    );
    expect(() =>
      applyADCommand(s, { kind: "save", record: change, reason: "   " }),
    ).toThrow("reason for changing");
    expect(current(s).version).toBe(decided.version);
    applyADCommand(s, {
      kind: "save",
      record: change,
      reason: "Applicability paragraph reference corrected.",
    });
    expect(current(s).reason).toBe("Serial outside paragraph (d).");
  });
  it("treats an AD with compliance history as decided even when it is back under review", () => {
    const { s, r } = setup();
    comply(s);
    const reopened = { ...current(s), applicability: "Needs review" as const };
    expect(adSaveIsCorrection(reopened)).toBe(true);
    expect(adSaveIsCorrection({ ...r, applicability: "Needs review" })).toBe(
      false,
    );
  });
});

describe("AD compliance corrections", () => {
  it("lets a member with maintenance on the aircraft correct a compliance record, refuses one without, and keeps the original", () => {
    const { s } = setup();
    const original = comply(s, { hours: 2340 });
    expect(current(s).tasks[0].dueHours).toBe(2440);
    asMemberOf(s, [], false);
    expect(() => correct(s, original.uuid, { hours: 2330 })).toThrow(
      "Aircraft maintenance permission required.",
    );
    expect(current(s).history).toHaveLength(1);
    asMaintenance(s);
    expect(() => correct(s, original.uuid, { hours: 2330 }, "  ")).toThrow();
    correct(s, original.uuid, { hours: 2330 });
    const r = current(s);
    // Append-only: the original stays exactly as recorded.
    expect(r.history).toHaveLength(2);
    expect(r.history[0]).toEqual({
      ...original,
      recordedAt: r.history[0].recordedAt,
      recordedBy: r.history[0].recordedBy,
    });
    expect(r.history[1]).toMatchObject({
      corrects: original.uuid,
      correctionReason: "Hours transcribed from the wrong logbook page",
      hours: 2330,
      recordedBy: s.user.id,
    });
    expect(effectiveCompliance(r)).toEqual([r.history[1]]);
    // The latest entry drives the next due, so its correction does too.
    expect(r.tasks[0].dueHours).toBe(2430);
  });
  it("still lets a Flight Program administrator correct a compliance record", () => {
    const { s } = setup();
    const original = comply(s, { hours: 2340 });
    asProgramAdmin(s);
    correct(s, original.uuid, { hours: 2330 });
    expect(current(s).history).toHaveLength(2);
    expect(current(s).tasks[0].dueHours).toBe(2430);
  });
  it("keeps maintenance permission for recording new compliance", () => {
    const { s } = setup();
    asMaintenance(s);
    comply(s);
    expect(current(s).history).toHaveLength(1);
  });
  it("still requires a change, and resolves corrections of corrections", () => {
    const { s } = setup();
    const first = comply(s, { date: daysAgo(20), hours: 2300 });
    comply(s, { date: daysAgo(10), hours: 2340 });
    expect(() => correct(s, first.uuid, {})).toThrow("Change at least one");
    expect(() =>
      correct(s, first.uuid, { taskUuid: crypto.randomUUID() }),
    ).toThrow("same required action");
    correct(s, first.uuid, { hours: 2290 });
    // An earlier entry's correction leaves the next due from the latest one.
    expect(current(s).tasks[0].dueHours).toBe(2440);
    const firstCorrection = current(s).history[2];
    correct(s, firstCorrection.uuid, { hours: 2295 }, "Second look at page");
    const r = current(s);
    expect(r.history).toHaveLength(4);
    expect(r.history[3].corrects).toBe(first.uuid);
    expect(effectiveCompliance(r).map((h) => h.hours)).toEqual([2295, 2340]);
    expect(() => correct(s, crypto.randomUUID(), { hours: 2296 })).toThrow(
      "not found",
    );
  });
  it("ignores a correction link sent with new compliance", () => {
    const { s, r } = setup();
    applyADCommand(s, {
      kind: "comply",
      uuid: r.uuid,
      version: r.version,
      entry: {
        ...entry(r.tasks[0].uuid),
        corrects: crypto.randomUUID(),
        correctionReason: "Forged",
      } as ADCompliance,
    });
    expect(current(s).history[0]).not.toHaveProperty("corrects");
    expect(current(s).history[0]).not.toHaveProperty("correctionReason");
  });
});

// Characterizes current behaviour: these refusals hold before and after a
// correction stops depending on its neighbours (ADR-0027, rules C2 and C4).
describe("AD compliance correction refusals that stay", () => {
  const MAINTENANCE = "Aircraft maintenance permission required.";
  it.each([
    ["no maintenance permission", (s: Snapshot) => asMemberOf(s, [], false)],
    [
      "maintenance on another aircraft only",
      (s: Snapshot) => asMemberOf(s, [s.aircraft[1].uuid], true),
    ],
  ])("refuses a member with %s, keeping the history", (_name, becomes) => {
    const { s } = setup();
    const original = comply(s);
    const before = structuredClone(current(s));
    becomes(s);
    expect(() => correct(s, original.uuid, { hours: 2330 })).toThrow(
      MAINTENANCE,
    );
    expect(current(s)).toEqual(before);
  });
  it.each([
    [
      "a future date",
      { date: "2999-01-01" },
      "Completion date cannot be in the future.",
    ],
    [
      "a date before 17 December 1903",
      { date: "1903-12-16" },
      "Completion date cannot be before 17 December 1903. Check the year.",
    ],
    [
      "a work order that does not exist",
      { workOrderUuid: "missing" },
      "Select an appropriate work order for this aircraft.",
    ],
  ])("refuses a correction with %s, keeping the history", (_n, patch, text) => {
    const { s } = setup();
    const original = comply(s);
    const before = structuredClone(current(s));
    expect(() => correct(s, original.uuid, patch)).toThrow(text);
    expect(current(s)).toEqual(before);
  });
  it.each([
    ["another aircraft's work order", 1, "open"],
    ["a cancelled work order", 0, "cancelled"],
  ])("refuses %s", (_name, aircraftIndex, status) => {
    const { s } = setup();
    const original = comply(s);
    const order = withWorkOrder(s, s.aircraft[aircraftIndex].uuid, status);
    const before = structuredClone(current(s));
    expect(() => correct(s, original.uuid, { workOrderUuid: order })).toThrow(
      "Select an appropriate work order for this aircraft.",
    );
    expect(current(s)).toEqual(before);
  });
  it("refuses a correction of an entry on another action and of one that is not there", () => {
    const { s } = setup();
    const original = comply(s);
    expect(() =>
      correct(s, original.uuid, { taskUuid: crypto.randomUUID() }),
    ).toThrow("A correction must be for the same required action.");
    expect(() => correct(s, crypto.randomUUID(), { hours: 2330 })).toThrow(
      "Compliance entry not found.",
    );
  });
});

// A component AD follows its component: who may correct it is decided by the
// aircraft the component is installed on, as for any compliance (ADR-0027,
// rule C2).
describe("a component AD's compliance corrections follow the component's aircraft", () => {
  const MAINTENANCE = "Aircraft maintenance permission required.";
  function engineAD() {
    const { s } = setup();
    const engine = componentSchema.parse({
      uuid: "engine-1",
      kind: "component",
      version: 1,
      aircraftUuid: s.aircraft[0].uuid,
      componentType: "Engine",
      partNumber: "PN1",
      serial: "SN1",
      manufacturer: "Example",
      notes: "",
      trackTime: true,
      trackCycles: true,
      trackCalendar: false,
      installed: true,
      installedSeconds: s.aircraft[0].currentHobbs,
      installedCycles: s.aircraft[0].cycles,
      timeSinceNew: 360_000,
      timeSinceOverhaul: null,
      timeSinceRepair: null,
      cyclesSinceNew: 10,
      serviceDaysBase: 0,
    });
    s.management = [engine];
    const stored = structuredClone(current(s));
    stored.componentUuid = engine.uuid;
    stored.source.section = "Engine";
    const done = entry(stored.tasks[0].uuid, { hours: 90, cycles: null });
    stored.history = [{ ...done, recordedAt: 1, recordedBy: s.user.id }];
    stored.tasks[0].dueHours = 190;
    s.airworthiness = [stored];
    return { s, engine, done };
  }

  it("lets a member with maintenance on the engine's aircraft correct it, and refuses that member once the engine is installed on another", () => {
    const { s, engine, done } = engineAD();
    asMemberOf(s, [s.aircraft[0].uuid], true);
    correct(s, done.uuid, { hours: 80 });
    expect(current(s).history).toHaveLength(2);
    expect(current(s).tasks[0].dueHours).toBe(180);
    engine.aircraftUuid = s.aircraft[1].uuid;
    const before = structuredClone(current(s));
    expect(() => correct(s, done.uuid, { hours: 70 })).toThrow(MAINTENANCE);
    expect(current(s)).toEqual(before);
  });
});

// The case table of ADR-0027. One action repeats every 100 hours and 365 days.
// E1 (2026-01-10, 1,000 h) and E2 (2026-03-10, 1,100 h) are recorded in that
// order, so the next due is 1,200 h and 2027-03-10. The demo aircraft reads
// 2341.2 h and 2194 landings.
const TABLE_NOW = Date.parse("2026-06-15T12:00:00Z");
const TABLE_REASON = "Hours copied from the wrong logbook page";
const MISSING_COUNTER = "Record the counter needed to calculate the next due.";
const FROM_E2 = { dueHours: 1200, dueDate: "2027-03-10" };

function tableFixture(patch: Partial<ADTask> = {}) {
  const s = demoSnapshot();
  const send = (cmd: ADCommand) => applyADCommand(s, cmd, TABLE_NOW);
  const r = blankAD(s.aircraft[0].uuid);
  r.source = { ...r.source, number: "2026-02-02", recurring: "Yes" };
  r.applicability = "Applicable";
  r.reviewRequired = false;
  r.tasks = [
    {
      ...blankADTask(),
      description: "Inspect",
      intervalHours: 100,
      intervalDays: 365,
      dueHours: 900,
      dueDate: "2026-01-01",
      recurrence: "Recurring",
      ...patch,
    },
  ];
  send({ kind: "save", record: r });
  const task = current(s).tasks[0].uuid;
  const comply = (entryPatch: Partial<ADCompliance>) => {
    const e = entry(task, { cycles: null, ...entryPatch });
    send({
      kind: "comply",
      uuid: current(s).uuid,
      version: current(s).version,
      entry: e,
    });
    return e;
  };
  // Corrects an entry from the values it has now, as the form does.
  const correct = (
    target: ADCompliance,
    entryPatch: Partial<ADCompliance>,
    reason = TABLE_REASON,
  ) => {
    const root = target.corrects ?? target.uuid;
    const shown = effectiveCompliance(current(s)).find(
      (h) => (h.corrects ?? h.uuid) === root,
    )!;
    const { corrects: _corrects, correctionReason: _reason, ...values } = shown;
    return send({
      kind: "correct",
      uuid: current(s).uuid,
      version: current(s).version,
      corrects: target.uuid,
      reason,
      entry: { ...values, uuid: crypto.randomUUID(), ...entryPatch },
    });
  };
  // A limit entered by hand through the normal save, as a person would.
  const byHand = (limits: Partial<ADTask>) => {
    const record = structuredClone(current(s));
    Object.assign(record.tasks[0], limits);
    send({ kind: "save", record, reason: "Limit set by hand" });
  };
  const limits = () => {
    const { dueHours, dueDate } = current(s).tasks[0];
    return { dueHours, dueDate };
  };
  const e1 = comply({ date: "2026-01-10", hours: 1000 });
  const e2 = comply({ date: "2026-03-10", hours: 1100 });
  return { s, e1, e2, comply, correct, byHand, limits };
}

describe("AD compliance corrections need no order (ADR-0027)", () => {
  it.each([
    [
      1,
      "E2 hours 1,100 to 1,090",
      "e2",
      { hours: 1090 },
      { dueHours: 1190, dueDate: "2027-03-10" },
    ],
    [2, "E1 hours 1,000 to 990", "e1", { hours: 990 }, FROM_E2],
    [
      3,
      "E2 date to 2026-01-05",
      "e2",
      { date: "2026-01-05" },
      { dueHours: 1100, dueDate: "2027-01-10" },
    ],
    [
      4,
      "E1 date to 2026-04-01",
      "e1",
      { date: "2026-04-01" },
      { dueHours: 1100, dueDate: "2027-04-01" },
    ],
    [5, "E1 date to 2026-03-10, a tie", "e1", { date: "2026-03-10" }, FROM_E2],
    [
      6,
      "E2 date to 2026-01-10, a tie",
      "e2",
      { date: "2026-01-10" },
      { dueHours: 1200, dueDate: "2027-01-10" },
    ],
    [8, "E1 hours blank", "e1", { hours: null }, FROM_E2],
    [
      10,
      "E2 hours 9,999, above the totals",
      "e2",
      { hours: 9999 },
      { dueHours: 10_099, dueDate: "2027-03-10" },
    ],
    [11, "E1 hours 1,150, above E2's", "e1", { hours: 1150 }, FROM_E2],
    [15, "E2 landings above the aircraft's", "e2", { landings: 3000 }, FROM_E2],
  ] as const)(
    "row %i: saves a correction of %s, appending it and leaving the due as the table says",
    (_row, _name, which, patch, due) => {
      const fixture = tableFixture();
      const { s, correct, limits } = fixture;
      const target = fixture[which];
      const before = structuredClone(current(s));
      correct(target, patch);
      const r = current(s);
      // Append-only (C8): nothing recorded is removed or rewritten.
      expect(r.history).toHaveLength(3);
      expect(r.history.slice(0, 2)).toEqual(before.history);
      expect(r.history[2]).toMatchObject({
        corrects: target.uuid,
        correctionReason: TABLE_REASON,
        recordedBy: s.user.id,
        ...patch,
      });
      expect(limits()).toEqual(due);
      // Nothing else on the AD or its action moved.
      const { dueDate: _d, dueHours: _h, ...taskRest } = r.tasks[0];
      const { dueDate: _bd, dueHours: _bh, ...taskBefore } = before.tasks[0];
      expect(taskRest).toEqual(taskBefore);
      expect(r.applicability).toBe(before.applicability);
    },
  );

  it.each([
    [2, "E1 hours 1,000 to 990", { hours: 990 }],
    [5, "E1 date to 2026-03-10, a tie", { date: "2026-03-10" }],
    [8, "E1 hours blank", { hours: null }],
    [11, "E1 hours 1,150, above E2's", { hours: 1150 }],
  ])(
    "row %i: a correction of %s leaves a limit changed by hand after E2 alone",
    (_row, _name, patch) => {
      const { e1, correct, byHand, limits } = tableFixture();
      byHand({ dueHours: 1250 });
      correct(e1, patch);
      expect(limits()).toEqual({ dueHours: 1250, dueDate: "2027-03-10" });
    },
  );

  // Limits a person shortened by hand after E2 was recorded.
  const SHORTENED = { dueHours: 1150, dueDate: "2026-09-01" };

  it.each([
    ["the evidence text", { evidence: "Logbook page 43" }],
    ["who performed it", { mechanic: "Another mechanic" }],
    [
      "the method and a reference",
      { method: "Re-inspected", serviceBulletin: "SB 12-3" },
    ],
  ])(
    "leaves every limit as a person set it when the correction to E2 changes only %s",
    (_name, patch) => {
      const { e2, correct, byHand, limits } = tableFixture();
      byHand(SHORTENED);
      correct(e2, patch);
      expect(limits()).toEqual(SHORTENED);
    },
  );

  it.each([
    ["hours", { hours: 1090 }, { dueHours: 1190, dueDate: "2027-03-10" }],
    ["date", { date: "2026-03-11" }, { dueHours: 1200, dueDate: "2027-03-11" }],
    [
      "hours and a note",
      { hours: 1080, evidence: "Page 43" },
      { dueHours: 1180, dueDate: "2027-03-10" },
    ],
  ])(
    "recalculates limits a person shortened when the correction to E2 changes the %s",
    (_name, patch, due) => {
      const { e2, correct, byHand, limits } = tableFixture();
      byHand(SHORTENED);
      correct(e2, patch);
      expect(limits()).toEqual(due);
    },
  );

  it("leaves the limits alone for a note-only correction of E1 after a date correction made E1 the setter", () => {
    const { e1, e2, correct, byHand, limits } = tableFixture();
    correct(e2, { date: "2026-01-05" });
    byHand(SHORTENED);
    correct(e1, { evidence: "Logbook page 43" });
    expect(limits()).toEqual(SHORTENED);
  });

  // An action that counts hours only. E3, dated 2026-05-01, sets the due at
  // 2,300 h, which would give 2,400 h; a person set 2,350 h and a date that has
  // passed by hand, so the action reads Overdue. The demo aircraft reads
  // 2,341.2 h.
  function hoursOnly() {
    const fixture = tableFixture({ intervalDays: null });
    const e3 = fixture.comply({ date: "2026-05-01", hours: 2300 });
    fixture.byHand({ dueHours: 2350, dueDate: "2026-09-01" });
    const status = () =>
      adTaskStatus(
        fixture.s,
        current(fixture.s),
        current(fixture.s).tasks[0],
        "2026-12-01",
      );
    return { ...fixture, e3, status };
  }

  it.each([
    ["cycles", { cycles: 7 }],
    ["landings", { landings: 12 }],
    ["date", { date: "2026-05-02" }],
    [
      "cycles, landings and date",
      { cycles: 7, landings: 12, date: "2026-05-02" },
    ],
  ])(
    "keeps limits set by hand, and the Overdue status, when the correction to the setter changes only the %s, which the action does not count from",
    (_name, patch) => {
      const { e3, correct, limits, status } = hoursOnly();
      expect(status()).toBe("Overdue");
      correct(e3, patch);
      expect(limits()).toEqual({ dueHours: 2350, dueDate: "2026-09-01" });
      expect(status()).toBe("Overdue");
    },
  );

  it("recalculates, and the status moves on, when the correction changes the hours the action counts from", () => {
    const { e3, correct, limits, status } = hoursOnly();
    correct(e3, { hours: 2290 });
    expect(limits()).toEqual({ dueHours: 2390, dueDate: "" });
    expect(status()).toBe("Scheduled");
  });

  it.each([
    ["E2 dated onto E1's day", "e2", { date: "2026-01-10" }],
    ["E1 dated onto E2's day", "e1", { date: "2026-03-10" }],
  ] as const)(
    "keeps limits set by hand when a tie, with %s, only moves a date of an action with no day interval",
    (_name, which, patch) => {
      const fixture = tableFixture({ intervalDays: null });
      fixture.byHand({ dueHours: 1150, dueDate: "2026-09-01" });
      fixture.correct(fixture[which], patch);
      // E2 sets the due on the tie, and its hours did not change.
      expect(fixture.limits()).toEqual({
        dueHours: 1150,
        dueDate: "2026-09-01",
      });
    },
  );

  it("row 7: refuses E2 with its hours blank, since it sets the due", () => {
    const { s, e2, correct } = tableFixture();
    const before = structuredClone(current(s));
    expect(() => correct(e2, { hours: null })).toThrow(MISSING_COUNTER);
    expect(current(s)).toEqual(before);
  });

  it("row 9: refuses a correction that makes an entry without hours set the due", () => {
    const { s, e1, e2, correct } = tableFixture();
    // Stored as legacy data, which the form no longer lets anyone record.
    current(s).history[0].hours = null;
    const before = structuredClone(current(s));
    const act = () => correct(e2, { date: "2026-01-05" });
    expect(act).toThrow(Rejection);
    expect(act).toThrow(
      "This correction would make the entry of 2026-01-10 set the next due, and it lacks the hours the interval needs. Correct that entry first.",
    );
    expect(current(s)).toEqual(before);
    // Row 8's twin: correcting E1 itself, which E2 outranks, is not refused.
    correct(e1, { method: "Inspected again" });
    expect(current(s).history).toHaveLength(3);
  });

  it("row 12: lets E2 end the action, leaving the limits and reading it as complied", () => {
    const { s, e2, correct, limits } = tableFixture();
    correct(e2, { terminatedBy: "Replaced per paragraph (h)" });
    const r = current(s);
    expect(limits()).toEqual(FROM_E2);
    expect(lastCompliance(r, r.tasks[0].uuid)?.terminatedBy).toBe(
      "Replaced per paragraph (h)",
    );
    expect(adTaskStatus(s, r, r.tasks[0], "2026-06-15")).toBe("Complied");
  });

  it("row 12, hours blank: lets E2 end the action and give up its hours in one correction", () => {
    const { s, e2, correct, limits } = tableFixture();
    correct(e2, { terminatedBy: "Replaced per paragraph (h)", hours: null });
    const r = current(s);
    expect(limits()).toEqual(FROM_E2);
    expect(r.history).toHaveLength(3);
    expect(adTaskStatus(s, r, r.tasks[0], "2026-06-15")).toBe("Complied");
  });

  it("row 13: recalculates from E1 when the ended entry is dated back before it", () => {
    const { s, e1, e2, correct, byHand, limits } = tableFixture();
    correct(e2, { terminatedBy: "Replaced per paragraph (h)" });
    byHand({ dueHours: 1500 });
    correct(e2, { date: "2026-01-05" });
    expect(limits()).toEqual({ dueHours: 1100, dueDate: "2027-01-10" });
    const setter = lastCompliance(current(s), current(s).tasks[0].uuid);
    expect(setter?.uuid).toBe(e1.uuid);
  });

  it("row 14: never changes the limits of an action that does not repeat", () => {
    const { s, e1, correct, byHand } = tableFixture({
      intervalHours: null,
      intervalDays: null,
    });
    byHand({ dueHours: 3000, dueDate: "2028-01-01" });
    correct(e1, { hours: 990, date: "2026-04-01" });
    expect(current(s).tasks[0].dueHours).toBe(3000);
    expect(current(s).tasks[0].dueDate).toBe("2028-01-01");
  });

  it("row 16: names the root original on every correction in a row, the latest winning", () => {
    const { s, e1, e2, correct, limits } = tableFixture();
    correct(e1, { hours: 990 });
    correct(current(s).history[2], { hours: 980 }, "Second look");
    correct(current(s).history[3], { hours: 970 }, "Third look");
    const r = current(s);
    expect(r.history).toHaveLength(5);
    expect(r.history.slice(2).map((h) => h.corrects)).toEqual([
      e1.uuid,
      e1.uuid,
      e1.uuid,
    ]);
    expect(r.history[0]).toMatchObject({ uuid: e1.uuid, hours: 1000 });
    expect(r.history[1]).toMatchObject({ uuid: e2.uuid, hours: 1100 });
    expect(effectiveCompliance(r).map((h) => h.hours)).toEqual([970, 1100]);
    expect(limits()).toEqual(FROM_E2);
  });
});

// A correction may exceed today's totals, but not what a person can have
// entered: 1e300 hours once became a due of 1e+300 hours.
describe("the counters of a correction have an upper bound", () => {
  const TOO_MUCH =
    "Enter compliance hours, cycles and landings of at most 1,000,000.";

  it.each([
    ["hours", { hours: MAX_ENTERED_COUNT }, { dueHours: 1_000_100 }],
    ["cycles", { cycles: MAX_ENTERED_COUNT }, FROM_E2],
    ["landings", { landings: MAX_ENTERED_COUNT }, FROM_E2],
  ])("saves a correction with %s at the bound", (_name, patch, due) => {
    const { s, e2, correct, limits } = tableFixture();
    correct(e2, patch);
    expect(current(s).history).toHaveLength(3);
    expect(limits()).toMatchObject(due);
  });

  it.each([
    ["hours one over", "hours", MAX_ENTERED_COUNT + 1],
    ["hours a tenth over", "hours", MAX_ENTERED_COUNT + 0.1],
    ["hours of 1e300", "hours", 1e300],
    ["cycles one over", "cycles", MAX_ENTERED_COUNT + 1],
    ["cycles of 1e300", "cycles", 1e300],
    ["landings one over", "landings", MAX_ENTERED_COUNT + 1],
    [
      "landings of the largest safe integer",
      "landings",
      Number.MAX_SAFE_INTEGER,
    ],
  ])("refuses a correction with %s, keeping the history", (_name, key, n) => {
    for (const which of ["e1", "e2"] as const) {
      const fixture = tableFixture();
      const before = structuredClone(current(fixture.s));
      const act = () => fixture.correct(fixture[which], { [key]: n });
      expect(act).toThrow(Rejection);
      expect(act).toThrow(TOO_MUCH);
      expect(current(fixture.s)).toEqual(before);
    }
  });

  it.each([
    ["not a number", Number.NaN],
    ["infinite", Number.POSITIVE_INFINITY],
    ["negative", -1],
  ])("refuses hours that are %s, keeping the history", (_name, hours) => {
    const { s, e2, correct } = tableFixture();
    const before = structuredClone(current(s));
    expect(() => correct(e2, { hours })).toThrow();
    expect(current(s)).toEqual(before);
  });
});

describe("new AD compliance is judged against the entry that sets the due", () => {
  // Corrects E2 back before E1, so the last in history (E2, 2026-01-05, 900 h,
  // 100 landings) is no longer the entry that sets the due (E1, 2026-01-10,
  // 1,000 h, 2,000 landings).
  function outOfOrder() {
    const fixture = tableFixture();
    current(fixture.s).history[0].landings = 2000;
    fixture.correct(fixture.e2, {
      date: "2026-01-05",
      hours: 900,
      landings: 100,
    });
    return fixture;
  }
  it.each([
    [
      "a date before the entry that sets the due",
      { date: "2026-01-07" },
      "Completion date precedes the last compliance entry.",
    ],
    [
      "hours below that entry's",
      { date: "2026-02-01", hours: 950 },
      "Completion counters precede the last compliance entry.",
    ],
    [
      "landings below that entry's",
      { date: "2026-02-01", hours: 1050, landings: 1500 },
      "Completion landings must be between last compliance and the aircraft total.",
    ],
    [
      "landings above the aircraft's",
      { date: "2026-02-01", hours: 1050, landings: 99_999 },
      "Completion landings must be between last compliance and the aircraft total.",
    ],
    [
      "hours above the current totals",
      { date: "2026-02-01", hours: 9999, landings: 2100 },
      "Completion hours and cycles cannot exceed the current totals.",
    ],
    [
      "no hours, which the interval needs",
      { date: "2026-02-01", hours: null, landings: 2100 },
      MISSING_COUNTER,
    ],
    [
      "a future date",
      { date: "2026-12-31", hours: 1050, landings: 2100 },
      "Completion date cannot be in the future.",
    ],
  ])(
    "refuses new compliance with %s, keeping the history",
    (_name, patch, message) => {
      const { s, comply } = outOfOrder();
      const before = structuredClone(current(s));
      expect(() => comply(patch)).toThrow(Rejection);
      expect(() => comply(patch)).toThrow(message);
      expect(current(s)).toEqual(before);
    },
  );
  it("records new compliance as the entry that sets the due, from the day the setter was dated", () => {
    const { s, comply, limits } = outOfOrder();
    comply({ date: "2026-01-10", hours: 1010, landings: 2100 });
    const r = current(s);
    expect(r.history).toHaveLength(4);
    expect(lastCompliance(r, r.tasks[0].uuid)).toBe(r.history[3]);
    expect(limits()).toEqual({ dueHours: 1110, dueDate: "2027-01-10" });
  });
});

describe("status and stale limits read the entry that sets the due", () => {
  it("reads an action as complied only while the entry that sets the due ends it", () => {
    const { s, e2, correct } = tableFixture();
    correct(e2, { terminatedBy: "Replaced per paragraph (h)" });
    const task = () => current(s).tasks[0];
    expect(adTaskStatus(s, current(s), task(), "2026-06-15")).toBe("Complied");
    // Dated back before E1, the ended entry is last in history but no longer
    // sets the due: the action is open again, from E1's hours.
    correct(e2, { date: "2026-01-05" });
    expect(task().dueHours).toBe(1100);
    expect(adTaskStatus(s, current(s), task(), "2026-06-15")).toBe("Overdue");
  });

  it("dates a stale initial limit from the entry that sets the due", () => {
    const { s, e2, correct, byHand } = tableFixture();
    correct(e2, { date: "2026-01-05" });
    byHand({ dueCycles: 2000 });
    expect(staleInitialLimits(current(s))).toEqual([
      {
        taskUuid: current(s).tasks[0].uuid,
        limits: ["dueCycles"],
        // E1's date: E2, last in history, is dated before it.
        complianceDate: "2026-01-10",
      },
    ]);
  });
});

describe("shipped AD data", () => {
  // ADR-0027: nothing in the demo moves, because for every action the entry
  // that sets the due is the one last in history.
  it("has the due set by the last entry of every action in the demo workspace", () => {
    const ads = demoWorkspace().airworthiness ?? [];
    expect(ads.length).toBeGreaterThan(0);
    for (const r of ads)
      for (const t of r.tasks) {
        const own = effectiveCompliance(r).filter((h) => h.taskUuid === t.uuid);
        expect(lastCompliance(r, t.uuid)).toBe(own.at(-1));
      }
  });
});

// What a compliance recorded before the #42 fix left behind: the repeating
// hours limit advanced, the one-time initial date stayed.
function staleRecord(patch: Partial<AD["tasks"][number]> = {}) {
  const { s } = setup();
  const stored = structuredClone(current(s));
  const done = entry(stored.tasks[0].uuid, { date: daysAgo(5) });
  stored.history = [{ ...done, recordedAt: Date.now(), recordedBy: s.user.id }];
  Object.assign(stored.tasks[0], {
    dueHours: 2440,
    dueDate: daysAgo(1),
    ...patch,
  });
  s.airworthiness = [stored];
  return { s, r: stored, done };
}
describe("stale initial AD limits", () => {
  it("flags a one-time limit left on a recurring action after compliance", () => {
    const { s, r, done } = staleRecord();
    expect(adStatus(s, r)).toBe("Overdue");
    expect(staleInitialLimits(r)).toEqual([
      {
        taskUuid: r.tasks[0].uuid,
        limits: ["dueDate"],
        complianceDate: done.date,
      },
    ]);
    const counters = staleRecord({
      dueDate: "",
      dueCycles: 1900,
      dueLandings: 2300,
    });
    expect(staleInitialLimits(counters.r)[0].limits).toEqual([
      "dueCycles",
      "dueLandings",
    ]);
    const hours = staleRecord({
      dueDate: "",
      intervalHours: null,
      intervalCycles: 100,
      dueCycles: 1990,
    });
    expect(staleInitialLimits(hours.r)[0].limits).toEqual(["dueHours"]);
  });
  it("does not flag limits that repeat, actions without compliance or ADs that no longer recur", () => {
    expect(staleInitialLimits(staleRecord({ intervalDays: 30 }).r)).toEqual([]);
    const none = staleRecord();
    none.r.history = [];
    expect(staleInitialLimits(none.r)).toEqual([]);
    const terminated = staleRecord();
    terminated.r.history[0].terminatedBy = "Replaced fitting per (h)";
    expect(staleInitialLimits(terminated.r)).toEqual([]);
    // A one-time action has no repeat interval; its limits are not stale.
    expect(
      staleInitialLimits(
        staleRecord({ intervalHours: null, recurrence: "One-time" }).r,
      ),
    ).toEqual([]);
    const notApplicable = staleRecord();
    notApplicable.r.applicability = "Not applicable";
    expect(staleInitialLimits(notApplicable.r)).toEqual([]);
  });
  it("clears a stale limit through the normal AD save with a prefilled reason", () => {
    const { s, r, done } = staleRecord();
    const [stale] = staleInitialLimits(r);
    const cleared = clearInitialLimits(r, stale.taskUuid);
    expect(cleared.tasks[0]).toMatchObject({ dueDate: "", dueHours: 2440 });
    // The stored record is untouched until the save.
    expect(r.tasks[0].dueDate).toBe(daysAgo(1));
    expect(() => applyADCommand(s, { kind: "save", record: cleared })).toThrow(
      "reason for changing",
    );
    expect(staleInitialLimitNotice(r, stale)).toBe(
      `This one-time limit (due date ${daysAgo(1)}) was not cleared when compliance was recorded on ${done.date}. If compliance satisfied it, clear it.`,
    );
    const reason = initialLimitClearReason(r, stale);
    expect(reason).toContain(done.date);
    expect(reason).toContain(`due date ${daysAgo(1)}`);
    applyADCommand(s, { kind: "save", record: cleared, reason });
    const saved = current(s);
    expect(saved.tasks[0].dueDate).toBe("");
    expect(saved.history).toHaveLength(1);
    expect(adTaskStatus(s, saved, saved.tasks[0])).toBe("Scheduled");
    expect(adStatus(s, saved)).toBe("Scheduled");
    expect(staleInitialLimits(saved)).toEqual([]);
  });
});
