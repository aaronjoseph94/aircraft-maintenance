/**
 * Responsibility: Admits each paid flight-tracking call, alone or as one
 *   refresh: one lookup per aircraft or flight at a time, a person's gap
 *   between lookups, and the month's budget, reserved before the call and
 *   refunded when unbilled.
 * Layer: Server. Internal mutations and helpers; the rules are
 *   src/domain/tracking.
 * Dependencies: convex (recordsZone, trackingGuards, trackingSnapshot,
 *   validators), src/domain (tracking, trackingTypes).
 */
import { ConvexError, v } from "convex/values";
import { internalMutation, type MutationCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { recordsDate } from "./recordsZone";
import {
  assertOn,
  lookupArgs,
  trackableAircraft,
  trackableFleet,
} from "./trackingGuards";
import {
  latestTrack,
  positionRow,
  readTracking,
  toFlight,
  usageRow,
  usageRows,
} from "./trackingSnapshot";
import { trackingProvider } from "./validators";
import {
  LOOKUP_IN_PROGRESS_MESSAGE,
  LOOKUP_TOO_SOON_MESSAGE,
  PERSON_DAILY_LIMIT_MESSAGE,
  PERSON_DAILY_LOOKUPS,
  ROUTE_LOOKUP_IN_PROGRESS_MESSAGE,
  ROUTES_NOT_SERVED_MESSAGE,
  budgetAllows,
  budgetUsedUpMessage,
  callCharge,
  lookupFresh,
  lookupInProgress,
  lookupTooSoon,
  notFoundRetryable,
  shareAllows,
  shareUsedUpMessage,
  trackingMonth,
  type CallCharge,
} from "../src/domain/tracking";
import {
  TRACKING_UNAVAILABLE_MESSAGE,
  providerServes,
} from "../src/domain/trackingProviders";
import type {
  RefreshResult,
  TrackingCall,
  TrackingProvider,
  TrackingSettings,
} from "../src/domain/trackingTypes";

const trackingCall = v.union(
  v.literal("position"),
  v.literal("flights"),
  v.literal("track"),
);

const reservationArgs = {
  month: v.string(),
  provider: trackingProvider,
  amount: v.number(),
  usd: v.number(),
  programUuid: v.string(),
  aircraftUuid: v.string(),
  flightUuid: v.optional(v.string()),
};

/** What a paid lookup is of: an aircraft's position, or a flight's route. */
export interface LookupSubject {
  aircraftUuid: string;
  /** Set for a route lookup: the logged flight. */
  flightUuid?: string;
}

/** A call's cost, held against the month's budget until it is refunded. */
export interface Reservation extends LookupSubject, CallCharge {
  month: string;
  provider: TrackingProvider;
  /** The Flight Program whose share the call is counted against. */
  programUuid: string;
}

/** A refreshed aircraft's refusal, as the refresh returns it. */
export type RefreshRefusal = Extract<RefreshResult, { outcome: "refused" }>;

/** What `reserveRefresh` admitted: the calls to make, and those refused. */
export interface RefreshAdmission {
  reservations: Reservation[];
  refused: RefreshRefusal[];
}

/**
 * Admits one provider call, in one serializable transaction: checks access
 * and that tracking is on again; for the first call of a person's lookup
 * (`lookup`), refuses it while another lookup of the same aircraft (or, with
 * `flightUuid`, flight) is in flight or has stored its answer since the
 * caller checked, while the person's last uncached lookup is under
 * `LOOKUP_INTERVAL_MS` old, and once they have started
 * `PERSON_DAILY_LOOKUPS` today (records time zone); then reserves the call's
 * cost against the budget of the providers' UTC billing month
 * (`trackingMonth`) and the program's share of it, and marks the lookup in
 * flight. Writes only trackingLookups and trackingUsage.
 *
 * @param call - The call about to be made.
 * @param provider - For a later call of the same lookup: the provider its
 *   first call used, which must still be the active one.
 * @param lookup - True for the first call of a person's lookup; a later call
 *   renews its lookup's in-flight marker.
 * @param flightUuid - For a route lookup: the logged flight.
 * @returns The reservation, for `refund` should the call fail.
 * @throws {ConvexError} As `tracking.access`'s checks; "Tracking is unavailable
 *   right now." when the provider changed mid-lookup; "Routes can't be looked
 *   up with the current tracking provider." for a call it does not serve;
 *   "Another lookup for
 *   this aircraft is in progress. Try again in a moment." (with
 *   `flightUuid`, "… for this flight …"); "Wait a minute before another
 *   tracking lookup."; "You've reached today's tracking lookups. Try again
 *   tomorrow."; "This month's tracking budget is used up; it resets on 1
 *   <Month>."; "Your Flight Program's share of this month's tracking budget
 *   is used up; it resets on 1 <Month>." Nothing is counted or marked when
 *   it throws.
 */
export const reserve = internalMutation({
  args: {
    aircraftUuid: v.string(),
    flightUuid: v.optional(v.string()),
    ...lookupArgs,
    call: trackingCall,
    provider: v.optional(trackingProvider),
    lookup: v.boolean(),
  },
  handler: async (ctx, args): Promise<Reservation> => {
    const { state, aircraft } = await trackableAircraft(
      ctx,
      args.aircraftUuid,
      args.programUuid,
    );
    const stored = await readTracking(ctx);
    assertOn(stored);
    const { settings } = stored;
    if (args.provider && args.provider !== settings.provider)
      throw new ConvexError(TRACKING_UNAVAILABLE_MESSAGE);
    // A route checked against one provider may meet another switched in
    // since; one that serves positions only is refused before any charge.
    if (!providerServes(settings.provider, args.call))
      throw new ConvexError(ROUTES_NOT_SERVED_MESSAGE);
    const subject = {
      aircraftUuid: args.aircraftUuid,
      ...(args.flightUuid && { flightUuid: args.flightUuid }),
    };
    const now = Date.now();
    if (args.lookup) await admitLookup(ctx, subject, state.user.id, now);
    const cost = await chargeBudget(ctx, settings, args.call, {
      programUuid: aircraft.programUuid ?? "",
      now,
    });
    const marker = markerSubject(subject);
    await stampLookup(ctx, marker, await lookupRow(ctx, marker), now);
    return { ...cost, ...subject };
  },
});

/**
 * Admits one Refresh positions (ADR-0017), in one serializable transaction:
 * checks access to every aircraft and that tracking is on again; sets aside
 * each aircraft another lookup is fetching or has just stored; then, when
 * any is left, admits the person as for one uncached lookup (their interval
 * and day's lookups) and reserves one position call per aircraft left, in
 * the order given, against the budget and each aircraft's program share,
 * marking each in flight. Writes only trackingLookups and trackingUsage.
 *
 * @param aircraftUuids - Aircraft whose cached position is stale, each once.
 * @returns A reservation per admitted aircraft, for `refund` should its call
 *   fail; and per aircraft set aside or over the budget, the refusal: "Another
 *   lookup for this aircraft is in progress. Try again in a moment.", "This
 *   month's tracking budget is used up; …" or "Your Flight Program's share
 *   of this month's tracking budget is used up; …".
 * @throws {ConvexError} As `reserve`'s access, switched-off and person
 *   checks, for the whole refresh; nothing is counted or marked when it
 *   throws.
 */
export const reserveRefresh = internalMutation({
  args: { aircraftUuids: v.array(v.string()), ...lookupArgs },
  handler: async (ctx, args): Promise<RefreshAdmission> => {
    const { state, aircraft } = await trackableFleet(
      ctx,
      args.aircraftUuids,
      args.programUuid,
    );
    const stored = await readTracking(ctx);
    assertOn(stored);
    const now = Date.now();
    const admission: RefreshAdmission = { reservations: [], refused: [] };
    const open = [];
    for (const a of aircraft)
      if (await lookupBlocked(ctx, { aircraftUuid: a.uuid }, now))
        admission.refused.push(refusal(a.uuid, LOOKUP_IN_PROGRESS_MESSAGE));
      else open.push(a);
    if (open.length === 0) return admission;
    await admitPerson(ctx, state.user.id, now);
    for (const a of open)
      await reserveRefreshCall(ctx, stored.settings, a, now, admission);
    return admission;
  },
});

/**
 * Gives back a reservation for a call the provider did not bill, to the
 * month and provider it was taken from, in the same units and dollars it
 * added, and ends its lookup's in-flight marker so the next person may look
 * up at once.
 *
 * @returns null. The usage never drops below zero.
 */
export const refund = internalMutation({
  args: reservationArgs,
  handler: async (
    ctx,
    { month, provider, amount, usd, programUuid, ...subject },
  ) => {
    const row = await usageRow(ctx, month, provider, programUuid);
    if (row)
      await ctx.db.patch(row._id, {
        spent: Math.max(0, row.spent - amount),
        spentUsd: Math.max(0, row.spentUsd - usd),
      });
    await clearInFlight(ctx, subject);
    return null;
  },
});

/**
 * Ends a lookup's in-flight marker, once its answer is stored or its call
 * refunded, so the next person may look up at once.
 *
 * @param subject - The aircraft, or with `flightUuid` the flight, looked up.
 */
export async function clearInFlight(
  ctx: MutationCtx,
  subject: LookupSubject,
): Promise<void> {
  const marker = await lookupRow(ctx, markerSubject(subject));
  if (marker) await ctx.db.delete(marker._id);
}

// A budget or share refusal stops this aircraft's call only: it throws
// before anything is written, and another program's share may still allow
// the next.
async function reserveRefreshCall(
  ctx: MutationCtx,
  settings: TrackingSettings,
  aircraft: { uuid: string; programUuid?: string },
  now: number,
  admission: RefreshAdmission,
): Promise<void> {
  const subject = { aircraftUuid: aircraft.uuid };
  try {
    const cost = await chargeBudget(ctx, settings, "position", {
      programUuid: aircraft.programUuid ?? "",
      now,
    });
    const marker = markerSubject(subject);
    await stampLookup(ctx, marker, await lookupRow(ctx, marker), now);
    admission.reservations.push({ ...cost, ...subject });
  } catch (error) {
    if (!(error instanceof ConvexError)) throw error;
    admission.refused.push(refusal(aircraft.uuid, String(error.data)));
  }
}

function refusal(aircraftUuid: string, message: string): RefreshRefusal {
  return { aircraftUuid, outcome: "refused", message };
}

// The cap counts every provider's and program's dollars in the providers'
// billing month; the call is stored against its own.
async function chargeBudget(
  ctx: MutationCtx,
  settings: TrackingSettings,
  call: TrackingCall,
  { programUuid, now }: { programUuid: string; now: number },
): Promise<Omit<Reservation, keyof LookupSubject>> {
  const month = trackingMonth(now);
  const { provider } = settings;
  const charge = callCharge(settings, call);
  await assertWithinBudget(ctx, settings, { month, programUuid }, charge.usd);
  const row = await usageRow(ctx, month, provider, programUuid);
  if (row)
    await ctx.db.patch(row._id, {
      spent: row.spent + charge.amount,
      spentUsd: row.spentUsd + charge.usd,
    });
  else
    await ctx.db.insert("trackingUsage", {
      month,
      provider,
      programUuid,
      spent: charge.amount,
      spentUsd: charge.usd,
    });
  return { month, provider, programUuid, ...charge };
}

// The total first: once it is used up, the budget, not the share, is why.
async function assertWithinBudget(
  ctx: MutationCtx,
  settings: TrackingSettings,
  { month, programUuid }: { month: string; programUuid: string },
  chargeUsd: number,
): Promise<void> {
  const rows = await usageRows(ctx, month);
  const total = rows.reduce((sum, row) => sum + row.spentUsd, 0);
  if (!budgetAllows(settings, total, chargeUsd))
    throw new ConvexError(budgetUsedUpMessage(month));
  const program = rows
    .filter((row) => row.programUuid === programUuid)
    .reduce((sum, row) => sum + row.spentUsd, 0);
  const programs = await flyingProgramCount(ctx);
  if (!shareAllows(settings, programs, program, chargeUsd))
    throw new ConvexError(shareUsedUpMessage(month));
}

// A program without aircraft can look nothing up, so it takes no share.
async function flyingProgramCount(ctx: MutationCtx): Promise<number> {
  let count = 0;
  for (const program of await ctx.db.query("programs").collect()) {
    const aircraft = await ctx.db
      .query("aircraft")
      .withIndex("program", (q) => q.eq("programUuid", program.uuid))
      .first();
    if (aircraft) count++;
  }
  return count;
}

// Refuses a person's lookup that would pay for an answer another lookup is
// fetching or has just stored, or that comes too soon after their last one
// or past their day's lookups; else stamps it as their last.
async function admitLookup(
  ctx: MutationCtx,
  subject: LookupSubject,
  userId: string,
  now: number,
): Promise<void> {
  if (await lookupBlocked(ctx, subject, now))
    throw new ConvexError(
      subject.flightUuid
        ? ROUTE_LOOKUP_IN_PROGRESS_MESSAGE
        : LOOKUP_IN_PROGRESS_MESSAGE,
    );
  await admitPerson(ctx, userId, now);
}

// Refuses a person's lookup too soon after their last one or past their
// day's lookups; else stamps it as their last and counts it.
async function admitPerson(
  ctx: MutationCtx,
  userId: string,
  now: number,
): Promise<void> {
  const subjectKey = `person:${userId}`;
  const person = await lookupRow(ctx, subjectKey);
  if (lookupTooSoon(person?.startedAt, now))
    throw new ConvexError(LOOKUP_TOO_SOON_MESSAGE);
  const day = await recordsDate(ctx, now);
  const lookups = person?.day === day ? (person.lookups ?? 0) : 0;
  if (lookups >= PERSON_DAILY_LOOKUPS)
    throw new ConvexError(PERSON_DAILY_LIMIT_MESSAGE);
  const fields = { startedAt: now, day, lookups: lookups + 1 };
  if (person) await ctx.db.patch(person._id, fields);
  else
    await ctx.db.insert("trackingLookups", { subject: subjectKey, ...fields });
}

// The cache and stored route are checked before the transaction, so an
// answer stored since then means another lookup has just paid for it.
async function lookupBlocked(
  ctx: MutationCtx,
  subject: LookupSubject,
  now: number,
): Promise<boolean> {
  const marker = await lookupRow(ctx, markerSubject(subject));
  if (lookupInProgress(marker?.startedAt, now)) return true;
  if (subject.flightUuid) return routeStands(ctx, subject.flightUuid, now);
  const row = await positionRow(ctx, subject.aircraftUuid);
  return lookupFresh(row?.checkedAt, now);
}

// As routeAccess: a stored route stands unless it is a retryable not-found.
// A flight no longer stored is not looked up.
async function routeStands(
  ctx: MutationCtx,
  flightUuid: string,
  now: number,
): Promise<boolean> {
  const stored = await latestTrack(ctx, flightUuid);
  if (!stored) return false;
  const row = await ctx.db
    .query("flights")
    .withIndex("uuid", (q) => q.eq("uuid", flightUuid))
    .unique();
  return !row || !notFoundRetryable(stored, toFlight(row), now);
}

// The in-flight marker lives in trackingLookups, never on the position
// cache: every viewer's snapshot reads the cache, so patching it would
// re-run all of their snapshots for each paid lookup.
function markerSubject({ aircraftUuid, flightUuid }: LookupSubject): string {
  return flightUuid ? `flight:${flightUuid}` : `aircraft:${aircraftUuid}`;
}

function lookupRow(
  ctx: MutationCtx,
  subject: string,
): Promise<Doc<"trackingLookups"> | null> {
  return ctx.db
    .query("trackingLookups")
    .withIndex("subject", (q) => q.eq("subject", subject))
    .unique();
}

async function stampLookup(
  ctx: MutationCtx,
  subject: string,
  row: Doc<"trackingLookups"> | null,
  startedAt: number,
): Promise<void> {
  if (row) await ctx.db.patch(row._id, { startedAt });
  else await ctx.db.insert("trackingLookups", { subject, startedAt });
}
