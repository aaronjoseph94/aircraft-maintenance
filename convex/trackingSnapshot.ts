/**
 * Responsibility: Reads the stored flight-tracking settings, keys, usage,
 *   cached positions and routes, and builds the tracking part of a caller's
 *   snapshot.
 * Layer: Server. Convex reads only; who sees what is src/domain/trackingAccess.
 * Dependencies: convex/_generated, convex/collections, convex/programContext,
 *   convex/secrets (types), src/domain (model, tracking, trackingAccess,
 *   trackingProviders, trackingTypes).
 *
 * This is the one reader of the tracking row for snapshots, so what leaves
 * the server about the keys (whether one is saved) is decided here.
 */
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { decodeFlight } from "./collections";
import { perAircraft, type context } from "./programContext";
import type { SecretContext } from "./secrets";
import type { Flight } from "../src/domain/model";
import {
  DEFAULT_TRACKING_SETTINGS,
  budgetNearCap,
  completeTrackingSettings,
  fromMillionths,
  lookupFresh,
  trackingMonth,
  type MonthSpend,
} from "../src/domain/tracking";
import { canSeeTracking } from "../src/domain/trackingAccess";
import { positionExpired } from "../src/domain/trackingProviders";
import type {
  FlightTrack,
  TrackingPosition,
  TrackingProvider,
  TrackingSettings,
  TrackingSnapshot,
  TrackingStatus,
} from "../src/domain/trackingTypes";

type Ctx = QueryCtx | MutationCtx;
type ProgramState = Awaited<ReturnType<typeof context>>;
type KeyField = "flightawareKey" | "airnavKey" | "flightradar24Key";

const KEY_FIELDS: Record<TrackingProvider, KeyField> = {
  flightaware: "flightawareKey",
  airnav: "airnavKey",
  flightradar24: "flightradar24Key",
};

/** The tracking row as stored, with its settings (defaults before any). */
export interface StoredTracking {
  row: Doc<"trackingSettings"> | null;
  settings: TrackingSettings;
}

/**
 * Reads the one tracking row. Checks no access.
 *
 * @returns The row, or null before a system administrator saves anything,
 *   and the settings it holds (DEFAULT_TRACKING_SETTINGS: off, version 0),
 *   with list prices for a provider added since they were saved.
 */
export async function readTracking(ctx: Ctx): Promise<StoredTracking> {
  const row = await ctx.db.query("trackingSettings").unique();
  const settings = row
    ? completeTrackingSettings(row.settings)
    : DEFAULT_TRACKING_SETTINGS;
  return { row, settings };
}

/** The field of the tracking row that holds a provider's sealed key. */
export function keyField(provider: TrackingProvider): KeyField {
  return KEY_FIELDS[provider];
}

/** Where a provider's key is sealed: its field of the one tracking row. */
export function trackingSecret(provider: TrackingProvider): SecretContext {
  return {
    table: "trackingSettings",
    programUuid: "",
    field: keyField(provider),
  };
}

/** Whether tracking is switched on with a key saved for its provider. */
export function trackingIsOn({ row, settings }: StoredTracking): boolean {
  return settings.enabled && Boolean(row?.[keyField(settings.provider)]);
}

/**
 * A month's usage row for a provider and Flight Program.
 *
 * @param month - The billing month, YYYY-MM (`trackingMonth`).
 * @returns The row, or null before the program's first call of the month
 *   with that provider.
 */
export function usageRow(
  ctx: Ctx,
  month: string,
  provider: TrackingProvider,
  programUuid: string,
): Promise<Doc<"trackingUsage"> | null> {
  return ctx.db
    .query("trackingUsage")
    .withIndex("month", (q) =>
      q
        .eq("month", month)
        .eq("provider", provider)
        .eq("programUuid", programUuid),
    )
    .unique();
}

/**
 * Every usage row of a month: one per provider and Flight Program used.
 *
 * @param month - The billing month, YYYY-MM (`trackingMonth`).
 * @returns The rows; none before the month's first call.
 */
export function usageRows(
  ctx: Ctx,
  month: string,
): Promise<Doc<"trackingUsage">[]> {
  return ctx.db
    .query("trackingUsage")
    .withIndex("month", (q) => q.eq("month", month))
    .collect();
}

/**
 * A month's spend, read from its usage rows.
 *
 * @param month - The billing month, YYYY-MM (`trackingMonth`).
 * @returns The dollars across providers and programs, and each provider's
 *   use in its own unit; 0 and none before the first call.
 */
export async function monthSpend(ctx: Ctx, month: string): Promise<MonthSpend> {
  const spend: MonthSpend = { usd: 0, units: {} };
  for (const row of await usageRows(ctx, month)) {
    spend.usd += row.spentUsd;
    spend.units[row.provider] = (spend.units[row.provider] ?? 0) + row.spent;
  }
  return spend;
}

