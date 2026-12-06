/**
 * Responsibility: The demo's flight tracking: a fake provider (a position per
 *   aircraft, a two-leg route), its state in the full demo snapshot, and the
 *   Backend's tracking members over it, Refresh positions and the fleet's
 *   positions included.
 * Layer: Data. Browser only; no network, no React.
 * Dependencies: src/domain (model, programs, rejection,
 *   tracking, trackingAccess, trackingProviders, trackingTypes).
 *
 * Each member runs the domain rules the server runs (permission, switched
 * on, cache, route window, budget), with the same refusals, so the screens
 * behave as they will live. Like an install, the demo starts switched off
 * with no key; a system administrator switches it on with any well-formed
 * key, which is checked and dropped. Unlike the server it has no per-person
 * limits and no program shares.
 */
import type { AuditEntry, Flight, Snapshot } from "../domain/model";
import { activeProgram } from "../domain/programs";
import { Rejection, STALE_RECORD_MESSAGE } from "../domain/rejection";
import {
  DEFAULT_TRACKING_SETTINGS,
  MAX_REFRESH_AIRCRAFT,
  REFRESH_LIMIT_MESSAGE,
  ROUTES_NOT_SERVED_MESSAGE,
  TRACKING_KEY_ENTITY,
  TRACKING_OFF_MESSAGE,
  TRACKING_SETTINGS_ENTITY,
  assertBudgetWithinCeiling,
  assertUnitUnchanged,
  budgetAllows,
  budgetNearCap,
  budgetUsedUpMessage,
  callCharge,
  completeTrackingSettings,
  fromMillionths,
  lookupFresh,
  matchLegs,
  notFoundRetryable,
  routeOffer,
  routeRefusal,
  settingsChange,
  trackingKeySchema,
  trackingMonth,
  trackingSettingsSchema,
  type MonthSpend,
} from "../domain/tracking";
import {
  TRACKING_DENIED_MESSAGE,
  canSeeTracking,
  compareFleetPositions,
  fleetAircraftVisible,
  fleetReport,
  trackableFlights,
} from "../domain/trackingAccess";
import { providerServes } from "../domain/trackingProviders";
import type {
  FleetPosition,
  FlightTrack,
  ProviderFlight,
  RefreshResult,
  TrackPoint,
  TrackingCall,
  TrackingDemoState,
  TrackingPosition,
  TrackingProvider,
  TrackingSettings,
  TrackingStatus,
} from "../domain/trackingTypes";

/** The Backend members for flight tracking. */
export interface TrackingCalls {
  trackingLocate(aircraftUuid: string): Promise<TrackingPosition | null>;
  trackingRoute(flightUuid: string): Promise<FlightTrack>;
  trackingRefresh(aircraftUuids: string[]): Promise<RefreshResult[]>;
  trackingFleet(): Promise<FleetPosition[]>;
  updateTrackingKey(input: {
    provider: TrackingProvider;
    key: string;
    version: number;
  }): Promise<unknown>;
  saveTrackingSettings(settings: TrackingSettings): Promise<unknown>;
}

const MINUTE_MS = 60_000;
const ADMIN_REQUIRED = "Administrator permission required.";
const FLIGHT_NOT_FOUND = "Flight not found.";
// The fake provider's airports: the base and the hospital it flies to.
const BASE = { code: "KAPA", latitude: 39.5701, longitude: -104.8491 };
const HOSPITAL = { code: "KPUB", latitude: 38.2891, longitude: -104.4965 };
// Each aircraft is parked this far north of the last one, so markers differ.
const POSITION_SPACING_DEG = 0.4;
const CRUISE_FT = 8500;
const CRUISE_KT = 142;
const HEADING_DEG = 174;
const LEG_MINUTES = 40;
const TURNAROUND_MINUTES = 30;
const TAKEOFF_DELAY_MINUTES = 5;
const POINTS_PER_LEG = 12;

/**
 * The demo's tracking state from its full snapshot.
 *
 * @returns The stored state, or the demo's start: switched off, FlightAware,
 *   no key, nothing spent, cached or stored.
 */
export function demoTrackingState(s: Snapshot): TrackingDemoState {
  if (!s.trackingDemo)
    return {
      settings: DEFAULT_TRACKING_SETTINGS,
      keys: [],
      usage: [],
      lookups: [],
      tracks: [],
    };
  // A demo saved before a provider was added has no prices for it.
  const settings = completeTrackingSettings(s.trackingDemo.settings);
  return { ...s.trackingDemo, settings };
}

