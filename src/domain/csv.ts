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
 * @param columns - Columns the header starts with, so an export with no
 *   rows still shows its shape.
 * @returns A UTF-8 byte-order mark, a header row of `columns` then every
 *   other key in first-seen order, then one line per record, joined with
 *   CRLF. Every cell is double-quoted: null and undefined become "", objects
 *   become JSON, and text starting with = + - @, tab or CR gets a leading "'"
 *   so it stays text.
 */
export function toCsv(
  rows: Record<string, unknown>[],
  columns: readonly string[] = [],
): string {
  const keys = [...new Set([...columns, ...rows.flatMap(Object.keys)])];
  const lines = [
    keys.map(formatCell),
    ...rows.map((row) => keys.map((key) => formatCell(row[key]))),
  ];
  return UTF8_BOM + lines.map((cells) => cells.join(",")).join("\r\n");
}

/**
 * Adds an export's notes after its data and one blank row, the layout every
 * CSV export's notes take, where someone who opens the CSV alone reads them.
 *
 * @param rows - The export's records, as {@link toCsv} takes them.
 * @param firstColumn - The header's first column, where the notes go: a key
 *   of the rows' type, so a misspelt column fails to compile.
 * @param lines - The notes, in order.
 * @returns A new array: the caller's `rows`, one blank row, then one row per
 *   line holding only `firstColumn`, so the header is unchanged. Without
 *   lines, a copy of the array with nothing added.
 * @throws {RangeError} 'Note rows go under the first column, "<first>", not
 *   "<firstColumn>".' when `rows` has data and its header starts with another
 *   column.
 */
export function appendNoteRows<T extends Record<string, unknown>>(
  rows: readonly T[],
  firstColumn: keyof T & string,
  lines: readonly string[],
): Record<string, unknown>[] {
  assertFirstColumn(rows, firstColumn);
  if (!lines.length) return [...rows];
  return [...rows, {}, ...lines.map((line) => ({ [firstColumn]: line }))];
}

// toCsv's header lists keys in first-seen order, so its first column is the
// first key of the first row that has any.
function assertFirstColumn(
  rows: readonly Record<string, unknown>[],
  column: string,
): void {
  const first = rows.flatMap(Object.keys)[0];
  if (first !== undefined && first !== column)
    throw new RangeError(
      `Note rows go under the first column, "${first}", not "${column}".`,
    );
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
