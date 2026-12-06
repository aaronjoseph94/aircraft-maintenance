/**
 * Responsibility: The Flightradar24 API tracking adapter: its live-position
 *   request for up to 15 registrations, how its answer reads, its credit
 *   prices, and what its terms ask (credit, 30-day storage).
 * Layer: Domain. Pure functions; the HTTP call is convex/trackingFetch.ts.
 * Dependencies: zod, ./trackingAdapter.
 *
 * Source: the API's OpenAPI description, read 4 Dec 2026,
 * https://fr24api.flightradar24.com/documentation/Flightradar24-API.yaml
 * (GET /api/live/flight-positions/full, its fields and its 400, 401 and 402
 * answers; 429 for the rate limit). Plans, credit costs and the storage
 * rules (https://fr24api.flightradar24.com/docs/storage-rules) render by
 * script; their figures are as the maintainer read them on 4 Dec 2026.
 * Positions only: its routes would be stored for good in flightTracks,
 * which its 30-day rule forbids (ADR-0021).
 */
import { z } from "zod";
import {
  boundedAltitude,
  checkedRegistration,
  isoTime,
  latitude,
  listAt,
  longitude,
  optionalGroundSpeed,
  optionalHeading,
  optionalNumber,
  registrationSchema,
  requireRegistration,
  validItems,
  type PositionReport,
  type TrackingAdapter,
  type TrackingParams,
} from "./trackingAdapter";

const FLIGHTRADAR24_API = "https://fr24api.flightradar24.com/api";
/** The API version its `Accept-Version` header must name. */
const API_VERSION = "v1";
/** The spec's limit on comma-separated registrations in one call. */
export const FLIGHTRADAR24_MAX_REGISTRATIONS = 15;
// Its storage rules: data may be kept at most 30 days from first receipt.
const STORAGE_LIMIT_DAYS = 30;
const DAY_MS = 86_400_000;
// Full live positions cost 8 credits per flight returned and 1 for an empty
// answer; the app reserves 8 per aircraft asked, the most one can cost.
const CREDITS_PER_POSITION = 8;
// Explorer plan: $9 a month for 30,000 credits.
const USD_PER_CREDIT = 9 / 30_000;

// `track` is "0-360 … 0 can in some cases mean unknown" (spec), so 0 reads
// as no heading rather than due north.
const flightradar24Report = z
  .object({
    reg: registrationSchema.nullish(),
    lat: latitude,
    lon: longitude,
    track: optionalHeading,
    alt: optionalNumber,
    gspeed: optionalGroundSpeed,
    timestamp: isoTime,
  })
  .transform((f): PositionReport => ({
    ...(f.reg && { registration: f.reg }),
    latitude: f.lat,
    longitude: f.lon,
    altitudeFt: boundedAltitude(f.alt),
    groundSpeedKt: f.gspeed ?? undefined,
    headingDeg: f.track || undefined,
    reportedAt: f.timestamp,
  }));

/**
 * Flightradar24: GET `/live/flight-positions/full?registrations=…`, the key
 * as a Bearer token with `Accept-Version: v1`. It lists only aircraft that
 * are flying or transmitting, so a parked aircraft reads as not found. It
 * refuses with an HTTP status: 401 for a bad key, 402 once credits run out,
 * 429 past the plan's rate (Explorer: 10 requests a minute), none billed.
 */
export const FLIGHTRADAR24_ADAPTER: TrackingAdapter = {
  name: "Flightradar24",
  calls: new Set(["position"]),
  registrationsPerCall: FLIGHTRADAR24_MAX_REGISTRATIONS,
  // Flights and track are never called; their prices only fill the table.
  prices: {
    unit: "credits",
    position: CREDITS_PER_POSITION,
    flights: CREDITS_PER_POSITION,
    track: CREDITS_PER_POSITION,
    usdPerCredit: USD_PER_CREDIT,
  },
  unbilled: new Set(["HTTP 401", "HTTP 402", "HTTP 403", "HTTP 429"]),
  attribution: "Flightradar24",
  storageLimitMs: STORAGE_LIMIT_DAYS * DAY_MS,
  request: (call, params, key) => {
    if (call !== "position")
      throw Error(`Flightradar24 serves positions only, not ${call}.`);
    const query = new URLSearchParams({
      registrations: positionRegistrations(params).join(","),
    });
    return {
      url: `${FLIGHTRADAR24_API}/live/flight-positions/full?${query}`,
      method: "GET",
      headers: {
        Authorization: `Bearer ${key}`,
        "Accept-Version": API_VERSION,
        Accept: "application/json",
      },
    };
  },
  positions: (json) => validItems(listAt(json, "data"), flightradar24Report),
  flights: () => [],
  track: () => [],
  refused: () => false,
};

function positionRegistrations(params: TrackingParams): string[] {
  const asked = params.registrations?.map((r) => r.trim().toUpperCase()) ?? [
    requireRegistration("position", params),
  ];
  if (asked.length === 0 || asked.length > FLIGHTRADAR24_MAX_REGISTRATIONS)
    throw Error(
      `A Flightradar24 position request asks about 1 to ${FLIGHTRADAR24_MAX_REGISTRATIONS} registrations.`,
    );
  return asked.map(checkedRegistration);
}
