/**
 * Responsibility: The FlightAware AeroAPI v4 tracking adapter: its requests,
 *   how its answers read, its list prices and the failures it never bills.
 * Layer: Domain. Pure functions; the HTTP call is convex/trackingFetch.ts.
 * Dependencies: zod, ./trackingAdapter, ./trackingTypes.
 *
 * Source, read 30 Nov 2026: AeroAPI v4 (OpenAPI 4.17.1),
 * https://www.flightaware.com/aeroapi/portal/documentation and
 * https://flightaware.com/commercial/aeroapi/resources/aeroapi-openapi.yml
 */
import { z } from "zod";
import {
  boundedAltitude,
  isoTime,
  latitude,
  listAt,
  longitude,
  optionalCode,
  optionalGroundSpeed,
  optionalHeading,
  optionalNumber,
  optionalTime,
  pathFlightId,
  requirePathFlightId,
  requireRegistration,
  requireTime,
  validItems,
  type TrackingAdapter,
  type TrackingParams,
} from "./trackingAdapter";
import type { TrackingCall } from "./trackingTypes";

const FLIGHTAWARE_API = "https://aeroapi.flightaware.com/aeroapi";

// AeroAPI FlightPosition.altitude is "in hundreds of feet".
const FEET_PER_ALTITUDE_UNIT = 100;

const flightAwarePosition = z.object({
  latitude,
  longitude,
  altitude: optionalNumber,
  groundspeed: optionalGroundSpeed,
  heading: optionalHeading,
  timestamp: isoTime,
});

const flightAwareReport = z
  .object({ last_position: flightAwarePosition })
  .transform(({ last_position: p }) => ({
    latitude: p.latitude,
    longitude: p.longitude,
    altitudeFt: feetFromAltitudeUnits(p.altitude),
    groundSpeedKt: p.groundspeed ?? undefined,
    headingDeg: p.heading ?? undefined,
    reportedAt: p.timestamp,
  }));

const flightAwarePoint = flightAwarePosition.transform((p) => ({
  latitude: p.latitude,
  longitude: p.longitude,
  altitudeFt: feetFromAltitudeUnits(p.altitude),
  at: p.timestamp,
}));

// `code` alone can be a location such as "L 39.57 -104.85" on position-only
// flights (AeroAPI FlightAirportRef), so only the typed codes are read.
const flightAwareAirport = z
  .object({
    code_icao: optionalCode,
    code_iata: optionalCode,
    code_lid: optionalCode,
  })
  .nullish()
  .transform((a) => a?.code_icao ?? a?.code_iata ?? a?.code_lid ?? undefined);

const flightAwareFlight = z
  .object({
    fa_flight_id: pathFlightId,
    actual_off: optionalTime,
    actual_out: optionalTime,
    actual_on: optionalTime,
    actual_in: optionalTime,
    origin: flightAwareAirport,
    destination: flightAwareAirport,
  })
  .transform((f) => ({
    providerFlightId: f.fa_flight_id,
    departedAt: f.actual_off ?? f.actual_out ?? undefined,
    arrivedAt: f.actual_on ?? f.actual_in ?? undefined,
    from: f.origin,
    to: f.destination,
  }));

/**
 * FlightAware AeroAPI: GET `/flights/search` (airborne flights only),
 * `/flights/{registration}` with start and end, and
 * `/flights/{fa_flight_id}/track`, the key in `x-apikey`. It refuses with
 * an HTTP error status, never inside a success.
 */
export const FLIGHTAWARE_ADAPTER: TrackingAdapter = {
  name: "FlightAware AeroAPI",
  calls: new Set(["position", "flights", "track"]),
  registrationsPerCall: 1,
  // List prices per result set, from flightaware.com/commercial/aeroapi on
  // 30 Nov 2026. A position is read through GET /flights/search, listed at
  // $0.050 per result set (read 1 Dec 2026); counting it lower would let
  // real spend pass the cap.
  prices: { unit: "usd", position: 0.05, flights: 0.005, track: 0.012 },
  unbilled: new Set(["HTTP 401", "HTTP 403", "HTTP 429"]),
  request: (call, params, key) => ({
    url: FLIGHTAWARE_API + flightAwarePath(call, params),
    method: "GET",
    headers: { "x-apikey": key, Accept: "application/json" },
  }),
  positions: (json) => validItems(listAt(json, "flights"), flightAwareReport),
  flights: (json) => validItems(listAt(json, "flights"), flightAwareFlight),
  track: (json) => validItems(listAt(json, "positions"), flightAwarePoint),
  refused: () => false,
};

// AeroAPI compares start and end with scheduled_out (else scheduled_off).
// Unverified: that a GA flight without a filed plan carries either; and that
// one page (max_pages defaults to 1) holds every leg of a day's window.
function flightAwarePath(call: TrackingCall, params: TrackingParams): string {
  if (call === "track") {
    const id = requirePathFlightId(call, params);
    return `/flights/${id}/track`;
  }
  const registration = requireRegistration(call, params);
  if (call === "position") {
    const query = encodeURIComponent(`-identOrReg ${registration}`);
    return `/flights/search?query=${query}`;
  }
  const window = new URLSearchParams({
    ident_type: "registration",
    start: requireTime(call, params, "from"),
    end: requireTime(call, params, "to"),
  });
  return `/flights/${registration}?${window}`;
}

function feetFromAltitudeUnits(altitude: number | null | undefined) {
  return boundedAltitude(
    altitude == null ? undefined : altitude * FEET_PER_ALTITUDE_UNIT,
  );
}
