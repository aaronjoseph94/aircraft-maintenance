/**
 * Responsibility: The flight tracking rules: when a cached position or stored
 *   route is reused, which provider flights match a logged flight, what a
 *   lookup costs against the monthly budget, and how much track is kept.
 * Layer: Domain. Pure functions and a zod schema; no I/O, no React.
 * Dependencies: zod; src/domain/model.ts (Flight), monthlyCap.ts,
 *   programShare.ts, rejection.ts, trackingProviders.ts, trackingTypes.ts.
 *
 * Each limit here stands between a paid provider and a surprise bill
 * (docs/flight-tracking.md).
 */
import { z } from "zod";
import type { Flight } from "./model";
import { assertMonthlyCap, assertWithinMonthlyCap } from "./monthlyCap";
import { programShare } from "./programShare";
import { Rejection } from "./rejection";
import {
  TRACKING_ADAPTERS,
  TRACKING_TIMEOUT_MS,
  TrackingRequestRefused,
  TrackingUnavailable,
} from "./trackingProviders";
import type {
  FlightTrack,
  ProviderFlight,
  TrackedLeg,
  TrackingCall,
  TrackingPosition,
  TrackingPrices,
  TrackingProvider,
  TrackingSettings,
} from "./trackingTypes";

const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** How long one fetched position serves every viewer of the aircraft. */
export const POSITION_CACHE_MS = 5 * MINUTE_MS;
/** Days after its start that a flight's route is offered; providers keep
 * only recent history. */
export const ROUTE_WINDOW_DAYS = 7;
/** How long a "no tracked flight found" result stands before a retry. */
export const NOT_FOUND_RETRY_MS = DAY_MS;
/** Slack each side of a logged flight for matching provider departures:
 * logged start times are rounded and the provider's clock is not ours. */
export const MATCH_MARGIN_MS = 2 * HOUR_MS;
/** The flight length assumed when no meter readings give one. */
export const DEFAULT_FLIGHT_SPAN_MS = 6 * HOUR_MS;
/** The longest flight length a meter span may give the match window, so a
 * mistyped reading can't widen it to weeks of the provider's flights. */
export const MAX_FLIGHT_SPAN_MS = DAY_MS;
/** The most legs a route keeps, and so the most track calls it pays for. */
export const MAX_ROUTE_LEGS = 6;
/** The owner's monthly ceiling on tracking spend, in dollars (30 Nov 2026). */
export const MONTHLY_BUDGET_CEILING_USD = 50;
/** The monthly cap on tracking spend, in dollars, until a system
 * administrator sets another: the owner's original ceiling (30 Nov 2026). */
export const DEFAULT_TRACKING_CAP_USD = 50;
/** The shortest gap between one person's uncached lookups, so a stuck button
 * can't drain the budget. */
export const LOOKUP_INTERVAL_MS = MINUTE_MS;
/** The most uncached lookups one person may start in a records-time-zone
 * day, so no one person can spend everyone's budget. */
export const PERSON_DAILY_LOOKUPS = 30;
/** The most aircraft one Refresh positions looks up. Its calls run together,
 * and FlightAware's Personal plan allows 10 result sets a minute. */
export const MAX_REFRESH_AIRCRAFT = 10;
/** The share of the month's budget at which system administrators are
 * warned, while there is still room to act. */
export const NEAR_CAP_FRACTION = 0.8;
/** How long a lookup's in-flight marker holds off a second lookup of the
 * same aircraft or flight: the provider timeout, plus the reservation, key
 * and save around the call. A lost lookup's marker lapses after it. */
export const LOOKUP_IN_FLIGHT_MS = TRACKING_TIMEOUT_MS + 5 * SECOND_MS;

/** The most track points stored for one logged flight, all legs together:
 * about half of Convex's 1 MB document limit at ~100 bytes a point. */
export const TRACK_POINT_LIMIT = 5000;

