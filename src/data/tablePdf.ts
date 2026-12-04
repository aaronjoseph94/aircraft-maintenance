/**
 * Responsibility: Lays out titled tables and their notes as letter-size PDF
 *   pages with a brand header and numbered footers.
 * Layer: Data. Browser-side jsPDF rendering; no React.
 * Dependencies: jspdf, src/data/pdfDraw.ts (cutToWidth, drawText,
 *   lineHeightMm), src/domain/hiddenCharacters.ts,
 *   src/domain/recordsSettings.ts (LineFit type).
 *
 * Shared by the status sheet and the records package so both print alike.
 * The built-in Helvetica encodes printable ASCII only; a caller that needs
 * Unicode passes an embedded font.
 */
import { jsPDF } from "jspdf";
import { cutToWidth, drawText, lineHeightMm } from "./pdfDraw";
import { withoutHiddenCharacters } from "../domain/hiddenCharacters";
import type { LineFit } from "../domain/recordsSettings";

type Rgb = [number, number, number];

/** How a status cell prints: danger red and bold, caution amber. */
export type PdfTone = "danger" | "caution";

/** A page's orientation; a letter page is 215.9 by 279.4 mm. */
export type PageOrientation = "portrait" | "landscape";

/**
 * Builds a table's rows given `fit`, which measures text in the cells' font
 * and cuts it to one line of the first column (or a given room), ending in
 * "…".
 */
export type RowBuilder = (fit: LineFit) => string[][];

