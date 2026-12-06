/**
 * Responsibility: The short type label for an aircraft, such as
 *   "Cessna 182Q", for cards and one-line summaries.
 * Layer: Domain. Pure functions shared by the browser and Convex.
 * Dependencies: src/domain/model.ts (Aircraft).
 *
 * The record keeps the manufacturer's name as the FAA registry spells it
 * ("Cessna Aircraft Company"); only the label drops the corporate words.
 * Records, work orders and parts requests still print the full name.
 */
import type { Aircraft } from "./model";

// Words that end a registry name without naming the maker. Removed from the
// end only, so "Bell Helicopter Textron" and "de Havilland Aircraft of
// Canada" stay whole.
const TRAILING_WORDS = new Set([
  "aircraft",
  "airplane",
  "airplanes",
  "aviation",
  "co",
  "company",
  "corp",
  "corporation",
  "helicopter",
  "helicopters",
  "inc",
  "incorporated",
  "llc",
  "ltd",
]);

/**
 * The maker's name without the corporate words a registry name ends with.
 *
 * @param make - The manufacturer as recorded, e.g. "Cessna Aircraft Company".
 * @returns E.g. "Cessna"; the name as given when every word would go.
 */
export function shortMake(make: string): string {
  const words = make.trim().split(/\s+/);
  let end = words.length;
  while (end > 1 && TRAILING_WORDS.has(bareWord(words[end - 1]))) end -= 1;
  return words.slice(0, end).join(" ").replace(/,$/, "");
}

/**
 * The aircraft's type as a short label: its maker and model.
 *
 * @param aircraft - The aircraft, or any record with a make and model.
 * @returns E.g. "Cessna 182Q" or "Robinson R66".
 */
export function aircraftType(
  aircraft: Pick<Aircraft, "make" | "model">,
): string {
  return `${shortMake(aircraft.make)} ${aircraft.model}`.trim();
}

function bareWord(word: string): string {
  return word.replace(/[.,]/g, "").toLowerCase();
}