/** The change log's entity for the deployment-wide provider keys. */
export const TRACKING_KEY_ENTITY = "tracking-key";
/** The change log's entity for the deployment-wide tracking settings. */
export const TRACKING_SETTINGS_ENTITY = "tracking-settings";
/** The refusal of a lookup while tracking is off or has no key. */
export const TRACKING_OFF_MESSAGE = "Flight tracking is switched off.";
/** The refusal of a person's second uncached lookup within a minute. */
export const LOOKUP_TOO_SOON_MESSAGE =
  "Wait a minute before another tracking lookup.";
/** The refusal of a person's lookup past `PERSON_DAILY_LOOKUPS` today. */
export const PERSON_DAILY_LIMIT_MESSAGE =
  "You've reached today's tracking lookups. Try again tomorrow.";
/** The refusal of a position lookup while another of the aircraft is in
 * flight. */
export const LOOKUP_IN_PROGRESS_MESSAGE =
  "Another lookup for this aircraft is in progress. Try again in a moment.";
/** The refusal of a refresh naming more than `MAX_REFRESH_AIRCRAFT`. */
export const REFRESH_LIMIT_MESSAGE = `Refresh at most ${MAX_REFRESH_AIRCRAFT} aircraft at a time.`;
/** The refusal of a route lookup while another of the flight is in flight. */
export const ROUTE_LOOKUP_IN_PROGRESS_MESSAGE =
  "Another lookup for this flight is in progress. Try again in a moment.";
/** The refusal of a route lookup while the active provider serves positions
 * only (Flightradar24); stored routes still show. */
export const ROUTES_NOT_SERVED_MESSAGE =
  "Routes can't be looked up with the current tracking provider.";
/** How often stored positions are checked against their provider's storage
 * limit (the daily retention job, convex/crons.ts). */
export const STORAGE_SWEEP_MS = DAY_MS;

const CREDIT_RATE_MESSAGE = "Enter the dollars one tracking credit costs.";
const PRICE_MESSAGE = "Enter a price above 0 for each tracking call.";
const WHOLE_CREDITS_MESSAGE =
  "Enter the monthly budget as a whole number of credits.";
const UNIT_CHANGE_MESSAGE =
  "Change the billing unit at the start of a month; this provider already has spend this month.";
const KEY_MESSAGE =
  "Enter the provider's API key: 16 to 256 letters, digits or symbols, without spaces.";
// The service's name in the monthly cap's messages (src/domain/monthlyCap.ts).
const CAP_FEATURE = "tracking";
const ROUTE_REFUSALS = {
  "not-accepted": "Routes are shown only for accepted flights.",
  "too-old": `Routes can be looked up only within ${ROUTE_WINDOW_DAYS} days of the flight.`,
  "not-yet": "Routes can be looked up after the flight.",
};

// Prices go down to a tenth of a cent ($0.005); comparing in millionths stops
// float drift in a month of summed prices refusing an exact final spend.
const AMOUNT_SCALE = 1_000_000;
// How far from a whole millionth a scaled amount may land and still count as
// it: 3 × 0.012 is 0.036000000000000004, which must charge 36,000, not
// 36,001. Far above float drift at these sizes, far below a real price step.
const MILLIONTH_TOLERANCE = 1e-6;

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

// A leg keeps at least its first and last point, however many legs share the
// limit.
const MIN_LEG_POINTS = 2;
// Far below one credit, far above floating-point error.
const CREDIT_ROUNDING = 1e-9;

// Start and end readings of each meter: `*Off` is the aircraft's reading when
// the flight began and `*On` the pilot's ending reading (Flight in model.ts).
const METER_READINGS = [
  ["hobbsOff", "hobbsOn"],
  ["tachOff", "tachOn"],
  ["cyclicHobbsOff", "cyclicHobbsOn"],
  ["flightTimeLogOff", "flightTimeLogOn"],
] as const;

/** Every provider tracking can use, one active at a time. */
export const TRACKING_PROVIDERS: readonly TrackingProvider[] = [
  "flightaware",
  "airnav",
  "flightradar24",
];

const amountSchema = z.number().finite().nonnegative();
// A price of 0 would let a call through uncounted, so the budget stops none.
const priceSchema = z.number().finite().positive(PRICE_MESSAGE);

