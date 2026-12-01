/**
 * Responsibility: Builds zod field rules whose refusals are plain sentences
 *   that name the field, for the forms users fill in.
 * Layer: Domain. Pure schema builders; no I/O, no React.
 * Dependencies: zod.
 *
 * Zod's own wording ("Too small: expected number to be >=0") never reaches a
 * user: every failure of a numeric rule below says the same one sentence, so
 * a value that breaks two checks (not whole, and too large) still reads once.
 */
import { z } from "zod";

const CENTS_PER_DOLLAR = 100;

function formatNumber(value: number): string {
  return value.toLocaleString("en-US");
}

function formatDollars(cents: number): string {
  const dollars = cents / CENTS_PER_DOLLAR;
  return `$${dollars.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function capitalize(noun: string): string {
  return noun.charAt(0).toUpperCase() + noun.slice(1);
}

/**
 * Text a user must fill in: trimmed, so spaces alone count as empty.
 *
 * @param noun - The field in lower case, as in "part number".
 * @param max - The longest text kept, in characters.
 * @returns A rule refusing blank text with "Enter the <noun>." and long text
 *   with "<Noun> can be at most <max> characters."
 */
export function requiredText(noun: string, max: number) {
  const missing = `Enter the ${noun}.`;
  return z
    .string(missing)
    .trim()
    .min(1, missing)
    .max(max, textTooLong(noun, max));
}

/**
 * Text a user may leave blank: trimmed, with a length limit.
 *
 * @param noun - The field in lower case, as in "notes".
 * @param max - The longest text kept, in characters.
 * @returns A rule refusing long text with {@link textTooLong}'s sentence.
 */
export function optionalText(noun: string, max: number) {
  return z.string().trim().max(max, textTooLong(noun, max));
}

/**
 * The refusal of text past its length limit.
 *
 * @param noun - The field in lower case, as in "origin".
 * @param max - The longest text kept, in characters.
 * @returns "<Noun> can be at most <max> characters."
 */
export function textTooLong(noun: string, max: number): string {
  return `${capitalize(noun)} can be at most ${formatNumber(max)} characters.`;
}

/**
 * A calendar date a user may leave blank.
 *
 * @param noun - The field in lower case, as in "completion date".
 * @returns A rule taking YYYY-MM-DD or "", refusing anything else with
 *   "Enter the <noun> as a date, or leave it blank."
 */
export function optionalDate(noun: string) {
  const message = `Enter the ${noun} as a date, or leave it blank.`;
  return z.union([z.iso.date(message), z.literal("", message)], message);
}

/**
 * A whole number within limits, such as a quantity.
 *
 * @param label - The field as a sentence starts, as in "Part quantity".
 * @returns A rule refusing anything else with "<Label> must be a whole
 *   number from <min> to <max>."
 */
export function wholeNumber(label: string, min: number, max: number) {
  const message = `${label} must be a whole number from ${formatNumber(min)} to ${formatNumber(max)}.`;
  return z.number(message).int(message).min(min, message).max(max, message);
}

/**
 * A number of zero or more, fractions allowed, such as hours of labor.
 *
 * @param label - The field as a sentence starts, as in "Actual labor".
 * @param unit - Its unit, plural, as in "hours".
 * @returns A rule refusing anything else with "<Label> must be zero or more
 *   <unit>."
 */
export function zeroOrMore(label: string, unit: string) {
  const message = `${label} must be zero or more ${unit}.`;
  return z.number(message).finite(message).nonnegative(message);
}

/**
 * Any finite number, such as a measurement that may be negative.
 *
 * @param label - The field as a sentence starts, as in "Step measurement".
 * @returns A rule refusing anything else with "<Label> must be a number."
 */
export function finiteNumber(label: string) {
  const message = `${label} must be a number.`;
  return z.number(message).finite(message);
}

/**
 * An amount of money held as whole cents.
 *
 * @param label - The field as a sentence starts, as in "Unit cost".
 * @param min - The least cents accepted.
 * @param max - The most cents accepted.
 * @param suffix - Text after the range, such as " an hour".
 * @returns A rule refusing anything else with "<Label> must be from <min> to
 *   <max><suffix>.", the range in dollars.
 */
export function centsAmount(
  label: string,
  min: number,
  max: number,
  suffix = "",
) {
  const message = `${label} must be from ${formatDollars(min)} to ${formatDollars(max)}${suffix}.`;
  return z.number(message).int(message).min(min, message).max(max, message);
}
