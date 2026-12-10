/**
 * Responsibility: Pins that a component baseline below the recorded
 *   compliance of a requirement, an AD or an inspection is saved with that
 *   compliance as recorded, and listed by complianceAboveBaseline; that it
 *   still needs its reason and writes its movement entry and change-log row;
 *   and that an aircraft total-time correction below an aircraft AD's
 *   recorded compliance is saved with the AD as recorded.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/domain/airworthiness.ts, baselineReview.ts, components.ts,
 *   fleet.ts, management.ts, model.ts, src/data/demo.ts,
 *   tests/fixtures/workOrders.ts.
 */
import { describe, expect, it } from "vitest";
import { workOrderComponent } from "../../tests/fixtures/workOrders";
import { demoSnapshot } from "../data/demo";
import {
  applyADCommand,
  blankAD,
  blankADTask,
  type ADCompliance,
} from "./airworthiness";
import { requirementSchema, type Component } from "./components";
import { complianceAboveBaseline } from "./baselineReview";
import { aircraftInputSchema, applyFleet } from "./fleet";
import { applyManagement } from "./management";
import { totalSeconds, type Inspection, type Snapshot } from "./model";

const HOUR = 3600;
const NOW = Date.parse("2026-11-10T15:00:00Z");
const TODAY = "2026-11-10";
const BASELINE_REASON = "Verified against the engine logbook";

function compliance(
  taskUuid: string,
  over: Partial<ADCompliance>,
): ADCompliance {
  return {
    uuid: crypto.randomUUID(),
    taskUuid,
    date: "2026-11-01",
    hours: null,
    cycles: null,
    method: "Inspected per paragraph (g)",
    serviceBulletin: "",
    terminatedBy: "",
    workOrderUuid: "",
    mechanic: "A Mechanic",
    certificate: "",
    evidence: "",
    recordedAt: 0,
    recordedBy: "",
    ...over,
  };
}

// Records an applicable AD every 100 h or 100 cycles, complied with once.
function addCompliedAD(
  s: Snapshot,
  componentUuid: string,
  entry: Partial<ADCompliance>,
) {
  const r = blankAD(s.aircraft[0].uuid, componentUuid ? "Engine" : undefined);
  r.componentUuid = componentUuid;
  r.source = { ...r.source, number: "2026-01-01", subject: "Repetitive" };
  r.applicability = "Applicable";
  r.reviewRequired = false;
  r.tasks = [
    {
      ...blankADTask(),
      description: "Inspect",
      intervalHours: 100,
      intervalCycles: 100,
      dueHours: 1,
      dueCycles: 1,
      recurrence: "Recurring",
    },
  ];
  applyADCommand(s, { kind: "save", record: r }, NOW);
  const saved = s.airworthiness!.at(-1)!;
  const { uuid, version } = saved;
  const done = compliance(saved.tasks[0].uuid, entry);
  applyADCommand(s, { kind: "comply", uuid, version, entry: done }, NOW);
}

// An engine at 490 h and 400 cycles since new.
function engineSnapshot() {
  const s = demoSnapshot();
  s.inspections = [];
  s.airworthiness = [];
  const engine: Component = {
    ...workOrderComponent(),
    programUuid: "demo-program",
    installPosition: "LEFT",
    timeSinceNew: 490 * HOUR,
    cyclesSinceNew: 400,
  };
  s.management = [engine];
  return { s, a: s.aircraft[0], engine };
}

function requirement(engine: Component, last: object) {
  return requirementSchema.parse({
    uuid: "every-100",
    kind: "componentRequirement",
    version: 1,
    componentUuid: engine.uuid,
    aircraftUuid: engine.aircraftUuid,
    programUuid: "demo-program",
    requirementType: "Inspection Requirement",
    description: "Inspect every 100 h",
    notes: "",
    calendarIntervalUnit: "MONTHS",
    timeBasis: "TSN",
    timeLimitMode: "FROM_LAST_COMPLIED",
    cycleLimitMode: "FROM_LAST_COMPLIED",
    intervalSeconds: 100 * HOUR,
    intervalCycles: 100,
    warningCalendarMonths: 0,
    warningSeconds: 10 * HOUR,
    warningCycles: 5,
    ...last,
  });
}

