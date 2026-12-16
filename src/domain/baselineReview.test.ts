/**
 * Responsibility: Pins which recorded compliance a component's new usage
 *   falls below: a requirement on its own time basis, an AD on what its
 *   component tracks and within the hours rounding allowance, an inspection;
 *   their order, that an unreadable component lists nothing, and that the
 *   review of a baseline command reads the usage the command would store.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/domain/baselineReview.ts, airworthiness.ts, components.ts,
 *   model.ts, src/data/demo.ts, tests/fixtures/workOrders.ts.
 */
import { describe, expect, it } from "vitest";
import { workOrderComponent } from "../../tests/fixtures/workOrders";
import { demoSnapshot } from "../data/demo";
import { blankAD, type AD, type ADCompliance } from "./airworthiness";
import { complianceAboveBaseline, reviewBaseline } from "./baselineReview";
import {
  requirementSchema,
  type Component,
  type ComponentRequirement,
} from "./components";
import type { CommandOf } from "./management/schemas";
import { totalSeconds, type Inspection, type Snapshot } from "./model";

const HOUR = 3600;
const NOW = Date.parse("2026-11-10T15:00:00Z");

// A stored engine, so its usage is exactly what the baseline says.
function engineAt(hours: number, cycles: number): Component {
  return {
    ...workOrderComponent(),
    installed: false,
    aircraftUuid: "",
    partsLocation: "Shelf 1",
    timeSinceNew: hours * HOUR,
    timeSinceOverhaul: null,
    timeSinceRepair: null,
    cyclesSinceNew: cycles,
  };
}

