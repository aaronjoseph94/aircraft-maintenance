/**
 * Responsibility: Pins the paper check PDF and CSV: header and footer, the
 *   two tables with the tracking meter's name, the empty-table row, the
 *   totals line, the CSV columns and the file name, and the records time zone
 *   notes in the PDF's footers and after the CSV's records, and rows split
 *   across pages.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/data/paperCheckReport.ts, src/data/demo.ts,
 *   src/domain/model.ts (types), src/domain/recordsSettings.ts,
 *   tests/fixtures (pdfRuns, recordsSettings).
 */
// @vitest-environment node
import { expect, it } from "vitest";
import { demoSnapshot } from "./demo";
import type { Flight, Snapshot } from "../domain/model";
import {
  WORK_ORDER_TEXT_MAX_LENGTH,
  type WorkOrder,
} from "../domain/workOrders";
import {
  PAGE_FOOTER_CHANGES,
  pageFooterNoteLines,
  timeZoneCsvNoteLines,
} from "../domain/recordsSettings";
import {
  expectApart,
  pageRuns,
  zoneNoteRuns,
} from "../../tests/fixtures/pdfRuns";
import { MAX_RECORDS, withRecords } from "../../tests/fixtures/recordsSettings";
import {
  paperCheckCsv,
  paperCheckFileName,
  paperCheckPdf,
} from "./paperCheckReport";

const NOW = new Date("2026-04-02T09:30:00Z");
const HOUR = 3600;
// The zone line, 3 changes of one line each, where the full list is, and the
// change log: the footer's budget at the maximum.
const FOOTER_NOTE_LINES = 6;
const MARGIN_MM = 10;
// PDF.js measures the built-in Helvetica up to about 0.3% wider than jsPDF
// lays it out, so a line cut to the full width reads back about 0.7 mm over.
const BUILT_IN_FONT_SLACK_MM = 1;

function marchFlight(s: Snapshot): Flight {
  return {
    uuid: "march",
    aircraftUuid: s.aircraft[0].uuid,
    authorId: "demo-pilot",
    pilotId: "demo-pilot",
    submittedAt: 1,
    status: "accepted",
    // The local wall time as a UTC instant, as the flight forms store it.
    startTime: new Date(2026, 2, 4, 10).toISOString(),
    hobbsOff: 100 * HOUR,
    hobbsOn: 101.5 * HOUR,
    landings: 2,
    cycles: 2,
    origin: "A",
    destination: "B",
    operation: "Private (Part 91)",
    flightRules: "VFR",
    remarks: "",
    discrepancy: "",
  };
}

it("prints the generated time to the minute in UTC, dropping seconds", () => {
  const s = demoSnapshot();
  const late = new Date("2026-04-02T23:59:59.999Z");
  const output = paperCheckPdf(s, s.aircraft[0].uuid, "2026-03", late).output();
  expect(output).toContain("(Generated 2026-04-02 23:59 UTC) Tj");
});

it("heads and footers every page and names the tracking meter in the flight table", () => {
  const s = demoSnapshot();
  s.flights = [marchFlight(s)];
  const pdf = paperCheckPdf(s, s.aircraft[0].uuid, "2026-03", NOW);
  const output = pdf.output();
  const pages = pdf.getNumberOfPages();
  expect(output).toContain("(N206DF | PAPER CHECK | March 2026) Tj");
  expect(output).toContain("(Generated 2026-04-02 09:30 UTC) Tj");
  expect(output).toContain(`(N206DF | Page ${pages} of ${pages}) Tj`);
  expect(output).toContain("the signed paper record governs.) Tj");
  expect(output).toContain("(FLIGHTS) Tj");
  expect(output).toContain("(Hobbs start) Tj");
  expect(output).toContain("(MAINTENANCE SIGN-OFFS) Tj");
  expect(output).toContain("(Jordan Lee) Tj");
  expect(output).toContain("(1.5) Tj");
  expect(output).toContain(
    "(Month totals \\(accepted flights\\): 1 flights, 1.5 hours, 2 landings.) Tj",
  );
  // Empty cells print "-" except Checked, which stays blank for the pen: the
  // flight's oil cell, and three of the empty work table's four cells.
  expect(output.match(/\(-\) Tj/g)).toHaveLength(4);
  expect(output).toContain("(None recorded) Tj");
  expect(pdf.internal.pageSize.getWidth()).toBeGreaterThan(
    pdf.internal.pageSize.getHeight(),
  );
});

