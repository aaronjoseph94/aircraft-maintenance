/**
 * Responsibility: Prints one aircraft's monthly paper check as a landscape
 *   PDF, or as a CSV, from the domain's rows.
 * Layer: Data. Browser-side jsPDF rendering; no React.
 * Dependencies: jspdf, src/data/pdfDraw.ts (drawText),
 *   src/data/pdfFont.ts (loadDejaVuFont),
 *   src/data/pdfLayout.ts (cutToWidth, drawBoldText, lineFit),
 *   src/data/tablePdf.ts (embedFont, MISSING_GLYPH_NOTE),
 *   src/domain/reconciliation.ts (content),
 *   src/domain/organization.ts (ExportIdentity),
 *   src/domain/hiddenCharacters.ts (fileNamePart),
 *   src/domain/csv.ts (CSV), src/domain/flights.ts (formatUtcMinute),
 *   src/domain/recordsSettings.ts (zone notes), src/domain/model.ts (types).
 *
 * A checklist for the person comparing the app with the paper logbook, not a
 * maintenance record: the footer of every page says so. The private table
 * writer below copies the status sheet's (aircraftStatusReport.ts); it
 * should move to the shared table helper once that lands beside pdfLayout.ts.
 * Every page is in the embedded DejaVu Sans, which has one face; what printed
 * bold in Helvetica prints stroked instead.
 */
import { jsPDF } from "jspdf";
import { drawText } from "./pdfDraw";
import type { Snapshot } from "../domain/model";
import { appendNoteRows, toCsv } from "../domain/csv";
import { formatUtcMinute } from "../domain/flights";
import {
  paperCheck,
  paperCheckRecords,
  PAPER_CHECK_FLIGHT_COLUMNS,
  PAPER_CHECK_WORK_COLUMNS,
  type PaperCheck,
} from "../domain/reconciliation";
import {
  PAGE_FOOTER_CHANGES,
  pageFooterNoteLines,
  recordsOf,
  timeZoneCsvNoteLines,
  type RecordsSettings,
} from "../domain/recordsSettings";
import { loadDejaVuFont } from "./pdfFont";
import { cutToWidth, drawBoldText, lineFit } from "./pdfLayout";
import {
  embedFont,
  MISSING_GLYPH_NOTE,
  type EmbeddedFont,
  type Printable,
} from "./tablePdf";
import { fileNamePart } from "../domain/hiddenCharacters";
import type { ExportIdentity } from "../domain/organization";

type Rgb = [number, number, number];

const PAGE_WIDTH_MM = 279.4;
const LEFT_MM = 10;
const WIDTH_MM = 259;
const RIGHT_MM = 269;
const BOTTOM_MM = 194;
const FOOTER_MM = 204;
// Keeps the last row clear of the first zone note line above the footer.
const NOTES_GAP_MM = 4;
const LINE_MM = 3.8;
const CELL_PADDING_MM = 2;
// Space above and below a row's or heading's lines.
const ROW_PADDING_MM = 4;
// The table title's line above its heading row.
const TABLE_TITLE_MM = 7;
const CONTINUED = "(continued)";
const BODY_FONT_PT = 8;
const TITLE_FONT_PT = 15;
const NAME_FONT_PT = 10;
// The band's first baseline, and how far below the title's and name's last
// line the aircraft's line sits. The band is at least BAND_MM tall, keeps
// BAND_BOTTOM_MM below the aircraft's line, and the tables start
// TABLE_GAP_MM below it.
const BAND_TITLE_MM = 10;
const BAND_SUBTITLE_LEAD_MM = 6;
const BAND_MM = 20;
const BAND_BOTTOM_MM = 4;
const TABLE_GAP_MM = 6;
// jsPDF's default line height, as a multiple of the font size.
const LINE_SPACING = 1.15;
const MM_PER_PT = 25.4 / 72;
// The least share of the band's width a name gets beside a long title.
const NAME_SHARE = 0.5;
// The least space kept between a band row's left and right texts.
const BAND_GAP_MM = 4;
const CELL_FONT_PT = 8.5;
// Start a table on a fresh page unless its heading and a few rows fit.
const TABLE_START_SPACE_MM = 35;
const BRAND: Rgb = [34, 48, 64];
const HEADING_FILL: Rgb = [60, 76, 96];
const STRIPE: Rgb = [243, 245, 248];
const WHITE: Rgb = [255, 255, 255];
const INK: Rgb = [28, 36, 48];
const GRID: Rgb = [205, 212, 222];
// Relative column widths; each table spans WIDTH_MM. The Checked column is
// wide enough for a pen tick.
const FLIGHT_SHARES = [24, 40, 22, 22, 18, 20, 26, 26, 16, 22];
const WORK_SHARES = [24, 120, 50, 20, 24];
const FOOTER_TEXT =
  "Tick Checked against the paper logbook. Rows are as recorded in the app; the signed paper record governs.";

