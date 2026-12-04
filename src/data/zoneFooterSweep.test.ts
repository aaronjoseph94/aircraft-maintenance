/**
 * Responsibility: Pins that every kind of PDF page footer prints the start
 *   of a zone change's reason, whatever the zones and the saver's name, and
 *   that every zone note, the status sheet's table too, keeps an Arabic-led
 *   change to one line.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/data (pdfLayout, adReport, paperCheckReport,
 *   aircraftStatusReport, demo),
 *   src/domain/recordsSettings.ts, src/domain/organization.ts,
 *   tests/fixtures (pdfRuns, pdfText, recordsSettings,
 *   organizationMaximums).
 *
 * The date and the widest accepted zone words take most of the narrowest
 * footer, so the name must yield its room to the reason (R80 addendum 2,
 * third amendment). The purchase order, parts request and board summary
 * share the paragraph footer; their own suites pin that they pass it these
 * notes.
 */
// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { jsPDF } from "jspdf";
import { paragraphPdf } from "./pdfLayout";
import { adReport } from "./adReport";
import { paperCheckPdf } from "./paperCheckReport";
import { demoSnapshot } from "./demo";
import { aircraftStatusReport } from "./aircraftStatusReport";
import {
  PAGE_FOOTER_CHANGES,
  pageFooterNoteLines,
  type RecordsSettings,
} from "../domain/recordsSettings";
import type { ExportIdentity } from "../domain/organization";
import {
  expectFooterChange,
  footerChangeTexts,
  pageRuns,
  zoneNoteRuns,
} from "../../tests/fixtures/pdfRuns";
import {
  dejaVuFont,
  pdfDrawnRuns,
  RTL_SAMPLES,
  serveDejaVuFont,
} from "../../tests/fixtures/pdfText";
import { MAX_RECORDS, withRecords } from "../../tests/fixtures/recordsSettings";
import { MAX_NAME, WIDE_NAME } from "../../tests/fixtures/organizationMaximums";

const NOW = new Date("2026-04-02T09:30:00Z");
const SKYLINE: ExportIdentity = {
  name: "Skyline Air Charter",
  certificateNumber: "SKY123",
};
// The zone line, up to 3 change lines, where the full list is, and the
// change log: R80's footer budget.
const FOOTER_NOTE_LINES = 6;
// The widest zone names isTimeZone accepts, in both orders.
const ZONE_PAIRS = [
  ["America/North_Dakota/New_Salem", "America/Indiana/Indianapolis"],
  ["America/North_Dakota/New_Salem", "America/Argentina/Buenos_Aires"],
  ["America/Argentina/Buenos_Aires", "America/North_Dakota/New_Salem"],
] as const;
const NAMES = [MAX_NAME, WIDE_NAME, "records.administrator@example.org"];
const HEBREW_NAME = "Ann \u05D0\u05D1\u05D2";
// Hebrew for "reason: repair", its colon between two right-to-left words.
const HEBREW_REASON =
  "\u05E1\u05D9\u05D1\u05D4: \u05EA\u05D9\u05E7\u05D5\u05DF";
// jsPDF's wrap measures Arabic a few per cent wider than its width measure,
// so a change cut by width alone wrapped onto a 7th footer line.
const ARABIC_REASON = `${RTL_SAMPLES[1][1]} N55X 2026-11-30 `.repeat(12);
// The reserve keeps 12 ordinary letters; fewer W's fit in the same width.
const REASONS = [
  { text: "Moved the base to Wichita. ".repeat(18), min: 10 },
  { text: "W".repeat(500), min: 6 },
];

const FOOTERS: Record<string, (records: RecordsSettings) => Promise<jsPDF>> = {
  "paragraph (purchase order, parts request, board summary)": async (records) =>
    paragraphPdf([{ text: "Order" }], dejaVuFont(), {
      footer: (fit) => pageFooterNoteLines(records, PAGE_FOOTER_CHANGES, fit),
    }),
  "AD report": async (records) => {
    const s = withRecords(demoSnapshot(), records);
    return (await adReport(s, s.aircraft[0].uuid, SKYLINE)).pdf;
  },
  "paper check": async (records) => {
    const s = withRecords(demoSnapshot(), records);
    return paperCheckPdf(s, s.aircraft[0].uuid, "2026-03", SKYLINE, NOW);
  },
};

