/**
 * Responsibility: The words a screen or a printed PDF shows for a fixed
 *   option's stored value, such as a status or a priority.
 * Layer: Domain. Pure functions shared by the browser and Convex; no I/O.
 * Dependencies: none.
 *
 * Stored values stay as they are (the owner's decision, 3 Dec 2026): CSV and
 * Excel exports, URLs and the change log keep them, because other tools read
 * them. Only what a person reads on a screen or a PDF goes through here.
 */

/**
 * A fixed option's stored value as people read it, in sentence case:
 * "in-progress" reads "In progress".
 *
 * Only for values from a fixed list. Text a person typed, a unit or a code
 * would be damaged ("MS20995-C32" loses its hyphen, "kg" gains a capital),
 * and an option with its own label map (permissions, certifications, an
 * aircraft's status) keeps that label.
 *
 * @param value - The stored value.
 * @returns The value with each hyphen and underscore as a space and its first
 *   letter upper case; every other letter as stored, so "P1 AOG" and
 *   "Needs review" come back unchanged.
 */
export function optionLabel(value: string): string {
  const words = value.replace(/[-_]/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * A table's rows as a PDF prints them, where the CSV written from the same
 * rows keeps the stored values.
 *
 * @param rows - One list of cells per row; each cell in `columns` holds a
 *   fixed option's stored value, never a placeholder such as "-".
 * @param columns - The indexes of those columns.
 * @returns New rows with those cells as {@link optionLabel} reads them and
 *   every other cell unchanged.
 */
export function labelOptionColumns(
  rows: readonly string[][],
  columns: readonly number[],
): string[][] {
  return rows.map((row) =>
    row.map((cell, index) =>
      columns.includes(index) ? optionLabel(cell) : cell,
    ),
  );
}