/** Layout state while one check is written. */
type Sheet = {
  pdf: jsPDF;
  printable: Printable;
  /** The band every page prints, laid out once. */
  band: Band;
  check: PaperCheck;
  now: Date;
  y: number;
  /** The lowest a row may reach: above the zone notes. */
  bottom: number;
  /** The zone notes, wrapped, that every page's footer prints. */
  notes: string[];
};
/**
 * The band's text, wrapped to fit: the title at the left and the name at the
 * right, side by side, then the aircraft's line below both.
 */
type Band = {
  title: string[];
  name: string[];
  /** The aircraft's line's baseline. */
  subtitle: number;
  height: number;
};
type Table = { title: string; labels: string[]; widths: number[] };
/** Everything one rendering of the check reads. */
type Job = {
  check: PaperCheck;
  font: EmbeddedFont;
  identity: ExportIdentity;
  now: Date;
  records: RecordsSettings | undefined;
};
/** A table row, and the words that name it on a part continued overleaf. */
type TableRow = { cells: string[]; lead: string };

/**
 * Builds the paper check PDF for one aircraft and month: the flights table,
 * the month's totals, then the completed work orders; a row taller than a
 * page continues on the next. Every page's band names the organization, in
 * bold beside the title; both print whole, wrapping side by side in a band
 * grown to hold them when they do not fit one row. Every page's footer
 * names the records time zone and its newest changes, one line each, and
 * the registration, cut to the room beside the page number there. Text
 * prints as written in the embedded DejaVu Sans; a character it lacks
 * prints as a box, and then every footer ends with a line saying so. An
 * empty table prints one "None recorded" row.
 *
 * @param state - Snapshot holding the aircraft, its records and the cached
 *   install profile.
 * @param aircraftUuid - The aircraft.
 * @param yearMonth - The month as `YYYY-MM`.
 * @param identity - Who keeps the records. Only the name prints: the
 *   certificate number belongs on the records package and status sheet.
 * @param now - When the check is generated, printed in the header.
 * @returns The document, ready for `save()`.
 * @throws {Rejection} As {@link paperCheck}: "Aircraft not found."; "Choose
 *   a month as YYYY-MM."
 * @throws {Error} "Unable to load the PDF font. Reconnect and try again."
 *   when the font cannot be fetched, offline included.
 */
export async function paperCheckPdf(
  state: Snapshot,
  aircraftUuid: string,
  yearMonth: string,
  identity: ExportIdentity,
  now = new Date(),
): Promise<jsPDF> {
  const check = paperCheck(state, aircraftUuid, yearMonth);
  const font = await loadDejaVuFont();
  const job: Job = { check, font, identity, now, records: recordsOf(state) };
  // Whether a box prints is known only once the text is laid out, and the
  // line explaining it takes room from every page, so the rare check with a
  // box is laid out a second time.
  const first = writeCheck(job, false);
  return first.printable.hadMissingGlyph()
    ? writeCheck(job, true).pdf
    : first.pdf;
}

