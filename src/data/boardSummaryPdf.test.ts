/**
 * Responsibility: Pins the board summary PDF: the organization's name that
 *   heads it, whole at the field maximum, the Prepared line, each aircraft's
 *   line, and the compact records time zone notes at the foot of every page.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/data/boardSummaryPdf.ts, src/domain/boardSummary.ts,
 *   src/data/demo.ts (seed), src/domain/recordsSettings.ts (types),
 *   tests/fixtures (pdfText, pdfRuns: PDF readers; recordsSettings).
 */
// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { demoSnapshot } from "./demo";
import { boardSummary } from "../domain/boardSummary";
import { boardSummaryParagraphs, boardSummaryPdf } from "./boardSummaryPdf";
import {
  PAGE_FOOTER_CHANGES,
  pageFooterNoteLines,
  type RecordsSettings,
  type SettingChange,
} from "../domain/recordsSettings";
import { serveDejaVuFont } from "../../tests/fixtures/pdfText";
import { MAX_RECORDS, withRecords } from "../../tests/fixtures/recordsSettings";
import {
  EDGE_SLACK_MM,
  expectApart,
  expectFooterChange,
  MAX_CERTIFICATE,
  MAX_NAME,
  pageRuns,
  PARAGRAPH_MARGIN_MM,
  zoneNoteRuns,
} from "../../tests/fixtures/pdfRuns";

const IDENTITY = { name: "Skyline Aviation", certificateNumber: "SKY123" };
const A4_WIDTH_MM = 210;
// paragraphPdf's text column ends this far across an A4 page.
const RIGHT_EDGE_MM = A4_WIDTH_MM - PARAGRAPH_MARGIN_MM;
// The zone line, 3 changes of one line each, where the full list is, and the
// change log: R80's footer budget at the maximum.
const FOOTER_NOTE_LINES = 6;

afterEach(() => {
  vi.unstubAllGlobals();
});

it("opens with the organization's name in bold, never the certificate number", () => {
  const paragraphs = boardSummaryParagraphs(
    boardSummary(demoSnapshot()),
    IDENTITY,
  );
  expect(paragraphs[0]).toEqual({ text: "Skyline Aviation", bold: true });
  expect(paragraphs[1].text).toMatch(/^Board summary - /);
  expect(JSON.stringify(paragraphs)).not.toContain("SKY123");
});

it.each([
  ["the longest name", MAX_NAME],
  ["a 60-character word of wide letters", "W".repeat(MAX_NAME.length)],
])(
  "prints %s whole, inside the text column and apart from the title",
  async (_, name) => {
    serveDejaVuFont();
    const pdf = await boardSummaryPdf(boardSummary(demoSnapshot()), {
      name,
      certificateNumber: MAX_CERTIFICATE,
    });
    const runs = await pageRuns(pdf);
    const title = runs.findIndex((run) => run.text.startsWith("Board summary"));
    const heading = runs.slice(0, title);
    // A wrap takes the space it breaks at, so compare without spaces.
    const letters = (text: string) => text.replaceAll(" ", "");
    expect(letters(heading.map((run) => run.text).join(""))).toBe(
      letters(name),
    );
    for (const run of heading) {
      expect(run.x).toBeGreaterThanOrEqual(PARAGRAPH_MARGIN_MM);
      expect(run.right).toBeLessThanOrEqual(RIGHT_EDGE_MM + EDGE_SLACK_MM);
    }
    expectApart(runs);
    expect(runs.map((run) => run.text).join(" ")).not.toContain(
      MAX_CERTIFICATE,
    );
  },
);

it("counts open discrepancies in the singular and the plural", () => {
  const summary = boardSummary(demoSnapshot());
  const line = summary.aircraft[0];
  const text = (open: number) =>
    boardSummaryParagraphs(
      {
        ...summary,
        aircraft: [{ ...line, openDiscrepancies: open }],
      },
      IDENTITY,
    ).find((p) => p.text.startsWith(line.aircraft.registration))?.text;
  expect(text(1)).toContain(" 1 open discrepancy");
  expect(text(1)).not.toContain("discrepancies");
  expect(text(0)).toContain(" 0 open discrepancies");
  expect(text(2)).toContain(" 2 open discrepancies");
});

