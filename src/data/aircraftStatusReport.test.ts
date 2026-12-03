/**
 * Responsibility: Pins the aircraft status sheet: header and footer, warning
 *   colors, printable text, component fallbacks and the Form 337 notes.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/data/aircraftStatusReport.ts, src/data/demo.ts,
 *   src/domain/airworthiness.ts, src/domain/components.ts,
 *   tests/fixtures/pdfText.ts (PDF readers).
 */
// @vitest-environment node
import { expect, it } from "vitest";
import { aircraftStatusReport } from "./aircraftStatusReport";
import { demoSnapshot } from "./demo";
import { blankAD, blankADTask } from "../domain/airworthiness";
import { componentSchema } from "../domain/components";
import { totalSeconds, type Snapshot } from "../domain/model";
import { pdfColoredRuns, pdfLines } from "../../tests/fixtures/pdfText";

const NOW = new Date("2026-06-15T09:30:00Z");
const RED = "#a52323";
const AMBER = "#865300";
const INK = "#1c2430";

function report(s: Snapshot) {
  return aircraftStatusReport(s, s.aircraft[0].uuid, NOW);
}

async function colorsOf(s: Snapshot) {
  const runs = await pdfColoredRuns(report(s));
  return (text: string) => runs.find((run) => run.text === text)?.color;
}

function component(s: Snapshot, over: object) {
  const a = s.aircraft[0];
  return componentSchema.parse({
    uuid: "c",
    kind: "component",
    version: 1,
    aircraftUuid: a.uuid,
    componentType: "Prop—Hartzell ü",
    partNumber: "PN",
    serial: "SN",
    manufacturer: "",
    notes: "",
    trackTime: true,
    trackCycles: true,
    trackCalendar: true,
    installed: true,
    installedDate: "2026-01-01",
    installedSeconds: totalSeconds(a),
    installedCycles: a.cycles,
    timeSinceNew: 0,
    timeSinceOverhaul: null,
    timeSinceRepair: null,
    cyclesSinceNew: 0,
    serviceDaysBase: 0,
    ...over,
  });
}

it("prints the generated time to the minute in UTC, dropping seconds", async () => {
  const s = demoSnapshot();
  const late = new Date("2026-06-15T23:59:59.999Z");
  const lines = await pdfLines(
    aircraftStatusReport(s, s.aircraft[0].uuid, late),
  );
  expect(lines).toContain("Generated 2026-06-15 23:59 UTC");
});

it("heads and footers every page and refuses an unknown aircraft", async () => {
  const pdf = report(demoSnapshot());
  const lines = await pdfLines(pdf);
  const pages = pdf.getNumberOfPages();
  expect(lines).toContain("Generated 2026-06-15 09:30 UTC");
  expect(lines).toContain(`N206DF | Page ${pages} of ${pages}`);
  expect(
    lines.some((line) => line.endsWith("not a maintenance release.")),
  ).toBe(true);
  expect(() => aircraftStatusReport(demoSnapshot(), "x")).toThrow(
    "Aircraft not found.",
  );
});

it("prints negative remaining values red and reviews amber", async () => {
  const s = demoSnapshot();
  const a = s.aircraft[0];
  s.inspections = [
    {
      uuid: "i",
      aircraftUuid: a.uuid,
      reference: "50-HR",
      description: "",
      dueSeconds: totalSeconds(a) - 3600 * 2,
    },
  ];
  s.airworthiness = [blankAD(a.uuid)];
  const colorOf = await colorsOf(s);
  expect(colorOf("-2.0")).toBe(RED);
  expect(colorOf("Needs review")).toBe(AMBER);
});

it("colors a status by its value and leaves words in other cells in ink", async () => {
  const s = demoSnapshot();
  const a = s.aircraft[0];
  s.inspections = [];
  s.airworthiness = [
    {
      ...blankAD(a.uuid),
      applicability: "Applicable",
      reviewRequired: false,
      tasks: [{ ...blankADTask(), dueDate: "2026-06-20" }],
    },
  ];
  s.discrepancies = [
    {
      uuid: "report",
      aircraftUuid: a.uuid,
      description: "Oil change overdue",
      status: "open",
      authorId: "pilot",
      createdAt: NOW.getTime(),
      grounding: true,
    },
  ];
  const colorOf = await colorsOf(s);
  expect(colorOf("Due soon")).toBe(AMBER);
  expect(colorOf("Grounded")).toBe(RED);
  expect(colorOf("Open: grounds the aircraft")).toBe(RED);
  expect(colorOf("Oil change overdue")).toBe(INK);
});

it("prints text as ASCII and flags component times it cannot compute", async () => {
  const s = demoSnapshot();
  const after = totalSeconds(s.aircraft[0]) + 3600;
  s.management = [component(s, { installedSeconds: after })];
  const lines = await pdfLines(report(s));
  expect(lines).toContain("Prop-Hartzell");
  expect(lines.filter((line) => line === "Review")).toHaveLength(4);
  s.management = [component(s, { trackTime: false, trackCycles: false })];
  const untracked = await pdfLines(report(s));
  expect(untracked.filter((line) => line === "Not tracked")).toHaveLength(4);
});

it("lists current Form 337 copies and counts archived ones", async () => {
  const s = demoSnapshot();
  const file = (name: string, archivedAt?: number) => ({
    uuid: name,
    aircraftUuid: s.aircraft[0].uuid,
    category: "form-337" as const,
    name,
    type: "application/pdf",
    size: 2049,
    uploadedAt: 0,
    url: "",
    archivedAt,
  });
  s.aircraftFiles = [file("current.pdf"), file("old.pdf", 1)];
  const lines = await pdfLines(report(s));
  expect(lines).toContain("current.pdf");
  expect(lines).toContain("3 KB");
  expect(lines).not.toContain("old.pdf");
  expect(lines.join(" ")).toContain("1 archived Form 337 copy is not listed.");
  s.aircraftFiles.push(file("older.pdf", 2));
  expect((await pdfLines(report(s))).join(" ")).toContain(
    "2 archived Form 337 copies are",
  );
});
