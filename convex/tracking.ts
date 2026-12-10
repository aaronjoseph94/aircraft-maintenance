/**
 * Responsibility: Flight tracking on demand: an aircraft's position, a
 *   logged flight's route, under the shared cache and the stored routes.
 * Layer: Server. Public actions over internal steps; each paid
 *   call is admitted by convex/trackingBudget.ts, the rules are src/domain.
 * Dependencies: convex (secretsMigration, trackingBudget, trackingFetch,
 *   trackingGuards, trackingSnapshot, validators), src/domain (model,
 *   tracking, trackingProviders, trackingTypes).
 *
 * A lookup checks, in order: signed in, the active program, See flight
 * tracking on the aircraft, tracking on with a key, the cache or stored
 * route, the route window; then `reserve` admits each paid call in one
 * transaction. A failed call gives the reservation back only when the
 * provider certainly did not bill it. Lookups write only the cache, the
 * stored route, the lookup markers and the usage counter.
 */
import { ConvexError, v } from "convex/values";
import {
  action,
  internalMutation,
  internalQuery,
  type ActionCtx,
} from "./_generated/server";
import { internal } from "./_generated/api";
import { openStoredSecret } from "./secretsMigration";
import { clearInFlight, type Reservation } from "./trackingBudget";
import { fetchTracking } from "./trackingFetch";
import {
  assertOn,
  lookupArgs,
  trackableAircraft,
  trackableFlight,
} from "./trackingGuards";
import {
  freshAnswer,
  latestTrack,
  positionRow,
  readTracking,
  trackingSecret,
} from "./trackingSnapshot";
import {
  trackedLegValidator,
  trackingPositionValidator,
  trackingProvider,
} from "./validators";
import type { Flight } from "../src/domain/model";
import {
  ROUTES_NOT_SERVED_MESSAGE,
  TRACKING_OFF_MESSAGE,
  failedCallRefundable,
  flightWindow,
  matchLegs,
  notFoundRetryable,
  routeOffer,
  routeRefusal,
  thinLegs,
} from "../src/domain/tracking";
import {
  TRACKING_UNAVAILABLE_MESSAGE,
  TrackingRequestRefused,
  TrackingUnavailable,
  parseProviderFlights,
  parseProviderPosition,
  parseProviderTrack,
  providerServes,
  type TrackingParams,
} from "../src/domain/trackingProviders";
import type {
  FlightTrack,
  ProviderFlight,
  TrackedLeg,
  TrackingCall,
  TrackingPosition,
  TrackingProvider,
} from "../src/domain/trackingTypes";

type PositionLookup =
  | { cached: true; position: TrackingPosition | null }
  | { cached: false; registration: string; programUuid: string };

type RouteLookup =
  | { stored: true; track: FlightTrack }
  | {
      stored: false;
      flight: Flight;
      registration: string;
      programUuid: string;
    };

/**
 * Where an aircraft is now: the cached lookup while under 5 minutes old,
 * else one paid position call. Owner groups cannot hold the tracking
 * permission, and a retired board group grants nothing, so their members are
 * refused.
 *
 * @param aircraftUuid - The aircraft.
 * @param programUuid - The caller's active Flight Program.
 * @returns The last report the provider has, or null when it has none (a
 *   parked aircraft: FlightAware lists only airborne ones). Either is cached
 *   for every viewer; a null keeps the last position found in the snapshot.
 * @throws {Error} "An active account and session are required."
 * @throws {ConvexError} In order: "Flight Program changed. Reopen the form
 *   in the correct program."; "You do not have permission to see tracking
 *   for this aircraft." (also for another program's aircraft); "Flight
 *   tracking is switched off."; then for an uncached lookup the `reserve`
 *   refusals; "Tracking is unavailable right now." when the call fails,
 *   after refunding it if the provider billed nothing
 *   (`failedCallRefundable`).
 */