// Every zone note kind: the page footers, and the status sheet's zone table,
// whose rows take one line each through the same cut.
const ZONE_NOTES: typeof FOOTERS = {
  ...FOOTERS,
  "status sheet zone table": async (records) => {
    const s = withRecords(demoSnapshot(), records);
    return aircraftStatusReport(s, s.aircraft[0].uuid, SKYLINE, NOW);
  },
};

const CASES = ZONE_PAIRS.flatMap(([from, to]) =>
  NAMES.flatMap((by) => REASONS.map((reason) => ({ from, to, by, reason }))),
);

beforeEach(serveDejaVuFont);
afterEach(() => vi.unstubAllGlobals());

describe.each(Object.keys(FOOTERS))("the %s footer", (kind) => {
  it.each(CASES)(
    "shows the reason of a change from $from to $to by $by",
    async ({ from, to, by, reason }) => {
      const change = {
        ...MAX_RECORDS.timeZone.changes[1],
        from,
        to,
        by,
        reason: reason.text,
      };
      const records = {
        timeZone: { ...MAX_RECORDS.timeZone, zone: to, changes: [change] },
      };
      const pdf = await FOOTERS[kind](records);
      const runs = zoneNoteRuns(await pageRuns(pdf, 1));
      const [printed] = footerChangeTexts(runs);
      expect(printed).toBeDefined();
      const [, full] = pageFooterNoteLines(records, 1);
      expectFooterChange(printed, full, reason.min);
    },
  );

  it("draws a Hebrew name and a Hebrew reason apart, the reason whole", async () => {
    const change = {
      ...MAX_RECORDS.timeZone.changes[1],
      from: "America/Chicago",
      to: "America/Denver",
      by: HEBREW_NAME,
      reason: HEBREW_REASON,
    };
    const records = {
      timeZone: { ...MAX_RECORDS.timeZone, changes: [change] },
    };
    const drawn = await pdfDrawnRuns(await FOOTERS[kind](records));
    const line = drawn.find((run) => run.includes("; reason: "));
    const reversed = (text: string) => [...text].reverse().join("");
    expect(line).toMatch(
      new RegExp(
        `by Ann ${reversed("\u05D0\u05D1\u05D2")}; reason: ${reversed(HEBREW_REASON)}$`,
      ),
    );
  });

  it("keeps the footer within its 6 lines when reasons wrap", async () => {
    const [from, to] = ZONE_PAIRS[1];
    const changes = MAX_RECORDS.timeZone.changes.map((c) => ({
      ...c,
      from,
      to,
    }));
    const records = {
      timeZone: { ...MAX_RECORDS.timeZone, zone: to, changes },
    };
    const runs = zoneNoteRuns(await pageRuns(await FOOTERS[kind](records), 1));
    expect(runs.length).toBeLessThanOrEqual(FOOTER_NOTE_LINES);
    const whole = pageFooterNoteLines(records, PAGE_FOOTER_CHANGES).slice(1);
    footerChangeTexts(runs).forEach((printed, i) =>
      expectFooterChange(printed, whole[i]),
    );
  });
});

describe.each(Object.keys(ZONE_NOTES))("the %s", (kind) => {
  it("keeps an Arabic-led change to one line, within the 6", async () => {
    const changes = MAX_RECORDS.timeZone.changes.map((c, i) =>
      i ? c : { ...c, by: HEBREW_NAME, reason: ARABIC_REASON },
    );
    const records = { timeZone: { ...MAX_RECORDS.timeZone, changes } };
    const pdf = await ZONE_NOTES[kind](records);
    const notes = [];
    for (let page = 1; page <= pdf.getNumberOfPages(); page++) {
      const runs = await pageRuns(pdf, page);
      if (runs.some((run) => run.text.startsWith("Records time zone:")))
        notes.push(zoneNoteRuns(runs));
    }
    expect(notes.length).toBeGreaterThan(0);
    for (const runs of notes) {
      expect(runs).toHaveLength(FOOTER_NOTE_LINES);
      expect(runs[1].text).toMatch(/^2026-11-30 00:00 UTC .*…$/);
    }
  });
});