function setBaseline(
  s: Snapshot,
  engine: Component,
  hours: number,
  reason = BASELINE_REASON,
) {
  const a = s.aircraft[0];
  const current = s.management!.find((r) => r.uuid === engine.uuid)!;
  return applyManagement(
    s,
    {
      requestUuid: crypto.randomUUID(),
      reason,
      action: "component.baseline",
      uuid: engine.uuid,
      version: current.version ?? 0,
      installedSeconds: totalSeconds(a),
      installedCycles: a.cycles,
      timeSinceNew: hours * HOUR,
      timeSinceOverhaul: null,
      timeSinceRepair: null,
      cyclesSinceNew: 390,
      serviceDaysBase: 0,
      installedDate: TODAY,
      date: TODAY,
    },
    NOW,
  );
}

// An inspection of the engine, last complied with at 480 h and 380 cycles.
function engineInspection(engine: Component): Inspection {
  return {
    uuid: "engine-check",
    version: 1,
    programUuid: "demo-program",
    aircraftUuid: engine.aircraftUuid,
    componentUuid: engine.uuid,
    reference: "100H",
    description: "Engine 100-hour check",
    materials: "",
    archived: false,
    intervalSeconds: 100 * HOUR,
    lastSeconds: 480 * HOUR,
    lastCycles: 380,
    dueSeconds: 580 * HOUR,
  };
}

// The records that carry compliance, as a baseline must leave them.
function complianceRecords(s: Snapshot) {
  return structuredClone({
    requirements: s.management!.filter(
      (r) => r.kind === "componentRequirement",
    ),
    ads: s.airworthiness,
    inspections: s.inspections,
  });
}

function storedEngine(s: Snapshot, engine: Component) {
  return s.management!.find((r) => r.uuid === engine.uuid);
}

// What the record is left above, as the Set baseline form lists it.
function listedAbove(s: Snapshot, engine: Component) {
  return complianceAboveBaseline(s, storedEngine(s, engine) as Component, NOW);
}

describe("Set baseline below recorded compliance", () => {
  it("is saved below a requirement's last compliance, which stays as recorded", () => {
    const { s, engine } = engineSnapshot();
    s.management!.push(
      requirement(engine, {
        lastSeconds: 480 * HOUR,
        dueSeconds: 580 * HOUR,
      }),
    );
    const before = complianceRecords(s);
    setBaseline(s, engine, 300);
    expect(storedEngine(s, engine)).toMatchObject({ timeSinceNew: 300 * HOUR });
    expect(complianceRecords(s)).toEqual(before);
    expect(listedAbove(s, engine)).toEqual([
      {
        kind: "requirement",
        uuid: "every-100",
        name: "Inspect every 100 h",
        measure: "hours",
      },
    ]);
  });

  it("is saved at a requirement's last compliance, with nothing listed", () => {
    const { s, engine } = engineSnapshot();
    s.management!.push(requirement(engine, { lastSeconds: 480 * HOUR }));
    setBaseline(s, engine, 480);
    expect(listedAbove(s, engine)).toEqual([]);
  });

  it("is saved below a requirement's last cycles, listed on cycles", () => {
    const { s, engine } = engineSnapshot();
    s.management!.push(requirement(engine, { lastCycles: 395 }));
    setBaseline(s, engine, 490);
    expect(listedAbove(s, engine)).toMatchObject([
      { kind: "requirement", measure: "cycles" },
    ]);
  });

  it("is saved below a component AD's compliance hours, listed by its number", () => {
    const { s, engine } = engineSnapshot();
    addCompliedAD(s, engine.uuid, { hours: 480, cycles: 380 });
    const history = structuredClone(s.airworthiness![0].history);
    setBaseline(s, engine, 300);
    expect(s.airworthiness![0].history).toEqual(history);
    expect(listedAbove(s, engine)).toEqual([
      {
        kind: "ad",
        uuid: s.airworthiness![0].uuid,
        name: "2026-01-01",
        measure: "hours",
      },
    ]);
  });

  it("does not list AD hours on a component that does not track time", () => {
    const { s, engine } = engineSnapshot();
    addCompliedAD(s, engine.uuid, { hours: 480, cycles: 380 });
    Object.assign(s.management![0], { trackTime: false });
    setBaseline(s, engine, 300);
    expect(listedAbove(s, engine)).toEqual([]);
  });

  it("leaves a requirement, an AD and an inspection as recorded, and lists all three", () => {
    const { s, engine } = engineSnapshot();
    s.management!.push(
      requirement(engine, {
        lastSeconds: 480 * HOUR,
        lastCycles: 380,
        dueSeconds: 580 * HOUR,
      }),
    );
    addCompliedAD(s, engine.uuid, { hours: 480, cycles: 380 });
    s.inspections = [engineInspection(engine)];
    const before = complianceRecords(s);
    setBaseline(s, engine, 300);
    expect(complianceRecords(s)).toEqual(before);
    expect(listedAbove(s, engine).map((r) => r.kind)).toEqual([
      "requirement",
      "ad",
      "inspection",
    ]);
  });

  it("still needs a reason of at least 10 characters below the compliance", () => {
    const { s, engine } = engineSnapshot();
    s.management!.push(requirement(engine, { lastSeconds: 480 * HOUR }));
    const before = structuredClone({ m: s.management, a: s.audit });
    expect(() => setBaseline(s, engine, 300, "Too short")).toThrow(
      "Provide a baseline source or reason of at least 10 characters.",
    );
    expect({ m: s.management, a: s.audit }).toEqual(before);
  });

  it("writes its movement entry and change-log row below the compliance too", () => {
    const { s, engine } = engineSnapshot();
    s.management!.push(requirement(engine, { lastSeconds: 480 * HOUR }));
    const before = structuredClone(storedEngine(s, engine));
    setBaseline(s, engine, 300);
    const [entry, ...rest] = s.management!.filter(
      (r) => r.kind === "componentMovement",
    );
    expect(rest).toEqual([]);
    expect(entry).toMatchObject({
      componentUuid: engine.uuid,
      action: "BASELINE",
      note: BASELINE_REASON,
      date: TODAY,
      timeSinceNew: 300 * HOUR,
    });
    expect(s.audit[0]).toMatchObject({
      action: "component.baseline",
      entityUuid: engine.uuid,
      actorId: s.user.id,
      reason: BASELINE_REASON,
      before: JSON.stringify(before),
      after: JSON.stringify(storedEngine(s, engine)),
    });
  });
});