export const locate = action({
  args: { aircraftUuid: v.string(), ...lookupArgs },
  handler: async (ctx, args): Promise<TrackingPosition | null> => {
    const lookup: PositionLookup = await ctx.runQuery(
      internal.tracking.access,
      args,
    );
    if (lookup.cached) return lookup.position;
    const reservation = await ctx.runMutation(internal.trackingBudget.reserve, {
      ...args,
      call: "position",
      lookup: true,
    });
    const answer = await callProvider(ctx, reservation, "position", {
      registration: lookup.registration,
    });
    const now = Date.now();
    const position = parseProviderPosition(
      reservation.provider,
      answer,
      { aircraftUuid: args.aircraftUuid, registration: lookup.registration },
      now,
    );
    await ctx.runMutation(internal.tracking.savePosition, {
      aircraftUuid: args.aircraftUuid,
      programUuid: lookup.programUuid,
      checkedAt: now,
      position,
    });
    return position;
  },
});

/**
 * A logged flight's route: the stored one when there is one, else the
 * provider's flights of the aircraft in the flight's window, matched as legs
 * (`matchLegs`), each leg's track fetched, then stored. A result with no
 * leg is stored as not found and fetched again only once
 * `notFoundRetryable`.
 *
 * @param flightUuid - The logged flight.
 * @param programUuid - The caller's active Flight Program.
 * @returns The route; the logged flight is never changed.
 * @throws {Error} "An active account and session are required."
 * @throws {ConvexError} In order: "Flight Program changed. …"; "Flight not
 *   found." (also for another program's flight); "You do not have permission
 *   to see tracking for this aircraft."; "Flight tracking is switched off.";
 *   "Routes are shown only for accepted flights."; "Routes can be looked up
 *   only within 7 days of the flight."; "Routes can be looked up after the
 *   flight."; "Routes can't be looked up with the current tracking
 *   provider." while it serves positions only; the `reserve` refusals, before
 *   each
 *   call; "Tracking is unavailable right now." when a call fails, after
 *   refunding that call if the provider billed nothing (calls already
 *   answered stay spent).
 */
export const route = action({
  args: { flightUuid: v.string(), ...lookupArgs },
  handler: async (ctx, args): Promise<FlightTrack> => {
    const lookup: RouteLookup = await ctx.runQuery(
      internal.tracking.routeAccess,
      args,
    );
    if (lookup.stored) return lookup.track;
    const { flight, registration } = lookup;
    const target = {
      aircraftUuid: flight.aircraftUuid,
      flightUuid: flight.uuid,
      programUuid: args.programUuid,
    };
    const legs = await listLegs(ctx, target, flight, registration);
    const tracked = await fetchLegs(ctx, target, legs.provider, legs.matched);
    const track: FlightTrack = {
      flightUuid: flight.uuid,
      aircraftUuid: flight.aircraftUuid,
      provider: legs.provider,
      fetchedAt: Date.now(),
      found: tracked.length > 0,
      legs: thinLegs(tracked),
    };
    await ctx.runMutation(internal.tracking.appendTrack, {
      programUuid: lookup.programUuid,
      track,
    });
    return track;
  },
});

/**
 * Checks a position lookup before anything is spent, and finds the cache.
 *
 * @returns The cached answer while `lookupFresh`, else what the call needs.
 * @throws {ConvexError} As {@link locate}, up to "Flight tracking is
 *   switched off."
 */
export const access = internalQuery({
  args: { aircraftUuid: v.string(), ...lookupArgs },
  handler: async (ctx, args): Promise<PositionLookup> => {
    const { aircraft } = await trackableAircraft(
      ctx,
      args.aircraftUuid,
      args.programUuid,
    );
    assertOn(await readTracking(ctx));
    const fresh = freshAnswer(
      await positionRow(ctx, aircraft.uuid),
      Date.now(),
    );
    if (fresh) return { cached: true, ...fresh };
    return {
      cached: false,
      registration: aircraft.registration,
      programUuid: aircraft.programUuid ?? "",
    };
  },
});

/**
 * Checks a route lookup before anything is spent, and finds a stored route.
 *
 * @returns The stored route while it stands (found, or not found and not
 *   yet `notFoundRetryable`), else the flight and what the calls need.
 * @throws {ConvexError} As {@link route}, up to the refusal of a provider
 *   that serves positions only.
 */
