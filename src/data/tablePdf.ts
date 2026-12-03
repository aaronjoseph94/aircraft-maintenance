/**
 * Responsibility: Lays out titled tables and their notes as letter-size PDF
 *   pages with a brand header and numbered footers.
 * Layer: Data. Browser-side jsPDF rendering; no React.
 * Dependencies: jspdf.
 *
 * Shared by the status sheet and the records package so both print alike.
 * The built-in Helvetica encodes printable ASCII only; a caller that needs
 * Unicode passes an embedded font.
 */
import { jsPDF } from "jspdf";

type Rgb = [number, number, number];

/** How a status cell prints: danger red and bold, caution amber. */
export type PdfTone = "danger" | "caution";

/** A page's orientation; a letter page is 215.9 by 279.4 mm. */
export type PageOrientation = "portrait" | "landscape";

/** One table of a document and the notes printed under it. */
export interface PdfTable {
  title: string;
  columns: string[];
  /** One cell per column; a cell may hold newlines. */
  rows: string[][];
  notes: string[];
  /** Relative column widths; equal widths when left out. */
  shares?: number[];
  /** The table starts on a page of this orientation; the document's if unset. */
  orientation?: PageOrientation;
  /** The column whose cells print in their row's tone. */
  statusColumn?: number;
  /** Each row's tone, by row; a row without one prints in ink. */
  tones?: (PdfTone | undefined)[];
}

/** A TrueType font to embed, already base64-encoded, with one style only. */
export interface EmbeddedFont {
  file: string;
  name: string;
  base64: string;
}

/**
 * The brand band: a bold title and a subtitle at the left, text at the right.
 * Right-hand text never overprints the left-hand line beside it and is never
 * cut: it shrinks from 8 pt to no less than 6 pt, then wraps. The
 * organization wraps upward from the first line and `right` downward from
 * the second, so the left side under the subtitle stays free for a third
 * line (a dating line), which needs a taller band.
 */
export interface TablePdfHeader {
  title: string;
  subtitle: string;
  /** At the right of the first line, or of the second under an organization. */
  right: string;
  /** Who the document is from, at the right of the band's first line. */
  organization?: string;
}

/** What every page shows besides the tables. */
export interface TablePdfOptions {
  /** The orientation of pages whose table does not ask for another. */
  orientation: PageOrientation;
  /** The brand band at the top of every page. */
  header: TablePdfHeader;
  /** The note at the left of each footer, and the label before "Page n of N". */
  footer: { note: string; label: string };
  /** Replaces Helvetica, so any character prints. Headings are not bold. */
  font?: EmbeddedFont;
}

const LETTER_SHORT_MM = 215.9;
const LETTER_LONG_MM = 279.4;
const LEFT_MM = 10;
const RIGHT_MARGIN_MM = 10.4;
const TOP_MM = 26;
const BOTTOM_MARGIN_MM = 21.9;
const FOOTER_MARGIN_MM = 11.9;
const HEADER_BAND_MM = 20;
const BAND_FIRST_LINE_MM = 10;
const BAND_SECOND_LINE_MM = 16;
// Right-hand band text shrinks to this before it wraps; smaller stops
// reading cleanly on a printed records copy.
const BAND_MIN_FONT_PT = 6;
const BAND_FONT_STEP_PT = 0.5;
// The least space kept between left- and right-hand band text.
const BAND_GAP_MM = 4;
const BAND_LINE_SPACING = 1.15;
const MM_PER_PT = 25.4 / 72;
// The space character; everything below it is a control character.
const FIRST_PRINTABLE_CODE = 0x20;
// DejaVu Sans has it, and it reads as "a character is missing here".
const MISSING_GLYPH = "\u25A1";
const LINE_MM = 3.8;
const CELL_PADDING_MM = 2;
const TITLE_FONT_PT = 15;
const BODY_FONT_PT = 8;
const CELL_FONT_PT = 8.5;
// Start a table on a fresh page unless its heading and a few rows fit.
const TABLE_START_SPACE_MM = 35;
// Keep ordinary rows together; only rows taller than this are split.
const SPLIT_ROW_MM = 140;
const BRAND: Rgb = [34, 48, 64];
const HEADING_FILL: Rgb = [60, 76, 96];
const STRIPE: Rgb = [243, 245, 248];
const WHITE: Rgb = [255, 255, 255];
const DANGER: Rgb = [165, 35, 35];
const CAUTION: Rgb = [134, 83, 0];
const INK: Rgb = [28, 36, 48];
const GRID: Rgb = [205, 212, 222];
const TONE_INK: Record<PdfTone, Rgb> = { danger: DANGER, caution: CAUTION };
const NEGATIVE_NUMBER = /^-\d/;

