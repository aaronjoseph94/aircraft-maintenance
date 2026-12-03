/**
 * Responsibility: Lays out document content as PDF pages, so writers decide
 *   what a document says and not how it flows.
 * Layer: Data. Browser-side jsPDF rendering; no React.
 * Dependencies: jspdf, src/data/pdfDraw.ts (drawText),
 *   src/data/tablePdf.ts (EmbeddedFont, embedFont, MISSING_GLYPH_NOTE),
 *   src/data/brandingImages.ts (PdfImage type),
 *   src/domain/recordsSettings.ts (LineFit type).
 *
 * jsPDF's standard fonts encode Windows-1252 only and silently print another
 * character for anything else, so every document embeds a Unicode font.
 */
import { jsPDF, type TextOptionsLight } from "jspdf";
import { drawText } from "./pdfDraw";
import {
  embedFont,
  MISSING_GLYPH_NOTE,
  type EmbeddedFont,
  type Printable,
} from "./tablePdf";
import type { PdfImage } from "./brandingImages";
import type { LineFit } from "../domain/recordsSettings";

const MARGIN_MM = 17;
const TOP_MM = 18;
const TEXT_WIDTH_MM = 176;
const LAST_LINE_MM = 275;
const LINE_MM = 6;
const PARAGRAPH_GAP_MM = 2;
const BOLD_FONT_PT = 12;
const BODY_FONT_PT = 10;
const FOOTER_FONT_PT = 8;
// 10 mm above the foot of an A4 page.
const FOOTER_BASELINE_MM = 287;
const FOOTER_LINE_MM = 3.5;
// Keeps a 10 pt line's descenders clear of the footer's first line.
const FOOTER_GAP_MM = 8;
const FOOTER_GREY = 75;
const LOGO_TOP_MM = 8;
const LOGO_HEIGHT_MM = 12;
const LOGO_MAX_WIDTH_MM = 60;
// Thinner than this, a logo prints as a stray hairline, not a mark.
const LOGO_MIN_SIDE_MM = 2;
// One line below the logo's foot, so a 12 pt line's ascenders clear it.
const BELOW_LOGO_MM = LOGO_TOP_MM + LOGO_HEIGHT_MM + LINE_MM;
// Stroking glyph outlines this wide reads as bold from 8 to 15 pt, at no
// cost in file size: the font has one face, and a bold face would add about
// 700 KB to fetch and 300 KB to every PDF.
const BOLD_STROKE_MM = 0.18;

/** One paragraph of a text document; bold paragraphs print larger, bold. */
export interface Paragraph {
  text: string;
  bold?: boolean;
}

/**
 * Builds footer lines given `fit`, which measures text in the footer's font
 * and cuts it to a room (one whole line by default), ending in "…", for
 * lines that must not wrap.
 */
export type FooterBuilder = (fit: LineFit) => readonly string[];

/** What every page carries besides the paragraphs. */
export interface ParagraphPdfOptions {
  /**
   * Lines printed at the foot of every page, 8 pt, each wrapped whole to the
   * text width; the text stops above them. A builder can cut some of them
   * to one line first.
   */
  footer?: readonly string[] | FooterBuilder;
  /**
   * The organization's logo, top left on page 1: 12 mm tall, or narrower
   * than 60 mm and shorter; page 1's text starts below it. It is left out
   * when it would be thinner than 2 mm, or the footer leaves no room for
   * text below it.
   */
  logo?: PdfImage;
}

/** Layout state while paragraphs are written. */
type Page = {
  doc: jsPDF;
  y: number;
  /** The lowest baseline a paragraph line may take. */
  lastLine: number;
};

