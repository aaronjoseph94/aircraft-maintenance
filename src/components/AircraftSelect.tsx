/**
 * Responsibility: The aircraft drop-down the record screens filter by.
 * Layer: UI. Presentation over the snapshot's aircraft; holds no rules.
 * Dependencies: react, @phosphor-icons/react, src/domain/model.ts (types).
 */
import { useId } from "react";
import { Airplane } from "@phosphor-icons/react";
import type { Snapshot } from "../domain/model";

/**
 * Lets a person narrow a record list to one aircraft, or back to all of them.
 *
 * @param props.s - The snapshot whose aircraft are offered, in its order.
 * @param props.allLabel - The choice that clears the filter, such as
 *   "All aircraft".
 * @param props.value - The chosen aircraft's uuid, or "" for the all choice.
 * @param props.onChange - Receives the chosen uuid, or "" for the all choice.
 */
export function AircraftSelect({
  s,
  allLabel,
  value,
  onChange,
}: {
  s: Snapshot;
  allLabel: string;
  value: string;
  onChange: (aircraftUuid: string) => void;
}) {
  const id = useId();
  return (
    <div className="rec-select">
      <Airplane size={18} aria-hidden="true" />
      <label htmlFor={id}>Aircraft</label>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{allLabel}</option>
        {s.aircraft.map((a) => (
          <option key={a.uuid} value={a.uuid}>
            {a.registration}
          </option>
        ))}
      </select>
    </div>
  );
}
