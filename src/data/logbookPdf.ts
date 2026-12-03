/**
 * Responsibility: Lays out a generated logbook entry as an A4 PDF to print and
 *   sign.
 * Layer: Data. Browser-only: loads the bundled font; no React.
 * Dependencies: jspdf, src/data/pdfDraw.ts, src/data/pdfFont.ts,
 *   src/data/tablePdf.ts.
 *
 * Embeds DejaVu Sans because jsPDF's standard fonts only encode Windows-1252,
 * and an entry can hold any character.
 */
import { jsPDF } from "jspdf";
import { drawText } from "./pdfDraw";
import { loadDejaVuFont } from "./pdfFont";
import { embedFont } from "./tablePdf";

const A4_WIDTH_MM = 210;
const MARGIN_MM = 18;
const TOP_MM = 20;
const LAST_LINE_MM = 275;
const LINE_HEIGHT_MM = 5;
const FOOTER_BASELINE_MM = 287;
const FOOTER_FONT_PT = 8;
// Three wrapped note lines still clear the last text line at 275 mm.
const NOTE_LINE_MM = 3.5;
const FOOTER_GAP_MM = 4;

/**
 * Renders logbook-entry text as a paginated A4 document, 52 lines a page,
 * with a note at the foot of each page left of "Page n of N".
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
  writeLines(pdf, lines);
  writeFooters(pdf, printable(footerNote));
  return pdf;
}

function writeLines(pdf: jsPDF, lines: string[]): void {
  let y = TOP_MM;
  for (const line of lines) {
    if (y > LAST_LINE_MM) {
      pdf.addPage();
      y = TOP_MM;
    }
    drawText(pdf, line, MARGIN_MM, y);
    y += LINE_HEIGHT_MM;
  }
}

// Runs after layout, once the page count is known. The note wraps to the
// room the widest page label leaves, so it reads the same on every page.
function writeFooters(pdf: jsPDF, note: string): void {
  const pages = pdf.getNumberOfPages();
  const label = (page: number) => `Page ${page} of ${pages}`;
  pdf.setFontSize(FOOTER_FONT_PT);
  const room =
    A4_WIDTH_MM -
    2 * MARGIN_MM -
    pdf.getTextWidth(label(pages)) -
    FOOTER_GAP_MM;
  const noteLines: string[] = pdf.splitTextToSize(note, room);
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