function requirement(uuid: string, last: object): ComponentRequirement {
  return requirementSchema.parse({
    uuid,
    kind: "componentRequirement",
    version: 1,
    componentUuid: "engine",
    aircraftUuid: "",
    requirementType: "Inspection Requirement",
    description: `Requirement ${uuid}`,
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

const entry = (
  hours: number | null,
  cycles: number | null,
  over: Partial<ADCompliance> = {},
): ADCompliance => ({
  uuid: crypto.randomUUID(),
  taskUuid: crypto.randomUUID(),
  date: "2026-11-01",
  hours,
  cycles,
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
});

function ad(number: string, history: ADCompliance[], uuid = number): AD {
  const record = blankAD("demo-206", "Engine");
  return {
    ...record,
    uuid,
    componentUuid: "engine",
    source: { ...record.source, number },
    history,
  };
}

function inspection(uuid: string, over: Partial<Inspection>): Inspection {
  return {
    uuid,
    version: 1,
    aircraftUuid: "demo-206",
    componentUuid: "engine",
    reference: uuid,
    description: `Check ${uuid}`,
    materials: "",
    archived: false,
    ...over,
  };
}

function snapshot(records: {
  requirements?: ComponentRequirement[];
  ads?: AD[];
  inspections?: Inspection[];
}): Snapshot {
  const s = demoSnapshot();
  s.management = [workOrderComponent(), ...(records.requirements ?? [])];
  s.airworthiness = records.ads ?? [];
  s.inspections = records.inspections ?? [];
  return s;
}

const above = (s: Snapshot, next: Component) =>
  complianceAboveBaseline(s, next, NOW);

describe("complianceAboveBaseline", () => {
  it("lists nothing when no record is above the component's usage", () => {
    const s = snapshot({
      requirements: [
        requirement("r", { lastSeconds: 480 * HOUR, lastCycles: 380 }),
      ],
      ads: [ad("2026-01-01", [entry(480, 380)])],
      inspections: [
        inspection("i", { lastSeconds: 480 * HOUR, lastCycles: 380 }),
      ],
    });
    expect(above(s, engineAt(480, 390))).toEqual([]);
  });

  describe("a requirement", () => {
    it("is listed by its description, on hours", () => {
      const s = snapshot({
        requirements: [requirement("r", { lastSeconds: 480 * HOUR })],
      });
      expect(above(s, engineAt(300, 390))).toEqual([
        {
          kind: "requirement",
          uuid: "r",
          name: "Requirement r",
          measure: "hours",
        },
      ]);
    });

    it("is listed on cycles when only its cycles are above", () => {
      const s = snapshot({
        requirements: [requirement("r", { lastCycles: 395 })],
      });
      expect(above(s, engineAt(490, 390))).toMatchObject([
        { uuid: "r", measure: "cycles" },
      ]);
    });

    it("names hours when hours and cycles are both above", () => {
      const s = snapshot({
        requirements: [
          requirement("r", { lastSeconds: 480 * HOUR, lastCycles: 395 }),
        ],
      });
      expect(above(s, engineAt(300, 390))).toMatchObject([
        { measure: "hours" },
      ]);
    });

    it("is measured on its own time basis", () => {
      const s = snapshot({
        requirements: [
          requirement("tso", { timeBasis: "TSO", lastSeconds: 50 * HOUR }),
          requirement("tsn", { lastSeconds: 400 * HOUR }),
        ],
      });
      const next = { ...engineAt(450, 390), timeSinceOverhaul: 10 * HOUR };
      expect(above(s, next).map((r) => r.uuid)).toEqual(["tso"]);
    });

    it("counts hours on a basis the component has no reading for as above it", () => {
      const s = snapshot({
        requirements: [
          requirement("tso", { timeBasis: "TSO", lastSeconds: 50 * HOUR }),
        ],
      });
      expect(above(s, engineAt(450, 390))).toMatchObject([
        { uuid: "tso", measure: "hours" },
      ]);
    });
  });

  describe("a component AD", () => {
    it("is listed by its number, on hours", () => {
      const s = snapshot({ ads: [ad("2026-01-01", [entry(480, 380)])] });
      expect(above(s, engineAt(300, 390))).toEqual([
        {
          kind: "ad",
          uuid: "2026-01-01",
          name: "2026-01-01",
          measure: "hours",
        },
      ]);
    });

    it("allows the hours rounding allowance and lists a record just over it", () => {
      const within = snapshot({ ads: [ad("a", [entry(480.04, null)])] });
      const over = snapshot({ ads: [ad("a", [entry(480.06, null)])] });
      expect(above(within, engineAt(480, 390))).toEqual([]);
      expect(above(over, engineAt(480, 390))).toMatchObject([
        { kind: "ad", measure: "hours" },
      ]);
    });

    it("is listed on cycles when only its cycles are above", () => {
      const s = snapshot({ ads: [ad("a", [entry(100, 395)])] });
      expect(above(s, engineAt(490, 390))).toMatchObject([
        { kind: "ad", measure: "cycles" },
      ]);
    });

    it("names hours when hours and cycles are both above", () => {
      const s = snapshot({ ads: [ad("a", [entry(480, 395)])] });
      expect(above(s, engineAt(300, 390))).toMatchObject([
        { measure: "hours" },
      ]);
    });

    it("counts only what the component tracks", () => {
      const s = snapshot({ ads: [ad("a", [entry(480, 395)])] });
      const noTime = { ...engineAt(300, 390), trackTime: false };
      const noCycles = { ...engineAt(490, 390), trackCycles: false };
      expect(above(s, noTime)).toMatchObject([{ measure: "cycles" }]);
      expect(above(s, noCycles)).toEqual([]);
      expect(above(s, { ...noTime, trackCycles: false })).toEqual([]);
    });

    it("reads the compliance as corrected", () => {
      const original = entry(480, null);
      const correction = entry(300, null, { corrects: original.uuid });
      const s = snapshot({ ads: [ad("a", [original, correction])] });
      expect(above(s, engineAt(400, 390))).toEqual([]);
    });
  });

  describe("an inspection", () => {
    it("is listed by its reference, on hours", () => {
      const s = snapshot({
        inspections: [inspection("i", { lastSeconds: 480 * HOUR })],
      });
      expect(above(s, engineAt(300, 390))).toEqual([
        { kind: "inspection", uuid: "i", name: "i", measure: "hours" },
      ]);
    });

    it("is listed by its description when it has no reference", () => {
      const s = snapshot({
        inspections: [inspection("i", { reference: " ", lastCycles: 395 })],
      });
      expect(above(s, engineAt(490, 390))).toEqual([
        { kind: "inspection", uuid: "i", name: "Check i", measure: "cycles" },
      ]);
    });

    it("names hours when hours and cycles are both above", () => {
      const s = snapshot({
        inspections: [
          inspection("i", { lastSeconds: 480 * HOUR, lastCycles: 395 }),
        ],
      });
      expect(above(s, engineAt(300, 390))).toMatchObject([
        { measure: "hours" },
      ]);
    });

    it("is not listed without recorded compliance", () => {
      const s = snapshot({ inspections: [inspection("i", {})] });
      expect(above(s, engineAt(0, 0))).toEqual([]);
    });
  });

  it("lists requirements in snapshot order, then ADs, then inspections", () => {
    const s = snapshot({
      requirements: [
        requirement("r2", { lastSeconds: 480 * HOUR }),
        requirement("r1", { lastSeconds: 480 * HOUR }),
      ],
      ads: [ad("a2", [entry(480, null)]), ad("a1", [entry(480, null)])],
      inspections: [
        inspection("i2", { lastSeconds: 480 * HOUR }),
        inspection("i1", { lastSeconds: 480 * HOUR }),
      ],
    });
    expect(above(s, engineAt(300, 390)).map((r) => r.uuid)).toEqual([
      "r2",
      "r1",
      "a2",
      "a1",
      "i2",
      "i1",
    ]);
  });

  it("ignores another component's records", () => {
    const s = snapshot({
      requirements: [
        {
          ...requirement("r", { lastSeconds: 480 * HOUR }),
          componentUuid: "other",
        },
      ],
      ads: [{ ...ad("a", [entry(480, null)]), componentUuid: "other" }],
      inspections: [
        inspection("i", { componentUuid: "other", lastSeconds: 480 * HOUR }),
      ],
    });
    expect(above(s, engineAt(300, 390))).toEqual([]);
  });

  describe("reading the component's usage", () => {
    const aircraft = demoSnapshot().aircraft[0];
    const installed = (over: Partial<Component>): Component => ({
      ...workOrderComponent(),
      ...over,
    });

    it("lists nothing when the aircraft reads below the installation baseline", () => {
      const s = snapshot({
        requirements: [requirement("r", { lastSeconds: 480 * HOUR })],
      });
      const unreadable = installed({
        installedSeconds: totalSeconds(aircraft) + 1,
      });
      expect(above(s, unreadable)).toEqual([]);
    });

    it("reads the usage only when a record could be above it", () => {
      const s = snapshot({ requirements: [requirement("r", {})] });
      s.aircraft = [];
      expect(above(s, installed({}))).toEqual([]);
      s.management = [
        workOrderComponent(),
        requirement("r", { lastSeconds: 1 }),
      ];
      expect(() => above(s, installed({}))).toThrow(
        "Installed aircraft not found.",
      );
    });
  });
});

describe("reviewBaseline", () => {
  const aircraft = demoSnapshot().aircraft[0];
  const command = (
    over: Partial<CommandOf<"component.baseline">>,
  ): CommandOf<"component.baseline"> => ({
    action: "component.baseline",
    requestUuid: crypto.randomUUID(),
    reason: "Verified against the engine logbook",
    uuid: "engine",
    version: 0,
    installedSeconds: totalSeconds(aircraft),
    installedCycles: aircraft.cycles,
    timeSinceNew: 300 * HOUR,
    timeSinceOverhaul: null,
    timeSinceRepair: null,
    cyclesSinceNew: 390,
    serviceDaysBase: 0,
    ...over,
  });
  const withRequirement = () =>
    snapshot({ requirements: [requirement("r", { lastSeconds: 480 * HOUR })] });

  it("lists what the command leaves above the usage it would store", () => {
    const s = withRequirement();
    expect(
      reviewBaseline(s, workOrderComponent(), command({}), NOW),
    ).toMatchObject([{ kind: "requirement", uuid: "r", measure: "hours" }]);
    expect(
      reviewBaseline(
        s,
        workOrderComponent(),
        command({ timeSinceNew: 480 * HOUR }),
        NOW,
      ),
    ).toEqual([]);
  });

  it("counts the hours flown since the installation reading the command gives", () => {
    const s = withRequirement();
    const flown = command({
      installedSeconds: totalSeconds(aircraft) - 200 * HOUR,
    });
    expect(reviewBaseline(s, workOrderComponent(), flown, NOW)).toEqual([]);
  });
});
