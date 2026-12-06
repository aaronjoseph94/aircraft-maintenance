/**
 * Responsibility: The shapes flight tracking passes between the domain, the
 *   provider adapters, the server and the screens.
 * Layer: Domain. Types only; no I/O, no React.
 * Dependencies: none.
 *
 * Tracking data cross-checks the flight log; it never changes a logged
 * flight (docs/flight-tracking.md).
 */

/** The flight-tracking services the app can call, one active at a time. */
export type TrackingProvider = "flightaware" | "airnav" | "flightradar24";

/** The provider calls the app makes, each priced separately. */
export type TrackingCall = "position" | "flights" | "track";

/** An aircraft's last reported position, as the provider gave it. */
export interface TrackingPosition {
  aircraftUuid: string;
  latitude: number;
  longitude: number;
  altitudeFt?: number;
  groundSpeedKt?: number;
  headingDeg?: number;
  /** When the aircraft reported it (ISO 8601). */
  reportedAt: string;
  provider: TrackingProvider;
  /** When the app fetched it (epoch ms); drives the shared cache. */
  fetchedAt: number;
}

/**
 * Where an aircraft was last seen, as the whole-app fleet map shows it to
 * anyone signed in: the position without its fetch time. The provider stays
 * so the screen can credit it where its terms ask (ADR-0021).
 */
export type FleetReport = Pick<
  TrackingPosition,
  | "latitude"
  | "longitude"
  | "altitudeFt"
  | "groundSpeedKt"
  | "headingDeg"
  | "reportedAt"
  | "provider"
>;

/**
 * One aircraft of any Flight Program on the fleet map (ADR-0021): only what
 * the map needs, and no id.
 */
export interface FleetPosition {
  registration: string;
  model: string;
  /** Its Flight Program's name. */
  program: string;
  /** Its last stored position; null before a lookup found one. */
  position: FleetReport | null;
}

/**
 * What one Refresh positions did for one aircraft: the shared copy at no
 * cost ("cached"), a paid call's answer ("looked-up"), or why neither.
 * A null position means the provider had none (a parked aircraft).
 */
export type RefreshResult =
  | {
      aircraftUuid: string;
      outcome: "cached" | "looked-up";
      position: TrackingPosition | null;
    }
  | { aircraftUuid: string; outcome: "refused"; message: string };

/** One point of a flown track. */
export interface TrackPoint {
  latitude: number;
  longitude: number;
  altitudeFt?: number;
  /** ISO 8601. */
  at: string;
}

/** One flight as a provider lists it, before its track is fetched. */
export interface ProviderFlight {
  providerFlightId: string;
  departedAt?: string;
  arrivedAt?: string;
  /** Departure airport code, as the provider gives it. */
  from?: string;
  /** Arrival airport code, as the provider gives it. */
  to?: string;
}

/** One provider flight matched to a logged flight, with its track. */
export interface TrackedLeg extends ProviderFlight {
  points: TrackPoint[];
}

/**
 * The tracking stored for one logged flight: fetched once, then kept. A
 * logged flight can cover several provider flights (legs).
 */
export interface FlightTrack {
  flightUuid: string;
  aircraftUuid: string;
  provider: TrackingProvider;
  fetchedAt: number;
  /** False when the provider had no matching flight. */
  found: boolean;
  legs: TrackedLeg[];
}

/** What each call costs, in the provider's own billing unit. */
export interface TrackingPrices {
  unit: "usd" | "credits";
  position: number;
  flights: number;
  track: number;
  /** For credit plans: the dollars one credit costs. */
  usdPerCredit?: number;
}

/** The deployment's tracking settings; changed by a system administrator. */
export interface TrackingSettings {
  enabled: boolean;
  provider: TrackingProvider;
  /** The monthly allowance, in the active provider's unit. */
  monthlyBudget: number;
  /** The most the budget may be worth, in dollars. */
  monthlyCapUsd: number;
  prices: Record<TrackingProvider, TrackingPrices>;
  version: number;
}

/** What a system administrator sees about tracking; never the key. */
export interface TrackingStatus {
  enabled: boolean;
  provider: TrackingProvider;
  /** A key is saved for the active provider. */
  configured: boolean;
  monthlyBudget: number;
  /** The most the budget may be worth, in dollars
   * (TrackingSettings.monthlyCapUsd). */
  monthlyCapUsd: number;
  /** Spent this month with the active provider, in `unit`. */
  spent: number;
  /** Spent this month across every provider, in dollars: what the cap
   * counts. */
  spentUsd: number;
  /** `spentUsd` has reached 80% of the budget's dollars. */
  nearCap: boolean;
  /** The providers' UTC billing month, as YYYY-MM (`trackingMonth`). */
  month: string;
  unit: "usd" | "credits";
  /** The settings version a save must name (TrackingSettings.version). */
  version: number;
  /** The price table, for the settings form to send back. */
  prices: Record<TrackingProvider, TrackingPrices>;
}

/** What Show route needs of a logged flight to look its route up. */
export interface TrackableFlight {
  uuid: string;
  aircraftUuid: string;
  startTime: string;
  origin: string;
  destination: string;
}

/** The tracking part of a snapshot. */
export interface TrackingSnapshot {
  /** System administrators only. */
  status?: TrackingStatus;
  /** Cached positions of the aircraft the caller may track. */
  positions: TrackingPosition[];
}

/**
 * Demo mode only: what the fake provider keeps in the demo's full snapshot,
 * standing in for the server's tracking tables.
 */
export interface TrackingDemoState {
  settings: TrackingSettings;
  /** Providers with a (fake) key saved. */
  keys: TrackingProvider[];
  /** Spent per month and provider, in integer millionths of its unit and,
   * at each call's reserved price, of dollars. */
  usage: {
    month: string;
    provider: TrackingProvider;
    spent: number;
    spentUsd: number;
  }[];
  /** Each aircraft's last lookup, and the last position one found. */
  lookups: {
    aircraftUuid: string;
    checkedAt: number;
    position?: TrackingPosition;
  }[];
  /** Stored routes, oldest first; never edited. */
  tracks: FlightTrack[];
}
