/**
 * Responsibility: Pins the order text is drawn in on a PDF page for lines
 *   led by, or holding, Hebrew and Arabic.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/data/pdfDraw.ts, src/data/tablePdf.ts (embedFont),
 *   tests/fixtures/pdfText.ts.
 *
 * Glyphs are read in drawing order: PDF.js text extraction applies its own
 * bidi pass and would hide a line drawn backwards.
 */
// @vitest-environment node
import { jsPDF } from "jspdf";
import { describe, expect, it } from "vitest";
import { drawText } from "./pdfDraw";
import { embedFont } from "./tablePdf";
import { dejaVuFont, pdfColoredRuns } from "../../tests/fixtures/pdfText";

const HEBREW = "\u05D0\u05D1\u05D2";
const ARABIC =
  "\u0634\u0631\u0643\u0629 \u0627\u0644\u0637\u064A\u0631\u0627\u0646";
const RECORD = "N55X due 2027-01-02 AD 2020-01-02";
const font = dejaVuFont();

describe("drawText", () => {
  it.each([
    ["Hebrew", HEBREW],
    ["Arabic", ARABIC],
  ])(
    "keeps a %s-led line's registration, date and AD number in order",
    async (_, letters) => {
      const drawn = await drawnLines([`${letters} ${RECORD}`]);
      expect(drawn[0]).toContain(RECORD);
      expect(drawn[0].endsWith(RECORD)).toBe(true);
    },
  );

  it("draws a Hebrew run right to left within a left-to-right line", async () => {
    expect(await drawnLines([`${HEBREW} N55X`])).toEqual([
      `\u05D2\u05D1\u05D0 N55X`,
    ]);
  });

  it.each([
    ["Hebrew", HEBREW],
    ["Arabic", ARABIC],
  ])("keeps number groups after %s letters in order", async (_, letters) => {
    const [line] = await drawnLines([
      `Tail N55X ${letters} 1/2/2027 3/4/2028 12 34`,
    ]);
    expect(line.startsWith("Tail N55X ")).toBe(true);
    expect(line.endsWith(" 1/2/2027 3/4/2028 12 34")).toBe(true);
  });

  it("keeps the order on every line of a block", async () => {
    const drawn = await drawnLines([
      `${HEBREW} 1/2/2027 3/4/2028`,
      `${ARABIC} ${RECORD}`,
    ]);
    expect(drawn[0].endsWith(" 1/2/2027 3/4/2028")).toBe(true);
    expect(drawn[1].endsWith(RECORD)).toBe(true);
  });
});

// The left-to-right mark drawText adds has no width; it is left out so the
// assertions read as the printed line.
async function drawnLines(lines: string[]): Promise<string[]> {
  const doc = new jsPDF({ unit: "mm" });
  embedFont(doc, font);
  drawText(doc, lines, 10, 10);
  const runs = await pdfColoredRuns(doc);
  return runs.map(({ text }) => text.replaceAll("\u200E", ""));
}
