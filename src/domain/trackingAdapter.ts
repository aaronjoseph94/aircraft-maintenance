/**
 * Responsibility: The contract every flight-tracking provider adapter meets,
 *   and the request checks and answer readers the adapters share.
 * Layer: Domain. Types and pure functions; no I/O, no React.
 * Dependencies: zod, ./trackingTypes.
 */
import { z } from "zod";
import type {
  ProviderFlight,
  TrackPoint,
  TrackingCall,
  TrackingPosition,
  TrackingPrices,
} from "./trackingTypes";

// Registrations reach FlightAware's query language and every provider's URL;
// letters, digits and dashes cover civil marks (N206MA, C-GABC) and nothing
// else.
const REGISTRATION = /^[A-Z0-9-]+$/i;

/** What a tracking call needs; which fields depends on the call. */
export interface TrackingParams {
  /** For "position" and "flights": the aircraft's registration. */
  registration?: string;
  /** For "position", in place of `registration`: several aircraft in one
   * call, at most the adapter's `registrationsPerCall`. */
  registrations?: string[];
  /** For "track": from a flight that `parseProviderFlights` returned. */
  providerFlightId?: string;
  /** For "flights": departures from this time (ISO 8601), inclusive. */
  from?: string;
  /** For "flights": departures before this time (ISO 8601). */
  to?: string;
}

/** One HTTP request to a provider; only a header carries the key. */
export interface TrackingRequest {
  url: string;
  method: "GET" | "POST";
  headers: Record<string, string>;
  /** JSON, for AirNav's POST searches. */
  body?: string;
}

/** Why a provider call failed, for diagnosis; never shown to users. */
export type TrackingFailure =
  `HTTP ${number}` | "timeout" | "network" | "refused" | "unreadable";

/** One position report as a provider gives it, before it is tied to an
 * aircraft and a fetch. */
export type PositionReport = Omit<
  TrackingPosition,
  "aircraftUuid" | "provider" | "fetchedAt"
> & {
  /** The aircraft's registration, when the answer names it; a report
   * without one answers a call about a single aircraft. */
  registration?: string;
};

/**
 * One provider's side of tracking: how to ask it, how to read its answers,
 * what it bills, and what its terms ask of the app. Readers take unvalidated
 * JSON and drop what they cannot read, so a malformed answer reads as an
 * empty one.
 */
export interface TrackingAdapter {
  /** The provider's name as Settings shows it. */
  name: string;
  /** The calls it serves; a route needs "flights" and "track". */
  calls: ReadonlySet<TrackingCall>;
  /** The most registrations one "position" call may ask about. */
  registrationsPerCall: number;
  /** Its list prices: the price table a new deployment starts with. */
  prices: TrackingPrices;
  /** Failures it answers before any billable work, so they are refunded. */
  unbilled: ReadonlySet<TrackingFailure>;
  /** The credit its terms ask for wherever its positions show. */
  attribution?: string;
  /** How long its terms let the app keep its data after receipt (ms);
   * absent when they set no limit. */
  storageLimitMs?: number;
  /**
   * @throws {Error} A caller fault (a missing or malformed input), before
   *   any request.
   */
  request(
    call: TrackingCall,
    params: TrackingParams,
    key: string,
  ): TrackingRequest;
  /** Reports in a "position" answer, in the provider's order. Each names
   * its registration when the call may ask about several aircraft. */
  positions(json: unknown): PositionReport[];
  /** Flights in a "flights" answer, in the provider's order. */
  flights(json: unknown): ProviderFlight[];
  /** Points in a "track" answer, in the provider's order. */
  track(json: unknown): TrackPoint[];
  /** Whether a success-status answer is in fact a refusal. */
  refused(json: unknown): boolean;
}