export const routeAccess = internalQuery({
  args: { flightUuid: v.string(), ...lookupArgs },
  handler: async (ctx, args): Promise<RouteLookup> => {
    const { aircraft, flight } = await trackableFlight(
      ctx,
      args.flightUuid,
      args.programUuid,
    );
    const tracking = await readTracking(ctx);
    assertOn(tracking);
    const now = Date.now();
    const stored = await latestTrack(ctx, flight.uuid);
    if (stored && !notFoundRetryable(stored, flight, now))
      return { stored: true, track: stored };
    const offer = routeOffer(flight, now);
    if (offer !== "eligible") throw new ConvexError(routeRefusal(offer));
    if (!providerServes(tracking.settings.provider, "flights"))
      throw new ConvexError(ROUTES_NOT_SERVED_MESSAGE);
    return {
      stored: false,
      flight,
      registration: aircraft.registration,
      programUuid: aircraft.programUuid ?? "",
    };
  },
});

/**
 * Records an aircraft's lookup in the shared cache and ends its in-flight
 * marker.
 *
 * @param position - What the provider answered; null keeps the last
 *   position found and records only when the aircraft was looked up.
 * @returns null.
 */
export const savePosition = internalMutation({
  args: {
    aircraftUuid: v.string(),
    programUuid: v.string(),
    checkedAt: v.number(),
    position: v.union(trackingPositionValidator, v.null()),
  },
  handler: async (ctx, { position, ...lookup }) => {
    const row = await positionRow(ctx, lookup.aircraftUuid);
    const fields = position
      ? { ...lookup, found: true, position }
      : { ...lookup, found: false };
    if (row) await ctx.db.patch(row._id, fields);
    else await ctx.db.insert("trackingPositions", fields);
    await clearInFlight(ctx, lookup);
    return null;
  },
});

/**
 * Appends a fetched route, and ends the flight's in-flight marker; stored
 * routes are never patched.
 *
 * @returns null.
 */
export const appendTrack = internalMutation({
  args: {
    programUuid: v.string(),
    track: v.object({
      flightUuid: v.string(),
      aircraftUuid: v.string(),
      provider: trackingProvider,
      fetchedAt: v.number(),
      found: v.boolean(),
      legs: v.array(trackedLegValidator),
    }),
  },
  handler: async (ctx, { programUuid, track }) => {
    // Stored routes are kept for good, so a provider whose terms limit
    // storage (Flightradar24, 30 days) must never reach them (ADR-0021).
    if (!providerServes(track.provider, "flights"))
      throw new Error(`Routes from ${track.provider} are never stored.`);
    await ctx.db.insert("flightTracks", { ...track, programUuid });
    await clearInFlight(ctx, track);
    return null;
  },
});

/**
 * Opens the key and makes one admitted call. A failed call keeps its
 * reservation unless the provider certainly did not bill it; a kept one
 * leaves its in-flight marker to lapse, so a provider that is failing (and
 * may be billing) is not called again at once by the next person.
 *
 * @param reservation - The call's admission by `trackingBudget`.
 * @returns The provider's answer, unvalidated.
 * @throws {ConvexError} "Tracking is unavailable right now." when the call
 *   fails; "Flight tracking is switched off." when the key is gone.
 */
export function callProvider(
  ctx: ActionCtx,
  reservation: Reservation,
  call: TrackingCall,
  params: TrackingParams,
): Promise<unknown> {
  return callProviderFor(ctx, [reservation], call, params);
}

/**
 * Makes one admitted call that answers for several reservations, such as one
 * position call about several aircraft. On failure each reservation is
 * refunded or kept as {@link callProvider} would.
 *
 * @param reservations - The admissions the call answers for, all with the
 *   same provider.
 * @returns The provider's answer, unvalidated.
 * @throws {ConvexError} As {@link callProvider}.
 * @throws {Error} "Refunds failed after a failed <provider> <call> call
 *   (<reason>): <n> of <m>." when a refund throws; every refund is still
 *   tried, and the error's cause holds the call's failure and each refund's.
 */
