/**
 * Responsibility: Previews what saving an aircraft would leave in
 *   disagreement: the recorded values its new totals fall below, the
 *   inspections it could not check, the installed components whose
 *   installation reading stops at zero, and the inspections it would leave
 *   unreadable, which refuse the save.
 * Layer: Domain. Pure; it runs the real save on a copy of the snapshot, so it
 *   never differs from what the save does. No I/O, no React.
 * Dependencies: zod (ZodError), src/domain/fleet.ts (the save),
 *   management/counters.ts (the conflicts), components.ts, model.ts,
 *   rejection.ts.
 *
 * A correction never rewrites recorded compliance (ADR-0028 "Aircraft
 * totals"), so the person is told which records now sit above the totals
 * and corrects them afterwards.
 */
import { ZodError } from "zod";
import type { Component } from "./components";
import { applyFleet, type FleetCommand } from "./fleet";
import {
  checkTotals,
  InspectionsLeftUnmeasurable,
  type TotalsConflict,
} from "./management/counters";
import type { Aircraft, Snapshot } from "./model";
import { Rejection } from "./rejection";

/** An installed component whose installation reading stopped at zero. */
export interface CarriedComponent {
  uuid: string;
  /** The component as other screens name it: type, then serial number. */
  label: string;
}

/** What saving an aircraft would leave in disagreement. */
export interface AircraftCorrectionReview {
  /**
   * The inspections, aircraft ADs and service requirements the new totals
   * fall below, in the order {@link checkTotals} lists them. Never an
   * installation: the save moves those readings with the aircraft.
   */
  conflicts: TotalsConflict[];
  /**
   * The inspections that could not be measured, so are not in `conflicts`.
   * The save refuses only an inspection it would newly leave unreadable, so
   * nothing else would tell the person that these were left unchecked.
   */
  unchecked: string[];
  /**
   * The installed components whose installation reading could not go below
   * zero, so the rest was added to their own recorded usage.
   */
  carried: CarriedComponent[];
  /**
   * Why the save would be refused, when the person can act on it before
   * saving: inspections it would leave without a reading. The other fields
   * are empty then, since nothing would be saved.
   */
  refusal?: string;
}

/**
 * Previews an aircraft save for the edit form: what the new totals fall
 * below, and which components keep their usage by carrying it. The snapshot
 * is left as it was.
 *
 * @param s - The workspace the person is editing in.
 * @param command - The aircraft save the form would send.
 * @param now - The time of the save, for the change log of the copy.
 * @returns The review, empty when nothing disagrees, or carrying `refusal`
 *   when the save would leave inspections without a reading; `undefined` when
 *   the save would be refused for another reason or the form does not parse,
 *   because the save's own message says what to do.
 */
export function reviewAircraftCorrection(
  s: Snapshot,
  command: FleetCommand,
  now: number,
): AircraftCorrectionReview | undefined {
  const copy = structuredClone(s);
  try {
    const saved = applyFleet(copy, command, now);
    if (!saved.aircraft) return undefined;
    return {
      ...recordedAbove(copy, saved.aircraft),
      carried: carriedComponents(s, saved.components),
    };
  } catch (error) {
    // Only this refusal is told before saving: it follows from an option
    // ticked off, not from a reading still being typed. The form and the
    // save show every other refusal, and a form that does not parse yet;
    // other errors are faults and surface.
    if (error instanceof InspectionsLeftUnmeasurable)
      return {
        conflicts: [],
        unchecked: [],
        carried: [],
        refusal: error.message,
      };
    if (error instanceof Rejection || error instanceof ZodError)
      return undefined;
    throw error;
  }
}

function recordedAbove(saved: Snapshot, aircraft: Aircraft) {
  const { conflicts, unchecked } = checkTotals(
    aircraft,
    saved.management ?? [],
    saved.inspections,
    saved.airworthiness ?? [],
  );
  return {
    conflicts: conflicts.filter((c) => c.kind !== "installation"),
    unchecked,
  };
}

// A component's usage base moves only when the carry added to it.
function carriedComponents(
  before: Snapshot,
  moved: Component[],
): CarriedComponent[] {
  return moved
    .filter((after) => usageBaseMoved(before, after))
    .map((c) => ({
      uuid: c.uuid,
      label: [c.componentType, c.serial].filter(Boolean).join(" · "),
    }));
}

function usageBaseMoved(before: Snapshot, after: Component) {
  const was = before.management?.find((r) => r.uuid === after.uuid);
  return (
    was?.kind === "component" &&
    (was.timeSinceNew !== after.timeSinceNew ||
      was.cyclesSinceNew !== after.cyclesSinceNew)
  );
}