it("refuses what the domain refuses", () => {
  const s = demoSnapshot();
  expect(() => paperCheckPdf(s, "x", "2026-03", NOW)).toThrow(
    "Aircraft not found.",
  );
  expect(() => paperCheckCsv(s, s.aircraft[0].uuid, "2026-3")).toThrow(
    "Choose a month as YYYY-MM.",
  );
});

it("writes the CSV with a Section column, the meter's columns and a totals record", () => {
  const s = demoSnapshot();
  s.flights = [marchFlight(s)];
  const lines = paperCheckCsv(s, s.aircraft[0].uuid, "2026-03").split("\r\n");
  expect(lines[0]).toBe(
    '﻿"Section","Date","Pilot","Hobbs start","Hobbs end","Hours","Landings","Oil added","Status","Work order","Signed by","Photo","Checked","Flights"',
  );
  expect(lines[1]).toBe(
    '"Flight","2026-03-04","Jordan Lee","100.0","101.5","1.5","2","","Accepted","","","No","",""',
  );
  expect(lines[2]).toBe('"Totals","","","","","1.5","2","","","","","","","1"');
});

it("writes the zone notes after a blank row below the totals record", () => {
  const s = withRecords(demoSnapshot(), MAX_RECORDS);
  const lines = paperCheckCsv(s, s.aircraft[0].uuid, "2026-03").split("\r\n");
  const totals = lines.findIndex((line) => line.startsWith('"Totals"'));
  const notes = timeZoneCsvNoteLines(MAX_RECORDS);
  expect(lines[0]).toMatch(/^\uFEFF"Section","Date",.*"Flights"$/);
  expect(lines[totals + 1]).toBe(Array(14).fill('""').join(","));
  expect(lines.slice(totals + 2)).toEqual(
    notes.map((note) => `"${note}"${',""'.repeat(13)}`),
  );
});

it("says the zone is not yet known after the CSV's records without a profile", () => {
  const s = demoSnapshot();
  const lines = paperCheckCsv(s, s.aircraft[0].uuid, "2026-03").split("\r\n");
  expect(lines.at(-1)).toMatch(
    /^"Records time zone: not yet known on this device",""/,
  );
});

it("ends every PDF page with compact zone notes, apart from the rows, at the maximum", async () => {
  const s = withRecords(demoSnapshot(), MAX_RECORDS);
  s.flights = Array.from({ length: 40 }, (_, i) => ({
    ...marchFlight(s),
    uuid: `march-${i}`,
  }));
  const pdf = paperCheckPdf(s, s.aircraft[0].uuid, "2026-03", NOW);
  // The built-in font has no "…", so it prints as three dots.
  const notes = pageFooterNoteLines(MAX_RECORDS, PAGE_FOOTER_CHANGES).map(
    (line) => line.replace("…", "..."),
  );
  const width = pdf.internal.pageSize.getWidth();
  const height = pdf.internal.pageSize.getHeight();
  expect(pdf.getNumberOfPages()).toBeGreaterThan(1);
  for (let page = 1; page <= pdf.getNumberOfPages(); page++) {
    const runs = (await pageRuns(pdf, page)).filter((run) => run.text.trim());
    expectApart(runs);
    const texts = zoneNoteRuns(runs).map((run) => run.text);
    expect(texts).toHaveLength(FOOTER_NOTE_LINES);
    expect(texts[0]).toBe(notes[0]);
    for (const change of texts.slice(1, 4)) expect(change).toMatch(/\.\.\.$/);
    expect(texts.slice(4)).toEqual(notes.slice(4));
    for (const run of runs) {
      expect(run.right, run.text).toBeLessThanOrEqual(
        width - MARGIN_MM + BUILT_IN_FONT_SLACK_MM,
      );
      expect(run.top).toBeLessThan(height);
    }
  }
});