/**
 * The paper check as a CSV file's text.
 *
 * @param state - Snapshot holding the aircraft and its records.
 * @param aircraftUuid - The aircraft.
 * @param yearMonth - The month as `YYYY-MM`.
 * @returns {@link toCsv} of {@link paperCheckRecords}: a Section column, the
 *   flight and work columns, and a Totals record; then a blank row and the
 *   records time zone notes in the Section column.
 * @throws {Rejection} As {@link paperCheck}.
 */
export function paperCheckCsv(
  state: Snapshot,
  aircraftUuid: string,
  yearMonth: string,
): string {
  const records = paperCheckRecords(paperCheck(state, aircraftUuid, yearMonth));
  const notes = timeZoneCsvNoteLines(recordsOf(state));
  return toCsv(appendNoteRows(records, "Section", notes));
}

/**
 * The file name a saved check takes.
 *
 * @param registration - The aircraft's registration, as `fileNamePart`
 *   makes it.
 * @param yearMonth - The month as `YYYY-MM`.
 * @param extension - "pdf" or "csv".
 * @returns `<registration>-paper-check-<yearMonth>.<extension>`.
 */
export function paperCheckFileName(
  registration: string,
  yearMonth: string,
  extension: "pdf" | "csv",
): string {
  const safe = fileNamePart(registration, "aircraft");
  return `${safe}-paper-check-${yearMonth}.${extension}`;
}

function writeCheck(
  job: Job,
  boxNote: boolean,
): { pdf: jsPDF; printable: Printable } {
  const pdf = new jsPDF({
    unit: "mm",
    format: "letter",
    orientation: "landscape",
  });
  const printable = embedFont(pdf, job.font);
  const sheet = startSheet(pdf, printable, job, boxNote);
  drawPageHeader(sheet);
  writeTablesAndTotals(sheet);
  writeFooters(sheet);
  return { pdf, printable };
}

function writeTablesAndTotals(sheet: Sheet): void {
  const { check } = sheet;
  const meter = check.header.meter;
  const flightLabels = PAPER_CHECK_FLIGHT_COLUMNS.map((c) =>
    c.startsWith("Meter") ? c.replace("Meter", meter) : c,
  );
  writeTable(
    sheet,
    "Flights",
    flightLabels,
    FLIGHT_SHARES,
    check.flights.map((r) => ({ cells: Object.values(r), lead: CONTINUED })),
  );
  writeNote(
    sheet,
    `Month totals (accepted flights): ${check.totals.flights} flights, ${check.totals.hours} hours, ${check.totals.landings} landings.`,
  );
  writeTable(
    sheet,
    "Maintenance sign-offs",
    [...PAPER_CHECK_WORK_COLUMNS],
    WORK_SHARES,
    check.work.map((r) => ({
      cells: [r.date, r.summary, r.signedBy, r.photo, r.checked],
      lead: r.number ? `${r.number} ${CONTINUED}` : CONTINUED,
    })),
  );
}

// The name goes first, so a reader meets it before the title. Both print
// whole, wrapping side by side when they do not fit on one row, and the
// band grows to hold them.
function drawPageHeader({ pdf, printable, band, check, now }: Sheet): void {
  const { header } = check;
  pdf.setFillColor(...BRAND);
  pdf.rect(0, 0, PAGE_WIDTH_MM, band.height, "F");
  pdf.setTextColor(255);
  pdf.setFontSize(NAME_FONT_PT);
  drawBoldText(pdf, band.name, RIGHT_MM, BAND_TITLE_MM, { align: "right" });
  pdf.setFontSize(TITLE_FONT_PT);
  drawBoldText(pdf, band.title, LEFT_MM, BAND_TITLE_MM);
  pdf.setFontSize(BODY_FONT_PT);
  const generated = `Generated ${formatUtcMinute(now.toISOString())} UTC`;
  const room = WIDTH_MM - pdf.getTextWidth(generated) - BAND_GAP_MM;
  const aircraft = printable.fitted(
    `${header.makeModel} | S/N ${header.serial}`,
    (text) => cutToWidth(pdf, text, room),
  );
  drawText(pdf, aircraft, LEFT_MM, band.subtitle);
  drawText(pdf, generated, RIGHT_MM, band.subtitle, { align: "right" });
}

