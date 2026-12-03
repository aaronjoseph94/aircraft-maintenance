/**
 * Responsibility: Pins the AD compliance worksheet: its fields, grouping and
 *   order, page breaks, corrections, file name, records time zone footer and
 *   print hand-off.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/data/adReport.ts, src/data/demo.ts,
 *   src/domain/airworthiness.ts, src/domain/components.ts,
 *   src/domain/recordsSettings.ts, tests/fixtures (pdfRuns,
 *   recordsSettings, pdfText).
 */
// @vitest-environment node
import type { jsPDF } from "jspdf";
import { test, expect, vi, afterEach } from "vitest";
import { adReport, adReportWorkOrders, printADReport } from "./adReport";
import { demoSnapshot } from "./demo";
import { blankAD, blankADTask, type AD } from "../domain/airworthiness";
import { componentSchema } from "../domain/components";
import { totalSeconds, type Snapshot } from "../domain/model";
import {
  PAGE_FOOTER_CHANGES,
  pageFooterNoteLines,
  type RecordsSettings,
} from "../domain/recordsSettings";
import {
  expectApart,
  pageRuns,
  zoneNoteRuns,
  type PdfRun,
} from "../../tests/fixtures/pdfRuns";
import { MAX_RECORDS, withRecords } from "../../tests/fixtures/recordsSettings";
import { pdfLines } from "../../tests/fixtures/pdfText";

// The zone line, 3 changes of one line each, where the full list is, and the
// change log: the footer's budget at the maximum.
const FOOTER_NOTE_LINES = 6;
const MARGIN_MM = 12.7;
// PDF.js measures the built-in Helvetica up to about 0.3% wider than jsPDF
// lays it out, so a line cut to the full width reads back about 0.5 mm over.
const BUILT_IN_FONT_SLACK_MM = 1;

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function recordedAD(s: Snapshot, number: string, over: Partial<AD> = {}) {
  const r = blankAD(s.aircraft[0].uuid);
  r.source.number = number;
  return { ...r, ...over };
}

function installedEngine(s: Snapshot, installedSeconds: number) {
  const a = s.aircraft[0];
  return componentSchema.parse({
    uuid: "engine",
    kind: "component",
    version: 1,
    aircraftUuid: a.uuid,
    componentType: "Engine",
    partNumber: "PN",
    serial: "ENGINE-SN",
    manufacturer: "Lycoming",
    notes: "",
    trackTime: true,
    trackCycles: true,
    trackCalendar: true,
    installed: true,
    installedDate: "2026-01-01",
    installedSeconds,
    installedCycles: a.cycles,
    timeSinceNew: 100 * 3600,
    timeSinceOverhaul: null,
    timeSinceRepair: null,
    cyclesSinceNew: 20,
    serviceDaysBase: 0,
  });
}

function complianceEntry(taskUuid: string) {
  return {
    uuid: crypto.randomUUID(),
    taskUuid,
    date: "2026-01-02",
    hours: 2340,
    cycles: null,
    method: "ORIGINAL-METHOD",
    serviceBulletin: "",
    terminatedBy: "",
    workOrderUuid: "",
    mechanic: "Mechanic",
    certificate: "",
    evidence: "",
    recordedAt: Date.parse("2026-01-02T12:00:00Z"),
    recordedBy: "demo-admin",
  };
}

function printTab() {
  return { close: vi.fn(), location: { href: "" } };
}

test("prints the worksheet fields, applicability and PCW without inventing signatures", async () => {
  const s = demoSnapshot();
  const a = s.aircraft[0];
  const r = blankAD(a.uuid);
  r.source.number = "2026-01-01";
  r.source.subject = "Inspect fittings";
  r.applicability = "Previously Complied With (PCW)";
  r.reviewRequired = false;
  r.priorCompliance = {
    date: "2025-12-01",
    aircraftHours: 1200,
    componentHours: null,
  };
  s.airworthiness = [r];
  const { pdf } = adReport(s, a.uuid);
  const output = await textOf(pdf);
  for (const label of [
    "2026-01-01",
    "Inspect fittings",
    "Superseded by:",
    "Prepared by:",
    "Terminated by:",
    "Sig:",
    "1200.0",
  ])
    expect(output).toContain(label);
  expect(pdf.getNumberOfPages()).toBe(1);
});

