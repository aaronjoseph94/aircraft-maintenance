/**
 * Responsibility: Words an inspection schedule's repeat rule and splits its
 *   stored description into notes and a source reference for the list row.
 * Layer: Domain. Pure functions; no I/O, no React.
 * Dependencies: src/domain/model.ts (Inspection).
 *
 * Imported descriptions often restate the repeat rule and cite their source
 * in one paragraph ("Repeat: 100 hours or 12 months. Whichever occurs first.
 * Source: 5-10-00, TR 5-3."). The text is shown as stored; only a repeat
 * statement that the schedule's own intervals say exactly is left out, so
 * nothing the record holds is hidden.
 */
import type { Inspection } from "./model";

const HOUR_SECONDS = 3600;
const SOURCE_LABEL = /\bSource:\s*/i;
// "Repeat: 1,200 hours or 12 months. Whichever occurs first." with the
// months and the "whichever" sentence optional.
const REPEAT_STATEMENT =
  /^Repeat:\s*([\d,]+(?:\.\d+)?)\s+hours?(?:\s+or\s+(\d+)\s+months?)?\.(\s*Whichever occurs first\.)?/i;

/** What an inspection row says beside its title. */
export type InspectionSummary = {
  /** "Every 100 h or 12 months, whichever first", "One time", or none. */
  repeat?: string;
  /** The description, less its source and a repeat rule the intervals say. */
  notes: string;
  /** The text after "Source:" up to the end of that sentence. */
  source: string;
};

/**
 * Summarizes a schedule for its list row. A schedule with a reference shows
 * its description as notes; without one the description is the title, so
 * the notes and source stay empty.
 *
 * @param i - The schedule.
 * @returns Its repeat rule and its description split into notes and source;
 *   the notes and source together keep every other word of the description.
 */
export function summarizeInspection(i: Inspection): InspectionSummary {
  const repeat = repeatRule(i);
  if (!i.reference) return { repeat, notes: "", source: "" };
  const { before, source, after } = splitSource(i.description.trim());
  const notes = [withoutRestatedRepeat(before, i), after].filter(Boolean);
  return { repeat, notes: notes.join(" "), source };
}

// Each limit falls due on its own, so the first one reached drives the
// status (forecast and maintenance status read limits the same way). A
// calendar-exempt schedule's months do not apply.
function repeatRule(i: Inspection): string | undefined {
  const limits = repeatLimits(i);
  if (!limits.length) return hasOneTimeDue(i) ? "One time" : undefined;
  const last = limits.pop();
  const listed = limits.length ? `${limits.join(", ")} or ${last}` : last;
  return `Every ${listed}${limits.length ? ", whichever first" : ""}`;
}

function repeatLimits(i: Inspection): string[] {
  const months = i.calendarExempt ? undefined : i.intervalMonths;
  return [
    i.intervalSeconds !== undefined &&
      `${formatAmount(i.intervalSeconds / HOUR_SECONDS)} h`,
    i.intervalCycles !== undefined && countText(i.intervalCycles, "cycle"),
    i.intervalLandings !== undefined &&
      countText(i.intervalLandings, "landing"),
    months !== undefined && countText(months, "month"),
  ].filter((limit): limit is string => Boolean(limit));
}

function hasOneTimeDue(i: Inspection) {
  return [i.dueSeconds, i.dueCycles, i.dueLandings, i.dueDate].some(
    (due) => due !== undefined && due !== "",
  );
}

function countText(amount: number, unit: string) {
  return `${formatAmount(amount)} ${unit}${amount === 1 ? "" : "s"}`;
}

function formatAmount(amount: number) {
  return amount.toLocaleString("en-US", { maximumFractionDigits: 1 });
}

// The source runs to the first full stop followed by a capitalised word, so
// a later sentence ("Combined Phases 4, 5 and 6; ...") stays in the notes.
function splitSource(text: string) {
  const label = SOURCE_LABEL.exec(text);
  if (!label) return { before: text, source: "", after: "" };
  const rest = text.slice(label.index + label[0].length);
  const end = rest.search(/\.\s+(?=[A-Z])/);
  const cut = end < 0 ? rest.length : end + 1;
  return {
    before: text.slice(0, label.index).trim(),
    source: rest.slice(0, cut).trim(),
    after: rest.slice(cut).trim(),
  };
}

function withoutRestatedRepeat(text: string, i: Inspection) {
  const statement = REPEAT_STATEMENT.exec(text);
  if (!statement || !restatesIntervals(statement, i)) return text;
  return text.slice(statement[0].length).trim();
}

// Only an exact restatement is dropped: the same hours and months, no other
// interval, and "whichever occurs first" exactly when there are two limits.
function restatesIntervals(statement: RegExpExecArray, i: Inspection) {
  const [, hoursText, monthsText, whichever] = statement;
  const seconds = Number(hoursText.replace(/,/g, "")) * HOUR_SECONDS;
  const months = monthsText === undefined ? undefined : Number(monthsText);
  const intervalMonths = i.calendarExempt ? undefined : i.intervalMonths;
  return (
    i.intervalSeconds !== undefined &&
    Math.round(i.intervalSeconds) === Math.round(seconds) &&
    intervalMonths === months &&
    i.intervalCycles === undefined &&
    i.intervalLandings === undefined &&
    Boolean(whichever) === (months !== undefined)
  );
}
