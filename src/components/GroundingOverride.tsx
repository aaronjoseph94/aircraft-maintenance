/**
 * Responsibility: Shows a flight's grounding override on the flight log: a
 *   pill, and who overrode it, when, why and what was grounding it.
 * Layer: UI. React components over a stored flight; no rules.
 * Dependencies: @phosphor-icons/react, src/domain/model.ts, ./design,
 *   ./recordDates.
 *
 * ADR-0022: the override is shown with the flight because it resolved
 * nothing; the grounding items stay open on their own screens.
 */
import { WarningCircle } from "@phosphor-icons/react";
import type { Flight } from "../domain/model";
import { StatusPill } from "./design";
import { dateTime } from "./recordDates";

type Override = NonNullable<Flight["dispatchOverride"]>;

/**
 * Marks a flight logged on a grounded aircraft, with the details as its
 * tooltip.
 *
 * @param props.override - The override stored with the flight.
 */
export function GroundingOverridePill({ override }: { override: Override }) {
  return (
    <span title={overrideSummary(override)}>
      <StatusPill tone="warn" icon={WarningCircle}>
        Grounding overridden
      </StatusPill>
    </span>
  );
}

/**
 * The override's full record for a flight card: who, when, the reason and
 * the grounding items at that moment. An override recorded before the items
 * were kept shows who, when and why only.
 *
 * @param props.override - The override stored with the flight.
 */
export function GroundingOverrideNote({ override }: { override: Override }) {
  return (
    <div className="rec-card-extra rec-override">
      <h3>Grounding overridden</h3>
      <p>
        {override.name} · {dateTime(override.at)}
      </p>
      <p>{override.reason}</p>
      {!!override.items?.length && (
        <ul aria-label="Grounding items when overridden">
          {override.items.map((item) => (
            <li key={item.kind + item.entityUuid}>{item.label}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

function overrideSummary(override: Override) {
  const items = override.items?.map((i) => i.label).join("; ");
  return [override.name, override.reason, items].filter(Boolean).join(" · ");
}
