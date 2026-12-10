/**
 * Responsibility: Pins the preview of an aircraft save: what the new totals
 *   fall below, the inspections it could not check, which components carry
 *   a remainder, the refusal of a save that would leave an inspection
 *   unreadable (and no preview of the installed component's), when there is
 *   nothing else to preview, and that the workspace is left as it was.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: ./aircraftCorrectionReview, ./fleet, ./airworthiness,
 *   ./components, ./model, src/data/demo.ts (fixture).
 */
import { describe, expect, it } from "vitest";
import { demoSnapshot } from "../data/demo";
import { reviewAircraftCorrection } from "./aircraftCorrectionReview";
import { blankAD } from "./airworthiness";
import type { Component } from "./components";
import { aircraftInputSchema, type FleetCommand } from "./fleet";
import type { ManagedRecord } from "./management/schemas";
import { totalSeconds, type Snapshot } from "./model";

const HOUR = 3600;
const NOW = Date.parse("2026-06-15T12:00:00Z");

// A pump installed at 5 hours and 4 cycles on the aircraft's totals.
function pump(aircraftUuid: string, extra: Partial<Component> = {}) {
  return {
    uuid: "pump",
    version: 1,
    kind: "component",
    aircraftUuid,
    componentType: "Pump",
    partNumber: "P1",
    serial: "S1",
    manufacturer: "",
    notes: "",
    trackTime: true,
    trackCycles: true,
    trackCalendar: false,
    installed: true,
    installPosition: "MAIN",
    installedDate: "2026-01-01",
    installedSeconds: 5 * HOUR,
    installedCycles: 4,
    timeSinceNew: 100 * HOUR,
    timeSinceOverhaul: null,
    timeSinceRepair: null,
    cyclesSinceNew: 50,
    serviceDaysBase: 0,
    ...extra,
  } as Component;
}

function service(aircraftUuid: string, lastLandings: number) {
  return {
    uuid: "service",
    version: 1,
    kind: "componentRequirement",
    componentUuid: "pump",
    aircraftUuid,
    requirementType: "Inspection Requirement",
    description: "Replace the filter",
    notes: "",
    calendarIntervalUnit: "MONTHS",
    timeBasis: "TSN",
    timeLimitMode: "ABSOLUTE",
    cycleLimitMode: "ABSOLUTE",
    warningCalendarMonths: 0,
    warningSeconds: 0,
    warningCycles: 0,
    intervalLandings: 100,
    lastLandings,
  } as ManagedRecord;
}

// Records whose last compliance sits exactly at the aircraft's totals: an
// inspection, an aircraft AD and a landing-based service requirement.
function recordedAtTotals(s: Snapshot) {
  const a = s.aircraft[0];
  s.inspections = [
    {
      ...s.inspections[0],
      aircraftUuid: a.uuid,
      reference: "Phase 2",
      lastSeconds: totalSeconds(a),
      lastCycles: a.cycles,
      lastLandings: a.landings,
    },
  ];
  const ad = blankAD(a.uuid);
  ad.source = { ...ad.source, number: "2026-05-05" };
  ad.history = [
    {
      uuid: "done",
      taskUuid: "task",
      date: "2026-01-01",
      hours: totalSeconds(a) / HOUR,
      cycles: null,
      method: "Inspected",
      serviceBulletin: "",
      terminatedBy: "",
      workOrderUuid: "",
      mechanic: "A Mechanic",
      certificate: "",
      evidence: "",
      recordedAt: 0,
      recordedBy: "",
    },
  ];
  s.airworthiness = [ad];
  s.management = [service(a.uuid, a.landings), ...(s.management ?? [])];
}

// The aircraft form's save with the first aircraft's counters moved.
function lowered(
  s: Snapshot,
  delta: { seconds?: number; cycles?: number; landings?: number },
): FleetCommand {
  const a = s.aircraft[0];
  return {
    requestUuid: crypto.randomUUID(),
    reason: "Verified aircraft records",
    action: "aircraft.save",
    aircraft: {
      ...aircraftInputSchema.parse(a),
      adjustmentSeconds: a.adjustmentSeconds + (delta.seconds ?? 0),
      cycles: a.cycles + (delta.cycles ?? 0),
      landings: a.landings + (delta.landings ?? 0),
    },
  };
}

