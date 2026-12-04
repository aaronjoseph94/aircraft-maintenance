/**
 * Responsibility: Serves the bundled PDF font to code under test and reads a
 *   generated PDF back as the text lines a reader sees, as colored runs, as
 *   runs in drawing order, or as the runs drawn bold.
 * Layer: Test. Fixture for node-environment vitest suites.
 * Dependencies: vitest, pdfjs-dist, jspdf (types),
 *   public/fonts/DejaVuSans.ttf, src/data/tablePdf.ts (EmbeddedFont type).
 *
 * A document in an embedded font stores glyph ids, not readable strings, so
 * its text is checked through PDF.js as a viewer would extract it.
 */
import { readFileSync } from "node:fs";
import { getDocument, OPS } from "pdfjs-dist/legacy/build/pdf.mjs";
import type { jsPDF } from "jspdf";
import { vi } from "vitest";
import type { EmbeddedFont } from "../../src/data/tablePdf";

// PDF text rendering mode 2: fill the glyphs, then stroke their outlines.
const FILL_THEN_STROKE = 2;
const FONT_URL = new URL("../../public/fonts/DejaVuSans.ttf", import.meta.url);

/** Right-to-left text to lead or interrupt a printed line with. */
export const RTL_SAMPLES = [
  ["Hebrew", "\u05D0\u05D1\u05D2"],
  [
    "Arabic",
    "\u0634\u0631\u0643\u0629 \u0627\u0644\u0637\u064A\u0631\u0627\u0646",
  ],
] as const;

/**
 * The bundled DejaVu Sans as `loadDejaVuFont()` returns it.
 *
 * @returns The font, base64-encoded, under its file and family names.
 */
export function dejaVuFont(): EmbeddedFont {
  return {
    file: "DejaVuSans.ttf",
    name: "DejaVu",
    base64: readFileSync(FONT_URL).toString("base64"),
  };
}

/**
 * Makes `fetch` answer every request with the bundled font, as the site
 * serves it; undo with `vi.unstubAllGlobals()`.
 */
export function serveDejaVuFont(): void {
  const bytes = readFileSync(FONT_URL);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(new Uint8Array(bytes))),
  );
}

/**
 * Reads every page's text runs: jsPDF writes each wrapped line as one run.
 *
 * @param pdf - The generated document.
 * @returns The non-empty runs, pages in order.
 */
export async function pdfLines(pdf: jsPDF): Promise<string[]> {
  const task = getDocument({ data: new Uint8Array(pdf.output("arraybuffer")) });
  const doc = await task.promise;
  const lines: string[] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const { items } = await (await doc.getPage(n)).getTextContent();
    for (const item of items)
      if ("str" in item && item.str) lines.push(item.str);
  }
  await task.destroy();
  return lines;
}

/** One text run as drawn, with the fill color it was drawn in. */
export interface ColoredRun {
  text: string;
  /** The fill color as PDF.js reports it, `#rrggbb`. */
  color: string;
}

/**
 * Reads every page's text runs with their fill colors, from PDF.js's
 * operator list, since text extraction drops color.
 *
 * @param pdf - The generated document.
 * @returns The runs, pages in order, each in the color last set before it.
 */
export async function pdfColoredRuns(pdf: jsPDF): Promise<ColoredRun[]> {
  const task = getDocument({ data: new Uint8Array(pdf.output("arraybuffer")) });
  const doc = await task.promise;
  const runs: ColoredRun[] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const { fnArray, argsArray } = await (
      await doc.getPage(n)
    ).getOperatorList();
    runs.push(...coloredRunsOf(fnArray, argsArray));
  }
  await task.destroy();
  return runs;
}

/**
 * Pairs each text run with the fill color last set before it, ignoring q/Q
 * graphics-state saves: the app's PDF code saves state only around bold
 * text, and never changes the fill color inside.
 */
function coloredRunsOf(
  fnArray: number[],
  argsArray: unknown[][],
): ColoredRun[] {
  const runs: ColoredRun[] = [];
  // PDF's initial fill color, until a page sets another.
  let color = "#000000";
  fnArray.forEach((fn, i) => {
    if (fn === OPS.setFillRGBColor) color = String(argsArray[i][0]);
    if (fn === OPS.showText)
      runs.push({ text: glyphText(argsArray[i][0]), color });
  });
  return runs;
}

/**
 * Reads every page's text runs as their glyphs are drawn, left to right, so
 * a line printed in the wrong bidi order shows; PDF.js text extraction
 * would reorder it. Zero-width left-to-right marks are left out.
 *
 * @param pdf - The generated document.
 * @returns The runs' text, pages in order.
 */
export async function pdfDrawnRuns(pdf: jsPDF): Promise<string[]> {
  const runs = await pdfColoredRuns(pdf);
  return runs.map(({ text }) => text.replaceAll("\u200E", ""));
}

/**
 * Reads every page's text runs drawn bold: filled and stroked (text rendering
 * mode 2), as the embedded font has no bold face.
 *
 * @param pdf - The generated document.
 * @returns The bold runs' text, pages in order.
 */
export async function pdfBoldRuns(pdf: jsPDF): Promise<string[]> {
  const task = getDocument({ data: new Uint8Array(pdf.output("arraybuffer")) });
  const doc = await task.promise;
  const runs: string[] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const { fnArray, argsArray } = await (
      await doc.getPage(n)
    ).getOperatorList();
    runs.push(...boldRunsOf(fnArray, argsArray));
  }
  await task.destroy();
  return runs;
}

// The rendering mode is graphics state, so q/Q save and restore it.
function boldRunsOf(fnArray: number[], argsArray: unknown[][]): string[] {
  const runs: string[] = [];
  const saved: number[] = [];
  let mode = 0;
  fnArray.forEach((fn, i) => {
    if (fn === OPS.save) saved.push(mode);
    if (fn === OPS.restore) mode = saved.pop() ?? 0;
    if (fn === OPS.setTextRenderingMode) mode = Number(argsArray[i][0]);
    if (fn === OPS.showText && mode === FILL_THEN_STROKE)
      runs.push(glyphText(argsArray[i][0]));
  });
  return runs;
}

// A showText argument mixes glyphs with numeric spacing adjustments.
function glyphText(glyphs: unknown): string {
  if (!Array.isArray(glyphs)) return "";
  return glyphs
    .map((glyph: unknown) =>
      typeof glyph === "object" && glyph !== null && "unicode" in glyph
        ? String(glyph.unicode)
        : "",
    )
    .join("");
}
