/**
 * Responsibility: Lays out a generated logbook entry as an A4 PDF to print and
 *   sign.
 * Layer: Data. Browser-only: loads the bundled font; no React.
 * Dependencies: jspdf, src/data/pdfDraw.ts, src/data/pdfFont.ts,
 *   src/data/tablePdf.ts (embedFont, MISSING_GLYPH_NOTE).
 *
 * Embeds DejaVu Sans because jsPDF's standard fonts only encode Windows-1252,
 * and an entry can hold any character.
 */
import { jsPDF } from "jspdf";
import { drawText } from "./pdfDraw";
import { loadDejaVuFont } from "./pdfFont";
import { embedFont, MISSING_GLYPH_NOTE } from "./tablePdf";

const A4_WIDTH_MM = 210;
const MARGIN_MM = 18;
const TOP_MM = 20;
const LAST_LINE_MM = 275;
const LINE_HEIGHT_MM = 5;
const FOOTER_BASELINE_MM = 287;
const FOOTER_FONT_PT = 8;
// Three wrapped note lines still clear the last text line at 275 mm; each
// further footer line moves the last text line up by as much.
const NOTE_LINE_MM = 3.5;
const FOOTER_GAP_MM = 4;

/**
 * Renders logbook-entry text as a paginated A4 document, 52 lines a page,
 * with a note at the foot of each page left of "Page n of N". When a
 * character printed as a box, a line under the note says so on every page,
 * and pages hold 51 lines to make room for it.
 *
 * @param text - The entry text. CRLF ends a line; every other control
 *   character except newline (tab and lone CR included) prints as one space;
 *   a character the font lacks prints as a box; long lines wrap.
 * @param footerNote - The records time zone note. It prints in the footer
 *   only, never in the entry text (R12), wrapped upwards from the page
 *   number's baseline when it is longer than the room beside it.
 * @returns The document, ready for `save()`.
 * @throws {Error} "Unable to load the PDF font. Reconnect and try again." when
 *   the font cannot be fetched, offline included.
 */
export async function logbookPdf(
  text: string,
  footerNote: string,
): Promise<jsPDF> {
  const font = await loadDejaVuFont();
  const pdf = new jsPDF({ unit: "mm", format: "a4", compress: true });
  const printable = embedFont(pdf, font);
  pdf.setFontSize(10);
  const lines: string[] = pdf.splitTextToSize(
    printable(text),
    A4_WIDTH_MM - 2 * MARGIN_MM,
  );
  const notes = [printable(footerNote)];
  if (printable.hadMissingGlyph()) notes.push(MISSING_GLYPH_NOTE);
  writeLines(pdf, lines, LAST_LINE_MM - (notes.length - 1) * NOTE_LINE_MM);
  writeFooters(pdf, notes);
  return pdf;
}

function writeLines(pdf: jsPDF, lines: string[], lastLine: number): void {
  let y = TOP_MM;
  for (const line of lines) {
    if (y > lastLine) {
      pdf.addPage();
      y = TOP_MM;
    }
    drawText(pdf, line, MARGIN_MM, y);
    y += LINE_HEIGHT_MM;
  }
}

// Runs after layout, once the page count is known. The notes wrap to the
// room the widest page label leaves, so they read the same on every page.
function writeFooters(pdf: jsPDF, notes: string[]): void {
  const pages = pdf.getNumberOfPages();
  const label = (page: number) => `Page ${page} of ${pages}`;
  pdf.setFontSize(FOOTER_FONT_PT);
  const room =
    A4_WIDTH_MM -
    2 * MARGIN_MM -
    pdf.getTextWidth(label(pages)) -
    FOOTER_GAP_MM;
  const noteLines = notes.flatMap((note): string[] =>
    pdf.splitTextToSize(note, room),
  );
  const noteTop = FOOTER_BASELINE_MM - (noteLines.length - 1) * NOTE_LINE_MM;
  for (let page = 1; page <= pages; page++) {
    pdf.setPage(page);
    noteLines.forEach((line, i) =>
      drawText(pdf, line, MARGIN_MM, noteTop + i * NOTE_LINE_MM),
    );
    drawText(pdf, label(page), A4_WIDTH_MM - MARGIN_MM, FOOTER_BASELINE_MM, {
      align: "right",
    });
  }
}