/**
 * A provider API key as entered. It travels in an HTTP header, so printable
 * ASCII without spaces; surrounding spaces are trimmed.
 *
 * @throws {z.ZodError} From `parse()`: "Enter the provider's API key: 16 to
 *   256 letters, digits or symbols, without spaces."
 */
export const trackingKeySchema = z
  .string()
  .trim()
  .min(16, KEY_MESSAGE)
  .max(256, KEY_MESSAGE)
  .regex(/^[\x21-\x7e]+$/, KEY_MESSAGE);

// Any number: assertMonthlyCap words the refusal of NaN, infinity, $0 and
// anything over the most, so every bad cap reads the same.
const capSchema = z.custom<number>((value) => typeof value === "number");

const trackingPricesSchema = z
  .object({
    unit: z.enum(["usd", "credits"]),
    position: priceSchema,
    flights: priceSchema,
    track: priceSchema,
    usdPerCredit: z.number().finite().positive().optional(),
  })
  .refine(
    (p) => p.unit === "usd" || p.usdPerCredit !== undefined,
    CREDIT_RATE_MESSAGE,
  )
  .refine(everyCallCounts, PRICE_MESSAGE);

/**
 * The stored tracking settings. Credit prices must carry the dollars a credit
 * costs, so the monthly cap can always be checked, and every call must cost
 * at least a millionth of a dollar, the smallest amount the budget counts.
 *
 * @throws {z.ZodError} From `parse()` on a missing or malformed field;
 *   "Enter a price above 0 for each tracking call." for a price of 0 or a
 *   call worth under $0.000001; "Enter the dollars one tracking credit
 *   costs."; "Enter the monthly budget as a whole number of credits." for
 *   a fractional budget while the provider bills in credits.
 */
export const trackingSettingsSchema: z.ZodType<TrackingSettings> = z
  .object({
    enabled: z.boolean(),
    provider: z.enum(["flightaware", "airnav", "flightradar24"]),
    monthlyBudget: amountSchema,
    monthlyCapUsd: capSchema,
    prices: z.object({
      flightaware: trackingPricesSchema,
      airnav: trackingPricesSchema,
      flightradar24: trackingPricesSchema,
    }),
    version: z.number().int().nonnegative(),
  })
  .refine(budgetFitsUnit, {
    message: WHOLE_CREDITS_MESSAGE,
    path: ["monthlyBudget"],
  });

/** Tracking settings as stored: a provider added later may have no prices
 * yet, and settings saved before the cap was settable have no cap. */
export type StoredTrackingSettings = Omit<
  TrackingSettings,
  "prices" | "monthlyCapUsd"
> & {
  prices: Partial<TrackingSettings["prices"]>;
  monthlyCapUsd?: number;
};

/** A month's use per provider, each in integer millionths of its own unit
 * (dollars or credits); a provider not yet used this month may be left out. */
export type ProviderSpend = Partial<Record<TrackingProvider, number>>;

/** A month's tracking spend as its usage rows hold it, integer millionths. */
export interface MonthSpend {
  /** Dollars across providers, each call at its reserved price: what the
   * cap counts. */
  usd: number;
  units: ProviderSpend;
}

/** What one call is counted as, in integer millionths: `amount` in the
 * provider's unit, `usd` in dollars at the prices when it was reserved. */
export interface CallCharge {
  amount: number;
  usd: number;
}

/** Tracking as a new deployment starts: switched off, FlightAware, a $50
 * budget under a $50 cap, each provider at its adapter's list prices. */
export const DEFAULT_TRACKING_SETTINGS: TrackingSettings = {
  enabled: false,
  provider: "flightaware",
  monthlyBudget: DEFAULT_TRACKING_CAP_USD,
  monthlyCapUsd: DEFAULT_TRACKING_CAP_USD,
  prices: {
    flightaware: TRACKING_ADAPTERS.flightaware.prices,
    airnav: TRACKING_ADAPTERS.airnav.prices,
    flightradar24: TRACKING_ADAPTERS.flightradar24.prices,
  },
  version: 0,
};

