/**
 * Responsibility: The rules for a monthly dollar cap a system administrator
 *   sets on a paid service: a valid cap, and a budget kept within it.
 * Layer: Domain. Pure functions; no I/O, no React.
 * Dependencies: src/domain/rejection.ts.
 */
import { Rejection } from "./rejection";

/**
 * The most any monthly cap may be set to, in dollars: the owner's sanity limit
 * (6 Dec 2026), so a typed extra zero is refused rather than spent.
 */
export const MAX_MONTHLY_CAP_USD = 200;

// Caps and budgets are compared in millionths, as the tracking budget counts,
// so a budget worth exactly the cap is not refused by float drift
// (0.1 + 0.2 is 0.30000000000000004).
const AMOUNT_SCALE = 1_000_000;
const CENTS_PER_DOLLAR = 100;

/**
 * Refuses a cap that is not above $0, is over `MAX_MONTHLY_CAP_USD`, or is
 * not a whole number of cents, so a stored cap always reads and prints as
 * money (a cap of 0.0000001 would print as "1e-7" and as "$0.00").
 *
 * @param capUsd - The cap as entered, in dollars.
 * @param feature - The service's name in messages, such as "tracking".
 * @throws {Rejection} "The monthly <feature> cap must be more than $0 and at
 *   most $200." (also for NaN or infinity); "The monthly <feature> cap must
 *   be in whole cents, such as $12.34." for a cap with fractions of a cent.
 */
export function assertMonthlyCap(capUsd: number, feature: string): void {
  if (!(capUsd > 0 && capUsd <= MAX_MONTHLY_CAP_USD))
    throw new Rejection(
      `The monthly ${feature} cap must be more than $0 and at most ${formatCapUsd(MAX_MONTHLY_CAP_USD)}.`,
    );
  if (!isWholeCents(capUsd))
    throw new Rejection(
      `The monthly ${feature} cap must be in whole cents, such as $12.34.`,
    );
}

/**
 * Whether an amount is at least one cent and exactly a number of cents, as
 * the number a person types for "12.34" is.
 *
 * @param amountUsd - The amount in dollars.
 * @returns False for NaN, anything under one cent, and any fraction of a
 *   cent, however small.
 */
export function isWholeCents(amountUsd: number): boolean {
  const cents = Math.round(amountUsd * CENTS_PER_DOLLAR);
  return cents >= 1 && amountUsd === cents / CENTS_PER_DOLLAR;
}

/**
 * Refuses a monthly budget whose dollar value is over the cap.
 *
 * @param budgetUsd - The budget's dollar value.
 * @param capUsd - The cap, already checked by {@link assertMonthlyCap}.
 * @param feature - The service's name in messages, such as "tracking".
 * @throws {Rejection} "The monthly <feature> budget can't be more than
 *   $<cap>." with the cap as {@link formatCapUsd} writes it.
 */
export function assertWithinMonthlyCap(
  budgetUsd: number,
  capUsd: number,
  feature: string,
): void {
  if (toMillionths(budgetUsd) <= toMillionths(capUsd)) return;
  throw new Rejection(
    `The monthly ${feature} budget can't be more than ${formatCapUsd(capUsd)}.`,
  );
}

/**
 * A cap as messages write it.
 *
 * @returns Whole dollars without cents ("$50"), else with them ("$75.50").
 */
export function formatCapUsd(capUsd: number): string {
  const cents = Number.isInteger(capUsd) ? 0 : 2;
  const amount = capUsd.toLocaleString("en-US", {
    minimumFractionDigits: cents,
    maximumFractionDigits: cents,
  });
  return `$${amount}`;
}

function toMillionths(amount: number): number {
  return Math.round(amount * AMOUNT_SCALE);
}
