/**
 * Responsibility: The caution on the Set baseline form that names the
 *   recorded compliance sitting above the readings being typed.
 * Layer: UI. React component; the review is worked out in
 *   src/domain/baselineReview.ts.
 * Dependencies: @phosphor-icons/react, src/domain/baselineReview.ts (type),
 *   ./design.
 *
 * The notice is advice only: saving never changes the records it names, so
 * the person is told to review them afterwards (ADR-0028 "Component
 * baseline"). It sits in a status region that is always present, so the text
 * arriving in it is announced to a screen-reader user typing a reading.
 */
import { Warning } from "@phosphor-icons/react";
import type { ComplianceAboveBaseline } from "../domain/baselineReview";
import { NoticeBar } from "./design";

// How many records the notice names before "and N more".
const MAX_NAMED_IN_NOTICE = 5;

/**
 * The caution when a component's baseline, as stored or as typed, falls
 * below recorded compliance.
 *
 * @param props.above - The records the readings fall below, as
 *   `reviewBaseline` lists them; none while a reading is still being typed.
 * @returns The status region, empty when `above` is empty.
 */
export function BaselineReviewNotice({
  above,
}: {
  above: ComplianceAboveBaseline[];
}) {
  if (above.length === 0) return <div role="status" />;
  const shown = above.slice(0, MAX_NAMED_IN_NOTICE).map((a) => a.name);
  const more = above.length - MAX_NAMED_IN_NOTICE;
  const names =
    more > 0 ? `${shown.join(", ")} and ${more} more` : shown.join(", ");
  return (
    <div role="status">
      <NoticeBar tone="warn" icon={Warning}>
        {`Recorded compliance is above this baseline on: ${names}. Saving does not change those records. Review them afterwards.`}
      </NoticeBar>
    </div>
  );
}
