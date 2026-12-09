/**
 * Responsibility: The caution on the edit-aircraft form that names the
 *   recorded values the new totals fall below, the inspections that could not
 *   be checked, the installed components whose installation reading stops at
 *   zero, and why the save would be refused when it would leave inspections
 *   unreadable.
 * Layer: UI. React component; the review is worked out in
 *   src/domain/aircraftCorrectionReview.ts.
 * Dependencies: @phosphor-icons/react, src/domain/aircraftCorrectionReview.ts
 *   (types), ./design, src/styles/screens/fleet.css (spacing of its lines).
 *
 * The notice is advice only: saving never changes the records it names, so
 * the person is told to correct them afterwards (ADR-0028 "Aircraft totals").
 */
import { Warning } from "@phosphor-icons/react";
import type { AircraftCorrectionReview } from "../domain/aircraftCorrectionReview";
import { NoticeBar } from "./design";

// How many records or components the notice names before "and N more".
const MAX_NAMED_IN_NOTICE = 5;

/**
 * The live region of the edit-aircraft form, and inside it the caution when
 * the review finds something. The region is always present, so the text
 * arriving in it is announced.
 *
 * @param props.review - What the typed totals fall below and what could not
 *   be checked; none while a reading is still being typed, or when nothing is
 *   typed yet.
 */
export function AircraftCorrectionNotice({
  review,
}: {
  review?: AircraftCorrectionReview;
}) {
  const lines = review ? noticeLines(review) : [];
  return (
    <div role="status">
      {lines.length > 0 && (
        <NoticeBar tone="warn" icon={Warning} className="fleet-correction">
          {lines.map((line) => (
            <p key={line}>{line}</p>
          ))}
        </NoticeBar>
      )}
    </div>
  );
}

function noticeLines({
  conflicts,
  unchecked,
  carried,
  refusal,
}: AircraftCorrectionReview) {
  const lines: string[] = [];
  if (refusal) lines.push(refusal);
  if (conflicts.length)
    lines.push(
      `These totals are below recorded values on: ${named(conflicts.map((c) => c.name))}. Saving does not change those records. Correct them afterwards.`,
    );
  if (unchecked.length)
    lines.push(
      `Could not be checked against these totals: ${named(unchecked)}. Correct them under Inspections.`,
    );
  if (carried.length)
    lines.push(
      `Installation readings stop at zero for: ${named(carried.map((c) => c.label))}. Their recorded time and cycles are kept.`,
    );
  return lines;
}

function named(names: string[]) {
  const shown = names.slice(0, MAX_NAMED_IN_NOTICE).join(", ");
  const more = names.length - MAX_NAMED_IN_NOTICE;
  return more > 0 ? `${shown} and ${more} more` : shown;
}