// The name keeps its width when the title leaves room for it, and else
// takes at least NAME_SHARE of the row; the title wraps in what is left.
function layoutBand(
  pdf: jsPDF,
  printable: Printable,
  { check, identity }: Job,
): Band {
  const { registration, month } = check.header;
  const title = printable(`${registration} | PAPER CHECK | ${month}`);
  const name = printable(identity.name);
  pdf.setFontSize(TITLE_FONT_PT);
  const beside = WIDTH_MM - pdf.getTextWidth(title) - BAND_GAP_MM;
  pdf.setFontSize(NAME_FONT_PT);
  const nameWidth = pdf.getTextWidth(name);
  const nameRoom = Math.min(nameWidth, Math.max(beside, WIDTH_MM * NAME_SHARE));
  const names = wrapToWidth(pdf, name, nameRoom);
  pdf.setFontSize(TITLE_FONT_PT);
  const titles = wrapToWidth(pdf, title, WIDTH_MM - nameRoom - BAND_GAP_MM);
  const depth = Math.max(
    (titles.length - 1) * leadOf(TITLE_FONT_PT),
    (names.length - 1) * leadOf(NAME_FONT_PT),
  );
  const subtitle = BAND_TITLE_MM + depth + BAND_SUBTITLE_LEAD_MM;
  const height = Math.max(BAND_MM, subtitle + BAND_BOTTOM_MM);
  return { title: titles, name: names, subtitle, height };
}

// A text that fits stays one line: splitTextToSize may wrap one that only
// just fits, by rounding.
function wrapToWidth(pdf: jsPDF, text: string, width: number): string[] {
  if (pdf.getTextWidth(text) <= width) return [text];
  return pdf.splitTextToSize(text, width);
}

function leadOf(sizePt: number): number {
  return sizePt * MM_PER_PT * LINE_SPACING;
}

// Where every page's tables start: below the band.
function tableTop(sheet: Sheet): number {
  return sheet.band.height + TABLE_GAP_MM;
}

function startPage(sheet: Sheet): void {
  sheet.pdf.addPage();
  drawPageHeader(sheet);
  sheet.y = tableTop(sheet);
}

function writeNote(sheet: Sheet, value: string): void {
  const { pdf } = sheet;
  pdf.setFontSize(BODY_FONT_PT);
  pdf.setTextColor(...INK);
  if (sheet.y + 5 > sheet.bottom) startPage(sheet);
  drawBoldText(pdf, sheet.printable(value), LEFT_MM, sheet.y + 3);
  sheet.y += 8;
}

function writeTable(
  sheet: Sheet,
  title: string,
  labels: string[],
  shares: number[],
  rows: TableRow[],
): void {
  const sum = shares.reduce((x, z) => x + z, 0);
  const table = {
    title,
    labels,
    widths: shares.map((x) => (x / sum) * WIDTH_MM),
  };
  if (sheet.y + TABLE_START_SPACE_MM > sheet.bottom) startPage(sheet);
  writeTableHeading(sheet, table);
  const none = ["None recorded", ...labels.slice(1).map(() => "")];
  const shown = rows.length ? rows : [{ cells: none, lead: CONTINUED }];
  shown.forEach((row, index) => writeTableRow(sheet, table, row, index));
  sheet.y += 6;
}