/** Where text may go on a page of one orientation. */
type Geometry = {
  pageWidth: number;
  textWidth: number;
  right: number;
  bottom: number;
  footer: number;
};

/** The font in use and how a cell's text is made printable in it. */
type Face = {
  name: string;
  boldStyle: "bold" | "normal";
  printable: (value: string) => string;
};

/** Layout state while one document is written. */
type Layout = {
  pdf: jsPDF;
  face: Face;
  options: TablePdfOptions;
  orientation: PageOrientation;
  page: Geometry;
  y: number;
};

type Table = {
  title: string;
  labels: string[];
  widths: number[];
  statusColumn?: number;
  tones: (PdfTone | undefined)[];
};

/**
 * Writes tables as a letter-size document: each table's title, a filled
 * heading row, striped rows, then its notes, flowing across pages. A table
 * whose orientation differs from the current page starts a new page, and the
 * first page takes the first table's orientation. A row continued on a new
 * page repeats the table heading. A status cell prints in its row's tone,
 * whatever its words; any other cell holding a negative number prints red
 * and bold; the first column is bold. With Helvetica, dashes print as "-" and
 * other non-ASCII characters as spaces; with an embedded font, a character it
 * lacks prints as a box.
 *
 * @param tables - The tables in reading order.
 * @param options - The orientation, header, footer and optional font.
 * @returns The document, ready for `save()` or `output()`.
 */
export function tablePdf(tables: PdfTable[], options: TablePdfOptions): jsPDF {
  const orientation = tables[0]?.orientation ?? options.orientation;
  const pdf = new jsPDF({ unit: "mm", format: "letter", orientation });
  const layout: Layout = {
    pdf,
    face: installFont(pdf, options.font),
    options,
    orientation,
    page: geometry(orientation),
    y: TOP_MM,
  };
  drawPageHeader(layout);
  for (const table of tables) {
    const wanted = table.orientation ?? options.orientation;
    if (wanted !== layout.orientation) startPage(layout, wanted);
    writeTable(layout, table);
    for (const note of table.notes) writeNote(layout, note);
  }
  writeFooters(layout);
  return pdf;
}

function installFont(pdf: jsPDF, font: EmbeddedFont | undefined): Face {
  if (!font)
    return { name: "helvetica", boldStyle: "bold", printable: toPrintable };
  // jsPDF falls back to Times for a style the font lacks.
  return {
    name: font.name,
    boldStyle: "normal",
    printable: embedFont(pdf, font),
  };
}

function geometry(orientation: PageOrientation): Geometry {
  const landscape = orientation === "landscape";
  const pageWidth = landscape ? LETTER_LONG_MM : LETTER_SHORT_MM;
  const pageHeight = landscape ? LETTER_SHORT_MM : LETTER_LONG_MM;
  return {
    pageWidth,
    textWidth: roundMm(pageWidth - LEFT_MM - RIGHT_MARGIN_MM),
    right: roundMm(pageWidth - RIGHT_MARGIN_MM),
    bottom: roundMm(pageHeight - BOTTOM_MARGIN_MM),
    footer: roundMm(pageHeight - FOOTER_MARGIN_MM),
  };
}

