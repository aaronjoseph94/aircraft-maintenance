/**
 * Responsibility: Refuses a flight-tracking request the caller may not make:
 *   a stale program, an aircraft or flight they may not track, tracking off.
 * Layer: Server. Helpers for the tracking queries and mutations; who may
 *   track what is src/domain/trackingAccess.
 * Dependencies: convex (programContext, trackingSnapshot), src/domain
 *   (programs, tracking, trackingAccess).
 */
import { ConvexError, v } from "convex/values";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { context } from "./programContext";
import {
  toFlight,
  trackingIsOn,
  type StoredTracking,
} from "./trackingSnapshot";
import { activeProgram } from "../src/domain/programs";
import { TRACKING_OFF_MESSAGE } from "../src/domain/tracking";
import {
  TRACKING_DENIED_MESSAGE,
  canSeeTracking,
} from "../src/domain/trackingAccess";

type Ctx = QueryCtx | MutationCtx;
type ProgramState = Awaited<ReturnType<typeof context>>;

const FLIGHT_NOT_FOUND = "Flight not found.";

const STALE_PROGRAM =
  "Flight Program changed. Reopen the form in the correct program.";

/** The arguments every lookup takes: the caller's active Flight Program. */
export const lookupArgs = { programUuid: v.optional(v.string()) };

/**
 * The caller's program context and an aircraft they may track in it.
 * Another program's aircraft is refused like one they may not track, so the
 * refusal tells nothing of it.
 *
 * @param programUuid - The caller's active Flight Program, as they sent it.
 * @returns The caller's program context and the aircraft.
 * @throws {Error} "An active account and session are required."
 * @throws {ConvexError} "Flight Program changed. Reopen the form in the
 *   correct program."; "You do not have permission to see tracking for this
 *   aircraft."
 */
export async function trackableAircraft(
  ctx: Ctx,
  aircraftUuid: string,
  programUuid: string | undefined,
) {
  const state = await programState(ctx, programUuid);
  return { state, aircraft: trackableIn(state, aircraftUuid) };
}

/**
 * As {@link trackableAircraft}, for several aircraft under one read of the
 * caller's context.
 *
 * @param aircraftUuids - The aircraft, each once.
 * @returns The caller's program context and the aircraft, in the order
 *   given.
 * @throws {Error} "An active account and session are required."
 * @throws {ConvexError} "Flight Program changed. …"; "You do not have
 *   permission to see tracking for this aircraft." when any one of them may
 *   not be tracked.
 */
export async function trackableFleet(
  ctx: Ctx,
  aircraftUuids: readonly string[],
  programUuid: string | undefined,
) {
  const state = await programState(ctx, programUuid);
  return {
    state,
    aircraft: aircraftUuids.map((uuid) => trackableIn(state, uuid)),
  };
}

/**
 * As {@link trackableAircraft}, for a logged flight: one outside the active
 * program reads as missing.
 *
 * @returns The flight's aircraft and the flight.
 * @throws {Error} "An active account and session are required."
 * @throws {ConvexError} "Flight Program changed. …"; "Flight not found.";
 *   "You do not have permission to see tracking for this aircraft."
 */
export async function trackableFlight(
  ctx: QueryCtx,
  flightUuid: string,
  programUuid: string | undefined,
) {
  const state = await programState(ctx, programUuid);
  const row = await ctx.db
    .query("flights")
    .withIndex("uuid", (q) => q.eq("uuid", flightUuid))
    .unique();
  const aircraft = state.aircraft.find((a) => a.uuid === row?.aircraftUuid);
  if (!row || !aircraft) throw new ConvexError(FLIGHT_NOT_FOUND);
  if (!canSeeTracking(state, aircraft.uuid))
    throw new ConvexError(TRACKING_DENIED_MESSAGE);
  return { aircraft, flight: toFlight(row) };
}

/**
 * Refuses a lookup while tracking is off or its provider has no key.
 *
 * @throws {ConvexError} "Flight tracking is switched off."
 */
export function assertOn(stored: StoredTracking): void {
  if (!trackingIsOn(stored)) throw new ConvexError(TRACKING_OFF_MESSAGE);
}

async function programState(ctx: Ctx, programUuid: string | undefined) {
  const state = await context(ctx);
  if (activeProgram(state) !== programUuid)
    throw new ConvexError(STALE_PROGRAM);
  return state;
}

// Another program's aircraft is refused like one the caller may not track.
function trackableIn(state: ProgramState, aircraftUuid: string) {
  const aircraft = state.aircraft.find((a) => a.uuid === aircraftUuid);
  if (!aircraft || !canSeeTracking(state, aircraftUuid))
    throw new ConvexError(TRACKING_DENIED_MESSAGE);
  return aircraft;
}
