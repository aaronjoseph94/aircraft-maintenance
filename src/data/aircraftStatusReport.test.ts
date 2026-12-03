/**
 * Responsibility: Pins the aircraft status sheet: header (the organization
 *   whole at the field maximums) and footer, warning colors, printable text,
 *   component fallbacks and the Form 337 notes.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/data/aircraftStatusReport.ts, src/data/demo.ts,
 *   src/domain/airworthiness.ts, src/domain/components.ts,
 *   tests/fixtures (pdfText, pdfRuns: PDF readers).
 */
// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { aircraftStatusReport } from "./aircraftStatusReport";
import { demoSnapshot } from "./demo";
import { blankAD, blankADTask } from "../domain/airworthiness";
import { componentSchema } from "../domain/components";
import { totalSeconds, type Snapshot } from "../domain/model";
import {
  pdfColoredRuns,
  pdfLines,
  serveDejaVuFont,
} from "../../tests/fixtures/pdfText";
import {
  bandHeight,
  expectApart,
  expectInBand,
  linesOf,
  MAX_ORGANIZATION_LINE,
  MAX_CERTIFICATE,
  MAX_NAME,
  pageRuns,
  runOf,
} from "../../tests/fixtures/pdfRuns";

const NOW = new Date("2026-06-15T09:30:00Z");
const RED = "#a52323";
const AMBER = "#865300";
const INK = "#1c2430";
const IDENTITY = { name: "Skyline", certificateNumber: "SKY123" };

beforeEach(serveDejaVuFont);
afterEach(() => {
  vi.unstubAllGlobals();
});

function report(s: Snapshot) {
  return aircraftStatusReport(s, s.aircraft[0].uuid, IDENTITY, NOW);
}

async function colorsOf(s: Snapshot) {
  const runs = await pdfColoredRuns(await report(s));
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
    await aircraftStatusReport(s, s.aircraft[0].uuid, IDENTITY, late),
  );
  expect(lines).toContain("Generated 2026-06-15 23:59 UTC");
});

it("heads and footers every page and refuses an unknown aircraft", async () => {
  const pdf = await report(demoSnapshot());
  const lines = await pdfLines(pdf);
  const pages = pdf.getNumberOfPages();
  expect(lines).toContain("Generated 2026-06-15 09:30 UTC");
  expect(lines).toContain(`N206DF | Page ${pages} of ${pages}`);
  expect(
    lines.some((line) => line.endsWith("not a maintenance release.")),
  ).toBe(true);
  await expect(
    aircraftStatusReport(demoSnapshot(), "x", IDENTITY),
  ).rejects.toThrow("Aircraft not found.");
});

it("names the organization with its certificate number on the band", async () => {
  const runs = await pageRuns(await report(demoSnapshot()));
  const organization = runOf(runs, "Skyline, certificate number SKY123");
  expect(organization.top).toBe(
    runOf(runs, "N206DF | AIRCRAFT STATUS SHEET").top,
  );
  expect(runOf(runs, "Generated 2026-06-15 09:30 UTC").top).toBeGreaterThan(
    organization.top,
  );
});

it("keeps every band line whole, apart and inside the band at the field maximums", async () => {
  const s = demoSnapshot();
  const a = s.aircraft[0];
  a.make = "de Havilland Canada";
  a.model = "DHC-6-300 Twin Otter Series 400 Guardian";
  a.serial = "1234567890-ABCDEFG";
  const pdf = await aircraftStatusReport(
    s,
    a.uuid,
    { name: MAX_NAME, certificateNumber: MAX_CERTIFICATE },
    NOW,
  );
  const runs = await pageRuns(pdf);
  const band = bandHeight(pdf);
  const inBand = runs.filter((run) => run.top < band);
  for (const text of [
    `${a.registration} | AIRCRAFT STATUS SHEET`,
    `${a.make} ${a.model} | S/N ${a.serial}`,
    "Generated 2026-06-15 09:30 UTC",
    MAX_ORGANIZATION_LINE,
  ])
    expect(linesOf(inBand, text)).toBe(text);
  for (const run of inBand) expectInBand(run, pdf, band);
  expectApart(inBand);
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

it("prints dashes and accents as written and flags component times it cannot compute", async () => {
  const s = demoSnapshot();
  const after = totalSeconds(s.aircraft[0]) + 3600;
  s.management = [component(s, { installedSeconds: after })];
  const lines = await pdfLines(await report(s));
  expect(lines).toContain("Prop—Hartzell ü");
  expect(lines.filter((line) => line === "Review")).toHaveLength(4);
  s.management = [component(s, { trackTime: false, trackCycles: false })];
  const untracked = await pdfLines(await report(s));
  expect(untracked.filter((line) => line === "Not tracked")).toHaveLength(4);
});

it("prints a customer's name in any script, and a character no font has as the box", async () => {
  const s = demoSnapshot();
  const a = s.aircraft[0];
  a.program = "Société Aérienne Ōtaki";
  a.make = "Ōtaki";
  a.model = "Glider \u{1F6E9}";
  const lines = await pdfLines(await report(s));
  expect(lines).toContain("Société Aérienne Ōtaki");
  expect(lines).toContain(`Ōtaki Glider \u25A1 | S/N ${a.serial}`);
});

it("fails when the font cannot be loaded", async () => {
  vi.stubGlobal("fetch", async () => new Response(null, { status: 503 }));
  const s = demoSnapshot();
  await expect(report(s)).rejects.toThrow(
    "Unable to load the PDF font. Reconnect and try again.",
  );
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
  const lines = await pdfLines(await report(s));
  expect(lines).toContain("current.pdf");
  expect(lines).toContain("3 KB");
  expect(lines).not.toContain("old.pdf");
  expect(lines.join(" ")).toContain("1 archived Form 337 copy is not listed.");
  s.aircraftFiles.push(file("older.pdf", 2));
  expect((await pdfLines(await report(s))).join(" ")).toContain(
    "2 archived Form 337 copies are",
  );
});
