/**
 * Responsibility: Ask AI's monthly dollar cap: what an administrator may set,
 *   what one model call costs, and when the month's spend nears or reaches it.
 * Layer: Domain. Pure rules shared by the browser and Convex; no I/O.
 * Dependencies: zod.
 *
 * Self-contained on purpose: flight tracking keeps its own cap rules
 * (src/domain/tracking.ts). Here a cap of $0 is valid and refuses every
 * question, so an administrator can keep Ask AI configured but silent. Money
 * is kept in integer micro-dollars so monthly sums never drift.
 */
import { z } from "zod";

/** The highest monthly cap an administrator may set, so one slip of a digit
 * cannot authorize a large bill. */
export const ASSISTANT_CAP_CEILING_USD = 200;
/** The share of the cap at which system administrators are warned, as
 * flight tracking warns (NEAR_CAP_FRACTION). */
export const ASSISTANT_NEAR_CAP_FRACTION = 0.8;
/** The highest price per million tokens accepted, well above any list price
 * when written, to catch a price entered per thousand by mistake. */
export const MAX_USD_PER_MILLION_TOKENS = 1000;

const MICROS_PER_USD = 1_000_000;
const CAP_MESSAGE = `Enter a monthly cap from $0 to $${ASSISTANT_CAP_CEILING_USD}.`;
const PRICE_MESSAGE = `Enter a price per million tokens above $0 and at most $${MAX_USD_PER_MILLION_TOKENS}.`;

/** The monthly cap in dollars, cents at most. */
export const monthlyCapSchema = z
  .number({ error: CAP_MESSAGE })
  .min(0, CAP_MESSAGE)
  .max(ASSISTANT_CAP_CEILING_USD, CAP_MESSAGE)
  .multipleOf(0.01, CAP_MESSAGE);

/** A price in dollars per million tokens. Never $0: a free price would let
 * calls past the cap uncounted. */
export const tokenPriceSchema = z
  .number({ error: PRICE_MESSAGE })
  .gt(0, PRICE_MESSAGE)
  .max(MAX_USD_PER_MILLION_TOKENS, PRICE_MESSAGE);

/** What one provider call used, as the provider reported it or as estimated
 * when it reported none. */
export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
}

/** Dollars per million input and output tokens. */
export interface TokenPrices {
  inputUsdPerMillion: number;
  outputUsdPerMillion: number;
}

/**
 * What a call cost.
 *
 * @param usage - The tokens the call used.
 * @param prices - Dollars per million tokens, as of the call.
 * @returns Micro-dollars, rounded up so no call is ever free: a dollar per
 *   million tokens is one micro-dollar per token.
 */
export function usageCostMicros(
  usage: TokenUsage,
  prices: TokenPrices,
): number {
  return Math.ceil(
    usage.inputTokens * prices.inputUsdPerMillion +
      usage.outputTokens * prices.outputUsdPerMillion,
  );
}

/**
 * Whether the month's spend leaves nothing to spend.
 *
 * @param capUsd - The monthly cap in dollars.
 * @param spentMicros - The month's spend so far.
 * @returns True at or past the cap, and always for a cap of $0.
 */
export function capReached(capUsd: number, spentMicros: number): boolean {
  return spentMicros >= capUsd * MICROS_PER_USD;
}

/**
 * Whether the month's spend has reached ASSISTANT_NEAR_CAP_FRACTION of the
 * cap.
 *
 * @param capUsd - The monthly cap in dollars.
 * @param spentMicros - The month's spend so far.
 * @returns True from 80% of the cap; false before the month's first call,
 *   whatever the cap.
 */
export function capNearlyReached(capUsd: number, spentMicros: number): boolean {
  return (
    spentMicros > 0 &&
    spentMicros >= capUsd * MICROS_PER_USD * ASSISTANT_NEAR_CAP_FRACTION
  );
}

/**
 * Micro-dollars as dollars, for display.
 *
 * @param micros - Whole micro-dollars.
 * @returns The same amount in dollars.
 */
export function microsToUsd(micros: number): number {
  return micros / MICROS_PER_USD;
}

/**
 * The month spend is counted in: the UTC calendar month, as the providers
 * bill.
 *
 * @returns YYYY-MM.
 * @throws {Error} "Not a time: <at>" for a non-finite time.
 */
export function capMonth(at: number): string {
  if (!Number.isFinite(at)) throw new Error(`Not a time: ${at}`);
  return new Date(at).toISOString().slice(0, 7);
}

/**
 * The refusal once the month's cap is used up.
 *
 * @param month - The cap month, YYYY-MM.
 * @returns "This month's Ask AI budget is used up; it resets on 1 <next
 *   month's name>."
 */
export function capUsedUpMessage(month: string): string {
  const [year, index] = month.split("-").map(Number);
  const next = new Date(Date.UTC(year, index, 1));
  const name = next.toLocaleString("en-US", { month: "long", timeZone: "UTC" });
  return `This month's Ask AI budget is used up; it resets on 1 ${name}.`;
}
