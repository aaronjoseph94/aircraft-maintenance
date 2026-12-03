/**
 * Responsibility: Draws text on a PDF page in the order the record stores it.
 * Layer: Data. Browser-side jsPDF drawing; every PDF text draw goes through
 *   here, which a source test enforces.
 * Dependencies: jspdf.
 *
 * jsPDF reorders each line with the Unicode bidi algorithm before drawing.
 * By default it reads text as already visual, so a line led by a Hebrew or
 * Arabic letter prints its registrations, dates and AD numbers backwards.
 */
import type { jsPDF, TextOptionsLight } from "jspdf";

/**
 * The bidi options for every text draw: stored (logical) left-to-right text
 * in, drawn left-to-right out, so Latin and digits keep their order on any
 * line and runs of Hebrew or Arabic read right to left within themselves.
 */
export const PDF_TEXT_DIRECTION = {
  isInputVisual: false,
  isOutputVisual: true,
  isInputRtl: false,
  isOutputRtl: false,
} as const satisfies TextOptionsLight;

const LEFT_TO_RIGHT_MARK = "\u200E";

/**
 * Draws text with `PDF_TEXT_DIRECTION`. Number groups after a Hebrew or
 * Arabic letter keep their order: the bidi algorithm would otherwise read
 * "N55X <letters> 1/2/2027 3/4/2028" as one right-to-left run and print the
 * dates swapped. Callers pass text already made printable.
 *
 * @param doc - The document to draw on, at its current font and color.
 * @param text - One line, or lines drawn one below the other.
 * @param x - Left edge in mm, or the anchor `options.align` names.
 * @param y - Baseline of the first line in mm.
 * @param options - Further jsPDF options; the direction ones are fixed.
 */
export function drawText(
  doc: jsPDF,
  text: string | string[],
  x: number,
  y: number,
  options: TextOptionsLight = {},
): void {
  const drawn = Array.isArray(text)
    ? text.map(keepNumberOrder)
    : keepNumberOrder(text);
  doc.text(drawn, x, y, { ...options, ...PDF_TEXT_DIRECTION });
}

// A zero-width left-to-right mark after the last right-to-left letter before
// a number ends that letter's run there, so each later number group is
// placed left to right. Marks after the letter stay attached to it.
function keepNumberOrder(line: string): string {
  return line.replace(
    /((?=\p{L})[\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}\p{Script=Samaritan}\p{Script=Mandaic}]\p{M}*)(?=[^\p{L}\p{N}]*\p{N})/gu,
    `$1${LEFT_TO_RIGHT_MARK}`,
  );
}
