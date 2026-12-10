/**
 * Responsibility: The Flight tracking screen's server side: every program's
 *   aircraft at its last stored position, and Refresh positions.
 * Layer: Server. A public query and action over internal steps; paid calls
 *   are admitted by convex/trackingBudget.ts, the rules are src/domain.
 * Dependencies: convex (access, tracking, trackingBudget,
 *   trackingGuards, trackingSnapshot), src/domain (model, tracking,
 *   trackingAccess, trackingProviders, trackingTypes).
 *
 * The positions only read the stored cache and never call a provider; a
 * refresh pays only for the active program's aircraft the caller may track,
 * as one person's lookup (ADR-0021).
 */
import { ConvexError, v } from "convex/values";
import {
  action,
  internalQuery,
  query,
  type ActionCtx,
  type QueryCtx,
} from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import { currentUser, group, member } from "./access";
import { callProviderFor } from "./tracking";
import type { RefreshAdmission, Reservation } from "./trackingBudget";
import { assertOn, lookupArgs, trackableFleet } from "./trackingGuards";
import {
  freshAnswer,
  positionRow,
  readTracking,
  shownPosition,
  trackingIsOn,
} from "./trackingSnapshot";
import {
  MAX_REFRESH_AIRCRAFT,
  REFRESH_LIMIT_MESSAGE,
} from "../src/domain/tracking";
import {
  compareFleetPositions,
  fleetAircraftVisible,
  fleetReport,
} from "../src/domain/trackingAccess";
import {
  parseProviderPositions,
  positionBatches,
  positionParams,
} from "../src/domain/trackingProviders";
import type { Group } from "../src/domain/model";
import type {
  FleetPosition,
  RefreshResult,
  TrackingPosition,
} from "../src/domain/trackingTypes";

type RefreshLookup =
  | { aircraftUuid: string; cached: true; position: TrackingPosition | null }
  | { aircraftUuid: string; cached: false; registration: string };

/**
 * The aircraft of every Flight Program the caller may read, where each was
 * last seen (ADR-0021). Reads the stored positions only; never calls a
 * provider.
 *
 * @returns One row per aircraft `fleetAircraftVisible` allows (any aircraft
 *   in a program for a system administrator; else those one of the caller's
 *   own groups with read and See flight tracking or program administration
 *   covers, owner and retired board groups not counted), with only
 *   its registration, model, program name and `fleetReport` of its last
 *   position found (null before one, or once `shownPosition` withholds
 *   it), in `compareFleetPositions` order.
 *   None while tracking is off or has no key.
 * @throws {Error} "An active account and session are required."
 */
export const positions = query({
  args: {},
  handler: async (ctx): Promise<FleetPosition[]> => {
    const doc = await currentUser(ctx);
    if (!trackingIsOn(await readTracking(ctx))) return [];
    const user = member(doc);
    const groups = await ownGroups(ctx, doc.groupIds ?? []);
    const names = new Map(
      (await ctx.db.query("programs").collect()).map((p) => [p.uuid, p.name]),
    );
    const placed = (await ctx.db.query("aircraft").collect()).filter(
      (a) =>
        names.has(a.programUuid ?? "") &&
        fleetAircraftVisible({ user, groups }, a),
    );
    const now = Date.now();
    const rows = await Promise.all(
      placed.map(async (a) => ({
        registration: a.registration,
        model: a.model,
        program: names.get(a.programUuid ?? "") ?? "",
        position: fleetReport(
          shownPosition((await positionRow(ctx, a.uuid))?.position, now),
        ),
      })),
    );
    return rows.sort(compareFleetPositions);
  },
});

/**
 * Refresh positions: each named aircraft's shared copy while under 5
 * minutes old, at no cost, and paid position calls for the others, as many
 * aircraft to a call as the provider takes (`positionBatches`), run together
 * and counted as one uncached lookup of the person (their interval and day's
 * lookups); each aircraft's call is reserved against the budget and its
 * program share (`trackingBudget.reserveRefresh`), so a shared call is
 * counted once per aircraft it asks about.
 *
 * @param aircraftUuids - Aircraft of the active program; repeats count once.
 * @param programUuid - The caller's active Flight Program.
 * @returns One result per aircraft, in the order named: "cached",
 *   "looked-up", or "refused" with the message `locate` would give it.
 * @throws {Error} "An active account and session are required."
 * @throws {ConvexError} Before anything is spent, in order: "Flight Program
 *   changed. …"; "You do not have permission to see tracking for this
 *   aircraft." for any aircraft the caller may not track; "Flight tracking
 *   is switched off."; "Refresh at most 10 aircraft at a time."; then, when a
 *   call is needed, "Wait a minute before another tracking lookup." or
 *   "You've reached today's tracking lookups. Try again tomorrow." Another
 *   failure is thrown once every call has settled.
 */