describe("Aircraft total-time correction", () => {
  function correctTo(s: Snapshot, totalHours: number) {
    const a = s.aircraft[0];
    const meter = totalSeconds(a) - a.adjustmentSeconds;
    return applyFleet(
      s,
      {
        requestUuid: crypto.randomUUID(),
        reason: "Total time corrected after a logbook audit",
        action: "aircraft.save",
        aircraft: aircraftInputSchema.parse({
          ...a,
          adjustmentSeconds: Math.round(totalHours * HOUR - meter),
        }),
      },
      NOW,
    );
  }

  function aircraftWithAD(entry: Partial<ADCompliance>) {
    const s = demoSnapshot();
    Object.assign(s, { inspections: [], flights: [], airworthiness: [] });
    addCompliedAD(s, "", entry);
    return s;
  }

  it("is saved below an aircraft AD's compliance hours, leaving the AD as recorded", () => {
    const s = aircraftWithAD({ hours: 2340, cycles: 1 });
    const { uuid } = s.aircraft[0];
    const history = structuredClone(s.airworthiness![0].history);
    expect(() => correctTo(s, 2000)).not.toThrow();
    const saved = s.aircraft.find((a) => a.uuid === uuid)!;
    expect(totalSeconds(saved)).toBe(2000 * HOUR);
    expect(s.airworthiness![0].history).toEqual(history);
  });

  it("is saved below an aircraft AD's compliance cycles, leaving the AD as recorded", () => {
    const s = aircraftWithAD({ hours: 2000, cycles: 1800 });
    const a = s.aircraft[0];
    const history = structuredClone(s.airworthiness![0].history);
    applyFleet(
      s,
      {
        requestUuid: crypto.randomUUID(),
        reason: "Cycles corrected after a logbook audit",
        action: "aircraft.save",
        aircraft: aircraftInputSchema.parse({ ...a, cycles: 1799 }),
      },
      NOW,
    );
    expect(s.aircraft.find((x) => x.uuid === a.uuid)!.cycles).toBe(1799);
    expect(s.airworthiness![0].history).toEqual(history);
  });

  // The correction moves the engine's installation baseline with the
  // aircraft, so its time since new, which the AD counts, is unchanged.
  it("leaves a component AD to its component's baseline", () => {
    const { s, engine } = engineSnapshot();
    s.flights = [];
    addCompliedAD(s, engine.uuid, { hours: 480, cycles: 380 });
    expect(() =>
      correctTo(s, totalSeconds(s.aircraft[0]) / HOUR - 1),
    ).not.toThrow();
  });
});