/**
 * The full demo snapshot as the server's snapshot query would hold it before
 * scoping: the program's tracking in place of the demo's state.
 *
 * @param full - The full, unscoped demo snapshot.
 * @param now - The current time (epoch ms).
 * @returns Without `trackingDemo`; `tracking` holds the status, every last
 *   position found and the trackable flights, for `scopeTracking` to cut.
 */
export function withDemoTracking(full: Snapshot, now: number): Snapshot {
  const { trackingDemo: _state, ...view } = full;
  const state = demoTrackingState(full);
  return {
    ...view,
    tracking: {
      status: demoStatus(state, now),
      positions: state.lookups.flatMap((l) => (l.position ? [l.position] : [])),
      flights: trackableFlights(full.flights, now),
    },
  };
}

/**
 * The demo's tracking members over its full snapshot.
 *
 * @param modify - Runs a change on the full snapshot, saves it and shows
 *   the new view; a throw saves nothing.
 * @param readFull - Reads the full snapshot without changing it.
 * @returns The members; each throws the domain's Rejection unchanged.
 */
export function demoTrackingCalls(
  modify: (change: (s: Snapshot) => void) => Promise<unknown>,
  readFull: () => Promise<Snapshot>,
): TrackingCalls {
  return {
    trackingLocate: (aircraftUuid) =>
      changed(modify, (s) => locate(s, aircraftUuid, Date.now())),
    trackingRoute: (flightUuid) =>
      changed(modify, (s) => route(s, flightUuid, Date.now())),
    trackingRefresh: (aircraftUuids) =>
      changed(modify, (s) => refresh(s, aircraftUuids, Date.now())),
    trackingFleet: async () => fleet(await readFull()),
    updateTrackingKey: (input) => modify((s) => saveKey(s, input)),
    saveTrackingSettings: (settings) =>
      modify((s) => saveSettings(s, settings)),
  };
}

// Runs `change` through `modify` and hands back what it returned.
async function changed<T>(
  modify: (change: (s: Snapshot) => void) => Promise<unknown>,
  change: (s: Snapshot) => T,
): Promise<T> {
  let result: { value: T } | undefined;
  await modify((s) => {
    result = { value: change(s) };
  });
  if (!result) throw new Error("The demo change did not run.");
  return result.value;
}

function locate(
  s: Snapshot,
  aircraftUuid: string,
  now: number,
): TrackingPosition | null {
  if (!canSeeTracking(s, aircraftUuid))
    throw new Rejection(TRACKING_DENIED_MESSAGE);
  const state = openState(s);
  const cached = cachedLookup(state, aircraftUuid, now);
  if (cached) return cached.position;
  return lookUpPosition(s, state, aircraftUuid, now);
}

// As the server: any aircraft the user may not track refuses the whole
// refresh before anything is charged; a budget refusal is per aircraft.
function refresh(
  s: Snapshot,
  aircraftUuids: string[],
  now: number,
): RefreshResult[] {
  const unique = [...new Set(aircraftUuids)];
  if (unique.some((uuid) => !canSeeTracking(s, uuid)))
    throw new Rejection(TRACKING_DENIED_MESSAGE);
  const state = openState(s);
  if (unique.length > MAX_REFRESH_AIRCRAFT)
    throw new Rejection(REFRESH_LIMIT_MESSAGE);
  return unique.map((aircraftUuid) => {
    const cached = cachedLookup(state, aircraftUuid, now);
    if (cached) return { aircraftUuid, outcome: "cached", ...cached };
    try {
      const position = lookUpPosition(s, state, aircraftUuid, now);
      return { aircraftUuid, outcome: "looked-up", position };
    } catch (error) {
      if (!(error instanceof Rejection)) throw error;
      return { aircraftUuid, outcome: "refused", message: error.message };
    }
  });
}

// Every aircraft with a program the user may read, at its last position
// found; never charged.
function fleet(s: Snapshot): FleetPosition[] {
  const state = demoTrackingState(s);
  if (!isOn(state)) return [];
  const names = new Map((s.programs ?? []).map((p) => [p.uuid, p.name]));
  return s.aircraft
    .filter((a) => names.has(a.programUuid ?? ""))
    .filter((a) => fleetAircraftVisible(s, a))
    .map((a) => ({
      registration: a.registration,
      model: a.model,
      program: names.get(a.programUuid ?? "") ?? "",
      position: fleetReport(
        state.lookups.find((l) => l.aircraftUuid === a.uuid)?.position,
      ),
    }))
    .sort(compareFleetPositions);
}

function cachedLookup(
  state: TrackingDemoState,
  aircraftUuid: string,
  now: number,
): { position: TrackingPosition | null } | null {
  const last = state.lookups.find((l) => l.aircraftUuid === aircraftUuid);
  if (!last || !lookupFresh(last.checkedAt, now)) return null;
  return { position: last.position ?? null };
}