export const refresh = action({
  args: { aircraftUuids: v.array(v.string()), ...lookupArgs },
  handler: async (ctx, args): Promise<RefreshResult[]> => {
    const aircraftUuids = [...new Set(args.aircraftUuids)];
    const target = { aircraftUuids, programUuid: args.programUuid };
    const lookups: RefreshLookup[] = await ctx.runQuery(
      internal.trackingFleet.refreshAccess,
      target,
    );
    const results: RefreshResult[] = lookups.flatMap((l) =>
      l.cached
        ? [
            {
              aircraftUuid: l.aircraftUuid,
              outcome: "cached",
              position: l.position,
            },
          ]
        : [],
    );
    const stale = lookups.filter((l) => !l.cached);
    if (stale.length > 0)
      results.push(...(await lookUpStale(ctx, stale, args.programUuid)));
    return aircraftUuids.flatMap((uuid) =>
      results.filter((r) => r.aircraftUuid === uuid),
    );
  },
});

/**
 * Checks a refresh before anything is spent, and finds each cached answer.
 *
 * @returns Per aircraft, in the order given: its cached answer while
 *   `freshAnswer` serves it, else what its call needs.
 * @throws {ConvexError} As {@link refresh}, up to "Refresh at most 10
 *   aircraft at a time."
 */
export const refreshAccess = internalQuery({
  args: { aircraftUuids: v.array(v.string()), ...lookupArgs },
  handler: async (ctx, args): Promise<RefreshLookup[]> => {
    const { aircraft } = await trackableFleet(
      ctx,
      args.aircraftUuids,
      args.programUuid,
    );
    assertOn(await readTracking(ctx));
    if (aircraft.length > MAX_REFRESH_AIRCRAFT)
      throw new ConvexError(REFRESH_LIMIT_MESSAGE);
    const now = Date.now();
    return Promise.all(
      aircraft.map(async (a): Promise<RefreshLookup> => {
        const fresh = freshAnswer(await positionRow(ctx, a.uuid), now);
        return fresh
          ? { aircraftUuid: a.uuid, cached: true, ...fresh }
          : {
              aircraftUuid: a.uuid,
              cached: false,
              registration: a.registration,
            };
      }),
    );
  },
});

// The admitted aircraft are asked about in as few calls as the provider
// allows (`registrationsPerCall`). Every call runs at once, so each answers
// inside its in-flight markers' hold (LOOKUP_IN_FLIGHT_MS). A refusal or
// failed call is its aircraft's result; anything else is rethrown once all
// have settled, so no answer already paid for goes unsaved.
async function lookUpStale(
  ctx: ActionCtx,
  stale: Extract<RefreshLookup, { cached: false }>[],
  programUuid: string | undefined,
): Promise<RefreshResult[]> {
  const admission: RefreshAdmission = await ctx.runMutation(
    internal.trackingBudget.reserveRefresh,
    { aircraftUuids: stale.map((l) => l.aircraftUuid), programUuid },
  );
  const [first] = admission.reservations;
  if (!first) return admission.refused;
  const batches = positionBatches(first.provider, admission.reservations);
  const settled = await Promise.allSettled(
    batches.map((batch) => lookUpBatch(ctx, batch, stale)),
  );
  const looked = settled.flatMap((outcome, i) =>
    settledResults(outcome, batches[i]),
  );
  return [...admission.refused, ...looked];
}

// One paid call about every aircraft of the batch, each reserved apart; each
// aircraft's answer is saved to its own row of the cache.
async function lookUpBatch(
  ctx: ActionCtx,
  batch: Reservation[],
  stale: Extract<RefreshLookup, { cached: false }>[],
): Promise<RefreshResult[]> {
  const [first, ...rest] = batch;
  if (!first) return [];
  const targets = batch.map((r) => ({
    aircraftUuid: r.aircraftUuid,
    registration: registrationOf(stale, r.aircraftUuid),
  }));
  const params = positionParams(targets.map((t) => t.registration));
  const answer = await callProviderFor(
    ctx,
    [first, ...rest],
    "position",
    params,
  );
  const now = Date.now();
  const positions = parseProviderPositions(
    first.provider,
    answer,
    targets,
    now,
  );
  return Promise.all(
    batch.map(async ({ aircraftUuid, programUuid }, i) => {
      const position = positions[i];
      await ctx.runMutation(internal.tracking.savePosition, {
        aircraftUuid,
        programUuid,
        checkedAt: now,
        position,
      });
      return { aircraftUuid, outcome: "looked-up" as const, position };
    }),
  );
}

// The caller's own groups: All aircraft lists what they may read.
async function ownGroups(
  ctx: QueryCtx,
  groupIds: Id<"groups">[],
): Promise<Group[]> {
  const rows = await Promise.all(groupIds.map((id) => ctx.db.get(id)));
  return rows.flatMap((row) => (row ? [group(row)] : []));
}

function registrationOf(
  stale: Extract<RefreshLookup, { cached: false }>[],
  aircraftUuid: string,
): string {
  const lookup = stale.find((l) => l.aircraftUuid === aircraftUuid);
  if (!lookup)
    throw new Error(`Refresh admitted aircraft ${aircraftUuid} unasked.`);
  return lookup.registration;
}

// A failed call is a refusal of every aircraft it asked about.
function settledResults(
  outcome: PromiseSettledResult<RefreshResult[]>,
  batch: Reservation[],
): RefreshResult[] {
  if (outcome.status === "fulfilled") return outcome.value;
  if (!(outcome.reason instanceof ConvexError)) throw outcome.reason;
  const message = String(outcome.reason.data);
  return batch.map(({ aircraftUuid }) => ({
    aircraftUuid,
    outcome: "refused",
    message,
  }));
}