/**
 * Flows paragraphs down A4 portrait pages in the embedded font, 12 pt and
 * stroked (see `drawBoldText`) for bold paragraphs and 10 pt for others,
 * wrapped to the text width with a small gap after each paragraph. Lines
 * continue on a new page once a page is full, above the footer when there
 * is one. CRLF ends a line; every other control character except a newline
 * prints as a space, and a hidden character as nothing. A character the font lacks
 * prints as an empty box, and then the footer ends with a line saying so.
 *
 * @param paragraphs - The document's text, in order.
 * @param font - The Unicode font to embed, from `loadDejaVuFont()`.
 * @param options - The footer every page carries and the logo, if any. A
 *   logo that cannot be embedded is left out and the document still prints.
 * @returns The document, ready for `save()`.
 * @throws {Error} "The page footer is too long to leave room for the
 *   document's text." when the wrapped footer reaches the top of the page.
 */
export function paragraphPdf(
  paragraphs: Paragraph[],
  font: EmbeddedFont,
  options: ParagraphPdfOptions = {},
): jsPDF {
  const doc = new jsPDF();
  const printable = embedFont(doc, font);
  const printed = paragraphs.map((p) => ({ ...p, text: printable(p.text) }));
  const footer = wrapFooter(doc, printable, options.footer ?? []);
  const footerTop = FOOTER_BASELINE_MM - (footer.length - 1) * FOOTER_LINE_MM;
  const lastLine = footer.length
    ? Math.min(LAST_LINE_MM, footerTop - FOOTER_GAP_MM)
    : LAST_LINE_MM;
  if (lastLine < TOP_MM)
    throw new Error(
      "The page footer is too long to leave room for the document's text.",
    );
  const roomBelowLogo = lastLine >= BELOW_LOGO_MM;
  const drawn = options.logo && roomBelowLogo && drawLogo(doc, options.logo);
  const y = drawn ? BELOW_LOGO_MM : TOP_MM;
  const page: Page = { doc, y, lastLine };
  for (const paragraph of printed) writeParagraph(page, paragraph);
  writeFooters(doc, footer, footerTop);
  return doc;
}

/**
 * Cuts a line to fit a width in the document's current font and size,
 * ending it in an ellipsis, for text that must take one line.
 *
 * @param doc - The document, set to the font and size the line prints in.
 * @param text - The line.
 * @param width - The room, in the document's units.
 * @param ellipsis - What marks the cut; "..." for a font without "…".
 * @returns `text` when it fits; else its longest start, whole characters,
 *   that fits with the ellipsis after it.
 */
export function cutToWidth(
  doc: jsPDF,
  text: string,
  width: number,
  ellipsis = "…",
): string {
  if (doc.getTextWidth(text) <= width) return text;
  const chars = Array.from(text);
  const fits = (n: number) =>
    doc.getTextWidth(chars.slice(0, n).join("") + ellipsis) <= width;
  let low = 0;
  let high = chars.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (fits(mid)) low = mid;
    else high = mid - 1;
  }
  return chars.slice(0, low).join("") + ellipsis;
}

/**
 * Draws text bold in the embedded font, which has one face, by stroking the
 * glyphs' outlines in the text color as well as filling them. The text still
 * reads back as text, and the line width, dash and draw color in force
 * before are restored after.
 *
 * @param doc - A document measured in millimetres, set to the font, size and
 *   text color the text prints in.
 * @param text - The text, or its lines, already printable in the font.
 * @param x - Where it starts, in millimetres.
 * @param y - Its first baseline, in millimetres.
 * @param options - jsPDF's text options, such as `align`.
 */
export function drawBoldText(
  doc: jsPDF,
  text: string | string[],
  x: number,
  y: number,
  options: TextOptionsLight = {},
): void {
  const width = doc.getLineWidth();
  const draw = doc.getDrawColor();
  doc.saveGraphicsState();
  doc.setDrawColor(doc.getTextColor());
  doc.setLineWidth(BOLD_STROKE_MM);
  doc.setLineDashPattern([], 0);
  drawText(doc, text, x, y, { ...options, renderingMode: "fillThenStroke" });
  doc.restoreGraphicsState();
  // The PDF restores its state at Q, but jsPDF's record of it does not.
  doc.setLineWidth(width);
  doc.setDrawColor(draw);
}

