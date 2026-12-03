/**
 * Responsibility: Pins the order text is drawn in on a PDF page for lines
 *   led by, or holding, Hebrew and Arabic, and that every PDF text draw in
 *   the app's source goes through the one helper that fixes it.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/data/pdfDraw.ts, src/data/tablePdf.ts (embedFont),
 *   tests/fixtures/pdfText.ts, node:fs (the app's source).
 *
 * Glyphs are read in drawing order: PDF.js text extraction applies its own
 * bidi pass and would hide a line drawn backwards.
 */
// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { jsPDF } from "jspdf";
import { describe, expect, it } from "vitest";
import { drawText } from "./pdfDraw";
import { embedFont } from "./tablePdf";
import { dejaVuFont, pdfColoredRuns } from "../../tests/fixtures/pdfText";

const SOURCE_DIR = "src";
const HEBREW = "\u05D0\u05D1\u05D2";
const ARABIC =
  "\u0634\u0631\u0643\u0629 \u0627\u0644\u0637\u064A\u0631\u0627\u0646";
const RECORD = "N55X due 2027-01-02 AD 2020-01-02";
const ZONE_CHANGE = "2026-03-01 08:00 UTC zone set to UTC by ";
const font = dejaVuFont();

describe("drawText", () => {
  it.each([
    ["Hebrew", HEBREW],
    ["Arabic", ARABIC],
  ])(
    "keeps the registration, date and AD number in order on a line led by %s",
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

  it.each([
    ["a geresh", "\u05F3"],
    ["a maqaf", "\u05BE"],
    ["an Arabic question mark", "\u061F"],
    ["an Arabic semicolon", "\u061B"],
    ["an Arabic five-pointed star", "\u066D"],
  ])("keeps number groups in order after %s", async (_, mark) => {
    const [line] = await drawnLines([`Hobbs ${mark} 1200 1500`]);
    expect(line.endsWith(" 1200 1500")).toBe(true);
  });

  it("keeps Arabic-Indic number groups in order after an Arabic letter", async () => {
    const groups = "\u0661\u0662 \u0663\u0664";
    const [line] = await drawnLines([`Tail ${ARABIC} ${groups}`]);
    expect(line.endsWith(` ${groups}`)).toBe(true);
  });

  it("adds no invisible mark to a line without right-to-left text", async () => {
    const doc = new jsPDF({ unit: "mm" });
    embedFont(doc, font);
    drawText(doc, RECORD, 10, 10);
    expect((await pdfColoredRuns(doc)).map(({ text }) => text)).toEqual([
      RECORD,
    ]);
  });

  it("keeps a Hebrew name before the colon and the Hebrew reason after it", async () => {
    const reason = "\u05D3\u05D4\u05D5";
    const [line] = await drawnLines([`${ZONE_CHANGE}${HEBREW}: ${reason}`]);
    expect(line).toBe(`${ZONE_CHANGE}\u05D2\u05D1\u05D0: \u05D5\u05D4\u05D3`);
  });

  it("adds no invisible mark to a colon on a line without right-to-left text", async () => {
    const doc = new jsPDF({ unit: "mm" });
    embedFont(doc, font);
    const line = `${ZONE_CHANGE}Records Office: moved base`;
    drawText(doc, line, 10, 10);
    expect((await pdfColoredRuns(doc)).map(({ text }) => text)).toEqual([line]);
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

describe("PDF source", () => {
  it("draws text only through drawText", () => {
    const direct = sources().filter(({ text }) => drawsTextDirectly(text));
    expect(direct.map(({ file }) => file)).toEqual([
      join(SOURCE_DIR, "data", "pdfDraw.ts"),
    ]);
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

// Every non-test module, so a draw through a jsPDF document passed in
// untyped, from a module that never names jspdf, is found too.
function sources(): { file: string; text: string }[] {
  return readdirSync(SOURCE_DIR, { recursive: true, encoding: "utf8" })
    .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file))
    .map((file) => join(SOURCE_DIR, file))
    .map((file) => ({ file, text: readFileSync(file, "utf8") }));
}

// A jsPDF text draw takes at least the text, x and y; a `.text(...)` call
// with fewer arguments, such as a CSV reader's `read.text("name")` or a
// response's `text()`, is something else.
function drawsTextDirectly(source: string): boolean {
  return [...source.matchAll(/\.text\(/g)].some(
    (call) => topLevelCommas(source, (call.index ?? 0) + call[0].length) >= 2,
  );
}

// Commas outside nested brackets, from just inside an opening parenthesis
// to its match.
function topLevelCommas(source: string, start: number): number {
  let depth = 0;
  let commas = 0;
  for (const ch of source.slice(start)) {
    if (depth === 0 && ch === ")") return commas;
    if ("([{".includes(ch)) depth++;
    else if (")]}".includes(ch)) depth--;
    else if (depth === 0 && ch === ",") commas++;
  }
  return commas;
}