// Page edges are whole tenths of a millimetre; the subtraction is not.
function roundMm(value: number): number {
  return Math.round(value * 10) / 10;
}

function toPrintable(value: string): string {
  return value.replace(/[–—]/g, "-").replace(/[^\x20-\x7e\n]/g, " ");
}

/**
 * Makes text safe to print in an embedded font: jsPDF leaves out the rest of
 * a line after a tab, and draws nothing useful for other control characters.
 *
 * @param value - Text to print.
 * @returns The text with each tab as one space and every other C0 control
 *   character, CR included, removed; newlines and everything from U+0020 up
 *   (DEL and non-ASCII included) are kept.
 */
export function stripControls(value: string): string {
  return Array.from(value.replace(/\t/g, " "))
    .filter((ch) => ch === "\n" || ch.charCodeAt(0) >= FIRST_PRINTABLE_CODE)
    .join("");
}

/**
 * Embeds a Unicode font in a document, makes it the current font, and
 * returns how text is made printable in it. jsPDF leaves out any character
 * the font has no glyph for, so a part number or vendor name would print
 * altered with no sign; a visible box says something is missing.
 *
 * @param pdf - The document to embed the font in.
 * @param font - The font, from `loadDejaVuFont()`.
 * @returns A function that applies `stripControls`, then replaces each
 *   character the font has no glyph for with U+25A1: one box per code point,
 *   astral ones included. Newlines are kept.
 */
export function embedFont(
  pdf: jsPDF,
  font: EmbeddedFont,
): (value: string) => string {
  pdf.addFileToVFS(font.file, font.base64);
  pdf.addFont(font.file, font.name, "normal");
  pdf.setFont(font.name, "normal");
  const glyphs = glyphIds(pdf);
  return (value) =>
    Array.from(stripControls(value), (ch) =>
      ch === "\n" || glyphs[ch.codePointAt(0) ?? 0] ? ch : MISSING_GLYPH,
    ).join("");
}

/** Glyph ids by code point, from the cmap jsPDF parsed for the current font. */
function glyphIds(pdf: jsPDF): Record<number, number> {
  const metadata: {
    cmap?: { unicode?: { codeMap?: Record<number, number> } };
  } = pdf.getFont().metadata;
  const codeMap = metadata?.cmap?.unicode?.codeMap;
  if (!codeMap)
    throw new Error("The PDF font has no Unicode table, so it cannot be used.");
  return codeMap;
}

function setFont(layout: Layout, bold: boolean): void {
  const { face } = layout;
  layout.pdf.setFont(face.name, bold ? face.boldStyle : "normal");
}

function drawPageHeader(layout: Layout): void {
  const { pdf, page, face } = layout;
  const { header } = layout.options;
  pdf.setFillColor(...BRAND);
  pdf.rect(0, 0, page.pageWidth, HEADER_BAND_MM, "F");
  pdf.setTextColor(255);
  setFont(layout, true);
  pdf.setFontSize(TITLE_FONT_PT);
  const title = face.printable(header.title);
  pdf.text(title, LEFT_MM, BAND_FIRST_LINE_MM);
  const titleEnd = LEFT_MM + pdf.getTextWidth(title);
  setFont(layout, false);
  pdf.setFontSize(BODY_FONT_PT);
  const subtitle = face.printable(header.subtitle);
  pdf.text(subtitle, LEFT_MM, BAND_SECOND_LINE_MM);
  const subtitleEnd = LEFT_MM + pdf.getTextWidth(subtitle);
  const first = { leftEnd: titleEnd, baseline: BAND_FIRST_LINE_MM, up: true };
  if (!header.organization) return drawBandRight(layout, header.right, first);
  drawBandRight(layout, header.organization, first);
  drawBandRight(layout, header.right, {
    leftEnd: subtitleEnd,
    baseline: BAND_SECOND_LINE_MM,
    up: false,
  });
}