test("paginates long entries without dropping the final text", async () => {
  const s = demoSnapshot();
  const r = blankAD(s.aircraft[0].uuid);
  r.source.number = "2026-02-02";
  r.reason = "Long applicability detail. ".repeat(700) + "FINAL-TEXT";
  s.airworthiness = [r];
  const { pdf } = adReport(s, s.aircraft[0].uuid);
  const lines = await pdfLines(pdf);
  expect(pdf.getNumberOfPages()).toBeGreaterThan(1);
  expect(lines.join("\n")).toContain("FINAL-TEXT");
  expect(lines).toContain("AD 2026-02-02 (continued)");
});

test("prints a corrected compliance entry once, with the original it replaced", async () => {
  const s = demoSnapshot();
  const r = blankAD(s.aircraft[0].uuid);
  r.source.number = "2026-03-03";
  r.applicability = "Applicable";
  r.reviewRequired = false;
  const task = { ...blankADTask(), description: "Inspect", intervalHours: 100 };
  r.tasks = [task];
  const original = complianceEntry(task.uuid);
  r.history = [
    original,
    {
      ...original,
      uuid: crypto.randomUUID(),
      hours: 2330,
      method: "CORRECTED-METHOD",
      corrects: original.uuid,
      correctionReason: "WRONG-PAGE",
      recordedAt: Date.parse("2026-01-05T12:00:00Z"),
    },
  ];
  s.airworthiness = [r];
  const output = await textOf(adReport(s, s.aircraft[0].uuid).pdf);
  expect(output).toContain("Method: CORRECTED-METHOD");
  expect(output).toContain("WRONG-PAGE");
  expect(output).toContain("Method: ORIGINAL-METHOD | Name: Mechanic");
  expect(output.match(/Compliance record: 1\/2\/2026/g)).toHaveLength(1);
});

test("groups by section, then component, then AD number in numeric order, a page each", async () => {
  const s = demoSnapshot();
  const a = s.aircraft[0];
  s.management = [installedEngine(s, totalSeconds(a))];
  const engineAD = recordedAD(s, "2020-ENGINE", { componentUuid: "engine" });
  engineAD.source.section = "Engine";
  s.airworthiness = [
    engineAD,
    recordedAD(s, "2026-10-01"),
    recordedAD(s, "2026-9-01"),
    recordedAD(s, "2026-OTHER", { aircraftUuid: s.aircraft[1].uuid }),
  ];
  const { pdf } = adReport(s, a.uuid);
  const lines = await pdfLines(pdf);
  const output = lines.join("\n");
  const order = ["2026-9-01", "2026-10-01", "Engine", "2020-ENGINE"];
  const at = order.map((text) => lines.indexOf(text));
  expect(at.every((i) => i > 0)).toBe(true);
  expect(at).toEqual([...at].sort((x, z) => x - z));
  expect(output).not.toContain("2026-OTHER");
  expect(output).toContain("Number of ADs: 2 recorded for this airframe.");
  expect(lines).toContain("Hours (TSN): 100.0");
  expect(pdf.getNumberOfPages()).toBe(2);
});

test("marks component hours Unavailable when its usage cannot be computed", async () => {
  const s = demoSnapshot();
  const a = s.aircraft[0];
  s.management = [installedEngine(s, totalSeconds(a) + 3600)];
  s.airworthiness = [recordedAD(s, "2020-ENGINE", { componentUuid: "engine" })];
  const lines = await pdfLines(adReport(s, a.uuid).pdf);
  expect(lines).toContain("Hours (TSN): Unavailable");
});

test("says when no ADs are recorded instead of printing an empty worksheet", async () => {
  const s = demoSnapshot();
  const output = await textOf(adReport(s, s.aircraft[0].uuid).pdf);
  expect(output).toContain("No AD records have been entered for this");
});

test("names the file and dates each page footer by today's local date", async () => {
  vi.useFakeTimers({ now: new Date(2026, 5, 15, 12), toFake: ["Date"] });
  const s = demoSnapshot();
  const { pdf, filename } = adReport(s, s.aircraft[0].uuid);
  const lines = await pdfLines(pdf);
  expect(filename).toBe("AD-Compliance-N206DF-2026-06-15.pdf");
  expect(lines).toContain("N206DF | AD Compliance Report | 2026-06-15");
  expect(lines).toContain("Page 1 of 1");
});