// An empty cell prints `blank`; with "" it takes no line at all.
function wrapCells(
  { pdf, printable }: Sheet,
  table: Table,
  cells: string[],
  blank = "-",
): string[][] {
  return cells.map((text, index) =>
    text || blank
      ? (pdf.splitTextToSize(
          printable(text || blank),
          table.widths[index] - 2 * CELL_PADDING_MM,
        ) as string[])
      : [],
  );
}

function writeTableHeading(sheet: Sheet, table: Table): void {
  const { pdf } = sheet;
  pdf.setFontSize(10);
  pdf.setTextColor(...BRAND);
  drawBoldText(pdf, table.title.toUpperCase(), LEFT_MM, sheet.y + 4);
  sheet.y += TABLE_TITLE_MM;
  const cells = wrapLabels(sheet, table);
  const height = rowHeight(cells);
  let x = LEFT_MM;
  pdf.setFillColor(...HEADING_FILL);
  pdf.rect(LEFT_MM, sheet.y, WIDTH_MM, height, "F");
  cells.forEach((lines, i) => {
    pdf.setTextColor(255);
    drawBoldText(pdf, lines, x + CELL_PADDING_MM, sheet.y + 5);
    x += table.widths[i];
  });
  sheet.y += height;
}

function wrapLabels(sheet: Sheet, table: Table): string[][] {
  sheet.pdf.setFontSize(BODY_FONT_PT);
  return wrapCells(sheet, table, table.labels);
}

function rowHeight(cells: string[][]): number {
  return Math.max(...cells.map((c) => c.length)) * LINE_MM + ROW_PADDING_MM;
}

// A row that does not fit moves whole to a new page, under the heading
// again. One taller than a fresh page is split across pages instead, so no
// line runs into the footer; each later part starts with the row's date and
// lead, and points to the page whose Checked box the person ticks.
function writeTableRow(
  sheet: Sheet,
  table: Table,
  row: TableRow,
  index: number,
): void {
  sheet.pdf.setFontSize(CELL_FONT_PT);
  let rest = wrapCells(sheet, table, row.cells);
  const height = rowHeight(rest);
  const page =
    sheet.bottom -
    tableTop(sheet) -
    TABLE_TITLE_MM -
    rowHeight(wrapLabels(sheet, table));
  if (height <= page && sheet.y + height > sheet.bottom)
    continueTable(sheet, table);
  let head: string[][] = rest.map(() => []);
  while (rest.some((lines) => lines.length)) {
    if (countFreeLines(sheet) <= depthOf(head)) continueTable(sheet, table);
    const count = Math.max(1, countFreeLines(sheet) - depthOf(head));
    const part = head.map((lines, i) => [...lines, ...rest[i].slice(0, count)]);
    const continued = depthOf(head) > 0;
    if (!continued) head = continuationHead(sheet, table, row);
    drawTableRow(sheet, table, part, { index, continued });
    rest = rest.map((lines) => lines.slice(count));
  }
}

// The lines a continued part starts with: the row's first cell, its lead,
// and in the Checked column the page of the box to tick, since the
// continuation's own cell must never read as a second box.
function continuationHead(
  sheet: Sheet,
  table: Table,
  row: TableRow,
): string[][] {
  const pages = sheet.pdf.getNumberOfPages();
  const cells = table.labels.map((label, i) => {
    if (i === 0) return row.cells[0];
    if (i === 1) return row.lead;
    return label === "Checked" ? `See page ${pages}` : "";
  });
  sheet.pdf.setFontSize(CELL_FONT_PT);
  return wrapCells(sheet, table, cells, "");
}

function depthOf(cells: string[][]): number {
  return Math.max(...cells.map((lines) => lines.length));
}

function continueTable(sheet: Sheet, table: Table): void {
  startPage(sheet);
  writeTableHeading(sheet, table);
}

function countFreeLines(sheet: Sheet): number {
  return Math.floor((sheet.bottom - sheet.y - ROW_PADDING_MM) / LINE_MM);
}