// Numbered words, so a lost or repeated piece of a scope shows.
function numberedScope(prefix: string): string[] {
  return Array.from(
    { length: WORK_ORDER_TEXT_MAX_LENGTH / 6 },
    (_, i) => `${prefix}${String(i).padStart(4, "0")}`,
  );
}

function completedOrder(s: Snapshot, number: string, scope: string[]) {
  return {
    uuid: number,
    aircraftUuid: s.aircraft[0].uuid,
    number,
    status: "completed",
    completionDate: "2026-03-20",
    scope: scope.join(" "),
    supervisor: "Lee",
  } as WorkOrder;
}

it("splits a work order taller than a page, naming it on every part", async () => {
  const s = withRecords(demoSnapshot(), MAX_RECORDS);
  s.flights = Array.from({ length: 40 }, (_, i) => ({
    ...marchFlight(s),
    uuid: `march-${i}`,
  }));
  const orders = {
    "WO-LONG": numberedScope("s"),
    "WO-NEXT": numberedScope("t"),
  };
  for (const words of Object.values(orders))
    expect(words.join(" ").length).toBeLessThanOrEqual(
      WORK_ORDER_TEXT_MAX_LENGTH,
    );
  s.workOrders = Object.entries(orders).map(([number, words]) =>
    completedOrder(s, number, words),
  );
  const pdf = paperCheckPdf(s, s.aircraft[0].uuid, "2026-03", NOW);
  const printed: Record<string, string[]> = { "WO-LONG": [], "WO-NEXT": [] };
  const firstPage: Record<string, number> = {};
  for (let page = 1; page <= pdf.getNumberOfPages(); page++) {
    const runs = (await pageRuns(pdf, page)).filter((run) => run.text.trim());
    expectApart(runs);
    const texts = runs.map((run) => run.text);
    for (const [number, words] of Object.entries(orders)) {
      const here = texts
        .flatMap((text) => text.split(" "))
        .filter((word) => words.includes(word));
      if (!here.length) continue;
      printed[number].push(...here);
      if (firstPage[number] === undefined) {
        firstPage[number] = page;
        expect(texts.some((text) => text.startsWith(`${number}: `))).toBe(true);
        continue;
      }
      // A continuation names its order and date, and points to the box.
      expect(texts).toContain(`${number} (continued)`);
      expect(texts).toContain("2026-03-20");
      expect(texts).toContain(`See page ${firstPage[number]}`);
    }
  }
  expect(printed).toEqual(orders);
  expect(Object.values(firstPage)).toHaveLength(2);
});

it("prints the Checked box only on a split row's first part", async () => {
  const s = demoSnapshot();
  s.workOrders = [completedOrder(s, "WO-LONG", numberedScope("s"))];
  const pdf = paperCheckPdf(s, s.aircraft[0].uuid, "2026-03", NOW);
  expect(pdf.getNumberOfPages()).toBeGreaterThan(2);
  const pointers: string[] = [];
  for (let page = 1; page <= pdf.getNumberOfPages(); page++)
    for (const run of await pageRuns(pdf, page))
      if (run.text.startsWith("See page")) pointers.push(run.text);
  const firstPage = pdf.getNumberOfPages() - pointers.length;
  expect(pointers).toEqual(pointers.map(() => `See page ${firstPage}`));
  expect(pointers.length).toBeGreaterThan(0);
});

it("names the file after the aircraft and month", () => {
  expect(paperCheckFileName("N206DF", "2026-03", "pdf")).toBe(
    "N206DF-paper-check-2026-03.pdf",
  );
  expect(paperCheckFileName("N/A 1", "2026-03", "csv")).toBe(
    "N_A_1-paper-check-2026-03.csv",
  );
  expect(paperCheckFileName("", "2026-03", "csv")).toBe(
    "aircraft-paper-check-2026-03.csv",
  );
});
