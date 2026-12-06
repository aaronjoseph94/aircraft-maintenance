/**
 * Responsibility: Picks the active provider's tracking adapter, and reads its
 *   answers into tracking positions, flights and tracks.
 * Layer: Domain. Pure functions; the HTTP call is convex/trackingFetch.ts.
 * Dependencies: ./trackingAdapter, ./trackingAirNav, ./trackingFlightAware,
 *   ./trackingFlightradar24, ./trackingTypes.
 *
 * Each provider is one adapter object (src/domain/tracking<Provider>.ts);
 * nothing outside the adapters branches on which provider is active.
 */
import { AIRNAV_ADAPTER } from "./trackingAirNav";
import { FLIGHTAWARE_ADAPTER } from "./trackingFlightAware";
import { FLIGHTRADAR24_ADAPTER } from "./trackingFlightradar24";
import {
  reportedInTime,
  type PositionReport,
  type TrackingAdapter,
  type TrackingFailure,
  type TrackingParams,
  type TrackingRequest,
} from "./trackingAdapter";
import type {
  ProviderFlight,
  TrackPoint,
  TrackingCall,
  TrackingPosition,
  TrackingProvider,
} from "./trackingTypes";

export type {
  TrackingAdapter,
  TrackingFailure,
  TrackingParams,
  TrackingRequest,
} from "./trackingAdapter";

/** The only message a failed provider call shows; it names no provider. */
export const TRACKING_UNAVAILABLE_MESSAGE =
  "Tracking is unavailable right now.";

/** How long a provider call may take before it counts as failed. */
export const TRACKING_TIMEOUT_MS = 10_000;

/** Every provider's adapter, by provider. */
export const TRACKING_ADAPTERS: Readonly<
  Record<TrackingProvider, TrackingAdapter>
> = {
  flightaware: FLIGHTAWARE_ADAPTER,
  airnav: AIRNAV_ADAPTER,
  flightradar24: FLIGHTRADAR24_ADAPTER,
};

/** An aircraft a position call asks about. */
export interface PositionTarget {
  aircraftUuid: string;
  registration: string;
}

/**
 * A provider call stopped before any request left: a caller fault the
 * adapter refused, a host outside the allow-list, or no key. Nothing reached
 * the provider, so nothing was billed and its reservation is refunded.
 *
 * @param provider - The provider that would have been called.
 * @param call - The call that would have been made.
 * @param cause - What refused it, kept for logs.
 */
export class TrackingRequestRefused extends Error {
  readonly provider: TrackingProvider;
  readonly call: TrackingCall;
  constructor(provider: TrackingProvider, call: TrackingCall, cause: unknown) {
    super(TRACKING_UNAVAILABLE_MESSAGE, { cause });
    this.name = "TrackingRequestRefused";
    this.provider = provider;
    this.call = call;
  }
}

/**
 * A provider call that failed. The message is the same generic sentence for
 * every failure: provider text and the key never reach it.
 *
 * @param provider - The provider called.
 * @param call - The call made.
 * @param reason - What went wrong, for logs and tests.
 */
export class TrackingUnavailable extends Error {
  readonly provider: TrackingProvider;
  readonly call: TrackingCall;
  readonly reason: TrackingFailure;
  constructor(
    provider: TrackingProvider,
    call: TrackingCall,
    reason: TrackingFailure,
  ) {
    super(TRACKING_UNAVAILABLE_MESSAGE);
    this.name = "TrackingUnavailable";
    this.provider = provider;
    this.call = call;
    this.reason = reason;
  }
}

/**
 * The request for one tracking call: the active adapter's `request`.
 *
 * @param provider - The active provider.
 * @param call - The call to make.
 * @param params - The inputs `call` needs (see {@link TrackingParams}).
 * @param key - The provider key; it is placed in one header only.
 * @returns The URL, method, headers and, for AirNav, the JSON body.
 * @throws {Error} "A tracking <call> request needs <param>." (or "needs
 *   <param> as an ISO 8601 time."), "Tracking needs a registration of
 *   letters, digits and dashes.", "Unreadable AirNav flight id.",
 *   "Flightradar24 serves positions only, not <call>." or "A Flightradar24
 *   position request asks about 1 to 15 registrations.": caller faults,
 *   raised before any request.
 */