/** Where right-hand band text goes: beside what, and which way it wraps. */
type BandSlot = { leftEnd: number; baseline: number; up: boolean };

// An organization's name or certificate number on an FAA records copy is
// never cut, so text too wide beside the left-hand line shrinks, then wraps.
function drawBandRight(layout: Layout, text: string, slot: BandSlot): void {
  const { pdf, page } = layout;
  const width = page.right - slot.leftEnd - BAND_GAP_MM;
  const printable = layout.face.printable(text);
  const size = bandFontSize(pdf, printable, width);
  const lines: string[] =
    pdf.getTextWidth(printable) <= width
      ? [printable]
      : pdf.splitTextToSize(printable, width);
  const lineMm = size * MM_PER_PT * BAND_LINE_SPACING;
  const top = slot.up
    ? slot.baseline - (lines.length - 1) * lineMm
    : slot.baseline;
  lines.forEach((line, i) =>
    pdf.text(line, page.right, top + i * lineMm, { align: "right" }),
  );
  pdf.setFontSize(BODY_FONT_PT);
}

// The largest size, in half-point steps down to the floor, at which the text
// fits the width; the font is left at that size.
function bandFontSize(pdf: jsPDF, text: string, width: number): number {
  for (
    let size = BODY_FONT_PT;
    size > BAND_MIN_FONT_PT;
    size -= BAND_FONT_STEP_PT
  ) {
    pdf.setFontSize(size);
    if (pdf.getTextWidth(text) <= width) return size;
  }
  pdf.setFontSize(BAND_MIN_FONT_PT);
  return BAND_MIN_FONT_PT;
}

function startPage(layout: Layout, orientation = layout.orientation): void {
  layout.pdf.addPage("letter", orientation);
  layout.orientation = orientation;
  layout.page = geometry(orientation);
  drawPageHeader(layout);
  layout.y = TOP_MM;
}

function writeNote(layout: Layout, value: string): void {
  const { pdf, face } = layout;
  setFont(layout, false);
  pdf.setFontSize(BODY_FONT_PT);
  pdf.setTextColor(60);
  const lines: string[] = pdf.splitTextToSize(
    face.printable(value),
    layout.page.textWidth,
  );
  for (const text of lines) {
    if (layout.y + 5 > layout.page.bottom) startPage(layout);
    pdf.setTextColor(60);
    pdf.setFontSize(BODY_FONT_PT);
    pdf.text(text, LEFT_MM, layout.y + 3);
    layout.y += 4;
  }
  layout.y += 2;
}

function writeTable(layout: Layout, source: PdfTable): void {
  const shares = source.shares ?? source.columns.map(() => 1);
  const sum = shares.reduce((x, z) => x + z, 0);
  const table: Table = {
    title: source.title,
    labels: source.columns,
    widths: shares.map((x) => (x / sum) * layout.page.textWidth),
    statusColumn: source.statusColumn,
    tones: source.tones ?? [],
  };
  if (layout.y + TABLE_START_SPACE_MM > layout.page.bottom) startPage(layout);
  writeTableHeading(layout, table);
  source.rows.forEach((row, index) => writeTableRow(layout, table, row, index));
  layout.y += 6;
}

function wrapCells(layout: Layout, table: Table, cells: string[]): string[][] {
  return cells.map(
    (text, index) =>
      layout.pdf.splitTextToSize(
        layout.face.printable(text || "-"),
        table.widths[index] - 2 * CELL_PADDING_MM,
      ) as string[],
  );
}

