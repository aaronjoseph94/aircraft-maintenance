/**
 * Responsibility: Pins the paper check PDF and CSV: the organization's name
 *   and title wrapped whole in a band grown to hold them, header and footer
 *   with its missing-glyph line, the two tables with the tracking meter's
 *   name, the empty-table row, the totals line, the CSV columns and the
 *   file name, the records time zone notes in the PDF's
 *   footers and after the CSV's records, rows split across pages, text in
 *   any script in the embedded font, and right-to-left text drawn without
 *   reordering numbers.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/data/paperCheckReport.ts, src/data/demo.ts,
 *   src/data/tablePdf.ts, src/domain (model types, recordsSettings,
 *   organization, productIdentity, workOrders), tests/fixtures (pdfRuns,
 *   pdfText, recordsSettings, organizationMaximums).
 */
// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest";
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
  type RecordsSettings,
} from "../domain/recordsSettings";
import {
  bandHeight,
  EDGE_SLACK_MM,
  expectApart,
  expectFooterChange,
  expectInBand,
  pageRuns,
  runOf,
  zoneNoteRuns,
} from "../../tests/fixtures/pdfRuns";
import { MAX_RECORDS, withRecords } from "../../tests/fixtures/recordsSettings";
import {
  pdfBoldRuns,
  pdfDrawnRuns,
  pdfLines,
  RTL_SAMPLES,
  serveDejaVuFont,
} from "../../tests/fixtures/pdfText";
import {
  paperCheckCsv,
  paperCheckFileName,
  paperCheckPdf,
} from "./paperCheckReport";
import { MAX_NAME, WIDE_NAME } from "../../tests/fixtures/organizationMaximums";
import { exportIdentity, type ExportIdentity } from "../domain/organization";
import { PRODUCT_NAME } from "../domain/productIdentity";
import { FLEET_NAME_MAX_LENGTH } from "../domain/fleet";
import { MISSING_GLYPH_NOTE } from "./tablePdf";

const NOW = new Date("2026-04-02T09:30:00Z");
const HOUR = 3600;
// The zone line, 3 changes of one line each, where the full list is, and the
// change log: the footer's budget at the maximum.
const FOOTER_NOTE_LINES = 6;
const MARGIN_MM = 10;
const NAME_LENGTHS = [1, 8, 14, 15, 16, 17, 20, 24, 30, 40, 50, 60];
const RIGHT_MARGIN_MM = 10.4;
// Names and reasons outside Windows-1252, the built-in fonts' encoding.
const GREEK = "Ἀθῆναι";
const CYRILLIC = "Перенос базы";
// No font has U+1F6E9, so it prints as U+25A1.
const NO_GLYPH = "\u{1F6E9}";
const BOX = "\u25A1";
const SKYLINE: ExportIdentity = {
  name: "Skyline Air Charter",
  certificateNumber: "SKY123",
};
const TITLE = "N206DF | PAPER CHECK | March 2026";
const GENERATED = "Generated 2026-04-02 09:30 UTC";
const NAME_FONT_PT = 10;
const TITLE_FONT_PT = 15;
// A table title's ascent, so its glyphs start below the band's fill.
const TABLE_CLEARANCE_MM = 3;

beforeEach(serveDejaVuFont);
afterEach(() => {
  vi.unstubAllGlobals();
});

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

it("prints the generated time to the minute in UTC, dropping seconds", async () => {
  const s = demoSnapshot();
  const late = new Date("2026-04-02T23:59:59.999Z");
  const pdf = await paperCheckPdf(
    s,
    s.aircraft[0].uuid,
    "2026-03",
    SKYLINE,
    late,
  );
  expect(await pdfLines(pdf)).toContain("Generated 2026-04-02 23:59 UTC");
});

