/**
 * Responsibility: Reads where a generated PDF draws its text, so tests can
 *   pin that long names and zone notes print whole, apart and inside the
 *   page and band, and that a footer's cut change line keeps its reason.
 * Layer: Test. Fixture for node-environment vitest suites.
 * Dependencies: vitest, pdfjs-dist, jspdf (types), ./organizationMaximums.
 */
import {
  getDocument,
  type PDFPageProxy,
} from "pdfjs-dist/legacy/build/pdf.mjs";
import type { jsPDF } from "jspdf";
import { expect } from "vitest";

export {
  MAX_CERTIFICATE,
  MAX_NAME,
  MAX_ORGANIZATION_LINE,
} from "./organizationMaximums";

/** Millimetres per PDF point. */
export const MM_PER_PT = 25.4 / 72;

// The table PDF band's margins and its smallest font size.
const BAND_LEFT_MARGIN_MM = 10;
const BAND_RIGHT_MARGIN_MM = 10.4;
const BAND_MIN_FONT_PT = 6;
// A glyph's reach above and below its baseline, as a share of its size.
const ASCENT = 0.76;
const DESCENT = 0.24;
/** Rounding slack when a run ends exactly at a margin. */
export const EDGE_SLACK_MM = 0.1;

// Enough of a reason to tell one change from another, so a footer that
// only just reaches the reason fails.
const MIN_REASON_CHARS = 6;
const MIN_NAME_CHARS = 3;
// What the footer prints between a change's saver and its reason.
const REASON_LEAD = "; reason: ";
// A wrapped reason's line starts at least this far right of the others.
const INDENT_MIN_MM = 1;

/** The side margins of `paragraphPdf`'s A4 portrait pages. */
export const PARAGRAPH_MARGIN_MM = 17;

/** One text run on a page, in millimetres from the page's top left. */
export interface PdfRun {
  text: string;
  x: number;
  right: number;
  /** The baseline, from the top of the page. */
  top: number;
  /** The font size in points. */
  size: number;
}

/**
 * Reads one page's text runs with their positions and sizes.
 *
 * @param pdf - The generated document.
 * @param pageNumber - The page, counted from 1.
 * @returns The page's non-empty runs, in drawing order.
 */
export async function pageRuns(pdf: jsPDF, pageNumber = 1): Promise<PdfRun[]> {
  const task = getDocument({ data: new Uint8Array(pdf.output("arraybuffer")) });
  const runs = await runsOf(await (await task.promise).getPage(pageNumber));
  await task.destroy();
  return runs;
}

/**
 * Reads every page's text runs from one parse, for long documents where
 * {@link pageRuns} per page would parse the whole file each time.
 *
 * @param pdf - The generated document.
 * @returns Each page's runs, page 1 first.
 */
export async function everyPageRuns(pdf: jsPDF): Promise<PdfRun[][]> {
  const task = getDocument({ data: new Uint8Array(pdf.output("arraybuffer")) });
  const doc = await task.promise;
  const pages: PdfRun[][] = [];
  for (let n = 1; n <= doc.numPages; n++)
    pages.push(await runsOf(await doc.getPage(n)));
  await task.destroy();
  return pages;
}

async function runsOf(page: PDFPageProxy): Promise<PdfRun[]> {
  const height = page.view[3];
  const runs: PdfRun[] = [];
  for (const item of (await page.getTextContent()).items) {
    if (!("str" in item) || !item.str) continue;
    const [, , , size, x, y] = item.transform as number[];
    runs.push({
      text: item.str,
      x: x * MM_PER_PT,
      right: (x + item.width) * MM_PER_PT,
      top: (height - y) * MM_PER_PT,
      size,
    });
  }
  return runs;
}

/**
 * Finds the run that is exactly this text.
 *
 * @param runs - A page's runs, from {@link pageRuns}.
 * @param text - The whole text of one run.
 * @returns The first run with that text.
 * @throws {Error} When no run is.
 */
export function runOf(runs: PdfRun[], text: string): PdfRun {
  const run = runs.find((x) => x.text === text);
  if (!run) throw new Error(`No run "${text}" on the page`);
  return run;
}

/**
 * Joins the runs that are pieces of one text, top to bottom, at the spaces a
 * wrap takes, so a text printed whole reads back equal to itself.
 *
 * @param runs - A page's runs, from {@link pageRuns}.
 * @param text - The text that may have wrapped.
 * @returns The pieces found, joined with single spaces.
 */
export function linesOf(runs: PdfRun[], text: string): string {
  return runs
    .filter((x) => text.includes(x.text))
    .sort((a, b) => a.top - b.top)
    .map((x) => x.text)
    .join(" ");
}

/**
 * A page's records time zone notes: the runs from the "Records time zone:"
 * line down to the last that names records-time-zone.csv or the change log.
 *
 * @param runs - A page's runs, from {@link pageRuns}.
 * @returns Those runs, top to bottom.
 * @throws {Error} When the page has no "Records time zone:" run.
 */
export function zoneNoteRuns(runs: PdfRun[]): PdfRun[] {
  const sorted = [...runs].sort((a, b) => a.top - b.top);
  const first = sorted.findIndex((x) =>
    x.text.startsWith("Records time zone:"),
  );
  if (first < 0) throw new Error("No records time zone note on the page");
  const last = sorted.findLastIndex((x) =>
    /records-time-zone\.csv|change log/.test(x.text),
  );
  return sorted.slice(first, Math.max(first, last) + 1);
}

