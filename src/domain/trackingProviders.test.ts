/**
 * Responsibility: Pins how tracking asks each provider and reads its
 *   answers: fixed hosts, the key in one header only, registrations checked
 *   before any request, untrusted answers validated and out-of-range
 *   positions dropped, and positions matched to the aircraft asked about.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/domain/trackingProviders.ts.
 */
import { describe, expect, it } from "vitest";
import {
  parseProviderFlights,
  parseProviderPosition,
  parseProviderPositions,
  parseProviderTrack,
  positionBatches,
  positionCredits,
  providerRefused,
  providerServes,
  trackingRequest,
} from "./trackingProviders";

const KEY = "test-key-not-real-0000";
const FETCHED = Date.parse("2026-12-04T10:05:00Z");
const target = { aircraftUuid: "a1", registration: "N206DF" };

function flightAwareReport(fields: Record<string, unknown> = {}) {
  return {
    flights: [
      {
        registration: "N206DF",
        last_position: {
          latitude: 38.29,
          longitude: -104.5,
          altitude: 85,
          groundspeed: 142,
          heading: 174,
          timestamp: "2026-12-04T10:00:00Z",
          ...fields,
        },
      },
    ],
  };
}

describe("trackingRequest", () => {
  it("calls FlightAware's fixed host with the key in x-apikey only", () => {
    const request = trackingRequest(
      "flightaware",
      "position",
      { registration: "n206df" },
      KEY,
    );
    expect(request.url.startsWith("https://aeroapi.flightaware.com/")).toBe(
      true,
    );
    expect(request.url).not.toContain(KEY);
    expect(request.headers["x-apikey"]).toBe(KEY);
    expect(request.url).toContain("N206DF");
  });

  it("calls AirNav's fixed host with the key in a header, never the URL", () => {
    const request = trackingRequest(
      "airnav",
      "position",
      { registration: "N206DF" },
      KEY,
    );
    expect(request.url.startsWith("https://api.radarbox.com/")).toBe(true);
    expect(request.url).not.toContain(KEY);
    expect(request.body ?? "").not.toContain(KEY);
    expect(request.headers.Authorization).toBe(`Bearer ${KEY}`);
  });

  it("refuses a registration that could steer the request, before any call", () => {
    for (const registration of ["N1/../x", "N1?a=b", "N1 OR x", "x@evil"])
      expect(() =>
        trackingRequest("flightaware", "position", { registration }, KEY),
      ).toThrow("Tracking needs a registration of letters, digits and dashes.");
  });

  it("encodes a provider's flight id into the path", () => {
    const request = trackingRequest(
      "flightaware",
      "track",
      { providerFlightId: "a/../b?c" },
      KEY,
    );
    expect(request.url).toContain("a%2F..%2Fb%3Fc");
  });
});

describe("parseProviderPosition", () => {
  it("reads FlightAware's report in feet, tied to the aircraft and fetch", () => {
    expect(
      parseProviderPosition(
        "flightaware",
        flightAwareReport(),
        target,
        FETCHED,
      ),
    ).toEqual({
      aircraftUuid: "a1",
      latitude: 38.29,
      longitude: -104.5,
      altitudeFt: 8500,
      groundSpeedKt: 142,
      headingDeg: 174,
      reportedAt: "2026-12-04T10:00:00.000Z",
      provider: "flightaware",
      fetchedAt: FETCHED,
    });
  });

  it("drops a position out of range, of the wrong type or without a time", () => {
    for (const bad of [
      { latitude: 91 },
      { longitude: -181 },
      { latitude: "38.29" },
      { latitude: null },
      { timestamp: "yesterday" },
    ])
      expect(
        parseProviderPosition(
          "flightaware",
          flightAwareReport(bad),
          target,
          FETCHED,
        ),
      ).toBeNull();
  });

  it("reads malformed or hostile answers as no position", () => {
    for (const json of [
      null,
      "<html>",
      42,
      { flights: "x" },
      { flights: [{}] },
    ])
      expect(
        parseProviderPosition("flightaware", json, target, FETCHED),
      ).toBeNull();
  });

  it("counts a report naming no aircraft only when one aircraft was asked about", () => {
    const two = [target, { aircraftUuid: "a2", registration: "N208DF" }];
    expect(
      parseProviderPositions("flightaware", flightAwareReport(), two, FETCHED),
    ).toEqual([null, null]);
  });
});

describe("flights, tracks and refusals", () => {
  it("reads FlightAware flights by their typed airport codes", () => {
    const flights = parseProviderFlights("flightaware", {
      flights: [
        {
          fa_flight_id: "F1",
          actual_off: "2026-12-04T10:00:00Z",
          origin: { code: "L 39.57 -104.85", code_icao: "KAPA" },
          destination: null,
        },
        { fa_flight_id: "" },
      ],
    });
    expect(flights).toEqual([
      {
        providerFlightId: "F1",
        departedAt: "2026-12-04T10:00:00.000Z",
        arrivedAt: undefined,
        from: "KAPA",
        to: undefined,
      },
    ]);
  });

  it("leaves malformed track points out", () => {
    const points = parseProviderTrack("flightaware", {
      positions: [
        { latitude: 1, longitude: 2, timestamp: "2026-12-04T10:00:00Z" },
        { latitude: 100, longitude: 2, timestamp: "2026-12-04T10:00:00Z" },
      ],
    });
    expect(points).toHaveLength(1);
  });

  it("treats AirNav's success: false as a refusal, and FlightAware never", () => {
    expect(providerRefused("airnav", { success: false })).toBe(true);
    expect(providerRefused("airnav", { success: true })).toBe(false);
    expect(providerRefused("flightaware", { success: false })).toBe(false);
  });
});

describe("what each provider serves", () => {
  it("serves routes and positions with FlightAware and AirNav", () => {
    for (const provider of ["flightaware", "airnav"] as const) {
      expect(providerServes(provider, "position")).toBe(true);
      expect(providerServes(provider, "flights")).toBe(true);
    }
  });

  it("asks one registration per call of providers without batches", () => {
    expect(positionBatches("flightaware", [1, 2, 3])).toEqual([[1], [2], [3]]);
    expect(positionBatches("airnav", [])).toEqual([]);
  });

  it("asks for no credit where the provider's terms set none", () => {
    expect(positionCredits(["flightaware", "airnav", undefined])).toEqual([]);
  });
});