function writeTableHeading(layout: Layout, table: Table): void {
  const { pdf, page } = layout;
  setFont(layout, true);
  pdf.setFontSize(10);
  pdf.setTextColor(...BRAND);
  pdf.text(
    layout.face.printable(table.title.toUpperCase()),
    LEFT_MM,
    layout.y + 4,
  );
  layout.y += 7;
  pdf.setFontSize(BODY_FONT_PT);
  const cells = wrapCells(layout, table, table.labels);
  const height = Math.max(...cells.map((c) => c.length)) * LINE_MM + 4;
  let x = LEFT_MM;
  pdf.setFillColor(...HEADING_FILL);
  pdf.rect(LEFT_MM, layout.y, page.textWidth, height, "F");
  cells.forEach((lines, i) => {
    pdf.setTextColor(255);
    pdf.text(lines, x + CELL_PADDING_MM, layout.y + 5);
    x += table.widths[i];
  });
  layout.y += height;
}

function writeTableRow(
  layout: Layout,
  table: Table,
  row: string[],
  index: number,
): void {
  setFont(layout, false);
  layout.pdf.setFontSize(CELL_FONT_PT);
  const cells = wrapCells(layout, table, row);
  const count = Math.max(...cells.map((c) => c.length));
  const rowHeight = count * LINE_MM + 4;
  const { bottom } = layout.page;
  if (rowHeight <= SPLIT_ROW_MM && layout.y + rowHeight > bottom)
    startTablePage(layout, table);
  for (let offset = 0; offset < count;) {
    if (layout.y + 8 > layout.page.bottom) startTablePage(layout, table);
    const take = Math.min(
      count - offset,
      Math.max(1, Math.floor((layout.page.bottom - layout.y - 4) / LINE_MM)),
    );
    drawRowSlice(layout, table, row, index, cells, offset, take);
    offset += take;
  }
}

function startTablePage(layout: Layout, table: Table): void {
  startPage(layout);
  writeTableHeading(layout, table);
}

function drawRowSlice(
  layout: Layout,
  table: Table,
  row: string[],
  index: number,
  cells: string[][],
  offset: number,
  take: number,
): void {
  const { pdf, y, page } = layout;
  const height = take * LINE_MM + 4;
  let x = LEFT_MM;
  pdf.setFillColor(...(index % 2 === 0 ? STRIPE : WHITE));
  pdf.rect(LEFT_MM, y, page.textWidth, height, "F");
  cells.forEach((lines, i) => {
    const tone = cellTone(table, row[i] || "", i, index);
    pdf.setTextColor(...(tone ? TONE_INK[tone] : INK));
    setFont(layout, i === 0 || tone === "danger");
    pdf.setFontSize(CELL_FONT_PT);
    pdf.text(lines.slice(offset, offset + take), x + CELL_PADDING_MM, y + 5);
    pdf.setDrawColor(...GRID);
    pdf.setLineWidth(0.15);
    pdf.rect(x, y, table.widths[i], height);
    x += table.widths[i];
  });
  layout.y += height;
}

// A negative remaining value is overdue (the status sheet's notes say so), in
// whichever column it stands.
function cellTone(
  table: Table,
  value: string,
  column: number,
  row: number,
): PdfTone | undefined {
  if (column === table.statusColumn) return table.tones[row];
  return NEGATIVE_NUMBER.test(value) ? "danger" : undefined;
}

// Runs after layout, once the page count is known; each page keeps its own
// orientation, so the footer's place is read from the page.
function writeFooters(layout: Layout): void {
  const { pdf, face } = layout;
  const { footer } = layout.options;
  const pages = pdf.getNumberOfPages();
  for (let page = 1; page <= pages; page++) {
    pdf.setPage(page);
    const size = pdf.internal.pageSize;
    const y = roundMm(size.getHeight() - FOOTER_MARGIN_MM);
    const right = roundMm(size.getWidth() - RIGHT_MARGIN_MM);
    setFont(layout, false);
    pdf.setFontSize(BODY_FONT_PT);
    pdf.setTextColor(75);
    pdf.text(face.printable(footer.note), LEFT_MM, y);
    pdf.text(
      face.printable(`${footer.label} | Page ${page} of ${pages}`),
      right,
      y,
      { align: "right" },
    );
  }
}
