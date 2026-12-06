/**
 * Responsibility: The one mapping from a maintenance or record state to the
 *   colour tone every screen shows it in.
 * Layer: UI. Pure lookups; no React, no I/O.
 * Dependencies: src/domain (dueItems, maintenance, discrepancyList, model;
 *   types only), ./design (tone types).
 *
 * Green is airworthy, done or accepted; gold is due soon or caution; red is
 * overdue or grounded; purple waits for a review; grey is scheduled, cannot
 * be judged or is settled. Blue is kept for actions and the active item, and
 * green for airworthy, so a scheduled item, on track but not done, is grey.
 */
import type { DueLevel } from "../domain/dueItems";
import type { ReportStanding } from "../domain/discrepancyList";
import type { inspectionStatus } from "../domain/maintenance";
import type { Flight } from "../domain/model";
import type { PillTone, Tone } from "./design";

/** An inspection's status, as the Inspections screen names it. */
export type InspectionState = ReturnType<typeof inspectionStatus>["status"];

/**
 * How pressing a due item is: a {@link DueLevel}, or an inspection's status,
 * whose "scheduled" is the level's "ok".
 */
export type DueState = DueLevel | InspectionState;

/** The tones a due item can take; never green or blue. */
export type DueTone = Extract<Tone, "danger" | "warn" | "neutral">;

const DUE_TONES: Record<DueState, DueTone> = {
  overdue: "danger",
  "due-soon": "warn",
  ok: "neutral",
  scheduled: "neutral",
  unknown: "neutral",
};

// An expired deferral grounds the aircraft again (aircraftStatus), so it
// reads like a grounding report; an open report that does not ground is
// caution.
const STANDING_TONES: Record<ReportStanding, Tone> = {
  open: "warn",
  grounding: "danger",
  deferred: "warn",
  expired: "danger",
  resolved: "good",
};

// An AD status that is neither due nor done (a closed applicability, a
// removed component) is settled and reads grey, as one that cannot be judged.
const AD_TONES: Readonly<Record<string, PillTone>> = {
  Overdue: "danger",
  "Due soon": "warn",
  "Needs review": "review",
  Complied: "good",
  "Previously Complied With (PCW)": "good",
};

const FLIGHT_TONES: Record<Flight["status"], PillTone> = {
  accepted: "good",
  review: "review",
  rejected: "neutral",
};

/**
 * The tone of an inspection, component requirement or AD by how pressing it
 * is, the same on every screen.
 *
 * @param state - Its level or inspection status.
 * @returns "danger" for overdue, "warn" for due soon, "neutral" for ok,
 *   scheduled or unknown.
 */
export function dueTone(state: DueState): DueTone {
  return DUE_TONES[state];
}

/**
 * The tone of a discrepancy report by where it stands.
 *
 * @param standing - From `reportStanding`.
 * @returns "danger" when it grounds the aircraft (grounding, or a deferral
 *   past its expiry), "warn" when open or deferred, "good" when resolved.
 */
export function standingTone(standing: ReportStanding): Tone {
  return STANDING_TONES[standing];
}

/**
 * The tone of an AD by its status, the same in the register, the stats and
 * the Overview alerts.
 *
 * @param status - An `adStatus` or `adTaskStatus`.
 * @returns "danger" for Overdue, "warn" for Due soon, "review" for Needs
 *   review, "good" for Complied and PCW, else "neutral" (Scheduled, Due not
 *   set, Counter unavailable and settled statuses).
 */
export function adStatusTone(status: string): PillTone {
  return Object.hasOwn(AD_TONES, status) ? AD_TONES[status] : "neutral";
}

/**
 * The tone of a flight by its review status.
 *
 * @param status - The flight's status.
 * @returns "good" when accepted, "review" while held for review, "neutral"
 *   when rejected.
 */
export function flightTone(status: Flight["status"]): PillTone {
  return FLIGHT_TONES[status];
}