/**
 * Stored settings with every field: a provider added after the settings were
 * saved starts at its adapter's list prices, and settings saved before the
 * cap was settable keep the $50 cap they were held to.
 *
 * @param stored - The settings as saved.
 * @returns The same settings with each missing price table and the cap
 *   filled in.
 */
export function completeTrackingSettings(
  stored: StoredTrackingSettings,
): TrackingSettings {
  return {
    ...stored,
    monthlyCapUsd: stored.monthlyCapUsd ?? DEFAULT_TRACKING_CAP_USD,
    prices: { ...DEFAULT_TRACKING_SETTINGS.prices, ...stored.prices },
  };
}

/**
 * The budget month a call counts to: the providers' billing month. They
 * invoice by the UTC calendar month, so a call on the last evening of a month
 * in the Americas counts to the next month, as it does on their invoice.
 *
 * @param at - When the call is reserved (epoch ms).
 * @returns The UTC month as YYYY-MM.
 * @throws {Error} "Not a time: <value>" for a value that is not a finite time.
 */
export function trackingMonth(at: number): string {
  if (!Number.isFinite(at)) throw new Error(`Not a time: ${at}`);
  return new Date(at).toISOString().slice(0, 7);
}

/**
 * Whether a cached position may be shown without a new, paid lookup.
 *
 * @returns True while the position is under `POSITION_CACHE_MS` old.
 */
export function positionFresh(
  p: TrackingPosition | undefined,
  now: number,
): boolean {
  return lookupFresh(p?.fetchedAt, now);
}

/**
 * Whether a position lookup may be reused without a new, paid one. A lookup
 * that found nothing (FlightAware lists only airborne aircraft) is an answer
 * too, reused as long as one that found a position.
 *
 * @param checkedAt - When the aircraft was last looked up (epoch ms).
 * @returns True while that lookup is under `POSITION_CACHE_MS` old.
 */
export function lookupFresh(
  checkedAt: number | undefined,
  now: number,
): boolean {
  return checkedAt !== undefined && now - checkedAt < POSITION_CACHE_MS;
}

/**
 * Whether a failed provider call's reservation is given back. Only a call the
 * provider certainly did not bill is refunded; when in doubt the cost stays
 * spent, so the budget can only over-count.
 *
 * | Failure                          | Refund | Why                     |
 * | -------------------------------- | ------ | ----------------------- |
 * | `TrackingRequestRefused`         | yes    | before any request      |
 * | `HTTP 401`, `HTTP 403`           | yes    | key refused, no work    |
 * | `HTTP 429`                       | yes    | rate-limited, no work   |
 * | `network`                        | no     | it may have arrived     |
 * | `timeout`                        | no     | it may have run         |
 * | other `HTTP <n>` (5xx, 400, 404) | no     | it may have been billed |
 * | `unreadable` (2xx, not JSON)     | no     | it answered             |
 * | `refused` (AirNav 200 failure)   | no     | body's cost not kept    |
 *
 * The "yes" statuses are each adapter's `unbilled`. Every other failure may
 * have been billed, even a network failure: a connection reset can come
 * after the provider received the request.
 *
 * Any other error is kept as spent: it cannot prove no request left.
 *
 * @param error - What the call threw. `fetchTracking` raises a failure
 *   before the request as a TrackingRequestRefused and every failure after
 *   it as a TrackingUnavailable.
 * @returns True when the reservation should be refunded.
 */
export function failedCallRefundable(error: unknown): boolean {
  if (error instanceof TrackingRequestRefused) return true;
  if (!(error instanceof TrackingUnavailable)) return false;
  return TRACKING_ADAPTERS[error.provider].unbilled.has(error.reason);
}

/**
 * Whether another lookup of the same aircraft or flight is still in flight,
 * so a second one would pay for the same answer.
 *
 * @param startedAt - When the in-flight lookup reserved its call (epoch ms).
 * @returns True while that is under `LOOKUP_IN_FLIGHT_MS` ago.
 */
export function lookupInProgress(
  startedAt: number | undefined,
  now: number,
): boolean {
  return startedAt !== undefined && now - startedAt < LOOKUP_IN_FLIGHT_MS;
}