/** One table of a document and the notes printed under it. */
export interface PdfTable {
  title: string;
  columns: string[];
  /**
   * One cell per column; a cell may hold newlines and wraps to its column.
   * A builder can cut cells to one line first.
   */
  rows: string[][] | RowBuilder;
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
 * The brand band: rows of a left-hand text with right-hand text beside it,
 * the title's row and then the subtitle's. Every line prints whole, inside
 * the band and the page; nothing overprints anything else.
 * - A left-hand text wider than the page wraps.
 * - Right-hand text goes beside its row's single left line, shrinking from
 *   8 pt in half-point steps to no less than 6 pt and keeping 4 mm from it;
 *   when it still does not fit, it goes on its own lines below, at 8 pt.
 * - `dated` goes on its own left-hand lines under everything else, one
 *   8 pt line below the subtitle's row.
 * - The band is at least 20 mm and grows to hold its rows, and the tables
 *   start below it on every page.
 */
export interface TablePdfHeader {
  title: string;
  subtitle: string;
  /** At the right of the first line, or of the second under an organization. */
  right: string;
  /** Who the document is from, at the right of the band's first line. */
  organization?: string;
  /** The date and calendar the document's statuses are judged on. */
  dated?: string;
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
// From one footer line's baseline to the next. The box line sits one line
// above the note, inside the bottom margin the rows already keep clear; each
// further line of note raises the rows' bottom by one more.
const FOOTER_LINE_MM = 3.5;
// The widest " | Page n of N" the label reserves room for: both fonts' digits
// share one width, so this stands for any document under 100,000 pages.
const WIDEST_PAGE_TEXT = " | Page 99999 of 99999";
// The most of a footer line the label reserves, so a long registration
// cannot squeeze the note: the page text and about ten of the widest letters.
const LABEL_RESERVE_MAX_MM = 60;
const HEADER_BAND_MM = 20;
const BAND_FIRST_LINE_MM = 10;
// From one band row's last baseline to the next row's first.
const BAND_ROW_LEAD_MM = 6;
// Below the last baseline, inside the band.
const BAND_BOTTOM_MM = 4;
// Right-hand band text shrinks to this before it wraps; smaller stops
// reading cleanly on a printed records copy.
const BAND_MIN_FONT_PT = 6;
const BAND_FONT_STEP_PT = 0.5;
// The least space kept between left- and right-hand band text.
const BAND_GAP_MM = 4;
// The space character; everything below it is a C0 control character.
const FIRST_PRINTABLE_CODE = 0x20;
// DEL, then the C1 control characters up to U+009F.
const DEL_CODE = 0x7f;
const C1_LAST_CODE = 0x9f;
// U+2028 and U+2029 break a line like a newline but are hidden characters,
// so they would otherwise print as nothing and join the words either side.
const LINE_SEPARATOR_CODE = 0x2028;
const PARAGRAPH_SEPARATOR_CODE = 0x2029;
// DejaVu Sans has it, and it reads as "a character is missing here".
const MISSING_GLYPH = "\u25A1";

/**
 * The footer line a document in an embedded font adds when it printed a
 * character the font lacks as a box, so the box is not read as typed text.
 */
export const MISSING_GLYPH_NOTE = `${MISSING_GLYPH} marks a character this font cannot print.`;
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

/**
 * Makes text printable in an embedded font, as {@link embedFont} returns it.
 */
export interface Printable {
  (value: string): string;
  /**
   * Whether any text made printable so far held a character the font lacks,
   * now a box; a box typed as text does not count.
   */
  hadMissingGlyph(): boolean;
  /**
   * Makes text printable for a line that must fit, counting a box only when
   * the cut keeps it, so the box line never explains a box nobody sees.
   *
   * @param value - Text to print.
   * @param cut - Shortens printed text to fit, keeping a start of it.
   * @returns What `cut` returns for the printable text.
   */
  fitted(value: string, cut: (printed: string) => string): string;
}

/** The font in use and how a cell's text is made printable in it. */
type Face = {
  name: string;
  boldStyle: "bold" | "normal";
  printable: Printable;
};

/** Layout state while one document is written. */
type Layout = {
  pdf: jsPDF;
  face: Face;
  options: TablePdfOptions;
  /** The footer's note, wrapped to pages of each orientation. */
  notes: Record<PageOrientation, string[]>;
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
 * and bold; the first column is bold. Hidden characters print as nothing
 * and control characters as spaces. With Helvetica, dashes print as "-" and
 * other non-ASCII characters as spaces; with an embedded font, a character it
 * lacks prints as a box, and every page then says so above its footer.
 * The footer's note wraps beside room kept for the label, and the rows stop
 * above however many lines it takes.
 *
 * @param tables - The tables in reading order.
 * @param options - The orientation, header, footer and optional font.
 * @returns The document, ready for `save()` or `output()`.
 * @throws {Error} "The page footer is too long to leave room for the
 *   document's text." when the wrapped note leaves no room to start a table.
 */
export function tablePdf(tables: PdfTable[], options: TablePdfOptions): jsPDF {
  const orientation = tables[0]?.orientation ?? options.orientation;
  const pdf = new jsPDF({ unit: "mm", format: "letter", orientation });
  const face = installFont(pdf, options.font);
  const notes = wrapFooterNotes(pdf, face, options.footer);
  const layout: Layout = {
    pdf,
    face,
    options,
    notes,
    orientation,
    page: geometry(orientation, notes[orientation]),
    y: TOP_MM,
  };
  layout.y = drawPageHeader(layout);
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
    return { name: "helvetica", boldStyle: "bold", printable: HELVETICA };
  // jsPDF falls back to Times for a style the font lacks.
  return {
    name: font.name,
    boldStyle: "normal",
    printable: embedFont(pdf, font),
  };
}

function geometry(orientation: PageOrientation, note: string[]): Geometry {
  const landscape = orientation === "landscape";
  const pageWidth = landscape ? LETTER_LONG_MM : LETTER_SHORT_MM;
  const pageHeight = landscape ? LETTER_SHORT_MM : LETTER_LONG_MM;
  const lift = (note.length - 1) * FOOTER_LINE_MM;
  const bottom = roundMm(pageHeight - BOTTOM_MARGIN_MM - lift);
  if (bottom - TOP_MM < TABLE_START_SPACE_MM)
    throw new Error(
      "The page footer is too long to leave room for the document's text.",
    );
  return {
    pageWidth,
    textWidth: textWidthOf(orientation),
    right: roundMm(pageWidth - RIGHT_MARGIN_MM),
    bottom,
    footer: roundMm(pageHeight - FOOTER_MARGIN_MM),
  };
}

function textWidthOf(orientation: PageOrientation): number {
  const landscape = orientation === "landscape";
  const pageWidth = landscape ? LETTER_LONG_MM : LETTER_SHORT_MM;
  return roundMm(pageWidth - LEFT_MM - RIGHT_MARGIN_MM);
}

// The note wraps to the width left once the label's room is kept, so the
// two never share a line's space; the label is cut to that room later, once
// the page count is known. Measuring the label counts no box it holds.
function wrapFooterNotes(
  pdf: jsPDF,
  face: Face,
  footer: TablePdfOptions["footer"],
): Record<PageOrientation, string[]> {
  pdf.setFont(face.name, "normal");
  pdf.setFontSize(BODY_FONT_PT);
  const note = face.printable(footer.note);
  const labelWidth = lineFit(pdf, face.printable, 0).measure(
    footer.label + WIDEST_PAGE_TEXT,
  );
  const reserve = Math.min(labelWidth, LABEL_RESERVE_MAX_MM) + BAND_GAP_MM;
  const wrap = (orientation: PageOrientation): string[] =>
    pdf.splitTextToSize(note, textWidthOf(orientation) - reserve);
  return { portrait: wrap("portrait"), landscape: wrap("landscape") };
}

// Page edges are whole tenths of a millimetre; the subtraction is not.
function roundMm(value: number): number {
  return Math.round(value * 10) / 10;
}

// Helvetica prints printable ASCII only.
function toPrintable(value: string): string {
  return withoutHiddenCharacters(stripControls(value))
    .replace(/[–—]/g, "-")
    .replace(/[^\x20-\x7e\n]/g, " ");
}

// Helvetica prints a space, never a box, for a character it lacks.
const HELVETICA: Printable = Object.assign(toPrintable, {
  hadMissingGlyph: () => false,
  fitted: (value: string, cut: (printed: string) => string) =>
    cut(toPrintable(value)),
});

/**
 * Makes text safe to print: jsPDF leaves out the rest of a line after a tab,
 * and draws nothing useful for other control characters. Each becomes a
 * space rather than vanishing, so the words either side of it never print
 * as one.
 *
 * @param value - Text to print.
 * @returns The text with CRLF as a newline and every other control
 *   character (C0 with tab and lone CR, DEL and C1) and the line and
 *   paragraph separators U+2028 and U+2029 as one space; newlines and
 *   everything else are kept.
 */
export function stripControls(value: string): string {
  return Array.from(value.replace(/\r\n/g, "\n"), (ch) =>
    ch === "\n" || !isControl(ch.charCodeAt(0)) ? ch : " ",
  ).join("");
}

function isControl(code: number): boolean {
  return (
    code < FIRST_PRINTABLE_CODE ||
    (code >= DEL_CODE && code <= C1_LAST_CODE) ||
    code === LINE_SEPARATOR_CODE ||
    code === PARAGRAPH_SEPARATOR_CODE
  );
}

/**
 * Embeds a Unicode font in a document, makes it the current font, and
 * returns how text is made printable in it. Hidden characters, such as
 * direction overrides, would make the printed text read differently from
 * the record, so they print as nothing. jsPDF leaves out any character the
 * font has no glyph for, so a part number or vendor name would print
 * altered with no sign; a visible box says something is missing.
 *
 * @param pdf - The document to embed the font in.
 * @param font - The font, from `loadDejaVuFont()`.
 * @returns A function that applies `stripControls`, drops what
 *   `withoutHiddenCharacters` drops, then replaces each character the font
 *   has no glyph for with U+25A1: one box per code point, astral ones
 *   included. Newlines are kept. It records whether it ever drew a box.
 */
export function embedFont(pdf: jsPDF, font: EmbeddedFont): Printable {
  pdf.addFileToVFS(font.file, font.base64);
  pdf.addFont(font.file, font.name, "normal");
  pdf.setFont(font.name, "normal");
  const glyphs = glyphIds(pdf);
  const hasGlyph = (ch: string) =>
    ch === "\n" || Boolean(glyphs[ch.codePointAt(0) ?? 0]);
  const kept = (value: string) =>
    Array.from(withoutHiddenCharacters(stripControls(value)));
  const glyphOrBox = (ch: string) => (hasGlyph(ch) ? ch : MISSING_GLYPH);
  let missed = false;
  const printable = (value: string) => {
    const chars = kept(value);
    missed ||= !chars.every(hasGlyph);
    return chars.map(glyphOrBox).join("");
  };
  const fitted = (value: string, cut: (printed: string) => string) => {
    const chars = kept(value);
    const printed = chars.map(glyphOrBox);
    const line = cut(printed.join(""));
    const shown = sharedStart(printed, Array.from(line));
    missed ||= !chars.slice(0, shown).every(hasGlyph);
    return line;
  };
  return Object.assign(printable, { hadMissingGlyph: () => missed, fitted });
}

/**
 * Measures and cuts text in the document's current font and size, for
 * footer and row builders that must keep a line to one printed line.
 *
 * @param doc - The document, set to the footer's font and size.
 * @param printable - The document's character mapping, applied first.
 * @param width - One line's width, in the document's units.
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

// How many characters two texts share from the start: the part of a line a
// cut kept, before its ellipsis.
function sharedStart(a: string[], b: string[]): number {
  let n = 0;
  while (n < a.length && a[n] === b[n]) n++;
  return n;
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

// Draws the band, grown to hold its text, and returns where the table may
// start below it.
function drawPageHeader(layout: Layout): number {
  const { pdf, page } = layout;
  const band = layoutBand(layout);
  const height = Math.max(HEADER_BAND_MM, band.bottom + BAND_BOTTOM_MM);
  pdf.setFillColor(...BRAND);
  pdf.rect(0, 0, page.pageWidth, height, "F");
  pdf.setTextColor(255);
  for (const line of band.lines) {
    setFont(layout, line.bold);
    pdf.setFontSize(line.size);
    const x = line.right ? page.right : LEFT_MM;
    drawText(pdf, line.text, x, line.y, line.right ? { align: "right" } : {});
  }
  pdf.setFontSize(BODY_FONT_PT);
  return height + TOP_MM - HEADER_BAND_MM;
}

/** One line of band text, placed. */
type BandLine = {
  text: string;
  y: number;
  size: number;
  bold: boolean;
  right: boolean;
};

/** A left-hand text and the right-hand text that goes beside it. */
type BandRow = { left: string; size: number; bold: boolean; right?: string };

// The title's row, then the subtitle's; the organization, when set, sits
// beside the title and pushes `right` beside the subtitle. The dated line
// follows one line below the lowest. Left lines come first, so the text
// reads title, subtitle, dated, then the right-hand column.
function layoutBand(layout: Layout): { lines: BandLine[]; bottom: number } {
  const { title, subtitle, right, organization, dated } = layout.options.header;
  const rows: BandRow[] = [
    {
      left: title,
      size: TITLE_FONT_PT,
      bold: true,
      right: organization ?? right,
    },
    { left: subtitle, size: BODY_FONT_PT, bold: false },
  ];
  if (organization) rows[1].right = right;
  const lines: BandLine[] = [];
  let y = BAND_FIRST_LINE_MM;
  for (const row of rows) {
    const placed = layoutRow(layout, row, y);
    lines.push(...placed);
    y = Math.max(...placed.map((line) => line.y)) + BAND_ROW_LEAD_MM;
  }
  const datedY = y - BAND_ROW_LEAD_MM + lineHeightMm(BODY_FONT_PT);
  if (dated !== undefined)
    lines.push(...wrapBand(layout, dated, BODY_FONT_PT, false, datedY));
  return {
    lines: [...lines.filter((l) => !l.right), ...lines.filter((l) => l.right)],
    bottom: Math.max(...lines.map((line) => line.y)),
  };
}

// The left text wraps to the page's width. The right text goes beside its
// one line, shrinking to the floor first; when it still does not fit, it
// goes on its own lines below at full size. Nothing is ever cut, since an
// organization's name or a record's date on an FAA records copy must print
// whole.
function layoutRow(layout: Layout, row: BandRow, y: number): BandLine[] {
  const left = wrapBand(layout, row.left, row.size, row.bold, y);
  if (row.right === undefined) return left;
  const text = layout.face.printable(row.right);
  const leftEnd = LEFT_MM + textWidth(layout, left[0].text, row.size, row.bold);
  const room = layout.page.right - leftEnd - BAND_GAP_MM;
  const size = left.length === 1 ? besideSize(layout, text, room) : undefined;
  if (size !== undefined)
    return [...left, { text, y, size, bold: false, right: true }];
  const below = left[left.length - 1].y + lineHeightMm(row.size);
  const lines = wrapBand(layout, row.right, BODY_FONT_PT, false, below);
  return [...left, ...lines.map((line) => ({ ...line, right: true }))];
}

function wrapBand(
  layout: Layout,
  value: string,
  size: number,
  bold: boolean,
  y: number,
): BandLine[] {
  setFont(layout, bold);
  layout.pdf.setFontSize(size);
  const text = layout.face.printable(value);
  const lines: string[] = layout.pdf.splitTextToSize(
    text,
    layout.page.textWidth,
  );
  return lines.map((line, i) => ({
    text: line,
    y: y + i * lineHeightMm(size),
    size,
    bold,
    right: false,
  }));
}

// The largest size, in half-point steps down to the floor, at which the text
// fits the room; undefined when even the floor is too wide.
function besideSize(layout: Layout, text: string, room: number) {
  for (
    let size = BODY_FONT_PT;
    size >= BAND_MIN_FONT_PT;
    size -= BAND_FONT_STEP_PT
  )
    if (textWidth(layout, text, size, false) <= room) return size;
  return undefined;
}

function textWidth(layout: Layout, text: string, size: number, bold: boolean) {
  setFont(layout, bold);
  layout.pdf.setFontSize(size);
  return layout.pdf.getTextWidth(text);
}

function startPage(layout: Layout, orientation = layout.orientation): void {
  layout.pdf.addPage("letter", orientation);
  layout.orientation = orientation;
  layout.page = geometry(orientation, layout.notes[orientation]);
  layout.y = drawPageHeader(layout);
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
    drawText(pdf, text, LEFT_MM, layout.y + 3);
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
  const rows = buildRows(layout, table, source.rows);
  rows.forEach((row, index) => writeTableRow(layout, table, row, index));
  layout.y += 6;
}

// Measured in the first column's font (bold), size and width less its
// padding, so a cut cell is one line where writeTableRow prints it.
function buildRows(
  layout: Layout,
  table: Table,
  rows: string[][] | RowBuilder,
): string[][] {
  if (typeof rows !== "function") return rows;
  setFont(layout, true);
  layout.pdf.setFontSize(CELL_FONT_PT);
  const width = table.widths[0] - 2 * CELL_PADDING_MM;
  return rows(lineFit(layout.pdf, layout.face.printable, width));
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
  drawText(
    pdf,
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
    drawText(pdf, lines, x + CELL_PADDING_MM, layout.y + 5);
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
    drawText(
      pdf,
      lines.slice(offset, offset + take),
      x + CELL_PADDING_MM,
      y + 5,
    );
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

// Runs after layout, once the page count is known and every cell has been
// made printable, so the box line follows a box anywhere, the footer's own
// included. Each page keeps its own orientation, so the footer's place and
// note are read from the page. The note's last line shares the label's
// baseline; earlier lines and the box line stack above it.
function writeFooters(layout: Layout): void {
  const { pdf, face } = layout;
  const labels = fitFooterLabels(layout);
  const boxed = face.printable.hadMissingGlyph();
  labels.forEach((label, i) => {
    pdf.setPage(i + 1);
    const size = pdf.internal.pageSize;
    const y = roundMm(size.getHeight() - FOOTER_MARGIN_MM);
    const right = roundMm(size.getWidth() - RIGHT_MARGIN_MM);
    const note = layout.notes[pageOrientation(pdf)];
    const top = y - (note.length - 1) * FOOTER_LINE_MM;
    pdf.setTextColor(75);
    if (boxed) drawText(pdf, MISSING_GLYPH_NOTE, LEFT_MM, top - FOOTER_LINE_MM);
    note.forEach((line, n) =>
      drawText(pdf, line, LEFT_MM, top + n * FOOTER_LINE_MM),
    );
    drawText(pdf, label, right, y, { align: "right" });
  });
}

// Each page's "<label> | Page n of N", the label cut to the room the note's
// widest line leaves on that page's width, so a long registration never
// overprints it.
function fitFooterLabels(layout: Layout): string[] {
  const { pdf, face } = layout;
  const pages = pdf.getNumberOfPages();
  setFont(layout, false);
  pdf.setFontSize(BODY_FONT_PT);
  return Array.from({ length: pages }, (_, i) => {
    pdf.setPage(i + 1);
    const page = ` | Page ${i + 1} of ${pages}`;
    const note = layout.notes[pageOrientation(pdf)];
    const room =
      pdf.internal.pageSize.getWidth() -
      LEFT_MM -
      RIGHT_MARGIN_MM -
      Math.max(...note.map((line) => pdf.getTextWidth(line))) -
      pdf.getTextWidth(page) -
      BAND_GAP_MM;
    const label = face.printable.fitted(layout.options.footer.label, (text) =>
      cutToWidth(pdf, text, room),
    );
    return label + page;
  });
}

function pageOrientation(pdf: jsPDF): PageOrientation {
  const size = pdf.internal.pageSize;
  return size.getWidth() > size.getHeight() ? "landscape" : "portrait";
}
