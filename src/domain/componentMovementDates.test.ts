/**
 * Responsibility: Pins that a component's shop service and baseline entries
 *   in its movement history carry the user's local date, not the date of the
 *   server's clock, which is already the next day on a US evening, and that a
 *   shop overhaul or repair may carry a past service date.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/domain/management.ts, components.ts, model.ts,
 *   src/data/demo.ts, tests/fixtures/workOrders.ts.
 */
import { describe, expect, it } from "vitest";
import { workOrderComponent } from "../../tests/fixtures/workOrders";
import { demoSnapshot } from "../data/demo";
import {
  movement,
  type Component,
  type ComponentMovement,
  type ComponentRequirement,
} from "./components";
import { applyManagement, type ManagementCommand } from "./management";

// 18:00 on 10 Nov in Los Angeles is 02:00 on 11 Nov in UTC.
const NOW = Date.parse("2026-11-11T02:00:00Z");
const USER_TODAY = "2026-11-10";

function inventoryEngine() {
  const s = demoSnapshot();
  s.inspections = [];
  const engine: Component = {
    ...workOrderComponent(),
    programUuid: "demo-program",
    installed: false,
    aircraftUuid: "",
    locationUuid: undefined,
    partsLocation: "Shelf 1",
  };
  s.management = [engine];
  return { s, engine };
}

function movements(s: ReturnType<typeof demoSnapshot>) {
  return (s.management ?? []).filter(
    (r): r is ComponentMovement => r.kind === "componentMovement",
  );
}

const common = (engine: Component) => ({
  requestUuid: crypto.randomUUID(),
  reason: "Overhauled by the shop, 8130 on file",
  uuid: engine.uuid,
  version: engine.version,
});

it("dates a shop overhaul's movement on the date entered", () => {
  const { s, engine } = inventoryEngine();
  applyManagement(
    s,
    {
      ...common(engine),
      action: "component.service",
      operation: "overhaul",
      date: USER_TODAY,
    },
    NOW,
  );
  expect(movements(s)).toMatchObject([
    { action: "OVERHAUL", date: USER_TODAY },
  ]);
});

it("dates a baseline's movement on the user's date, and refuses another day", () => {
  const { s, engine } = inventoryEngine();
  const baseline = (date?: string): ManagementCommand => ({
    ...common(engine),
    action: "component.baseline",
    installedSeconds: engine.installedSeconds,
    installedCycles: engine.installedCycles,
    timeSinceNew: engine.timeSinceNew,
    timeSinceOverhaul: engine.timeSinceOverhaul,
    timeSinceRepair: engine.timeSinceRepair,
    cyclesSinceNew: engine.cyclesSinceNew,
    serviceDaysBase: engine.serviceDaysBase,
    date,
  });
  expect(() => applyManagement(s, baseline("2026-11-01"), NOW)).toThrow(
    "The baseline date must be today.",
  );
  applyManagement(s, baseline(USER_TODAY), NOW);
  expect(movements(s)).toMatchObject([
    { action: "BASELINE", date: USER_TODAY },
  ]);
});

it("still accepts a baseline from a client that sends no date", () => {
  const { s, engine } = inventoryEngine();
  const command: ManagementCommand = {
    ...common(engine),
    action: "component.baseline",
    installedSeconds: engine.installedSeconds,
    installedCycles: engine.installedCycles,
    timeSinceNew: engine.timeSinceNew,
    timeSinceOverhaul: engine.timeSinceOverhaul,
    timeSinceRepair: engine.timeSinceRepair,
    cyclesSinceNew: engine.cyclesSinceNew,
    serviceDaysBase: engine.serviceDaysBase,
  };
  applyManagement(s, command, NOW);
  expect(movements(s)).toHaveLength(1);
});