export function trackingRequest(
  provider: TrackingProvider,
  call: TrackingCall,
  params: TrackingParams,
  key: string,
): TrackingRequest {
  return TRACKING_ADAPTERS[provider].request(call, params, key);
}

/**
 * Reads where an aircraft was last reported, by the rule of
 * {@link parseProviderPositions} for one aircraft.
 *
 * @param provider - The provider that answered.
 * @param json - The answer to a "position" request, unvalidated.
 * @param target - The aircraft asked about and its registration.
 * @param fetchedAt - When the answer arrived (epoch ms).
 * @returns The latest report among those naming the target's registration
 *   or none, times as ISO 8601 UTC; null when none has a usable position or
 *   the JSON is malformed.
 */
export function parseProviderPosition(
  provider: TrackingProvider,
  json: unknown,
  target: PositionTarget,
  fetchedAt: number,
): TrackingPosition | null {
  return parseProviderPositions(provider, json, [target], fetchedAt)[0];
}

/**
 * Reads each aircraft's report from one "position" answer about several
 * aircraft, matching the registration the provider names to the one asked
 * (upper case, dashes ignored: N-206MA is N206MA).
 *
 * @param provider - The provider that answered.
 * @param json - The answer, unvalidated.
 * @param targets - The aircraft the call asked about.
 * @param fetchedAt - When the answer arrived (epoch ms).
 * @returns One entry per target, in order: its latest report, or null when
 *   none names it. A report naming no registration counts only when a
 *   single aircraft was asked about; one dated more than 5 minutes after
 *   `fetchedAt` is left out.
 */
export function parseProviderPositions(
  provider: TrackingProvider,
  json: unknown,
  targets: readonly PositionTarget[],
  fetchedAt: number,
): (TrackingPosition | null)[] {
  const reports = TRACKING_ADAPTERS[provider].positions(json);
  return targets.map(({ aircraftUuid, registration }) => {
    const mark = markKey(registration);
    const own = reports.filter(
      (r) =>
        reportedInTime(r.reportedAt, fetchedAt) &&
        (r.registration === undefined
          ? targets.length === 1
          : markKey(r.registration) === mark),
    );
    return latestPosition(own, { aircraftUuid, provider, fetchedAt });
  });
}

/**
 * The aircraft of one refresh grouped into position calls, as many to a call
 * as the provider takes (`registrationsPerCall`).
 *
 * @param provider - The active provider.
 * @param items - The aircraft (or their reservations), in order.
 * @returns Consecutive groups, in order; none for no items.
 */
export function positionBatches<T>(
  provider: TrackingProvider,
  items: readonly T[],
): T[][] {
  const size = TRACKING_ADAPTERS[provider].registrationsPerCall;
  const batches: T[][] = [];
  for (let at = 0; at < items.length; at += size)
    batches.push(items.slice(at, at + size));
  return batches;
}

/**
 * The inputs of a position call about these registrations.
 *
 * @returns `registration` for one, `registrations` for several.
 */
export function positionParams(registrations: string[]): TrackingParams {
  return registrations.length === 1
    ? { registration: registrations[0] }
    : { registrations };
}

/**
 * Whether a provider serves a call. Flightradar24 serves positions only, so
 * a route lookup with it is refused before anything is spent.
 */
export function providerServes(
  provider: TrackingProvider,
  call: TrackingCall,
): boolean {
  return TRACKING_ADAPTERS[provider].calls.has(call);
}

/**
 * The credits to show beside positions, as their providers' terms ask.
 *
 * @param providers - The providers of the positions shown; absent ones (no
 *   position) are skipped.
 * @returns Each credit once, in the order first met; empty when none is
 *   asked for.
 */
