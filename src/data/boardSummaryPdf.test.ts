/**
 * Responsibility: Pins the board summary PDF: the organization's name that
 *   heads it, whole at the field maximum, and each aircraft's line.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/data/boardSummaryPdf.ts, src/domain/boardSummary.ts,
 *   src/data/demo.ts (seed), tests/fixtures (pdfText, pdfRuns: PDF readers).
 */
// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest";
import { demoSnapshot } from "./demo";
import { boardSummary } from "../domain/boardSummary";
import { boardSummaryParagraphs, boardSummaryPdf } from "./boardSummaryPdf";
import { serveDejaVuFont } from "../../tests/fixtures/pdfText";
import {
  expectApart,
  MAX_CERTIFICATE,
  MAX_NAME,
  pageRuns,
} from "../../tests/fixtures/pdfRuns";

const IDENTITY = { name: "Skyline Aviation", certificateNumber: "SKY123" };
// paragraphPdf's text column on an A4 page.
const LEFT_MARGIN_MM = 17;
const RIGHT_EDGE_MM = 193;
// Rounding slack when a run ends exactly at the column's edge.
const EDGE_SLACK_MM = 0.1;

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
      expect(run.x).toBeGreaterThanOrEqual(LEFT_MARGIN_MM);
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