/**
 * Whether a person's uncached lookup comes too soon after their last one.
 * Measured from that lookup, not by clock minute, so two lookups either side
 * of a minute boundary are still one minute's worth.
 *
 * @param lastAt - When the person's last uncached lookup started (epoch ms).
 * @returns True while that is under `LOOKUP_INTERVAL_MS` ago.
 */
export function lookupTooSoon(
  lastAt: number | undefined,
  now: number,
): boolean {
  return lastAt !== undefined && now - lastAt < LOOKUP_INTERVAL_MS;
}

/**
 * Whether a logged flight may have its route looked up.
 *
 * @returns "not-accepted" for a held or rejected flight; "not-yet" before
 *   its start, since the provider has no track yet and a stored not-found
 *   would be retried for as long as the flight stayed ahead; else "eligible"
 *   up to and including `ROUTE_WINDOW_DAYS` after its start, "too-old" after.
 */
export function routeOffer(
  flight: Flight,
  now: number,
): "eligible" | "too-old" | "not-accepted" | "not-yet" {
  if (flight.status !== "accepted") return "not-accepted";
  const age = now - Date.parse(flight.startTime);
  if (age < 0) return "not-yet";
  return age <= ROUTE_WINDOW_DAYS * DAY_MS ? "eligible" : "too-old";
}

/**
 * Why a flight gets no route lookup.
 *
 * @param offer - A refusal from `routeOffer`.
 * @returns "Routes are shown only for accepted flights.", "Routes can be
 *   looked up only within 7 days of the flight." or "Routes can be looked up
 *   after the flight."
 */
export function routeRefusal(
  offer: "too-old" | "not-accepted" | "not-yet",
): string {
  return ROUTE_REFUSALS[offer];
}

/**
 * What the change log keeps of one side of a settings change.
 *
 * @param settings - The side to record.
 * @param other - The other side, to tell whether the prices changed.
 * @returns On/off, provider, budget, cap and version; the price table only
 *   when it differs from `other`'s, since it is long and rarely edited.
 */
export function settingsChange(
  settings: TrackingSettings,
  other: TrackingSettings,
) {
  const { enabled, provider, monthlyBudget, monthlyCapUsd, version, prices } =
    settings;
  const pricesChanged = JSON.stringify(prices) !== JSON.stringify(other.prices);
  return {
    enabled,
    provider,
    monthlyBudget,
    monthlyCapUsd,
    version,
    ...(pricesChanged && { prices }),
  };
}

/**
 * Whether a stored "not found" route may be looked up again.
 *
 * @returns True only for a not-found track at least `NOT_FOUND_RETRY_MS` old
 *   whose flight is still eligible for a route; a found track is final.
 */
export function notFoundRetryable(
  track: FlightTrack,
  flight: Flight,
  now: number,
): boolean {
  return (
    !track.found &&
    now - track.fetchedAt >= NOT_FOUND_RETRY_MS &&
    routeOffer(flight, now) === "eligible"
  );
}

/**
 * The time range in which a provider departure belongs to a logged flight.
 *
 * @returns Epoch ms, inclusive: the start less `MATCH_MARGIN_MS` to the start
 *   plus the longest meter span (else `DEFAULT_FLIGHT_SPAN_MS`, and at most
 *   `MAX_FLIGHT_SPAN_MS`) plus the margin.
 */
export function flightWindow(flight: Flight): { from: number; to: number } {
  const start = Date.parse(flight.startTime);
  const span = Math.min(
    longestMeterSpanMs(flight) || DEFAULT_FLIGHT_SPAN_MS,
    MAX_FLIGHT_SPAN_MS,
  );
  return { from: start - MATCH_MARGIN_MS, to: start + span + MATCH_MARGIN_MS };
}

/**
 * The provider flights that make up a logged flight's legs.
 *
 * @returns The candidates departing inside `flightWindow`, earliest first;
 *   of more than `MAX_ROUTE_LEGS`, the ones departing nearest the logged
 *   start. Candidates without a departure time are left out.
 */