test("names the file and dates each page footer by the records date", async () => {
  // 2026-12-01 in Chicago, already 2026-12-02 in UTC.
  vi.useFakeTimers({
    now: Date.parse("2026-12-02T04:00:00Z"),
    toFake: ["Date"],
  });
  const chicago: RecordsSettings = {
    timeZone: { ...MAX_RECORDS.timeZone, zone: "America/Chicago" },
  };
  const s = withRecords(demoSnapshot(), chicago);
  const { pdf, filename } = adReport(s, s.aircraft[0].uuid);
  expect(filename).toBe("AD-Compliance-N206DF-2026-12-01.pdf");
  expect(await pdfLines(pdf)).toContain(
    "N206DF | AD Compliance Report | 2026-12-01",
  );
});

test("ends every page with compact zone notes, apart from the rows, at the maximum", async () => {
  const s = withRecords(demoSnapshot(), MAX_RECORDS);
  const r = blankAD(s.aircraft[0].uuid);
  r.source.number = "2026-02-02";
  r.reason = "Long applicability detail. ".repeat(700) + "FINAL-TEXT";
  s.airworthiness = [r];
  const { pdf } = adReport(s, s.aircraft[0].uuid);
  const notes = pageFooterNoteLines(MAX_RECORDS, PAGE_FOOTER_CHANGES);
  const width = pdf.internal.pageSize.getWidth();
  const height = pdf.internal.pageSize.getHeight();
  expect(pdf.getNumberOfPages()).toBeGreaterThan(1);
  expect(await textOf(pdf)).toContain("FINAL-TEXT");
  for (let page = 1; page <= pdf.getNumberOfPages(); page++) {
    const runs = (await pageRuns(pdf, page)).filter((run) => run.text.trim());
    expectApart(runs);
    const texts = zoneNoteRuns(runs).map((run) => run.text);
    expect(texts).toHaveLength(FOOTER_NOTE_LINES);
    expect(texts[0]).toBe(notes[0]);
    for (const change of texts.slice(1, 4)) expect(change).toMatch(/…$/);
    expect(texts.slice(4)).toEqual(notes.slice(4));
    for (const run of runs) {
      expect(run.right, run.text).toBeLessThanOrEqual(
        width - MARGIN_MM + BUILT_IN_FONT_SLACK_MM,
      );
      expect(bottomOf(run)).toBeLessThan(height);
    }
  }
});

test("says the zone is not yet known in the footer without a profile", async () => {
  const s = demoSnapshot();
  expect(await pdfLines(adReport(s, s.aircraft[0].uuid).pdf)).toContain(
    "Records time zone: not yet known on this device",
  );
});

test("refuses an unknown aircraft", () => {
  expect(() => adReport(demoSnapshot(), "missing")).toThrow(
    "Aircraft not found.",
  );
});

test("prints in the given tab and releases its URL after two minutes", () => {
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:report");
  const revoke = vi.spyOn(URL, "revokeObjectURL").mockReturnValue();
  const tab = printTab();
  const s = demoSnapshot();
  printADReport(s, s.aircraft[0].uuid, tab as unknown as Window);
  expect(tab.location.href).toBe("blob:report");
  vi.advanceTimersByTime(119999);
  expect(revoke).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(revoke).toHaveBeenCalledWith("blob:report");
});

test("asks for pop-ups without a tab, and closes the tab when the report fails", () => {
  const s = demoSnapshot();
  expect(() => printADReport(s, s.aircraft[0].uuid, null)).toThrow(
    "Allow pop-ups to print the report.",
  );
  const tab = printTab();
  expect(() => printADReport(s, "missing", tab as unknown as Window)).toThrow(
    "Aircraft not found.",
  );
  expect(tab.close).toHaveBeenCalled();
});

test("names each work order the aircraft's compliance history cites, once", () => {
  const s = demoSnapshot();
  const task = blankADTask();
  const entry = (workOrderUuid: string) => ({
    ...complianceEntry(task.uuid),
    workOrderUuid,
  });
  s.airworthiness = [
    recordedAD(s, "2020-01-01", {
      tasks: [task],
      history: [entry("wo-old"), entry(""), entry("wo-old")],
    }),
    recordedAD(s, "2021-02-02", { tasks: [task], history: [entry("wo-new")] }),
    {
      ...recordedAD(s, "2022-03-03", { history: [entry("wo-other")] }),
      aircraftUuid: s.aircraft[1].uuid,
    },
  ];
  expect(adReportWorkOrders(s, s.aircraft[0].uuid)).toEqual([
    "wo-old",
    "wo-new",
  ]);
});

// Every page's text, as a reader extracts it, one run per line.
async function textOf(pdf: jsPDF): Promise<string> {
  return (await pdfLines(pdf)).join("\n");
}

function bottomOf(run: PdfRun): number {
  return run.top + (run.size * 25.4) / 72 / 4;
}