/**
 * A table PDF's band height in millimetres, from page 1's first filled
 * rectangle, which is the band.
 *
 * @param pdf - A document made by `tablePdf`.
 * @returns The band's height in millimetres.
 * @throws {Error} When page 1 draws no rectangle.
 */
export function bandHeight(pdf: jsPDF): number {
  const band = /\S+ \S+ \S+ (-?[\d.]+) re\n/.exec(pdf.output());
  if (!band) throw new Error("No band on page 1");
  return Math.abs(Number(band[1])) * MM_PER_PT;
}

/**
 * Expects a table PDF band's run inside the page margins and the band, at
 * no less than the band's 6 pt floor.
 *
 * @param run - A run drawn in the band.
 * @param pdf - The document, for its page width.
 * @param band - The band's height, from {@link bandHeight}.
 */
export function expectInBand(run: PdfRun, pdf: jsPDF, band: number): void {
  const width = pdf.internal.pageSize.getWidth();
  const [top, bottom] = reach(run);
  expect(run.x).toBeGreaterThanOrEqual(BAND_LEFT_MARGIN_MM);
  expect(run.right).toBeLessThanOrEqual(
    width - BAND_RIGHT_MARGIN_MM + EDGE_SLACK_MM,
  );
  expect(top).toBeGreaterThan(0);
  expect(bottom).toBeLessThan(band);
  expect(run.size).toBeGreaterThanOrEqual(BAND_MIN_FONT_PT);
}

/**
 * Groups a footer's zone note runs into one text per listed change: a
 * change's own line, joined with "\n" to the indented line its reason wraps
 * onto, if any.
 *
 * @param noteRuns - A page's zone note runs, from {@link zoneNoteRuns}.
 * @returns The changes' texts, newest first.
 */
export function footerChangeTexts(noteRuns: PdfRun[]): string[] {
  const left = Math.min(...noteRuns.map((run) => run.x));
  const changes: string[] = [];
  for (const run of noteRuns) {
    if (/^\d{4}-\d\d-\d\d /.test(run.text)) changes.push(run.text);
    else if (run.x > left + INDENT_MIN_MM && changes.length)
      changes[changes.length - 1] += `\n${run.text.trim()}`;
  }
  return changes;
}

/**
 * Expects a page footer's change to print the full line's date and words
 * whole, the saver's name whole or cut with "…" after at least 3 letters,
 * and the reason's start,
 * cut with "…", on the same line or on its own wrapped line: at least
 * `minReason` characters of it, or all of a shorter reason.
 *
 * @param printed - The change as the page prints it, from
 *   {@link footerChangeTexts} or one footer line.
 * @param full - The uncut line, in the same font mapping as `printed`.
 * @param minReason - The fewest reason characters that must show.
 */
export function expectFooterChange(
  printed: string,
  full: string,
  minReason = MIN_REASON_CHARS,
): void {
  const nameAt = full.indexOf(" by ") + " by ".length;
  const reasonAt = full.indexOf(REASON_LEAD, nameAt);
  const name = full.slice(nameAt, reasonAt);
  const reason = full.slice(reasonAt + REASON_LEAD.length);
  expect(printed.slice(0, nameAt)).toBe(full.slice(0, nameAt));
  const [shownName, shownReason] = printed.includes("\n")
    ? splitOnce(printed.slice(nameAt), "\n")
    : splitOnce(printed.slice(nameAt), REASON_LEAD);
  const nameEnd = printed.includes("\n")
    ? `${name}${REASON_LEAD.trimEnd()}`
    : name;
  expect(isCutFrom(shownName, nameEnd), shownName).toBe(true);
  // Under three letters a name says nothing; the reason wraps instead.
  expect(
    shownName.replace(/(; reason:)?…?$/, "").length,
    `"${printed}" leaves the name too few letters`,
  ).toBeGreaterThanOrEqual(Math.min(MIN_NAME_CHARS, name.length));
  expect(isCutFrom(shownReason, reason), printed).toBe(true);
  const kept = shownReason.replace(/…$/, "");
  expect(
    kept.length,
    `"${printed}" shows too little reason`,
  ).toBeGreaterThanOrEqual(Math.min(minReason, reason.length));
}

function splitOnce(text: string, separator: string): [string, string] {
  const at = text.indexOf(separator);
  expect(at, `no "${separator}" in "${text}"`).toBeGreaterThanOrEqual(0);
  return [text.slice(0, at), text.slice(at + separator.length)];
}

function isCutFrom(text: string, whole: string): boolean {
  if (text === whole) return true;
  return text.endsWith("…") && whole.startsWith(text.slice(0, -"…".length));
}

/**
 * Expects no two runs' boxes, from ascent to descent, to share any space.
 *
 * @param runs - The runs to compare, each with every other.
 */
export function expectApart(runs: PdfRun[]): void {
  for (const [i, a] of runs.entries())
    for (const b of runs.slice(i + 1)) {
      const [aTop, aBottom] = reach(a);
      const [bTop, bBottom] = reach(b);
      const across = a.x < b.right && b.x < a.right;
      const down = aTop < bBottom && bTop < aBottom;
      expect(across && down, `"${a.text}" overlaps "${b.text}"`).toBe(false);
    }
}

function reach(run: PdfRun): [number, number] {
  const mm = run.size * MM_PER_PT;
  return [run.top - ASCENT * mm, run.top + DESCENT * mm];
}
