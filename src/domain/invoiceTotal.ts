/**
 * Responsibility: Works out the cost of one stock unit from an invoice total
 *   and the quantity it covers.
 * Layer: Domain. Pure functions over numbers; no I/O, no React.
 * Dependencies: src/domain/costs/units.ts (CENTS_PER_DOLLAR).
 *
 * A stock lot stores the cost of one unit and values the lot at that cost
 * times its quantity, but an invoice gives one total for the whole quantity.
 * Typing the total as the unit cost counts the quantity twice.
 */
import { CENTS_PER_DOLLAR } from "./costs/units";

/**
 * The cost of one unit when an invoice gives the total for a quantity.
 *
 * @param total - Invoice total in dollars.
 * @param quantity - Units received.
 * @returns Dollars per unit rounded half up to the cent, or undefined when
 *   either number is not finite, the total is negative or too large to count
 *   in whole cents exactly, or the quantity is not above zero.
 */
export function unitCostFromTotal(
  total: number,
  quantity: number,
): number | undefined {
  if (!Number.isFinite(total) || total < 0) return undefined;
  if (!Number.isFinite(quantity) || quantity <= 0) return undefined;
  // A total typed with a third decimal is rounded to the cent first, on the
  // number the browser hands over: 1.005 is held just below the half cent, so
  // it counts as 100 cents, not 101.
  const totalCents = Math.round(total * CENTS_PER_DOLLAR);
  // Past this a cent count is no longer exact; it is also the largest cost a
  // stock lot records (stockSchema), so nothing is lost by refusing it here.
  if (!Number.isSafeInteger(totalCents)) return undefined;
  return Math.round(totalCents / quantity) / CENTS_PER_DOLLAR;
}