it("heads and footers every page and names the tracking meter in the flight table", async () => {
  const s = demoSnapshot();
  s.flights = [marchFlight(s)];
  const pdf = await paperCheckPdf(
    s,
    s.aircraft[0].uuid,
    "2026-03",
    SKYLINE,
    NOW,
  );
  const lines = await pdfLines(pdf);
  const pages = pdf.getNumberOfPages();
  for (const line of [
    "N206DF | PAPER CHECK | March 2026",
    "Generated 2026-04-02 09:30 UTC",
    `N206DF | Page ${pages} of ${pages}`,
    "FLIGHTS",
    "Hobbs start",
    "MAINTENANCE SIGN-OFFS",
    "Jordan Lee",
    "1.5",
    "Month totals (accepted flights): 1 flights, 1.5 hours, 2 landings.",
  ])
    expect(lines).toContain(line);
  // The empty work table's Date cell wraps it, so read the cells' words.
  expect(lines.join(" ")).toContain("None recorded");
  expect(
    lines.some((line) => line.endsWith("the signed paper record governs.")),
  ).toBe(true);
  // Empty cells print "-" except Checked, which stays blank for the pen: the
  // flight's oil cell, and three of the empty work table's four cells.
  expect(lines.filter((line) => line === "-")).toHaveLength(4);
  expect(pdf.internal.pageSize.getWidth()).toBeGreaterThan(
    pdf.internal.pageSize.getHeight(),
  );
});

// Enough flights to run the check onto a second page.
function withFortyFlights(s: Snapshot): Snapshot {
  s.flights = Array.from({ length: 40 }, (_, i) => ({
    ...marchFlight(s),
    uuid: `march-${i}`,
  }));
  return s;
}

it("names the organization first on every page, bold beside the title, never its certificate number", async () => {
  const s = withFortyFlights(demoSnapshot());
  const pdf = await paperCheckPdf(
    s,
    s.aircraft[0].uuid,
    "2026-03",
    SKYLINE,
    NOW,
  );
  const width = pdf.internal.pageSize.getWidth();
  expect(pdf.getNumberOfPages()).toBeGreaterThan(1);
  for (let page = 1; page <= pdf.getNumberOfPages(); page++) {
    const runs = (await pageRuns(pdf, page)).filter((run) => run.text.trim());
    const [name] = runs;
    expect(name.text).toBe(SKYLINE.name);
    expect(name.top).toBeCloseTo(runOf(runs, TITLE).top, 1);
    expect(name.right).toBeCloseTo(width - RIGHT_MARGIN_MM, 1);
    expect(runOf(runs, GENERATED).top).toBeGreaterThan(name.top);
    expectApart(runs);
  }
  const bold = await pdfBoldRuns(pdf);
  expect(bold.filter((text) => text === SKYLINE.name)).toHaveLength(
    pdf.getNumberOfPages(),
  );
  const text = (await pdfLines(pdf)).join("\n");
  expect(text).not.toContain("SKY123");
  expect(text).not.toContain(PRODUCT_NAME);
});

it("names the config's appName before the profile arrives", async () => {
  const s = demoSnapshot();
  const identity = exportIdentity({}, "Ridgeline Ops");
  const pdf = await paperCheckPdf(
    s,
    s.aircraft[0].uuid,
    "2026-03",
    identity,
    NOW,
  );
  expect((await pdfLines(pdf))[0]).toBe("Ridgeline Ops");
});

it("prints the name without hidden characters, and a control as a space", async () => {
  const s = demoSnapshot();
  const identity = { name: "Sky\u0085line \u202Eria\u202C\u200B Air" };
  const pdf = await paperCheckPdf(
    s,
    s.aircraft[0].uuid,
    "2026-03",
    identity,
    NOW,
  );
  expect((await pdfLines(pdf))[0]).toBe("Sky line ria Air");
});