// The aircraft form's save with Helicopter unticked and nothing else changed.
function unticked(s: Snapshot): FleetCommand {
  return {
    requestUuid: crypto.randomUUID(),
    reason: "Verified aircraft records",
    action: "aircraft.save",
    aircraft: {
      ...aircraftInputSchema.parse(s.aircraft[0]),
      helicopter: false,
    },
  };
}

describe("reviewAircraftCorrection", () => {
  it("is empty when the totals stay at or above everything recorded", () => {
    const s = demoSnapshot();
    recordedAtTotals(s);
    const raised = lowered(s, { seconds: HOUR, cycles: 1, landings: 1 });
    expect(reviewAircraftCorrection(s, raised, NOW)).toEqual({
      conflicts: [],
      unchecked: [],
      carried: [],
    });
    expect(reviewAircraftCorrection(s, lowered(s, {}), NOW)).toEqual({
      conflicts: [],
      unchecked: [],
      carried: [],
    });
  });

  it("lists the service requirement, inspection and AD the totals fall below", () => {
    const s = demoSnapshot();
    recordedAtTotals(s);
    const review = reviewAircraftCorrection(
      s,
      lowered(s, { seconds: -HOUR, landings: -1 }),
      NOW,
    );
    expect(review?.conflicts).toEqual([
      {
        kind: "service",
        name: "Replace the filter",
        measure: "landings",
        value: s.aircraft[0].landings,
      },
      {
        kind: "inspection",
        name: "Phase 2",
        measure: "total time",
        value: totalSeconds(s.aircraft[0]) / HOUR,
      },
      {
        kind: "ad",
        name: "AD 2026-05-05",
        measure: "total time",
        value: totalSeconds(s.aircraft[0]) / HOUR,
      },
    ]);
  });

  it("never lists an installation, because the save moves that reading with the aircraft", () => {
    const s = demoSnapshot();
    const a = s.aircraft[0];
    s.management = [pump(a.uuid, { installedSeconds: totalSeconds(a) })];
    expect(
      reviewAircraftCorrection(s, lowered(s, { seconds: -HOUR }), NOW),
    ).toEqual({ conflicts: [], unchecked: [], carried: [] });
  });

  // Characterizes current behaviour: a reading that was already above the
  // totals is not something this save caused, and it has no name to show.
  it("does not list an installation that was already above the totals", () => {
    const s = demoSnapshot();
    const a = s.aircraft[0];
    s.management = [pump(a.uuid, { installedSeconds: totalSeconds(a) + HOUR })];
    expect(
      reviewAircraftCorrection(s, lowered(s, { seconds: -HOUR }), NOW)
        ?.conflicts,
    ).toEqual([]);
  });

  it("names the components whose installation reading stopped at zero", () => {
    const s = demoSnapshot();
    const a = s.aircraft[0];
    s.management = [
      pump(a.uuid),
      pump(a.uuid, { uuid: "gauge", componentType: "Gauge", serial: "G9" }),
      pump(a.uuid, {
        uuid: "tracks-nothing",
        trackTime: false,
        trackCycles: false,
      }),
      pump(a.uuid, {
        uuid: "far-below",
        serial: "S2",
        installedSeconds: 50 * HOUR,
        installedCycles: 40,
      }),
    ];
    const review = reviewAircraftCorrection(
      s,
      lowered(s, { seconds: -10 * HOUR }),
      NOW,
    );
    expect(review?.carried).toEqual([
      { uuid: "pump", label: "Pump · S1" },
      { uuid: "gauge", label: "Gauge · G9" },
    ]);
  });

  it("names a component by its type alone when it has no serial number", () => {
    const s = demoSnapshot();
    s.management = [pump(s.aircraft[0].uuid, { serial: "" })];
    const review = reviewAircraftCorrection(
      s,
      lowered(s, { cycles: -10 }),
      NOW,
    );
    expect(review?.carried).toEqual([{ uuid: "pump", label: "Pump" }]);
  });

  it("has nothing to preview when the save would be refused", () => {
    const s = demoSnapshot();
    const total = totalSeconds(s.aircraft[0]);
    expect(
      reviewAircraftCorrection(s, lowered(s, { seconds: -total - HOUR }), NOW),
    ).toBeUndefined();
    s.user.active = false;
    expect(reviewAircraftCorrection(s, lowered(s, {}), NOW)).toBeUndefined();
  });

  it("gives the refusal for a save that would leave an inspection unreadable, with no counter changed", () => {
    const s = demoSnapshot();
    s.aircraft[0] = {
      ...s.aircraft[0],
      helicopter: true,
      currentCyclicHobbs: 100 * HOUR,
    };
    s.inspections = [
      {
        ...s.inspections[0],
        aircraftUuid: s.aircraft[0].uuid,
        reference: "Phase 2",
        dueSeconds: 200 * HOUR,
        usageMeter: "collective",
      },
    ];
    expect(reviewAircraftCorrection(s, unticked(s), NOW)).toEqual({
      conflicts: [],
      unchecked: [],
      carried: [],
      refusal:
        "Saving would leave no collective hourmeter reading for the inspections measured on it: Phase 2. Change or remove those inspections under Inspections first, or keep Helicopter selected with a Collective hourmeter reading.",
    });
  });

  // The installation check refuses it, and names no component and nothing to
  // do, so the form leaves it to the save. It runs before the inspections are
  // measured, so an inspection on the collective hourmeter adds no line.
  it("has nothing to preview for the refusal of an installed collective component", () => {
    const s = demoSnapshot();
    s.aircraft[0] = {
      ...s.aircraft[0],
      helicopter: true,
      currentCyclicHobbs: 100 * HOUR,
    };
    s.management = [pump(s.aircraft[0].uuid, { usageMeter: "collective" })];
    expect(reviewAircraftCorrection(s, unticked(s), NOW)).toBeUndefined();
    s.inspections = [
      {
        ...s.inspections[0],
        aircraftUuid: s.aircraft[0].uuid,
        dueSeconds: 200 * HOUR,
        usageMeter: "collective",
      },
    ];
    expect(reviewAircraftCorrection(s, unticked(s), NOW)).toBeUndefined();
  });

  it("has nothing to preview while the form does not parse", () => {
    const s = demoSnapshot();
    expect(
      reviewAircraftCorrection(
        s,
        lowered(s, { cycles: -s.aircraft[0].cycles - 1 }),
        NOW,
      ),
    ).toBeUndefined();
  });

  // Before, one inspection that could not be measured hid the whole caution
  // while the save, which does not measure inspections, went through.
  it("lists what it can and names an inspection that cannot be checked", () => {
    const s = demoSnapshot();
    recordedAtTotals(s);
    s.inspections.push({
      ...s.inspections[0],
      uuid: "gone",
      reference: "Borescope",
      componentUuid: "gone",
    });
    const review = reviewAircraftCorrection(
      s,
      lowered(s, { seconds: -HOUR, landings: -1 }),
      NOW,
    );
    expect(review?.conflicts.map((c) => c.name)).toEqual([
      "Replace the filter",
      "Phase 2",
      "AD 2026-05-05",
    ]);
    expect(review?.unchecked).toEqual(["Borescope"]);
  });

  it("names an inspection that cannot be checked when it is the only record", () => {
    const s = demoSnapshot();
    recordedAtTotals(s);
    s.inspections[0].componentUuid = "gone";
    const review = reviewAircraftCorrection(
      s,
      lowered(s, { seconds: -HOUR }),
      NOW,
    );
    expect(review?.unchecked).toEqual(["Phase 2"]);
    expect(review?.conflicts.map((c) => c.kind)).toEqual(["ad"]);
  });

  it("leaves the workspace as it was", () => {
    const s = demoSnapshot();
    recordedAtTotals(s);
    s.management = [pump(s.aircraft[0].uuid), ...(s.management ?? [])];
    const before = structuredClone(s);
    reviewAircraftCorrection(s, lowered(s, { seconds: -10 * HOUR }), NOW);
    expect(s).toEqual(before);
  });
});