describe("a shop overhaul or repair with a past service date", () => {
  const SERVICE_DATE = "2026-10-01";
  const serviceCommand = (
    engine: Component,
    operation: "overhaul" | "repair",
    date: string,
  ): ManagementCommand => ({
    ...common(engine),
    action: "component.service",
    operation,
    date,
  });
  const tsoRequirement = (
    uuid: string,
    lastDate: string,
  ): ComponentRequirement => ({
    programUuid: "demo-program",
    uuid,
    version: 0,
    kind: "componentRequirement",
    componentUuid: "engine",
    aircraftUuid: "",
    requirementType: "Inspection Requirement",
    description: uuid,
    notes: "",
    intervalSeconds: 50 * 3600,
    timeBasis: "TSO",
    timeLimitMode: "FROM_LAST_COMPLIED",
    lastSeconds: 5 * 3600,
    lastDate,
    dueSeconds: 55 * 3600,
    calendarIntervalUnit: "MONTHS",
    cycleLimitMode: "ABSOLUTE",
    warningCalendarMonths: 1,
    warningSeconds: 5 * 3600,
    warningCycles: 10,
  });
  const stored = (s: ReturnType<typeof demoSnapshot>, uuid: string) =>
    (s.management ?? []).find((r) => r.uuid === uuid);

  it.each(["overhaul", "repair"] as const)(
    "dates the %s, its component and its audit entry on the service date",
    (operation) => {
      const { s, engine } = inventoryEngine();
      applyManagement(s, serviceCommand(engine, operation, SERVICE_DATE), NOW);
      expect(movements(s)).toMatchObject([
        { action: operation.toUpperCase(), date: SERVICE_DATE },
      ]);
      expect(stored(s, "engine")).toMatchObject({
        calendarOverhaulDate: SERVICE_DATE,
        version: 1,
      });
      expect(s.audit[0]).toMatchObject({
        action: "component.service." + operation,
        entityUuid: "engine",
        reason: common(engine).reason,
      });
    },
  );
  it("refuses a service date after every time zone's today, saving nothing", () => {
    const { s, engine } = inventoryEngine();
    const before = structuredClone(s.management);
    expect(() =>
      applyManagement(s, serviceCommand(engine, "overhaul", "2026-11-13"), NOW),
    ).toThrow("Service date cannot be in the future.");
    expect(s.management).toEqual(before);
    expect(s.audit).toEqual(demoSnapshot().audit);
  });
  it("leaves a requirement complied with after that date as it is and resets the rest", () => {
    const { s, engine } = inventoryEngine();
    const later = tsoRequirement("later", "2026-10-20");
    const earlier = tsoRequirement("earlier", "2026-09-15");
    s.management = [engine, later, earlier];
    applyManagement(s, serviceCommand(engine, "overhaul", SERVICE_DATE), NOW);
    expect(stored(s, "later")).toEqual(later);
    expect(stored(s, "earlier")).toMatchObject({
      version: 1,
      timeResetSeconds: 20 * 3600,
    });
  });
  it("refuses a component that was installed or removed after that date", () => {
    const { s, engine } = inventoryEngine();
    const moved = movement(
      engine,
      "INSTALL",
      s,
      "earlier-move",
      "Moved",
      NOW,
      "2026-10-15",
    );
    s.management = [engine, moved];
    expect(() =>
      applyManagement(s, serviceCommand(engine, "repair", SERVICE_DATE), NOW),
    ).toThrow(
      "This component was installed or removed after 2026-10-01. Correct its times with Set baseline instead.",
    );
    expect(movements(s)).toEqual([moved]);
  });
  it("refuses a date before a baseline that verified the readings, saving nothing", () => {
    const { s, engine } = inventoryEngine();
    applyManagement(
      s,
      {
        ...common(engine),
        action: "component.baseline",
        installedSeconds: engine.installedSeconds,
        installedCycles: engine.installedCycles,
        timeSinceNew: 300 * 3600,
        timeSinceOverhaul: 200 * 3600,
        timeSinceRepair: engine.timeSinceRepair,
        cyclesSinceNew: engine.cyclesSinceNew,
        serviceDaysBase: engine.serviceDaysBase,
        date: USER_TODAY,
      },
      NOW,
    );
    const before = structuredClone(s.management);
    const auditRows = s.audit.length;
    const stored = (s.management ?? []).find((r) => r.uuid === "engine");
    expect(() =>
      applyManagement(
        s,
        serviceCommand(
          { ...engine, version: stored!.version },
          "overhaul",
          "2026-06-01",
        ),
        NOW,
      ),
    ).toThrow(
      "This component's readings were set or corrected after 2026-06-01. Correct its times with Set baseline instead.",
    );
    expect(s.management).toEqual(before);
    expect(s.audit).toHaveLength(auditRows);
  });
});