it.each([
  ["the longest", MAX_NAME, " "],
  ["the widest", WIDE_NAME, ""],
])(
  "prints %s name whole beside the longest registration, both wrapped in the band, on every page",
  async (_, name, joint) => {
    const s = withFortyFlights(demoSnapshot());
    const registration = "N" + "W".repeat(FLEET_NAME_MAX_LENGTH - 1);
    s.aircraft[0].registration = registration;
    const pdf = await paperCheckPdf(
      s,
      s.aircraft[0].uuid,
      "2026-03",
      { name },
      NOW,
    );
    const band = bandHeight(pdf);
    const title = `${registration} | PAPER CHECK | March 2026`;
    expect(pdf.getNumberOfPages()).toBeGreaterThan(1);
    for (let page = 1; page <= pdf.getNumberOfPages(); page++) {
      const runs = (await pageRuns(pdf, page)).filter((run) => run.text.trim());
      expectApart(runs);
      const sized = (pt: number) =>
        runs.filter((run) => run.size === pt && run.top < band);
      expect(
        sized(NAME_FONT_PT)
          .map((run) => run.text)
          .join(joint),
      ).toBe(name);
      const titled = sized(TITLE_FONT_PT)
        .map((run) => run.text)
        .join("");
      expect(titled.replaceAll(" ", "")).toBe(title.replaceAll(" ", ""));
      expect(runOf(runs, GENERATED).top).toBeLessThan(band);
      const [inBand, below] = [
        runs.filter((run) => run.top < band),
        runs.filter((run) => run.top >= band),
      ];
      for (const run of inBand) expectInBand(run, pdf, band);
      // The tables start a gap below the band, clear of its fill.
      expect(Math.min(...below.map((run) => run.top))).toBeGreaterThan(
        band + TABLE_CLEARANCE_MM,
      );
    }
  },
);

it("cuts the aircraft line to keep it clear of the generated time", async () => {
  const s = demoSnapshot();
  s.aircraft[0].model = "Grand Caravan EX ".repeat(12);
  const pdf = await paperCheckPdf(
    s,
    s.aircraft[0].uuid,
    "2026-03",
    SKYLINE,
    NOW,
  );
  const runs = (await pageRuns(pdf)).filter((run) => run.text.trim());
  expectApart(runs);
  expect(runs.find((run) => run.text.includes("Grand Caravan"))?.text).toMatch(
    /…$/,
  );
});

it("adds no box line when the box is cut from the aircraft line or a change's reason", async () => {
  const records: RecordsSettings = {
    timeZone: {
      ...MAX_RECORDS.timeZone,
      changes: [
        {
          ...MAX_RECORDS.timeZone.changes[0],
          reason: `${"W".repeat(400)} ${NO_GLYPH}`,
        },
      ],
      moreChanges: false,
    },
  };
  const s = withRecords(demoSnapshot(), records);
  s.aircraft[0].model = `${"Grand Caravan EX ".repeat(12)}${NO_GLYPH}`;
  const pdf = await paperCheckPdf(
    s,
    s.aircraft[0].uuid,
    "2026-03",
    SKYLINE,
    NOW,
  );
  expect(await pdfLines(pdf)).not.toContain(MISSING_GLYPH_NOTE);
});

it("adds the box line to every page's footer only when a box printed, at the maximum", async () => {
  const s = withFortyFlights(withRecords(demoSnapshot(), MAX_RECORDS));
  const pdf = await paperCheckPdf(
    s,
    s.aircraft[0].uuid,
    "2026-03",
    { name: `Skyline ${NO_GLYPH}` },
    NOW,
  );
  expect(pdf.getNumberOfPages()).toBeGreaterThan(1);
  for (let page = 1; page <= pdf.getNumberOfPages(); page++) {
    const runs = (await pageRuns(pdf, page)).filter((run) => run.text.trim());
    expectApart(runs);
    const notes = zoneNoteRuns(runs);
    expect(notes).toHaveLength(FOOTER_NOTE_LINES);
    const box = runOf(runs, MISSING_GLYPH_NOTE);
    expect(box.top).toBeGreaterThan(notes[notes.length - 1].top);
    const rows = runs.filter((run) => run.top < notes[0].top);
    for (const run of rows) expect(run.top).toBeLessThan(notes[0].top - 3);
  }
  const plain = await paperCheckPdf(
    s,
    s.aircraft[0].uuid,
    "2026-03",
    SKYLINE,
    NOW,
  );
  expect(await pdfLines(plain)).not.toContain(MISSING_GLYPH_NOTE);
});