/** A date-time as ISO 8601 UTC; a value without a zone is read as UTC. */
export const isoTime = z.string().transform((value, ctx) => {
  const ms = parseUtc(value);
  if (Number.isNaN(ms)) {
    ctx.addIssue({ code: "custom", message: "Not a date-time." });
    return z.NEVER;
  }
  return new Date(ms).toISOString();
});
/** An optional date-time; an unreadable one reads as absent. */
export const optionalTime = isoTime.nullish().catch(undefined);
/** An optional number; null reads as absent. */
export const optionalNumber = z.number().nullish();
/** An optional airport code; an empty one reads as invalid. */
export const optionalCode = z.string().min(1).nullish();
/** A latitude in degrees. */
export const latitude = z.number().min(-90).max(90);
/** A longitude in degrees. */
export const longitude = z.number().min(-180).max(180);
/** A registration of letters, digits and dashes. */
export const registrationSchema = z.string().regex(REGISTRATION);

/**
 * A request input that must be present.
 *
 * @returns The value, trimmed.
 * @throws {Error} "A tracking <call> request needs <name>."
 */
export function requireParam(
  call: TrackingCall,
  params: TrackingParams,
  name: Exclude<keyof TrackingParams, "registrations">,
): string {
  const value = params[name]?.trim();
  if (!value) throw Error(`A tracking ${call} request needs ${name}.`);
  return value;
}

/**
 * The registration a request is for, upper-cased. Unverified: how each
 * provider writes a non-US mark (C-GABC or CGABC); it is sent as recorded.
 *
 * @throws {Error} As {@link requireParam}, or "Tracking needs a registration
 *   of letters, digits and dashes."
 */
export function requireRegistration(
  call: TrackingCall,
  params: TrackingParams,
): string {
  const registration = requireParam(call, params, "registration").toUpperCase();
  return checkedRegistration(registration);
}

/**
 * A registration checked for the characters a request may carry.
 *
 * @returns The registration as given.
 * @throws {Error} "Tracking needs a registration of letters, digits and
 *   dashes."
 */
export function checkedRegistration(registration: string): string {
  if (!REGISTRATION.test(registration))
    throw Error("Tracking needs a registration of letters, digits and dashes.");
  return registration;
}

/**
 * A window bound of a "flights" request, in whole UTC seconds.
 *
 * @throws {Error} As {@link requireParam}, or "A tracking <call> request
 *   needs <name> as an ISO 8601 time."
 */
export function requireTime(
  call: TrackingCall,
  params: TrackingParams,
  name: "from" | "to",
): string {
  const ms = parseUtc(requireParam(call, params, name));
  if (Number.isNaN(ms))
    throw Error(
      `A tracking ${call} request needs ${name} as an ISO 8601 time.`,
    );
  return utcSeconds(ms);
}

/**
 * A provider's time as epoch ms. A time without a zone is read as UTC, not
 * as the server's own zone, which Date.parse would use.
 *
 * @returns NaN for a value that is not a date-time.
 */
export function parseUtc(value: string): number {
  const zoned = /(Z|[+-]\d{2}:?\d{2})$/i.test(value) || !value.includes("T");
  return Date.parse(zoned ? value : `${value}Z`);
}

/** An epoch-ms time as ISO 8601 UTC without milliseconds. */
export function utcSeconds(ms: number): string {
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
}

/**
 * The list a provider answer holds under `key`.
 *
 * @returns The items, unvalidated; empty when the answer has no such list.
 */
export function listAt(
  json: unknown,
  key: "flights" | "positions" | "data",
): unknown[] {
  const list = z.object({ [key]: z.array(z.unknown()) }).safeParse(json);
  return list.success ? list.data[key] : [];
}

/**
 * The items that match a schema, as it reads them.
 *
 * @returns The readable items in order; the rest are left out.
 */
export function validItems<T>(items: unknown[], schema: z.ZodType<T>): T[] {
  return items.flatMap((item) => {
    const parsed = schema.safeParse(item);
    return parsed.success ? [parsed.data] : [];
  });
}
