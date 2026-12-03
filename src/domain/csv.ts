/**
 * Responsibility: Writes records as CSV text that spreadsheets open safely,
 *   with an export's notes as rows after its data.
 * Layer: Domain. Pure functions; no I/O, no React.
 * Dependencies: None.
 */

// Excel opens a CSV as UTF-8 only when it starts with a byte-order mark.
const UTF8_BOM = "\uFEFF";

// Text a spreadsheet would run as a formula (OWASP "CSV injection").
const FORMULA_START = /^[=+\-@\t\r]/;

/**
 * Renders records as a CSV file for download.
 *
 * @param rows - Records to export; a key a record lacks leaves its cell empty.
 * @returns A UTF-8 byte-order mark, a header row of every key in first-seen
 *   order, then one line per record, joined with CRLF. Every cell is
 *   double-quoted: null and undefined become "", objects become JSON, and text
 *   starting with = + - @, tab or CR gets a leading "'" so it stays text.
 */
export function toCsv(rows: Record<string, unknown>[]): string {
  const keys = [...new Set(rows.flatMap(Object.keys))];
  const lines = [
    keys.map(formatCell),
    ...rows.map((row) => keys.map((key) => formatCell(row[key]))),
  ];
  return UTF8_BOM + lines.map((cells) => cells.join(",")).join("\r\n");
}

/**
 * Adds an export's notes after its data, where someone who opens the CSV
 * alone still reads them.
 *
 * @param rows - The export's records, as {@link toCsv} takes them.
 * @param firstColumn - The column the note text goes under; one of the
 *   rows' keys, so the header stays as it was.
 * @param lines - The notes, in order.
 * @returns New rows: `rows`, one blank row, then one row per line holding
 *   only `firstColumn`. Without lines, a copy of `rows` with nothing added.
 * @throws {RangeError} "Note rows need a column the rows have: "<column>"."
 *   when `rows` has data but no row has `firstColumn`.
 */
export function appendNoteRows(
  rows: readonly Record<string, unknown>[],
  firstColumn: string,
  lines: readonly string[],
): Record<string, unknown>[] {
  if (!lines.length) return [...rows];
  if (rows.length && !rows.some((row) => Object.hasOwn(row, firstColumn)))
    throw new RangeError(
      `Note rows need a column the rows have: "${firstColumn}".`,
    );
  return [...rows, {}, ...lines.map((line) => ({ [firstColumn]: line }))];
}

function formatCell(value: unknown): string {
  const text = stringifyValue(value);
  // Numbers are data, not formulas; only text is neutralized.
  const safe =
    typeof value !== "number" && FORMULA_START.test(text) ? `'${text}` : text;
  return `"${safe.replaceAll('"', '""')}"`;
}

function stringifyValue(value: unknown): string {
  if (value == null) return "";
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}
