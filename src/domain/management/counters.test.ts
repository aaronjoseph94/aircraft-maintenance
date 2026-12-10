/**
 * Responsibility: Pins the list of recorded values that corrected aircraft
 *   totals would fall below: what it measures, the order and the one entry
 *   per record, what it leaves alone, the inspections it names as unchecked
 *   (and that any other error is not one of them), and the sentences a
 *   refusal builds from it.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: ./counters, ../adCompliance, ../airworthiness, ../components,
 *   ../model, src/data/demo.ts (fixture).
 */
import { describe, expect, it } from "vitest";
import { demoSnapshot } from "../../data/demo";
import { HOURS_ROUNDING_ALLOWANCE } from "../adCompliance";
import { blankAD, type AD, type ADCompliance } from "../airworthiness";
import type { Component } from "../components";
import { totalSeconds, type Inspection } from "../model";
import { Rejection } from "../rejection";
import {
  assertInspectionsStayMeasurable,
  checkTotals,
  MissingInspectionComponent,
  validateMaintenanceTotals,
} from "./counters";
import type { ManagedRecord } from "./schemas";

const HOUR = 3600;

// N206DF: 2,341.2 hours, 1,894 cycles, 2,194 landings.
const a = demoSnapshot().aircraft[0];
const TOTAL = totalSeconds(a);

// Installed at `installedSeconds` on the aircraft's total time, with 10 hours
// and no cycles since new when it was installed.
function engine(installedSeconds: number): Component {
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
    installedSeconds,
    installedCycles: a.cycles,
    timeSinceNew: 10 * HOUR,
    timeSinceOverhaul: null,
    timeSinceRepair: null,
    cyclesSinceNew: 0,
    serviceDaysBase: 0,
  };
}

