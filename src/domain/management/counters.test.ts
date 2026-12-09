/**
 * Responsibility: Pins the check that corrected aircraft totals stay after
 *   recorded maintenance: what it measures, the order it reports in, and
 *   what it leaves alone.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: ./counters, ../adCompliance, ../airworthiness, ../components,
 *   ../model, src/data/demo.ts (fixture).
 */
import { describe, expect, it } from "vitest";
import { demoSnapshot } from "../../data/demo";
import { HOURS_ROUNDING_ALLOWANCE } from "../adCompliance";
import { blankAD, type AD } from "../airworthiness";
import type { Component } from "../components";
import { totalSeconds, type Aircraft, type Inspection } from "../model";
import { Rejection } from "../rejection";
import { validateMaintenanceTotals } from "./counters";
import type { ManagedRecord } from "./schemas";

const HOUR = 3600;

const aircraft = () => demoSnapshot().aircraft[0];

// Installed at `readingHours` on the aircraft's total time, 10 hours since
// new when installed.
function installedComponent(
  a: Aircraft,
  readingHours: number,
  extra: Partial<Component> = {},
): Component {
  return {
    uuid: "engine",
    version: 1,
    kind: "component",
    aircraftUuid: a.uuid,
    componentType: "Engine",
    partNumber: "PN",
    serial: "SN",
    manufacturer: "",
    notes: "",
    trackTime: true,
    trackCycles: true,
    trackCalendar: false,
    installed: true,
    installPosition: "MAIN",
    installedDate: "2026-01-01",
    installedSeconds: readingHours * HOUR,
    installedCycles: 0,
    timeSinceNew: 10 * HOUR,
    timeSinceOverhaul: null,
    timeSinceRepair: null,
    cyclesSinceNew: 0,
    serviceDaysBase: 0,
    ...extra,
  };
}

function landingRequirement(a: Aircraft, lastLandings: number) {
  return {
    uuid: "service",
    version: 1,
    kind: "componentRequirement",
    componentUuid: "engine",
    aircraftUuid: a.uuid,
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

function inspectionOf(a: Aircraft, extra: Partial<Inspection>): Inspection {
  return {
    uuid: "phase",
    version: 1,
    aircraftUuid: a.uuid,
    reference: "Phase 2",
    description: "Phase inspection",
    materials: "",
    archived: false,
    ...extra,
  };
}

function adWithHistory(
  a: Aircraft,
  entry: { hours: number | null; cycles: number | null },
  extra: Partial<AD> = {},
): AD {
  const ad = blankAD(a.uuid);
  ad.source = { ...ad.source, number: "2026-01-01" };
  ad.history = [
    {
      uuid: "done",
      taskUuid: "task",
      date: "2026-01-01",
      ...entry,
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
  return { ...ad, ...extra };
}

describe("validateMaintenanceTotals", () => {
  // Characterizes current behaviour: the first of installation, service
  // landings, inspections and ADs decides the message.
  it("reports an installation, then service landings, then an inspection, then an AD", () => {
    const a = aircraft();
    const records = [
      installedComponent(a, totalSeconds(a) / HOUR + 1),
      landingRequirement(a, a.landings + 1),
    ];
    const inspections = [
      inspectionOf(a, { lastSeconds: totalSeconds(a) + HOUR }),
    ];
    const ads = [
      adWithHistory(a, { hours: totalSeconds(a) / HOUR + 1, cycles: null }),
    ];
    const message = (r: ManagedRecord[], i: Inspection[], d: AD[]) => {
      try {
        validateMaintenanceTotals(a, r, i, d);
      } catch (error) {
        expect(error).toBeInstanceOf(Rejection);
        return (error as Error).message;
      }
      return "saved";
    };
    expect(message(records, inspections, ads)).toBe(
      "Correction would move aircraft totals before a component installation.",
    );
    expect(message(records.slice(1), inspections, ads)).toBe(
      "Correction would move landings before recorded service compliance.",
    );
    expect(message([], inspections, ads)).toBe(
      "Correction would move usage before recorded inspection compliance.",
    );
    expect(message([], [], ads)).toBe(
      "Correction would move usage before the recorded compliance of AD 2026-01-01.",
    );
    expect(message([], [], [])).toBe("saved");
  });

  // Characterizes current behaviour: totals are shown to 0.1 h, so a
  // compliance copied from the screen may sit 0.05 h above the stored seconds.
  it("accepts an AD compliance within the rounding allowance above total time", () => {
    const a = aircraft();
    const edge = totalSeconds(a) / HOUR + HOURS_ROUNDING_ALLOWANCE;
    expect(() =>
      validateMaintenanceTotals(
        a,
        [],
        [],
        [adWithHistory(a, { hours: edge, cycles: null })],
      ),
    ).not.toThrow();
    expect(() =>
      validateMaintenanceTotals(
        a,
        [],
        [],
        [adWithHistory(a, { hours: edge + 0.01, cycles: null })],
      ),
    ).toThrow("recorded compliance of AD 2026-01-01");
  });

  // Characterizes current behaviour: a correction moves component baselines
  // with the aircraft, so a component's AD is the component's to keep.
  it("skips a component's AD and another aircraft's AD", () => {
    const a = aircraft();
    const high = { hours: totalSeconds(a) / HOUR + 100, cycles: null };
    const onComponent = adWithHistory(a, high, { componentUuid: "engine" });
    const elsewhere = adWithHistory(a, high, { aircraftUuid: "elsewhere" });
    expect(() =>
      validateMaintenanceTotals(a, [], [], [onComponent, elsewhere]),
    ).not.toThrow();
  });

  // Characterizes current behaviour: a component inspection is measured on
  // the component's usage since new, not on the aircraft's totals.
  it("measures a component inspection on its component", () => {
    const a = aircraft();
    const engine = installedComponent(a, totalSeconds(a) / HOUR);
    const onComponent = (lastSeconds: number) =>
      inspectionOf(a, { componentUuid: "engine", lastSeconds });
    expect(() =>
      validateMaintenanceTotals(a, [engine], [onComponent(10 * HOUR)]),
    ).not.toThrow();
    expect(() =>
      validateMaintenanceTotals(a, [engine], [onComponent(11 * HOUR)]),
    ).toThrow(
      "Correction would move usage before recorded inspection compliance.",
    );
  });
});