/**
 * Measures and cuts footer text in the document's current font and size,
 * for footer builders that must keep a line to one printed line.
 *
 * @param doc - The document, set to the footer's font and size.
 * @param printable - The document's character mapping, applied first.
 * @param width - One footer line's width, in the document's units.
 * @returns A fit whose `cut` uses {@link cutToWidth}. A box counts towards
 *   the box line only where `cut` keeps it; `measure` never counts one.
 */
export function lineFit(
  doc: jsPDF,
  printable: Printable,
  width: number,
): LineFit {
  return {
    width,
    measure: (text) => measureUncounted(doc, printable, text),
    cut: (text, room = width) =>
      printable.fitted(text, (printed) => cutToWidth(doc, printed, room)),
  };
}

// Measuring is not printing: keeping nothing of the measured text means a
// box in it is never counted.
function measureUncounted(
  doc: jsPDF,
  printable: Printable,
  text: string,
): number {
  let width = 0;
  printable.fitted(text, (printed) => {
    width = doc.getTextWidth(printed);
    return "";
  });
  return width;
}

function writeParagraph(page: Page, { text, bold }: Paragraph): void {
  const { doc } = page;
  doc.setFontSize(bold ? BOLD_FONT_PT : BODY_FONT_PT);
  for (const row of doc.splitTextToSize(text, TEXT_WIDTH_MM)) {
    if (page.y > page.lastLine) {
      doc.addPage();
      page.y = TOP_MM;
    }
    if (bold) drawBoldText(doc, row, MARGIN_MM, page.y);
    else drawText(doc, row, MARGIN_MM, page.y);
    page.y += LINE_MM;
  }
  page.y += PARAGRAPH_GAP_MM;
}

// Runs before any text is written, so it draws on page 1.
function drawLogo(doc: jsPDF, logo: PdfImage): boolean {
  const scale = Math.min(
    LOGO_HEIGHT_MM / logo.height,
    LOGO_MAX_WIDTH_MM / logo.width,
  );
  const [width, height] = [logo.width * scale, logo.height * scale];
  if (Math.min(width, height) < LOGO_MIN_SIDE_MM) return false;
  try {
    doc.addImage(logo.data, "PNG", MARGIN_MM, LOGO_TOP_MM, width, height);
  } catch {
    // A stored PNG is checked by its structure only, so its pixel data may
    // not inflate; the document prints without the logo rather than fail.
    return false;
  }
  return true;
}

// Runs once every paragraph is made printable, so the box line is added
// whenever any text, the footer's included, printed a box that the page
// shows: a box cut from a fitted line does not count.
function wrapFooter(
  doc: jsPDF,
  printable: Printable,
  footer: readonly string[] | FooterBuilder,
): string[] {
  doc.setFontSize(FOOTER_FONT_PT);
  const lines =
    typeof footer === "function"
      ? footer(lineFit(doc, printable, TEXT_WIDTH_MM))
      : footer;
  const printed = lines.map(printable);
  if (printable.hadMissingGlyph()) printed.push(MISSING_GLYPH_NOTE);
  return printed.flatMap(
    (line) => doc.splitTextToSize(line, TEXT_WIDTH_MM) as string[],
  );
}

// Runs once the text is laid out, so every page, the last included, gets it.
function writeFooters(doc: jsPDF, lines: string[], top: number): void {
  if (!lines.length) return;
  doc.setFontSize(FOOTER_FONT_PT);
  doc.setTextColor(FOOTER_GREY);
  for (let n = 1; n <= doc.getNumberOfPages(); n++) {
    doc.setPage(n);
    lines.forEach((line, i) =>
      drawText(doc, line, MARGIN_MM, top + i * FOOTER_LINE_MM),
    );
  }
}
