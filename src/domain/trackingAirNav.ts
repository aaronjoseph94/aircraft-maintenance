/**
 * Responsibility: The AirNav Radar (RadarBox) tracking adapter: its
 *   requests, how its answers read, its prices and its refusals.
 * Layer: Domain. Pure functions; the HTTP call is convex/trackingFetch.ts.
 * Dependencies: zod, ./trackingAdapter, ./trackingTypes.
 *
 * Source: the On-Demand API 2.3.9. Its documentation,
 * https://www.radarbox.com/api/documentation (now airnavradar.com), refused
 * automated reading behind a Cloudflare challenge on 30 Nov 2026, so its
 * shapes come from the client generated from that spec,
 * https://pypi.org/project/radarbox/ (1.0.0), and a key-less call that
 * showed the refusal body. Each "Unverified" note says what that left open.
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
  parseUtc,
  registrationSchema,
  requireParam,
  requireRegistration,
  requireTime,
  utcSeconds,
  validItems,
  type TrackingAdapter,
  type TrackingParams,
} from "./trackingAdapter";
import type { ProviderFlight, TrackingCall } from "./trackingTypes";

const AIRNAV_API = "https://api.radarbox.com/v2";

// AirNav lists flights without an id, so the adapter makes one from the
// registration and takeoff time and finds the flight again by searching
// departures this long either side. Unverified: which departure time
// departureFromDate filters on; the margin covers gate-out to takeoff.
const AIRNAV_TRACK_MARGIN_MS = 15 * 60_000;
const AIRNAV_ID_SEPARATOR = "@";

const airNavOutcome = z.object({ success: z.boolean() });

// Unverified: AirNav's units. The spec gives none; altitude is read as feet
// and groundSpeed as knots, as ADS-B reports them. `updated` is read as the
// report time, the spec naming no other time for the live position.
const airNavReport = z
  .object({
    latitude,
    longitude,
    altitude: optionalNumber,
    groundSpeed: optionalGroundSpeed,
    heading: optionalHeading,
    updated: isoTime,
  })
  .transform((f) => ({
    latitude: f.latitude,
    longitude: f.longitude,
    altitudeFt: boundedAltitude(f.altitude),
    groundSpeedKt: f.groundSpeed ?? undefined,
    headingDeg: f.heading ?? undefined,
    reportedAt: f.updated,
  }));

const airNavPoint = z
  .object({ latitude, longitude, altitude: optionalNumber, timestamp: isoTime })
  .transform((p) => ({
    latitude: p.latitude,
    longitude: p.longitude,
    altitudeFt: boundedAltitude(p.altitude),
    at: p.timestamp,
  }));

const airNavFlightFields = z.object({
  aircraftRegistration: registrationSchema,
  actualTakeoff: optionalTime,
  actualDeparture: optionalTime,
  actualLanding: optionalTime,
  actualArrival: optionalTime,
  depAirportIcao: optionalCode,
  depAirportIata: optionalCode,
  arrAirportIcao: optionalCode,
  arrAirportIata: optionalCode,
});

const airNavFlight = airNavFlightFields
  .refine((f) => (f.actualTakeoff ?? f.actualDeparture) != null)
  .transform(readAirNavFlight);

/**
 * AirNav Radar: POST `/flights/live` and `/flights/search`, the key as a
 * Bearer token. Flights that have not taken off are left out of a flights
 * answer: their id is made from the takeoff time. It answered a key-less
 * call with HTTP 200 and `success: false` (unverified: that spent credits
 * are refused the same way), so that answer is a refusal.
 */
export const AIRNAV_ADAPTER: TrackingAdapter = {
  name: "AirNav Radar",
  calls: new Set(["position", "flights", "track"]),
  registrationsPerCall: 1,
  // AirNav's price list was not readable on 30 Nov 2026: one credit a call
  // at $0.012 a credit are placeholders to confirm when a plan is chosen.
  prices: {
    unit: "credits",
    position: 1,
    flights: 1,
    track: 1,
    usdPerCredit: 0.012,
  },
  unbilled: new Set(["HTTP 401", "HTTP 403", "HTTP 429"]),
  request: (call, params, key) => ({
    url:
      AIRNAV_API + (call === "position" ? "/flights/live" : "/flights/search"),
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(airNavQuery(call, params)),
  }),
  positions: (json) => validItems(listAt(json, "flights"), airNavReport),
  flights: (json) => validItems(listAt(json, "flights"), airNavFlight),
  // The path of the first flight found.
  track: (json) => {
    const [flight] = listAt(json, "flights");
    return validItems(listAt(flight, "positions"), airNavPoint);
  },
  refused: (json) => {
    const outcome = airNavOutcome.safeParse(json);
    return outcome.success && !outcome.data.success;
  },
};

function readAirNavFlight(
  f: z.infer<typeof airNavFlightFields>,
): ProviderFlight {
  const departedAt = f.actualTakeoff ?? f.actualDeparture ?? undefined;
  return {
    providerFlightId:
      f.aircraftRegistration.toUpperCase() + AIRNAV_ID_SEPARATOR + departedAt,
    departedAt,
    arrivedAt: f.actualLanding ?? f.actualArrival ?? undefined,
    from: f.depAirportIcao ?? f.depAirportIata ?? undefined,
    to: f.arrAirportIcao ?? f.arrAirportIata ?? undefined,
  };
}

// Unverified: incLastKnownPos has no description in the spec; by its name it
// returns a grounded aircraft's last position, which "Where is it now?" wants.
// A search page holds 10 flights by default, ample for one aircraft's window.
function airNavQuery(call: TrackingCall, params: TrackingParams): object {
  if (call === "track") return airNavTrackQuery(params);
  const registrations = [requireRegistration(call, params)];
  if (call === "position") return { registrations, incLastKnownPos: true };
  return {
    registrations,
    departureFromDate: requireTime(call, params, "from"),
    departureToDate: requireTime(call, params, "to"),
  };
}

function airNavTrackQuery(params: TrackingParams): object {
  const id = requireParam("track", params, "providerFlightId");
  const at = id.lastIndexOf(AIRNAV_ID_SEPARATOR);
  const registration = id.slice(0, at);
  const departedMs = parseUtc(id.slice(at + 1));
  if (at < 1 || !isRegistration(registration) || Number.isNaN(departedMs))
    throw Error("Unreadable AirNav flight id.");
  return {
    registrations: [registration],
    departureFromDate: utcSeconds(departedMs - AIRNAV_TRACK_MARGIN_MS),
    departureToDate: utcSeconds(departedMs + AIRNAV_TRACK_MARGIN_MS),
    includeFlightPaths: true,
  };
}

function isRegistration(value: string): boolean {
  return registrationSchema.safeParse(value).success;
}