export function positionCredits(
  providers: readonly (TrackingProvider | undefined)[],
): string[] {
  const credits = providers.flatMap((p) => {
    const credit = p && TRACKING_ADAPTERS[p].attribution;
    return credit ? [credit] : [];
  });
  return [...new Set(credits)];
}

/**
 * Whether a stored position has reached its provider's storage limit and
 * must be removed. Swept once every `sweepMs`, so it counts as due that long
 * before the limit, and no sweep leaves it past the limit.
 *
 * @param position - A stored position.
 * @param now - The current time (epoch ms).
 * @param sweepMs - The time between sweeps (ms).
 * @returns False for a provider whose terms set no limit.
 */
export function positionExpired(
  position: Pick<TrackingPosition, "provider" | "fetchedAt">,
  now: number,
  sweepMs: number,
): boolean {
  const limit = TRACKING_ADAPTERS[position.provider].storageLimitMs;
  return limit !== undefined && now - position.fetchedAt >= limit - sweepMs;
}

/**
 * Reads a registration's flights from a "flights" answer.
 *
 * @param provider - The provider that answered.
 * @param json - The answer, unvalidated.
 * @param fetchedAt - When the answer arrived (epoch ms).
 * @returns The flights in the provider's order, times as ISO 8601 UTC,
 *   airports as ICAO, else IATA, else FAA LID codes. AirNav flights that
 *   have not taken off are left out: their id is made from the takeoff time.
 *   A flight departing more than 5 minutes after `fetchedAt` is left out,
 *   and such an arrival read as none. Empty for malformed JSON.
 */
export function parseProviderFlights(
  provider: TrackingProvider,
  json: unknown,
  fetchedAt: number,
): ProviderFlight[] {
  return TRACKING_ADAPTERS[provider]
    .flights(json)
    .filter((f) => !f.departedAt || reportedInTime(f.departedAt, fetchedAt))
    .map((f) => {
      if (!f.arrivedAt || reportedInTime(f.arrivedAt, fetchedAt)) return f;
      const { arrivedAt: _ahead, ...flight } = f;
      return flight;
    });
}

/**
 * Reads the points flown from a "track" answer.
 *
 * @param provider - The provider that answered.
 * @param json - The answer, unvalidated.
 * @param fetchedAt - When the answer arrived (epoch ms).
 * @returns The points in the provider's order, malformed points and those
 *   more than 5 minutes after `fetchedAt` left out; for AirNav, the path of
 *   the first flight found. Empty for malformed JSON.
 */
export function parseProviderTrack(
  provider: TrackingProvider,
  json: unknown,
  fetchedAt: number,
): TrackPoint[] {
  return TRACKING_ADAPTERS[provider]
    .track(json)
    .filter((p) => reportedInTime(p.at, fetchedAt));
}

/**
 * Whether an answer is a refusal despite a success status.
 *
 * @param provider - The provider that answered.
 * @param json - The answer, unvalidated.
 * @returns True only for an AirNav answer whose `success` is false;
 *   FlightAware refuses with an HTTP error status.
 */
export function providerRefused(
  provider: TrackingProvider,
  json: unknown,
): boolean {
  return TRACKING_ADAPTERS[provider].refused(json);
}

// The newest report, tied to its aircraft and fetch; the registration the
// provider named is not stored.
function latestPosition(
  reports: PositionReport[],
  origin: Pick<TrackingPosition, "aircraftUuid" | "provider" | "fetchedAt">,
): TrackingPosition | null {
  const [latest] = [...reports].sort((a, b) =>
    b.reportedAt.localeCompare(a.reportedAt),
  );
  if (!latest) return null;
  const { registration: _named, ...report } = latest;
  const { aircraftUuid, provider, fetchedAt } = origin;
  return { aircraftUuid, ...report, provider, fetchedAt };
}

// Registrations compare without case or dashes: providers write a mark
// either way (N206MA, F-GTAZ).
function markKey(registration: string): string {
  return registration.toUpperCase().replaceAll("-", "");
}