it("refuses what the domain refuses, before fetching the font", async () => {
  const s = demoSnapshot();
  await expect(paperCheckPdf(s, "x", "2026-03", SKYLINE, NOW)).rejects.toThrow(
    "Aircraft not found.",
  );
  await expect(
    paperCheckPdf(s, s.aircraft[0].uuid, "2026-3", SKYLINE, NOW),
  ).rejects.toThrow("Choose a month as YYYY-MM.");
  expect(fetch).not.toHaveBeenCalled();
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
  const pdf = await paperCheckPdf(
    s,
    s.aircraft[0].uuid,
    "2026-03",
    SKYLINE,
    NOW,
  );
  const notes = pageFooterNoteLines(MAX_RECORDS, PAGE_FOOTER_CHANGES);
  const width = pdf.internal.pageSize.getWidth();
  const height = pdf.internal.pageSize.getHeight();
  expect(pdf.getNumberOfPages()).toBeGreaterThan(1);
  for (let page = 1; page <= pdf.getNumberOfPages(); page++) {
    const runs = (await pageRuns(pdf, page)).filter((run) => run.text.trim());
    expectApart(runs);
    const texts = zoneNoteRuns(runs).map((run) => run.text);
    expect(texts).toHaveLength(FOOTER_NOTE_LINES);
    expect(texts[0]).toBe(notes[0]);
    texts
      .slice(1, 4)
      .forEach((change, i) => expectFooterChange(change, notes[i + 1]));
    expect(texts.slice(4)).toEqual(notes.slice(4));
    for (const run of runs) {
      expect(run.right, run.text).toBeLessThanOrEqual(
        width - MARGIN_MM + EDGE_SLACK_MM,
      );
      expect(run.top).toBeLessThan(height);
    }
  }
});

// Where a cut falls moves with the name's length; at one length the cut line
// once ended past the margin's slack. Every length must stay inside it.
it.each(NAME_LENGTHS)(
  "cuts a change by a %i-letter name inside the margin, its reason shown",
  async (length) => {
    const change = { ...MAX_RECORDS.timeZone.changes[1] };
    change.by = "Mission Aviation Fellowship ".repeat(3).slice(0, length);
    const timeZone = { ...MAX_RECORDS.timeZone, changes: [change] };
    const s = withRecords(demoSnapshot(), { timeZone });
    const pdf = await paperCheckPdf(
      s,
      s.aircraft[0].uuid,
      "2026-03",
      SKYLINE,
      NOW,
    );
    const runs = zoneNoteRuns(await pageRuns(pdf, 1));
    expectFooterChange(runs[1].text, pageFooterNoteLines({ timeZone }, 1)[1]);
    expect(runs[1].right).toBeLessThanOrEqual(
      pdf.internal.pageSize.getWidth() - MARGIN_MM + EDGE_SLACK_MM,
    );
  },
);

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
  const pdf = await paperCheckPdf(
    s,
    s.aircraft[0].uuid,
    "2026-03",
    SKYLINE,
    NOW,
  );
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
  const pdf = await paperCheckPdf(
    s,
    s.aircraft[0].uuid,
    "2026-03",
    SKYLINE,
    NOW,
  );
  expect(pdf.getNumberOfPages()).toBeGreaterThan(2);
  const pointers: string[] = [];
  for (let page = 1; page <= pdf.getNumberOfPages(); page++)
    for (const run of await pageRuns(pdf, page))
      if (run.text.startsWith("See page")) pointers.push(run.text);
  const firstPage = pdf.getNumberOfPages() - pointers.length;
  expect(pointers).toEqual(pointers.map(() => `See page ${firstPage}`));
  expect(pointers.length).toBeGreaterThan(0);
});

it("prints a customer's name in any script, and a character no font has as the box", async () => {
  const s = demoSnapshot();
  const a = s.aircraft[0];
  a.make = "Société Aérienne";
  a.model = `Ōtaki ${NO_GLYPH}`;
  s.workOrders = [
    { ...completedOrder(s, "WO-1", [CYRILLIC, NO_GLYPH]), supervisor: GREEK },
  ];
  const lines = await pdfLines(
    await paperCheckPdf(s, a.uuid, "2026-03", SKYLINE, NOW),
  );
  expect(lines).toContain(`Société Aérienne Ōtaki ${BOX} | S/N ${a.serial}`);
  expect(lines).toContain(`WO-1: ${CYRILLIC} ${BOX}`);
  expect(lines).toContain(GREEK);
});