export function matchLegs(
  flight: Flight,
  candidates: ProviderFlight[],
): ProviderFlight[] {
  const { from, to } = flightWindow(flight);
  const start = Date.parse(flight.startTime);
  const offset = (c: ProviderFlight) => Math.abs(departureMs(c) - start);
  return candidates
    .filter((c) => departureMs(c) >= from && departureMs(c) <= to)
    .sort((a, b) => offset(a) - offset(b))
    .slice(0, MAX_ROUTE_LEGS)
    .sort((a, b) => departureMs(a) - departureMs(b));
}

/**
 * What one call to the active provider costs.
 *
 * @returns The price in the active provider's unit (dollars or credits).
 */
export function callCost(
  settings: TrackingSettings,
  call: TrackingCall,
): number {
  return settings.prices[settings.provider][call];
}

/**
 * What one call is counted as against the month's budget. Its dollars are
 * fixed when it is reserved, so a later price-table edit never rewrites
 * what the month has spent.
 *
 * @returns Both amounts rounded up to the next whole millionth, never to
 *   nearest, so the budget can only over-count a call.
 * @throws {Rejection} As {@link usdEquivalent}.
 */
export function callCharge(
  settings: TrackingSettings,
  call: TrackingCall,
): CallCharge {
  const cost = callCost(settings, call);
  return {
    amount: Math.ceil(scaledAmount(cost)),
    usd: Math.ceil(scaledAmount(usdEquivalent(settings, cost))),
  };
}

/**
 * Whether a call fits in what is left of the month's budget. The cap is one
 * total in dollars across providers, so switching provider mid-month does
 * not start the count again.
 *
 * @param spentUsd - Dollars spent this month across providers, millionths.
 * @param chargeUsd - The call's dollars, millionths (`callCharge`).
 * @returns True when the two together are at most the budget's dollars
 *   (`usdEquivalent`).
 * @throws {Rejection} As {@link usdEquivalent}.
 */
export function budgetAllows(
  settings: TrackingSettings,
  spentUsd: number,
  chargeUsd: number,
): boolean {
  return spentUsd + chargeUsd <= budgetUsdMillionths(settings);
}

/**
 * Whether a call fits in its Flight Program's share of the month's budget:
 * an equal split of the budget's dollars between the programs with at
 * least one aircraft, so one program cannot spend every program's lookups.
 *
 * @param programs - How many Flight Programs have an aircraft.
 * @param programSpentUsd - The program's dollars this month, millionths.
 * @param chargeUsd - The call's dollars, millionths (`callCharge`).
 * @returns True when the two together are at most the budget's dollars
 *   split equally `programs` ways (`programShare`: none counts as one).
 * @throws {Rejection} As {@link usdEquivalent}.
 */
export function shareAllows(
  settings: TrackingSettings,
  programs: number,
  programSpentUsd: number,
  chargeUsd: number,
): boolean {
  const share = programShare(budgetUsdMillionths(settings), programs, 0);
  return programSpentUsd + chargeUsd <= share;
}

/**
 * Whether the month's spend has reached `NEAR_CAP_FRACTION` of the budget.
 *
 * @param spentUsd - Dollars spent this month across providers, millionths.
 * @returns False before the month's first call, whatever the budget.
 * @throws {Rejection} As {@link usdEquivalent}.
 */
export function budgetNearCap(
  settings: TrackingSettings,
  spentUsd: number,
): boolean {
  return (
    spentUsd > 0 &&
    spentUsd >= budgetUsdMillionths(settings) * NEAR_CAP_FRACTION
  );
}

/**
 * Refuses changing a provider's billing unit (dollars or credits) while it
 * has spend this month: that spend is kept in the old unit, and Settings
 * would show it as the new one.
 *
 * @param before - The settings as stored.
 * @param after - The settings about to be saved.
 * @param spend - This month's use per provider.
 * @throws {Rejection} "Change the billing unit at the start of a month; this
 *   provider already has spend this month."
 */
export function assertUnitUnchanged(
  before: TrackingSettings,
  after: TrackingSettings,
  spend: ProviderSpend,
): void {
  const changed = TRACKING_PROVIDERS.filter(
    (p) =>
      before.prices[p].unit !== after.prices[p].unit && (spend[p] ?? 0) > 0,
  );
  if (changed.length > 0) throw new Rejection(UNIT_CHANGE_MESSAGE);
}