describe("the records time zone", () => {
  // 2026-12-01 in Chicago, already 2026-12-02 in UTC.
  const CHICAGO_EVENING = Date.parse("2026-12-02T04:00:00Z");
  const changes: SettingChange[] = Array.from({ length: 5 }, (_, i) => ({
    kind: "confirmed",
    to: "America/Chicago",
    at: Date.UTC(2026, 10, 5 - i, 14, 5),
    by: "Jordan Lee",
    reason: `Check ${5 - i}`,
  }));
  const chicago: RecordsSettings = {
    timeZone: {
      zone: "America/Chicago",
      source: "stored",
      confirmed: true,
      damaged: false,
      changes,
      moreChanges: false,
    },
  };
  const FOOTER = [
    "Records time zone: Central Time (America/Chicago)",
    "2026-11-05 14:05 UTC confirmed America/Chicago by Jordan Lee; reason: Check 5",
    "2026-11-04 14:05 UTC confirmed America/Chicago by Jordan Lee; reason: Check 4",
    "2026-11-03 14:05 UTC confirmed America/Chicago by Jordan Lee; reason: Check 3",
    "…and 2 earlier. All, with full reasons, are in records-time-zone.csv in the records package.",
  ];

  // The demo board with its aircraft line repeated until it fills 2 pages.
  function longSummary(records?: RecordsSettings) {
    const s = demoSnapshot();
    const summary = boardSummary(
      records ? withRecords(s, records) : s,
      CHICAGO_EVENING,
    );
    const line = summary.aircraft[0];
    return { ...summary, aircraft: Array.from({ length: 40 }, () => line) };
  }

  async function footerRuns(records?: RecordsSettings) {
    serveDejaVuFont();
    const pdf = await boardSummaryPdf(longSummary(records), IDENTITY);
    expect(pdf.getNumberOfPages()).toBeGreaterThan(1);
    const pages = [];
    for (let page = 1; page <= pdf.getNumberOfPages(); page++) {
      const runs = await pageRuns(pdf, page);
      expectApart(runs);
      pages.push(runs.sort((a, b) => a.top - b.top));
    }
    return pages;
  }

  async function footers(records?: RecordsSettings) {
    return (await footerRuns(records)).map((runs) => runs.map((r) => r.text));
  }

  it("follows the title with the Prepared line on the records date", () => {
    const paragraphs = boardSummaryParagraphs(longSummary(chicago), IDENTITY);
    expect(paragraphs[2].text).toBe(
      "Prepared 1 Dec 2026, Central Time (America/Chicago). Recorded status only; not a maintenance release.",
    );
  });

  it("ends every page with the zone, its newest 3 changes and the CSV", async () => {
    for (const texts of await footers(chicago))
      expect(texts.slice(-FOOTER.length)).toEqual(FOOTER);
  });

  it("keeps each change to one line inside the margin, at the maximum", async () => {
    const notes = pageFooterNoteLines(MAX_RECORDS, PAGE_FOOTER_CHANGES);
    for (const runs of await footerRuns(MAX_RECORDS)) {
      const footer = zoneNoteRuns(runs).map((run) => run.text);
      expect(footer).toHaveLength(FOOTER_NOTE_LINES);
      expect(footer[0]).toBe(notes[0]);
      footer
        .slice(1, 4)
        .forEach((change, i) => expectFooterChange(change, notes[i + 1]));
      expect(footer.slice(4)).toEqual(notes.slice(4));
      for (const run of runs)
        expect(run.right).toBeLessThanOrEqual(RIGHT_EDGE_MM + EDGE_SLACK_MM);
    }
  });

  it("says the zone is not yet known on every page without a profile", async () => {
    for (const texts of await footers())
      expect(texts.at(-1)).toBe(
        "Records time zone: not yet known on this device",
      );
  });
});
