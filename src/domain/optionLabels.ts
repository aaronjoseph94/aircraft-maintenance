/**
 * Responsibility: The words a screen shows for a fixed option's stored
 *   value, such as a status or a priority.
 * Layer: Domain. A pure function; no I/O, no React.
 * Dependencies: none.
 *
 * Stored values stay as they are (the owner's decision, 3 Dec 2026): CSV and
 * Excel exports, URLs and the change log keep them, because other tools read
 * them. The printed PDFs do not use this either and print stored values.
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