it.each(RTL_SAMPLES)(
  "keeps the registration, date and AD number in order on a line led by %s, and number groups after it",
  async (_, letters) => {
    const record = "N206DF 2027-01-02 AD 2020-01-02";
    const s = demoSnapshot();
    const a = s.aircraft[0];
    a.registration = `${letters} N55X`;
    s.workOrders = [
      completedOrder(s, "WO-1", [`Tail N55X ${letters} 1/2/2027 3/4/2028`]),
    ];
    const pdf = await paperCheckPdf(
      s,
      a.uuid,
      "2026-03",
      { name: `${letters} ${record}` },
      NOW,
    );
    const runs = await pdfDrawnRuns(pdf);
    expect(runs[0].endsWith(` ${record}`)).toBe(true);
    const title = runs.filter((run) => run.includes("PAPER CHECK"));
    expect(title).toHaveLength(1);
    expect(title[0].endsWith(" N55X | PAPER CHECK | March 2026")).toBe(true);
    const groups = runs.filter((run) => run.includes("1/2/2027"));
    expect(groups).toHaveLength(1);
    expect(groups[0]).toContain(" 1/2/2027 3/4/2028");
  },
);

it("prints the zone notes' names and reasons in any script", async () => {
  const records: RecordsSettings = {
    timeZone: {
      ...MAX_RECORDS.timeZone,
      changes: [
        {
          ...MAX_RECORDS.timeZone.changes[0],
          by: `${GREEK} ${NO_GLYPH}`,
          reason: `${CYRILLIC} — ${GREEK} ${NO_GLYPH}`,
        },
      ],
      moreChanges: false,
    },
  };
  const s = withRecords(demoSnapshot(), records);
  s.aircraft[0].registration = `N206${NO_GLYPH}`;
  const lines = await pdfLines(
    await paperCheckPdf(s, s.aircraft[0].uuid, "2026-03", SKYLINE, NOW),
  );
  for (const note of pageFooterNoteLines(records, PAGE_FOOTER_CHANGES))
    expect(lines).toContain(note.replaceAll(NO_GLYPH, BOX));
  expect(lines).toContain(`N206${BOX} | Page 1 of 1`);
});

it("prints a control character in a record as a space, never joining words", async () => {
  const s = demoSnapshot();
  s.workOrders = [completedOrder(s, "WO-1", ["alpha\rbeta\tgamma\u0007delta"])];
  const lines = await pdfLines(
    await paperCheckPdf(s, s.aircraft[0].uuid, "2026-03", SKYLINE, NOW),
  );
  expect(lines).toContain("WO-1: alpha beta gamma delta");
});

it("prints the title, table titles, headings, dates and totals bold, and other cells regular", async () => {
  const s = demoSnapshot();
  s.flights = [marchFlight(s)];
  s.workOrders = [completedOrder(s, "WO-1", ["Annual"])];
  const bold = await pdfBoldRuns(
    await paperCheckPdf(s, s.aircraft[0].uuid, "2026-03", SKYLINE, NOW),
  );
  for (const text of [
    "N206DF | PAPER CHECK | March 2026",
    "FLIGHTS",
    "MAINTENANCE SIGN-OFFS",
    "Hobbs start",
    "Signed by",
    "2026-03-04",
    "2026-03-20",
    "Month totals (accepted flights): 1 flights, 1.5 hours, 2 landings.",
  ])
    expect(bold).toContain(text);
  for (const text of ["Jordan Lee", "WO-1: Annual", "Lee", "1.5"])
    expect(bold).not.toContain(text);
});

it("fails when the font cannot be loaded", async () => {
  vi.stubGlobal("fetch", async () => new Response(null, { status: 503 }));
  const s = demoSnapshot();
  await expect(
    paperCheckPdf(s, s.aircraft[0].uuid, "2026-03", SKYLINE, NOW),
  ).rejects.toThrow("Unable to load the PDF font. Reconnect and try again.");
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
  expect(paperCheckFileName("N1\u202E23AB", "2026-03", "pdf")).toBe(
    "N123AB-paper-check-2026-03.pdf",
  );
});
