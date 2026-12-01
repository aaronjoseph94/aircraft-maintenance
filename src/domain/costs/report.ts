/**
 * Responsibility: The flight hours behind an aircraft's cost per flight hour,
 *   and a year's spend measured against its budget.
 * Layer: Domain. Pure functions; no I/O, no React.
 * Dependencies: ../model, ../flights, ./period.
 */
import { localDate, type Aircraft, type Flight } from "../model";
import { meterAtFlight } from "../flights";
import { inPeriod, type Period } from "./period";

/** Meter seconds an accepted flight added, on the meter in use at the time. */
export function flightSeconds(a: Aircraft, f: Flight) {
  if (f.status !== "accepted") return 0;
  const [start, end] = meterReadings(f, meterAtFlight(a, f.startTime));
  return start === undefined || end === undefined
    ? 0
    : Math.max(0, end - start);
}

/**
 * The meter seconds an aircraft's accepted flights added in a period, each
 * matched by the local date it started (the date the Flight log shows).
 *
 * @param a - The aircraft, for the meter each flight used.
 * @param flights - Flights of any aircraft; others are left out.
 */
export function periodFlightSeconds(
  a: Aircraft,
  flights: readonly Flight[],
  period: Period,
): number {
  return flights
    .filter(
      (f) =>
        f.aircraftUuid === a.uuid &&
        inPeriod(localDate(Date.parse(f.startTime)), period),
    )
    .reduce((n, f) => n + flightSeconds(a, f), 0);
}

/**
 * A year's spend measured against the aircraft's budget for it.
 *
 * @param budgetCents - The year's budget; undefined when none is set.
 * @param actualCents - What was spent in the year, such as the cost
 *   ledger's total.
 * @returns The budget, the spend, what remains (undefined without a budget),
 *   the whole percent spent (undefined for no or a zero budget), and whether
 *   spend is over budget.
 */
export function budgetStatusOf(
  budgetCents: number | undefined,
  actualCents: number,
) {
  return {
    budgetCents,
    actualCents,
    remainingCents:
      budgetCents === undefined ? undefined : budgetCents - actualCents,
    percent: budgetCents
      ? Math.round((actualCents / budgetCents) * 100)
      : undefined,
    over: budgetCents !== undefined && actualCents > budgetCents,
  };
}

// The "Off" reading is taken at the start of the flight, "On" at its end.
function meterReadings(f: Flight, meter: ReturnType<typeof meterAtFlight>) {
  if (meter === "tach") return [f.tachOff, f.tachOn];
  if (meter === "flightTimeLog") return [f.flightTimeLogOff, f.flightTimeLogOn];
  if (meter === "cyclic") return [f.cyclicHobbsOff, f.cyclicHobbsOn];
  return [f.hobbsOff, f.hobbsOn];
}