export async function callProviderFor(
  ctx: ActionCtx,
  reservations: [Reservation, ...Reservation[]],
  call: TrackingCall,
  params: TrackingParams,
): Promise<unknown> {
  const { provider } = reservations[0];
  try {
    const key = await openKey(ctx, provider).catch((error: unknown) => {
      throw new TrackingRequestRefused(provider, call, error);
    });
    return await fetchTracking(provider, call, params, key);
  } catch (error) {
    if (failedCallRefundable(error))
      await refundAll(ctx, reservations, call, unwrapped(error));
    throw publicFailure(error);
  }
}

// What a caller sees of a failed call: the generic sentence for a provider
// failure, and the refusal itself (such as "switched off") from before it.
function publicFailure(error: unknown): unknown {
  if (error instanceof TrackingUnavailable)
    return new ConvexError(TRACKING_UNAVAILABLE_MESSAGE);
  return unwrapped(error);
}

function unwrapped(error: unknown): unknown {
  return error instanceof TrackingRequestRefused ? error.cause : error;
}

// Every refund is tried, so one that throws cannot leave the others charged;
// the failure then names the call's own failure, which it would otherwise
// replace.
async function refundAll(
  ctx: ActionCtx,
  reservations: [Reservation, ...Reservation[]],
  call: TrackingCall,
  callError: unknown,
): Promise<void> {
  const settled = await Promise.allSettled(
    reservations.map((r) => ctx.runMutation(internal.trackingBudget.refund, r)),
  );
  const failed = settled.flatMap((s) =>
    s.status === "rejected" ? [s.reason] : [],
  );
  if (failed.length === 0) return;
  const reason =
    callError instanceof TrackingUnavailable ? callError.reason : "no request";
  throw new Error(
    `Refunds failed after a failed ${reservations[0].provider} ${call} call (${reason}): ${failed.length} of ${reservations.length}.`,
    { cause: new AggregateError([callError, ...failed]) },
  );
}

async function openKey(
  ctx: ActionCtx,
  provider: TrackingProvider,
): Promise<string> {
  const stored = await ctx.runQuery(internal.trackingSettings.secret, {
    provider,
  });
  if (!stored) throw new ConvexError(TRACKING_OFF_MESSAGE);
  return openStoredSecret(ctx, stored, trackingSecret(provider));
}

// The provider's flights of the aircraft in the logged flight's window that
// match it, after one paid "flights" call.
async function listLegs(
  ctx: ActionCtx,
  target: { aircraftUuid: string; flightUuid: string; programUuid?: string },
  flight: Flight,
  registration: string,
): Promise<{ provider: TrackingProvider; matched: ProviderFlight[] }> {
  const reservation = await ctx.runMutation(internal.trackingBudget.reserve, {
    ...target,
    call: "flights",
    lookup: true,
  });
  const window = flightWindow(flight);
  const answer = await callProvider(ctx, reservation, "flights", {
    registration,
    from: new Date(window.from).toISOString(),
    to: new Date(window.to).toISOString(),
  });
  const candidates = parseProviderFlights(
    reservation.provider,
    answer,
    Date.now(),
  );
  return {
    provider: reservation.provider,
    matched: matchLegs(flight, candidates),
  };
}

// One reservation per leg, made just before its call, so a failure refunds
// that call alone and the legs already answered stay counted.
async function fetchLegs(
  ctx: ActionCtx,
  target: { aircraftUuid: string; flightUuid: string; programUuid?: string },
  provider: TrackingProvider,
  legs: ProviderFlight[],
): Promise<TrackedLeg[]> {
  const tracked: TrackedLeg[] = [];
  for (const leg of legs) {
    const reservation = await ctx.runMutation(internal.trackingBudget.reserve, {
      ...target,
      call: "track",
      provider,
      lookup: false,
    });
    const answer = await callProvider(ctx, reservation, "track", {
      providerFlightId: leg.providerFlightId,
    });
    tracked.push({
      ...leg,
      points: parseProviderTrack(provider, answer, Date.now()),
    });
  }
  return tracked;
}
