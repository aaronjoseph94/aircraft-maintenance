/**
 * Responsibility: Pins how tracking asks each provider and reads its
 *   answers: fixed hosts, the key in one header only, registrations checked
 *   and flight ids checked before any request, untrusted answers validated,
 *   out-of-range values dropped, and positions matched to the aircraft
 *   asked about.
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

  it("refuses a flight id that could move the path, before any call", () => {
    for (const providerFlightId of [
      "..",
      ".",
      "a/../b?c",
      "a%2Fb",
      "a".repeat(65),
    ])
      expect(() =>
        trackingRequest("flightaware", "track", { providerFlightId }, KEY),
      ).toThrow("Unreadable provider flight id.");
    const request = trackingRequest(
      "flightaware",
      "track",
      { providerFlightId: "N206DF-1700000000-adhoc-0" },
      KEY,
    );
    expect(new URL(request.url).pathname).toBe(
      "/aeroapi/flights/N206DF-1700000000-adhoc-0/track",
    );
  });

  it("refuses a registration over 10 characters", () => {
    expect(() =>
      trackingRequest(
        "flightaware",
        "position",
        { registration: "N".repeat(11) },
        KEY,
      ),
    ).toThrow("Tracking needs a registration of letters, digits and dashes.");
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

describe("bounds on what a provider reports", () => {
  const read = (fields: Record<string, unknown>) =>
    parseProviderPosition(
      "flightaware",
      flightAwareReport(fields),
      target,
      FETCHED,
    );

  it("reads a heading, speed or altitude out of range as absent", () => {
    const fr24 = parseProviderPosition(
      "flightradar24",
      {
        data: [
          {
            reg: "N206DF",
            lat: 1,
            lon: 1,
            track: 9999,
            gspeed: -50,
            alt: 1e300,
            timestamp: "2026-12-04T10:00:00Z",
          },
        ],
      },
      target,
      FETCHED,
    );
    expect(fr24).toMatchObject({ latitude: 1, longitude: 1 });
    expect(fr24?.headingDeg).toBeUndefined();
    expect(fr24?.groundSpeedKt).toBeUndefined();
    expect(fr24?.altitudeFt).toBeUndefined();
    expect(read({ heading: 361, groundspeed: 1201, altitude: 661 })).toEqual(
      expect.objectContaining({
        headingDeg: undefined,
        groundSpeedKt: undefined,
        altitudeFt: undefined,
      }),
    );
    expect(read({ heading: 360, groundspeed: 1200, altitude: 660 })).toEqual(
      expect.objectContaining({
        headingDeg: 360,
        groundSpeedKt: 1200,
        altitudeFt: 66_000,
      }),
    );
    expect(read({ altitude: -15 })?.altitudeFt).toBe(-1500);
    expect(read({ altitude: -16 })?.altitudeFt).toBeUndefined();
  });

  it("reads AirNav's heading, speed and altitude out of range as absent", () => {
    const airnav = (fields: Record<string, unknown>) =>
      parseProviderPosition(
        "airnav",
        {
          flights: [
            {
              latitude: 1,
              longitude: 1,
              updated: "2026-12-04T10:00:00Z",
              ...fields,
            },
          ],
        },
        target,
        FETCHED,
      );
    expect(airnav({ heading: 361, groundSpeed: -1, altitude: 66_001 })).toEqual(
      expect.objectContaining({
        headingDeg: undefined,
        groundSpeedKt: undefined,
        altitudeFt: undefined,
      }),
    );
    expect(airnav({ heading: 90, groundSpeed: 120, altitude: 4500 })).toEqual(
      expect.objectContaining({
        headingDeg: 90,
        groundSpeedKt: 120,
        altitudeFt: 4500,
      }),
    );
  });

  it("drops a report without a date, before 2000, or over 5 minutes ahead", () => {
    expect(read({ timestamp: "1" })).toBeNull();
    expect(read({ timestamp: "1999-12-31T23:59:59Z" })).toBeNull();
    const ahead = (ms: number) => new Date(FETCHED + ms).toISOString();
    expect(read({ timestamp: ahead(5 * 60_000 + 1000) })).toBeNull();
    expect(read({ timestamp: ahead(5 * 60_000) })).not.toBeNull();
  });

  it("drops a flight whose id could steer a path, and reads a bad code as absent", () => {
    const flights = parseProviderFlights(
      "flightaware",
      {
        flights: [
          { fa_flight_id: "..", actual_off: "2026-12-04T10:00:00Z" },
          { fa_flight_id: "a".repeat(65), actual_off: "2026-12-04T10:00:00Z" },
          {
            fa_flight_id: "F2",
            origin: { code_icao: "K".repeat(65) },
            destination: { code_iata: "<b>" },
          },
        ],
      },
      FETCHED,
    );
    expect(flights).toEqual([
      expect.objectContaining({
        providerFlightId: "F2",
        from: undefined,
        to: undefined,
      }),
    ]);
  });

  it("drops an AirNav flight whose registration is over 10 characters", () => {
    const flights = parseProviderFlights(
      "airnav",
      {
        flights: [
          {
            aircraftRegistration: "N".repeat(11),
            actualTakeoff: "2026-12-04T10:00:00Z",
          },
        ],
      },
      FETCHED,
    );
    expect(flights).toEqual([]);
  });
});

describe("flights, tracks and refusals", () => {
  it("reads FlightAware flights by their typed airport codes", () => {
    const flights = parseProviderFlights(
      "flightaware",
      {
        flights: [
          {
            fa_flight_id: "F1",
            actual_off: "2026-12-04T10:00:00Z",
            origin: { code: "L 39.57 -104.85", code_icao: "KAPA" },
            destination: null,
          },
          { fa_flight_id: "" },
        ],
      },
      FETCHED,
    );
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

  it("drops route times over 5 minutes after the fetch", () => {
    const ahead = (ms: number) => new Date(FETCHED + ms).toISOString();
    const late = ahead(5 * 60_000 + 1000);
    const flights = parseProviderFlights(
      "flightaware",
      {
        flights: [
          { fa_flight_id: "F1", actual_off: late },
          {
            fa_flight_id: "F2",
            actual_off: "2026-12-04T10:00:00Z",
            actual_on: late,
          },
          {
            fa_flight_id: "F3",
            actual_off: "2026-12-04T10:00:00Z",
            actual_on: ahead(5 * 60_000),
          },
        ],
      },
      FETCHED,
    );
    expect(flights.map((f) => [f.providerFlightId, f.arrivedAt])).toEqual([
      ["F2", undefined],
      ["F3", ahead(5 * 60_000)],
    ]);
    expect(flights[0]).not.toHaveProperty("arrivedAt");
    const points = parseProviderTrack(
      "airnav",
      {
        flights: [
          {
            positions: [
              { latitude: 1, longitude: 2, timestamp: ahead(0) },
              { latitude: 1, longitude: 2, timestamp: "2999-01-01T00:00:00Z" },
            ],
          },
        ],
      },
      FETCHED,
    );
    expect(points).toHaveLength(1);
  });

  it("leaves malformed track points out", () => {
    const points = parseProviderTrack(
      "flightaware",
      {
        positions: [
          { latitude: 1, longitude: 2, timestamp: "2026-12-04T10:00:00Z" },
          { latitude: 100, longitude: 2, timestamp: "2026-12-04T10:00:00Z" },
        ],
      },
      FETCHED,
    );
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