function lookUpPosition(
  s: Snapshot,
  state: TrackingDemoState,
  aircraftUuid: string,
  now: number,
): TrackingPosition {
  charge(state, "position", now);
  const position = samplePosition(s, aircraftUuid, state.settings, now);
  state.lookups = [
    ...state.lookups.filter((l) => l.aircraftUuid !== aircraftUuid),
    { aircraftUuid, checkedAt: now, position },
  ];
  return position;
}

function route(s: Snapshot, flightUuid: string, now: number): FlightTrack {
  const flight = trackableFlight(s, flightUuid);
  const state = openState(s);
  const stored = latestTrack(state, flightUuid);
  if (stored && !notFoundRetryable(stored, flight, now)) return stored;
  const offer = routeOffer(flight, now);
  if (offer !== "eligible") throw new Rejection(routeRefusal(offer));
  if (!providerServes(state.settings.provider, "flights"))
    throw new Rejection(ROUTES_NOT_SERVED_MESSAGE);
  charge(state, "flights", now);
  const legs = matchLegs(flight, sampleFlights(flight));
  legs.forEach(() => charge(state, "track", now));
  const track: FlightTrack = {
    flightUuid,
    aircraftUuid: flight.aircraftUuid,
    provider: state.settings.provider,
    fetchedAt: now,
    found: legs.length > 0,
    legs: legs.map((leg) => ({ ...leg, points: samplePoints(leg) })),
  };
  state.tracks = [...state.tracks, track];
  return track;
}

// A flight outside the active program reads as missing, as on the server.
function trackableFlight(s: Snapshot, flightUuid: string): Flight {
  const flight = s.flights.find((f) => f.uuid === flightUuid);
  const program = activeProgram(s);
  const inProgram = s.aircraft.some(
    (a) => a.uuid === flight?.aircraftUuid && a.programUuid === program,
  );
  if (!flight || !inProgram) throw new Rejection(FLIGHT_NOT_FOUND);
  if (!canSeeTracking(s, flight.aircraftUuid))
    throw new Rejection(TRACKING_DENIED_MESSAGE);
  return flight;
}

// The snapshot's own state, to change in place; refuses while it is off.
function openState(s: Snapshot): TrackingDemoState {
  const state = demoTrackingState(s);
  s.trackingDemo = state;
  if (!isOn(state)) throw new Rejection(TRACKING_OFF_MESSAGE);
  return state;
}

function isOn(state: TrackingDemoState): boolean {
  return state.settings.enabled && state.keys.includes(state.settings.provider);
}

function charge(state: TrackingDemoState, call: TrackingCall, now: number) {
  const { settings } = state;
  const month = trackingMonth(now);
  const { amount, usd } = callCharge(settings, call);
  if (!budgetAllows(settings, monthSpend(state, month).usd, usd))
    throw new Rejection(budgetUsedUpMessage(month));
  const row = findUsage(state, month);
  state.usage = [
    ...state.usage.filter((u) => u !== row),
    {
      month,
      provider: settings.provider,
      spent: (row?.spent ?? 0) + amount,
      spentUsd: (row?.spentUsd ?? 0) + usd,
    },
  ];
}

// Every provider's spend in the month, as the server's cap counts it.
function monthSpend(state: TrackingDemoState, month: string): MonthSpend {
  const spend: MonthSpend = { usd: 0, units: {} };
  for (const u of state.usage.filter((row) => row.month === month)) {
    spend.usd += u.spentUsd;
    spend.units[u.provider] = u.spent;
  }
  return spend;
}

function findUsage(state: TrackingDemoState, month: string) {
  return state.usage.find(
    (u) => u.month === month && u.provider === state.settings.provider,
  );
}

function latestTrack(
  state: TrackingDemoState,
  flightUuid: string,
): FlightTrack | null {
  const tracks = state.tracks.filter((t) => t.flightUuid === flightUuid);
  return tracks.at(-1) ?? null;
}

function demoStatus(state: TrackingDemoState, now: number): TrackingStatus {
  const { settings } = state;
  const month = trackingMonth(now);
  return {
    enabled: settings.enabled,
    provider: settings.provider,
    configured: state.keys.includes(settings.provider),
    monthlyBudget: settings.monthlyBudget,
    spent: fromMillionths(findUsage(state, month)?.spent ?? 0),
    spentUsd: fromMillionths(monthSpend(state, month).usd),
    nearCap: budgetNearCap(settings, monthSpend(state, month).usd),
    month,
    unit: settings.prices[settings.provider].unit,
    version: settings.version,
    prices: settings.prices,
  };
}