/**
 * An amount as the integer millionths the usage counter stores, so sums of
 * half-cent prices never drift.
 *
 * @param amount - Dollars or credits.
 * @returns The amount times 1,000,000, rounded to an integer.
 */
export function toMillionths(amount: number): number {
  return Math.round(amount * AMOUNT_SCALE);
}

/**
 * An amount the usage counter stores, back in dollars or credits.
 *
 * @param millionths - Integer millionths, from `toMillionths`.
 */
export function fromMillionths(millionths: number): number {
  return millionths / AMOUNT_SCALE;
}

/**
 * The refusal once a lookup would pass the month's budget.
 *
 * @param month - The budget month, YYYY-MM.
 * @returns "This month's tracking budget is used up; it resets on 1
 *   <next month's name>."
 */
export function budgetUsedUpMessage(month: string): string {
  return `This month's tracking budget is used up; it resets on 1 ${nextMonthName(month)}.`;
}

/**
 * The refusal once a lookup would pass its Flight Program's share.
 *
 * @param month - The budget month, YYYY-MM.
 * @returns "Your Flight Program's share of this month's tracking budget is
 *   used up; it resets on 1 <next month's name>."
 */
export function shareUsedUpMessage(month: string): string {
  return `Your Flight Program's share of this month's tracking budget is used up; it resets on 1 ${nextMonthName(month)}.`;
}

/**
 * The track kept for a logged flight, thinned to fit one stored row.
 *
 * @param legs - The legs as fetched, points in order.
 * @param limit - The most points to keep, shared equally between legs.
 * @returns The legs in order; a leg over its share keeps evenly spaced
 *   points, its first and last among them (at least 2 a leg).
 */
export function thinLegs(
  legs: TrackedLeg[],
  limit = TRACK_POINT_LIMIT,
): TrackedLeg[] {
  const share = Math.max(MIN_LEG_POINTS, Math.floor(limit / legs.length));
  return legs.map((leg) =>
    leg.points.length <= share
      ? leg
      : { ...leg, points: samplePoints(leg.points, share) },
  );
}

/**
 * An amount in the active provider's unit, in dollars.
 *
 * @throws {Rejection} "Enter the dollars one tracking credit costs." for a
 *   credit plan without that rate.
 */
export function usdEquivalent(
  settings: TrackingSettings,
  amount: number,
): number {
  return unitsInUsd(settings.prices[settings.provider], amount);
}

/**
 * The monthly budget a provider starts at when it is chosen: the $50
 * ceiling, in its unit. Settings resets the budget to it on a change of
 * provider, because the number means dollars for one and credits for
 * another.
 *
 * @param prices - The provider's price table, which fixes its unit.
 * @returns $50 for a dollar plan; for a credit plan the most whole credits
 *   worth at most $50, or 0 while the dollars a credit costs are unknown.
 */
export function defaultMonthlyBudget(prices: TrackingPrices): number {
  if (prices.unit === "usd") return MONTHLY_BUDGET_CEILING_USD;
  if (!prices.usdPerCredit) return 0;
  return Math.floor(MONTHLY_BUDGET_CEILING_USD / prices.usdPerCredit);
}

/**
 * The monthly budget in the active provider's unit that spends exactly the
 * dollar cap, so one dollar figure sets both.
 *
 * @returns The cap itself for a dollar plan; for a credit plan, the whole
 *   credits the cap buys (rounded down, so the budget never exceeds it).
 * @throws {Rejection} As {@link usdEquivalent}, for a credit plan without
 *   its rate.
 */
export function budgetForCap(settings: TrackingSettings): number {
  if (settings.prices[settings.provider].unit === "usd")
    return settings.monthlyCapUsd;
  const usdPerCredit = usdEquivalent(settings, 1);
  // Division can land a hair under a whole credit (0.6 / 0.012 = 49.999…).
  return Math.floor(settings.monthlyCapUsd / usdPerCredit + CREDIT_ROUNDING);
}