/**
 * An aircraft's row of the position cache. Checks no access.
 *
 * @returns The row, or null before its first lookup.
 */
export function positionRow(
  ctx: Ctx,
  aircraftUuid: string,
): Promise<Doc<"trackingPositions"> | null> {
  return ctx.db
    .query("trackingPositions")
    .withIndex("aircraft", (q) => q.eq("aircraftUuid", aircraftUuid))
    .first();
}

/**
 * An aircraft's cached answer while it may still be served to anyone free.
 *
 * @param row - The aircraft's row of the position cache, if any.
 * @param now - The current time (epoch ms).
 * @returns The answer while `lookupFresh`, a null position when that lookup
 *   found none; null once it is stale or before any lookup.
 */
export function freshAnswer(
  row: Doc<"trackingPositions"> | null,
  now: number,
): { position: TrackingPosition | null } | null {
  if (!row || !lookupFresh(row.checkedAt, now)) return null;
  return { position: row.found ? (row.position ?? null) : null };
}

/**
 * A stored position while its provider's terms still let it be shown. The
 * daily sweep normally removes it first; checking on read keeps a missed
 * sweep from showing it past the limit (ADR-0021).
 *
 * @param position - The aircraft's stored position, if any.
 * @param now - The current time (epoch ms).
 * @returns The position, or undefined once `positionExpired` at `now`.
 */
export function shownPosition(
  position: TrackingPosition | undefined,
  now: number,
): TrackingPosition | undefined {
  return position && !positionExpired(position, now, 0) ? position : undefined;
}

/**
 * A logged flight's newest stored route, its route. Checks no access.
 *
 * @returns The route without its program, or null before the first lookup.
 */
export async function latestTrack(
  ctx: QueryCtx,
  flightUuid: string,
): Promise<FlightTrack | null> {
  const row = await ctx.db
    .query("flightTracks")
    .withIndex("flight", (q) => q.eq("flightUuid", flightUuid))
    .order("desc")
    .first();
  if (!row) return null;
  const { _id, _creationTime, programUuid: _program, ...track } = row;
  return track;
}

/**
 * A stored flight row as the domain's Flight.
 *
 * @returns The decoded flight, without Convex's system fields.
 */
export function toFlight(row: Doc<"flights">): Flight {
  const { _id, _creationTime, ...flight } = decodeFlight(row);
  return flight;
}

/**
 * The tracking part of the caller's snapshot, before the domain scopes it
 * (`scopeTracking`). While tracking is off nothing but the settings row is
 * read, and only a system administrator gets anything.
 *
 * @param state - The caller's program context.
 * @param now - The current time (epoch ms).
 * @returns Undefined while off, for anyone but a system administrator.
 *   Otherwise the status (system administrators only), the last position
 *   found of each aircraft the caller may track. Owner members and a retired
 *   board group's only members hold no tracking permission, so they get no
 *   positions.
 */
export async function trackingSnapshot(
  ctx: QueryCtx,
  state: ProgramState,
  now: number,
): Promise<TrackingSnapshot | undefined> {
  const stored = await readTracking(ctx);
  const on = trackingIsOn(stored);
  if (!on && !state.user.isAdmin) return undefined;
  const status = state.user.isAdmin
    ? await readStatus(ctx, stored, now)
    : undefined;
  const trackable = on
    ? state.aircraft.filter((a) => canSeeTracking(state, a.uuid))
    : [];
  return {
    ...(status && { status }),
    positions: await readPositions(ctx, trackable, now),
  };
}

async function readStatus(
  ctx: QueryCtx,
  stored: StoredTracking,
  now: number,
): Promise<TrackingStatus> {
  const { settings } = stored;
  const month = trackingMonth(now);
  const spend = await monthSpend(ctx, month);
  return {
    enabled: settings.enabled,
    provider: settings.provider,
    configured: Boolean(stored.row?.[keyField(settings.provider)]),
    monthlyBudget: settings.monthlyBudget,
    monthlyCapUsd: settings.monthlyCapUsd,
    spent: fromMillionths(spend.units[settings.provider] ?? 0),
    spentUsd: fromMillionths(spend.usd),
    nearCap: budgetNearCap(settings, spend.usd),
    month,
    unit: settings.prices[settings.provider].unit,
    version: settings.version,
    prices: settings.prices,
  };
}

async function readPositions(
  ctx: QueryCtx,
  aircraft: { uuid: string }[],
  now: number,
): Promise<TrackingPosition[]> {
  const rows = await perAircraft(aircraft, async (aircraftUuid) => {
    const row = await positionRow(ctx, aircraftUuid);
    const position = shownPosition(row?.position, now);
    return position ? [position] : [];
  });
  return rows;
}