// The Checked cell stays empty for the pen.
function drawTableRow(
  sheet: Sheet,
  table: Table,
  cells: string[][],
  { index, continued }: { index: number; continued: boolean },
): void {
  const { pdf, y } = sheet;
  const height = rowHeight(cells);
  let x = LEFT_MM;
  pdf.setFillColor(...(index % 2 === 0 ? STRIPE : WHITE));
  pdf.rect(LEFT_MM, y, WIDTH_MM, height, "F");
  cells.forEach((lines, i) => {
    pdf.setTextColor(...INK);
    pdf.setFontSize(CELL_FONT_PT);
    const box = table.labels[i] === "Checked" && !continued;
    if (!box && lines.length)
      drawCell(pdf, lines, [x + CELL_PADDING_MM, y + 5], i);
    pdf.setDrawColor(...GRID);
    pdf.setLineWidth(0.15);
    pdf.rect(x, y, table.widths[i], height);
    x += table.widths[i];
  });
  sheet.y += height;
}

// The first column, the row's date, anchors the row, so it prints bold.
function drawCell(
  pdf: jsPDF,
  lines: string[],
  [x, y]: readonly [number, number],
  column: number,
): void {
  if (column === 0) drawBoldText(pdf, lines, x, y);
  else drawText(pdf, lines, x, y);
}

// Rows stop above the zone notes, which every page's footer prints.
function startSheet(
  pdf: jsPDF,
  printable: Printable,
  job: Job,
  boxNote: boolean,
): Sheet {
  const { check, now, records } = job;
  const notes = footerNotes(pdf, printable, records, boxNote);
  const bottom = Math.min(BOTTOM_MM, notesTop(notes) - NOTES_GAP_MM);
  const band = layoutBand(pdf, printable, job);
  const y = band.height + TABLE_GAP_MM;
  return { pdf, printable, band, check, now, y, bottom, notes };
}

// Each listed change takes one line; any other note line wraps.
function footerNotes(
  pdf: jsPDF,
  printable: Printable,
  records: RecordsSettings | undefined,
  boxNote: boolean,
): string[] {
  pdf.setFontSize(BODY_FONT_PT);
  const lines = pageFooterNoteLines(
    records,
    PAGE_FOOTER_CHANGES,
    lineFit(pdf, printable, WIDTH_MM),
  );
  if (boxNote) lines.push(MISSING_GLYPH_NOTE);
  return lines.flatMap(
    (line) => pdf.splitTextToSize(printable(line), WIDTH_MM) as string[],
  );
}

// The notes stack upwards from the line above the footer.
function notesTop(notes: string[]): number {
  return FOOTER_MM - notes.length * LINE_MM;
}

// The registration is cut to the room the footer's text and the widest page
// label leave, so the label never runs into the text.
function writeFooters({ pdf, printable, check, notes }: Sheet): void {
  const pages = pdf.getNumberOfPages();
  const top = notesTop(notes);
  pdf.setFontSize(BODY_FONT_PT);
  const label = (page: number) => ` | Page ${page} of ${pages}`;
  const room =
    WIDTH_MM -
    pdf.getTextWidth(FOOTER_TEXT) -
    pdf.getTextWidth(label(pages)) -
    BAND_GAP_MM;
  const registration = printable.fitted(check.header.registration, (text) =>
    cutToWidth(pdf, text, room),
  );
  for (let page = 1; page <= pages; page++) {
    pdf.setPage(page);
    pdf.setFontSize(BODY_FONT_PT);
    pdf.setTextColor(75);
    notes.forEach((line, i) => drawText(pdf, line, LEFT_MM, top + i * LINE_MM));
    drawText(pdf, FOOTER_TEXT, LEFT_MM, FOOTER_MM);
    drawText(pdf, registration + label(page), RIGHT_MM, FOOTER_MM, {
      align: "right",
    });
  }
}