// Records which provider has a key; the key itself is checked and dropped.
function saveKey(
  s: Snapshot,
  input: Parameters<TrackingCalls["updateTrackingKey"]>[0],
) {
  assertAdministrator(s);
  trackingKeySchema.parse(input.key);
  const state = demoTrackingState(s);
  assertVersion(state.settings, input.version);
  const version = input.version + 1;
  s.trackingDemo = {
    ...state,
    settings: { ...state.settings, version },
    keys: [...state.keys.filter((k) => k !== input.provider), input.provider],
  };
  logChange(s, "tracking.key.updated", TRACKING_KEY_ENTITY, {
    after: { provider: input.provider, version },
  });
}

function saveSettings(s: Snapshot, input: TrackingSettings) {
  assertAdministrator(s);
  const settings = trackingSettingsSchema.parse(input);
  assertBudgetWithinCeiling(settings);
  const state = demoTrackingState(s);
  assertVersion(state.settings, settings.version);
  const { units } = monthSpend(state, trackingMonth(Date.now()));
  assertUnitUnchanged(state.settings, settings, units);
  const next = { ...settings, version: settings.version + 1 };
  s.trackingDemo = { ...state, settings: next };
  logChange(s, "tracking.settings.updated", TRACKING_SETTINGS_ENTITY, {
    before: settingsChange(state.settings, next),
    after: settingsChange(next, state.settings),
  });
}

function assertAdministrator(s: Snapshot) {
  if (!s.user.active || !s.user.isAdmin) throw new Rejection(ADMIN_REQUIRED);
}

function assertVersion(settings: TrackingSettings, version: number) {
  if (settings.version !== version) throw new Rejection(STALE_RECORD_MESSAGE);
}

// Deployment-wide rows name no program, as the server's do.
function logChange(
  s: Snapshot,
  action: string,
  entityUuid: string,
  values: { before?: unknown; after: unknown },
) {
  const entry: AuditEntry = {
    uuid: crypto.randomUUID(),
    actorId: s.user.id,
    at: Date.now(),
    action,
    entityUuid,
    before:
      values.before === undefined ? undefined : JSON.stringify(values.before),
    after: JSON.stringify(values.after),
  };
  s.audit.unshift(entry);
}

function samplePosition(
  s: Snapshot,
  aircraftUuid: string,
  settings: TrackingSettings,
  now: number,
): TrackingPosition {
  const index = Math.max(
    0,
    s.aircraft.findIndex((a) => a.uuid === aircraftUuid),
  );
  return {
    aircraftUuid,
    latitude: HOSPITAL.latitude + index * POSITION_SPACING_DEG,
    longitude: HOSPITAL.longitude,
    altitudeFt: CRUISE_FT,
    groundSpeedKt: CRUISE_KT,
    headingDeg: HEADING_DEG,
    reportedAt: new Date(now - MINUTE_MS).toISOString(),
    provider: settings.provider,
    fetchedAt: now,
  };
}

// Out to the hospital and back, starting just after the logged start.
function sampleFlights(flight: Flight): ProviderFlight[] {
  const start = Date.parse(flight.startTime);
  const out = start + TAKEOFF_DELAY_MINUTES * MINUTE_MS;
  const back = out + (LEG_MINUTES + TURNAROUND_MINUTES) * MINUTE_MS;
  const leg = (id: number, departs: number, from: string, to: string) => ({
    providerFlightId: `demo-${flight.uuid}-${id}`,
    departedAt: new Date(departs).toISOString(),
    arrivedAt: new Date(departs + LEG_MINUTES * MINUTE_MS).toISOString(),
    from,
    to,
  });
  return [
    leg(1, out, flight.origin || BASE.code, HOSPITAL.code),
    leg(2, back, HOSPITAL.code, flight.destination || BASE.code),
  ];
}

// A straight line between the leg's airports, climbing to cruise and back.
function samplePoints(leg: ProviderFlight): TrackPoint[] {
  const [from, to] =
    leg.from === HOSPITAL.code ? [HOSPITAL, BASE] : [BASE, HOSPITAL];
  const departs = Date.parse(leg.departedAt ?? "");
  const last = POINTS_PER_LEG - 1;
  return Array.from({ length: POINTS_PER_LEG }, (_, i) => ({
    latitude: from.latitude + ((to.latitude - from.latitude) * i) / last,
    longitude: from.longitude + ((to.longitude - from.longitude) * i) / last,
    altitudeFt: Math.round(CRUISE_FT * Math.sin((Math.PI * i) / last)),
    at: new Date(departs + (LEG_MINUTES * MINUTE_MS * i) / last).toISOString(),
  }));
}
