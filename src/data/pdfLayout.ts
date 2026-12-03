/**
 * Responsibility: Lays out document content as PDF pages, so writers decide
 *   what a document says and not how it flows.
 * Layer: Data. Browser-side jsPDF rendering; no React.
 * Dependencies: jspdf, src/data/tablePdf.ts (EmbeddedFont, embedFont).
 *
 * jsPDF's standard fonts encode Windows-1252 only and silently print another
 * character for anything else, so every document embeds a Unicode font.
 */
import { jsPDF } from "jspdf";
import { embedFont, type EmbeddedFont } from "./tablePdf";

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

/** One paragraph of a text document; bold paragraphs print larger. */
export interface Paragraph {
  text: string;
  bold?: boolean;
}

/**
 * Builds footer lines given `fitLine`, which cuts a line to one printed line
 * ending in "…" in the footer's font, for lines that must not wrap.
 */
export type FooterBuilder = (
  fitLine: (line: string) => string,
) => readonly string[];

/** What every page carries besides the paragraphs. */
export interface ParagraphPdfOptions {
  /**
   * Lines printed at the foot of every page, 8 pt, each wrapped whole to the
   * text width; the text stops above them. A builder can cut some of them
   * to one line first.
   */
  footer?: readonly string[] | FooterBuilder;
}

/** Layout state while paragraphs are written. */
type Page = {
  doc: jsPDF;
  y: number;
  printable: (value: string) => string;
  /** The lowest baseline a paragraph line may take. */
  lastLine: number;
};

/**
 * Flows paragraphs down A4 portrait pages in the embedded font, 12 pt for
 * bold paragraphs and 10 pt for others (the font has one style), wrapped to
 * the text width with a small gap after each paragraph. Lines continue on a
 * new page once a page is full, above the footer when there is one. Tabs
 * print as spaces; other control
 * characters except newlines are dropped. A character the font lacks prints
 * as an empty box.
 *
 * @param paragraphs - The document's text, in order.
 * @param font - The Unicode font to embed, from `loadDejaVuFont()`.
 * @param options - The footer every page carries, if any.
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
  const footer = wrapFooter(doc, printable, options.footer ?? []);
  const footerTop = FOOTER_BASELINE_MM - (footer.length - 1) * FOOTER_LINE_MM;
  const lastLine = footer.length
    ? Math.min(LAST_LINE_MM, footerTop - FOOTER_GAP_MM)
    : LAST_LINE_MM;
  if (lastLine < TOP_MM)
    throw new Error(
      "The page footer is too long to leave room for the document's text.",
    );
  const page: Page = { doc, y: TOP_MM, printable, lastLine };
  for (const paragraph of paragraphs) writeParagraph(page, paragraph);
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

function writeParagraph(page: Page, { text, bold }: Paragraph): void {
  const { doc } = page;
  doc.setFontSize(bold ? BOLD_FONT_PT : BODY_FONT_PT);
  for (const row of doc.splitTextToSize(page.printable(text), TEXT_WIDTH_MM)) {
    if (page.y > page.lastLine) {
      doc.addPage();
      page.y = TOP_MM;
    }
    doc.text(row, MARGIN_MM, page.y);
    page.y += LINE_MM;
  }
  page.y += PARAGRAPH_GAP_MM;
}

function wrapFooter(
  doc: jsPDF,
  printable: (value: string) => string,
  footer: readonly string[] | FooterBuilder,
): string[] {
  doc.setFontSize(FOOTER_FONT_PT);
  const lines =
    typeof footer === "function"
      ? footer((line) => cutToWidth(doc, printable(line), TEXT_WIDTH_MM))
      : footer;
  return lines.flatMap(
    (line) => doc.splitTextToSize(printable(line), TEXT_WIDTH_MM) as string[],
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
      doc.text(line, MARGIN_MM, top + i * FOOTER_LINE_MM),
    );
  }
}