function service(lastLandings: number) {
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

function inspection(extra: Partial<Inspection>): Inspection {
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

// An inspection whose field throws a plain error when read: a fault in the
// code or the stored record, not a record that cannot be measured.
function damagedInspection(field: "lastSeconds" | "usageMeter") {
  return Object.defineProperty(inspection({}), field, {
    get() {
      throw new TypeError("damaged record");
    },
  });
}

type Entry = Partial<ADCompliance> & Pick<ADCompliance, "uuid">;

// An AD whose compliance history is `entries`, hours and cycles unset unless
// an entry gives them.
function ad(entries: Entry[], extra: Partial<AD> = {}): AD {
  const record = blankAD(a.uuid);
  record.source = { ...record.source, number: "2026-01-01" };
  record.history = entries.map((entry) => ({
    taskUuid: "task",
    date: "2026-01-01",
    hours: null,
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
    ...entry,
  }));
  return { ...record, ...extra };
}

// Hours `extra` above the aircraft's total time.
const above = (extra: number) => (TOTAL + extra * HOUR) / HOUR;

function refusal(run: () => void) {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(Rejection);
    return (error as Error).message;
  }
  return "saved";
}

describe("checkTotals", () => {
  it("lists installations, then service landings, then inspections, then ADs", () => {
    const records = [engine(TOTAL + HOUR), service(a.landings + 1)];
    const inspections = [inspection({ lastSeconds: TOTAL + HOUR })];
    const ads = [ad([{ uuid: "done", hours: above(1) }])];
    expect(checkTotals(a, records, inspections, ads).conflicts).toEqual([
      {
        kind: "installation",
        name: "",
        measure: "total time",
        value: above(1),
      },
      {
        kind: "service",
        name: "Replace the filter",
        measure: "landings",
        value: a.landings + 1,
      },
      {
        kind: "inspection",
        name: "Phase 2",
        measure: "total time",
        value: above(1),
      },
      {
        kind: "ad",
        name: "AD 2026-01-01",
        measure: "total time",
        value: above(1),
      },
    ]);
  });

  it("names a record once, by its first measure: time, then cycles, then landings", () => {
    const all = inspection({
      lastSeconds: TOTAL + HOUR,
      lastCycles: a.cycles + 1,
      lastLandings: a.landings + 1,
    });
    const measureOf = (i: Inspection) =>
      checkTotals(a, [], [i]).conflicts.map((c) => c.measure);
    expect(measureOf(all)).toEqual(["total time"]);
    expect(measureOf({ ...all, lastSeconds: TOTAL })).toEqual(["cycles"]);
    expect(
      measureOf({ ...all, lastSeconds: TOTAL, lastCycles: a.cycles }),
    ).toEqual(["landings"]);
  });

  it("finds nothing at or above everything recorded", () => {
    const i = inspection({
      lastSeconds: TOTAL,
      lastCycles: a.cycles,
      lastLandings: a.landings,
    });
    const records = [engine(TOTAL), service(a.landings)];
    const complied = ad([
      {
        uuid: "done",
        hours: TOTAL / HOUR,
        cycles: a.cycles,
        landings: a.landings,
      },
    ]);
    expect(checkTotals(a, records, [i], [complied]).conflicts).toEqual([]);
  });

  it("measures a component inspection on its component, named by reference, else description", () => {
    const records = [engine(TOTAL)];
    const onEngine = (extra: Partial<Inspection>) =>
      inspection({ componentUuid: "engine", ...extra });
    expect(
      checkTotals(a, records, [onEngine({ lastSeconds: 11 * HOUR })]).conflicts,
    ).toEqual([
      {
        kind: "inspection",
        name: "Phase 2",
        measure: "component time",
        value: 11,
      },
    ]);
    expect(
      checkTotals(a, records, [
        onEngine({ reference: "", description: "Borescope", lastCycles: 1 }),
      ]).conflicts,
    ).toEqual([
      {
        kind: "inspection",
        name: "Borescope",
        measure: "component cycles",
        value: 1,
      },
    ]);
    expect(
      checkTotals(a, records, [onEngine({ lastSeconds: 10 * HOUR })]).conflicts,
    ).toEqual([]);
  });

  it("names an AD by its highest recorded value on the first measure the totals fall below", () => {
    const entries: Entry[] = [
      { uuid: "first", hours: above(1), cycles: a.cycles + 9 },
      { uuid: "second", hours: above(3), cycles: null },
    ];
    expect(checkTotals(a, [], [], [ad(entries)]).conflicts).toEqual([
      {
        kind: "ad",
        name: "AD 2026-01-01",
        measure: "total time",
        value: above(3),
      },
    ]);
    const cycles = ad([{ uuid: "c", cycles: a.cycles + 9 }]);
    expect(checkTotals(a, [], [], [cycles]).conflicts).toMatchObject([
      { measure: "cycles", value: a.cycles + 9 },
    ]);
    const landings = ad([{ uuid: "l", landings: a.landings + 1 }]);
    expect(checkTotals(a, [], [], [landings]).conflicts).toMatchObject([
      { measure: "landings", value: a.landings + 1 },
    ]);
  });

  it("measures an AD by the entry that corrects another", () => {
    const entries: Entry[] = [
      { uuid: "original", hours: above(5) },
      { uuid: "fix", corrects: "original", hours: above(-1) },
    ];
    expect(checkTotals(a, [], [], [ad(entries)]).conflicts).toEqual([]);
  });

  // Totals are shown to 0.1 h, so a compliance copied from the screen may sit
  // up to 0.05 h above the stored seconds.
  it("allows an AD compliance up to the rounding allowance above total time", () => {
    const edge = TOTAL / HOUR + HOURS_ROUNDING_ALLOWANCE;
    const at = (hours: number) => [ad([{ uuid: "done", hours }])];
    expect(checkTotals(a, [], [], at(edge)).conflicts).toEqual([]);
    expect(checkTotals(a, [], [], at(edge + 0.01)).conflicts).toHaveLength(1);
  });

  // A correction moves a component's baseline with the aircraft, so the
  // component's own AD is the component's to keep.
  it("leaves out another aircraft's inspections and ADs and a component's AD", () => {
    const high = [{ uuid: "done", hours: above(100) }];
    const elsewhere = { aircraftUuid: "elsewhere" };
    expect(
      checkTotals(
        a,
        [engine(TOTAL)],
        [inspection({ ...elsewhere, lastSeconds: TOTAL + HOUR })],
        [ad(high, { componentUuid: "engine" }), ad(high, elsewhere)],
      ).conflicts,
    ).toEqual([]);
  });

  // Another aircraft's totals are not this correction's to disturb, and its
  // flight reviews must not be refused for them.
  it("leaves out another aircraft's service requirements and installed components", () => {
    const elsewhere = { aircraftUuid: "elsewhere" };
    const records = [
      { ...engine(TOTAL + HOUR), ...elsewhere },
      { ...service(a.landings + 1), ...elsewhere },
    ] as ManagedRecord[];
    expect(checkTotals(a, records, []).conflicts).toEqual([]);
    expect(
      checkTotals(a, [engine(TOTAL + HOUR), service(a.landings + 1)], [])
        .conflicts,
    ).toHaveLength(2);
  });

  it("leaves out a service requirement that counts another aircraft's landings", () => {
    const counted = {
      ...service(a.landings + 1),
      landingReferenceAircraftUuid: "elsewhere",
    } as ManagedRecord;
    expect(checkTotals(a, [counted], []).conflicts).toEqual([]);
  });

  it("names an installation by its time, then its cycles", () => {
    const both = { ...engine(TOTAL + HOUR), installedCycles: a.cycles + 1 };
    const measureOf = (c: Component) =>
      checkTotals(a, [c], []).conflicts.map((conflict) => conflict.measure);
    expect(measureOf(both)).toEqual(["total time"]);
    expect(measureOf({ ...both, installedSeconds: TOTAL })).toEqual(["cycles"]);
  });

  it("names an AD recorded above in cycles and landings by its cycles", () => {
    const both = ad([
      { uuid: "done", cycles: a.cycles + 9, landings: a.landings + 1 },
    ]);
    expect(checkTotals(a, [], [], [both]).conflicts).toEqual([
      {
        kind: "ad",
        name: "AD 2026-01-01",
        measure: "cycles",
        value: a.cycles + 9,
      },
    ]);
  });
});

describe("checkTotals unchecked inspections", () => {
  const gone = (extra: Partial<Inspection> = {}) =>
    inspection({
      uuid: "gone",
      reference: "Borescope",
      componentUuid: "gone",
      ...extra,
    });

  it("names an inspection that cannot be measured and still lists every other conflict", () => {
    const records = [engine(TOTAL + HOUR), service(a.landings + 1)];
    const phase = inspection({ lastSeconds: TOTAL + HOUR });
    const ads = [ad([{ uuid: "done", hours: above(1) }])];
    const check = checkTotals(a, records, [gone(), phase], ads);
    expect(check.unchecked).toEqual(["Borescope"]);
    expect(check.conflicts.map((c) => [c.kind, c.name])).toEqual([
      ["installation", ""],
      ["service", "Replace the filter"],
      ["inspection", "Phase 2"],
      ["ad", "AD 2026-01-01"],
    ]);
  });

  it("names each such inspection in the order given, by reference, else description", () => {
    const check = checkTotals(
      a,
      [],
      [
        gone(),
        gone({ uuid: "g2", reference: "", description: "Phase inspection" }),
      ],
    );
    expect(check).toEqual({
      conflicts: [],
      unchecked: ["Borescope", "Phase inspection"],
    });
  });

  it("does not name another aircraft's inspection, which a correction never measures", () => {
    const check = checkTotals(a, [], [gone({ aircraftUuid: "elsewhere" })]);
    expect(check).toEqual({ conflicts: [], unchecked: [] });
  });

  it("names nothing when every inspection can be measured", () => {
    expect(checkTotals(a, [engine(TOTAL)], [inspection({})]).unchecked).toEqual(
      [],
    );
  });

  it("sets aside an inspection on a collective hourmeter the aircraft lacks, as it does a missing component", () => {
    const unread = inspection({
      usageMeter: "collective",
      dueSeconds: TOTAL + HOUR,
    });
    expect(checkTotals(a, [], [unread]).unchecked).toEqual(["Phase 2"]);
  });

  it("lets any other error through, so a fault is never taken for a record that cannot be measured", () => {
    const damaged = damagedInspection("lastSeconds");
    expect(() => checkTotals(a, [], [damaged])).toThrow(TypeError);
    expect(() => checkTotals(a, [], [damaged])).toThrow("damaged record");
  });
});

describe("assertInspectionsStayMeasurable", () => {
  it("lets any other error through, so a fault is never taken for an unreadable inspection", () => {
    const damaged = damagedInspection("usageMeter");
    const stored = { aircraft: a, records: [] };
    expect(() =>
      assertInspectionsStayMeasurable([damaged], stored, stored),
    ).toThrow("damaged record");
  });
});

describe("validateMaintenanceTotals", () => {
  it("refuses on the first conflict, in the order the list gives", () => {
    const records = [engine(TOTAL + HOUR), service(a.landings + 1)];
    const inspections = [inspection({ lastSeconds: TOTAL + HOUR })];
    const ads = [ad([{ uuid: "done", hours: above(1) }])];
    const message = (r: ManagedRecord[], i: Inspection[], d: AD[]) =>
      refusal(() => validateMaintenanceTotals(a, r, i, d));
    expect(message(records, inspections, ads)).toBe(
      "Correction would move aircraft totals before a component installation.",
    );
    expect(message(records.slice(1), inspections, ads)).toBe(
      "Correction would move landings below the last compliance of Replace the filter (2,195 landings).",
    );
    expect(message([], inspections, ads)).toBe(
      "Correction would move total time below the last compliance of Phase 2 (2,342.2 hours).",
    );
    expect(message([], [], ads)).toBe(
      "Correction would move total time below the last compliance of AD 2026-01-01 (2,342.2 hours).",
    );
    expect(message([], [], [])).toBe("saved");
  });

  it("names the record, the measure and the value, with thousands separators", () => {
    const earlier = { ...a, cycles: 5000, currentHobbs: 1000 * HOUR };
    const check = (i: Inspection) =>
      refusal(() => validateMaintenanceTotals(earlier, [], [i]));
    expect(check(inspection({ lastCycles: 5400 }))).toBe(
      "Correction would move cycles below the last compliance of Phase 2 (5,400 cycles).",
    );
    expect(
      check(inspection({ reference: "", lastSeconds: 1234.5 * HOUR })),
    ).toBe(
      "Correction would move total time below the last compliance of Phase inspection (1,234.5 hours).",
    );
  });

  // The check always stopped at the first conflict, so a later record that
  // cannot be measured is never read.
  it("reads no record after the one that decides", () => {
    const records = [engine(TOTAL + HOUR)];
    const missing = [inspection({ componentUuid: "gone" })];
    expect(refusal(() => validateMaintenanceTotals(a, records, missing))).toBe(
      "Correction would move aircraft totals before a component installation.",
    );
    expect(() => validateMaintenanceTotals(a, [], missing)).toThrow(
      MissingInspectionComponent,
    );
  });
});