/**
 * Refuses a cap out of range, then a monthly budget worth more than the cap.
 *
 * @throws {Rejection} "The monthly tracking cap must be more than $0 and at
 *   most $200."; "The monthly tracking budget can't be more than $<cap>."
 *   (the cap as `formatCapUsd` writes it, "$50" by default); or the
 *   `usdEquivalent` rejection.
 */
export function assertBudgetWithinCap(settings: TrackingSettings): void {
  assertMonthlyCap(settings.monthlyCapUsd, CAP_FEATURE);
  const usd = usdEquivalent(settings, settings.monthlyBudget);
  assertWithinMonthlyCap(usd, settings.monthlyCapUsd, CAP_FEATURE);
}

/**
 * Refuses a monthly budget worth more than `MONTHLY_BUDGET_CEILING_USD`.
 *
 * @throws {Rejection} "The monthly tracking budget can't be more than $50.",
 *   or the `usdEquivalent` rejection.
 */
export function assertBudgetWithinCeiling(settings: TrackingSettings): void {
  const usd = usdEquivalent(settings, settings.monthlyBudget);
  if (toMillionths(usd) <= toMillionths(MONTHLY_BUDGET_CEILING_USD)) return;
  throw new Rejection(
    `The monthly tracking budget can't be more than $${MONTHLY_BUDGET_CEILING_USD}.`,
  );
}

// Every meter runs no faster than the clock (Hobbs stops with the engine,
// tach slows below cruise RPM), so the longest span is nearest the real
// length. Readings are stored in seconds; 0 when none moved.
function longestMeterSpanMs(flight: Flight): number {
  const spans = METER_READINGS.map(([start, end]) => {
    const from = flight[start];
    const to = flight[end];
    return from === undefined || to === undefined ? 0 : to - from;
  });
  return Math.max(0, ...spans) * SECOND_MS;
}

// NaN for a missing or unreadable time, which falls outside every window.
function departureMs(c: ProviderFlight): number {
  return c.departedAt === undefined ? Number.NaN : Date.parse(c.departedAt);
}

// `count` evenly spaced items from first to last; distinct while count is at
// most the length.
function samplePoints<T>(items: T[], count: number): T[] {
  const step = (items.length - 1) / (count - 1);
  return Array.from({ length: count }, (_, i) => items[Math.round(i * step)]);
}

function nextMonthName(month: string): string {
  return MONTH_NAMES[Number(month.slice(5, 7)) % MONTH_NAMES.length];
}

// A price table the budget can count: every call worth at least a millionth
// of a dollar, which charges 1 rather than rounding to a free 0. A credit
// table without its rate is CREDIT_RATE_MESSAGE's to refuse.
function everyCallCounts(prices: TrackingPrices): boolean {
  if (prices.unit === "credits" && prices.usdPerCredit === undefined)
    return true;
  return [prices.position, prices.flights, prices.track].every(
    (price) => scaledAmount(unitsInUsd(prices, price)) >= 1,
  );
}

// Credits are spent whole, so a fractional credit budget is a dollar amount
// typed into the wrong unit.
function budgetFitsUnit(settings: TrackingSettings): boolean {
  const { unit } = settings.prices[settings.provider];
  return unit === "usd" || Number.isInteger(settings.monthlyBudget);
}

// The amount in millionths, snapped to the whole millionth it is within
// MILLIONTH_TOLERANCE of, so float drift neither adds nor drops one.
function scaledAmount(amount: number): number {
  const scaled = amount * AMOUNT_SCALE;
  const whole = Math.round(scaled);
  return Math.abs(scaled - whole) < MILLIONTH_TOLERANCE ? whole : scaled;
}

function budgetUsdMillionths(settings: TrackingSettings): number {
  return toMillionths(usdEquivalent(settings, settings.monthlyBudget));
}

function unitsInUsd(prices: TrackingPrices, amount: number): number {
  if (prices.unit === "usd") return amount;
  if (prices.usdPerCredit === undefined) {
    throw new Rejection(CREDIT_RATE_MESSAGE);
  }
  return amount * prices.usdPerCredit;
}
