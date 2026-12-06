/**
 * Responsibility: Pins the Flightradar24 adapter: its batched live-position
 *   request, how its answer reads, its prices and refunds, and the storage
 *   and credit rules its terms set.
 * Layer: Test. Vitest suite on spec-shaped fixtures; never shipped.
 * Dependencies: src/domain (tracking, trackingAccess, trackingProviders,
 *   trackingTypes), tests/fixtures/tracking.
 */
import { describe, expect, it } from "vitest";
import fr24Empty from "../../tests/fixtures/tracking/flightradar24-empty.json";
import fr24Error from "../../tests/fixtures/tracking/flightradar24-error.json";
import fr24Positions from "../../tests/fixtures/tracking/flightradar24-positions.json";
import {
  DEFAULT_TRACKING_SETTINGS,
  STORAGE_SWEEP_MS,
  callCharge,
  completeTrackingSettings,
  failedCallRefundable,
  usdEquivalent,
} from "./tracking";
import { withoutLimitedPositions } from "./trackingAccess";
import {
  TrackingUnavailable,
  parseProviderPosition,
  parseProviderPositions,
  positionBatches,
  positionCredits,
  positionExpired,
  positionParams,
  providerRefused,
  providerServes,
  trackingRequest,
} from "./trackingProviders";
import type { Snapshot } from "./model";
import type { TrackingPosition, TrackingSettings } from "./trackingTypes";

const KEY = "fr24-test-0123456789abcdef";
const FETCHED_AT = 1_795_880_000_000;
const DAY_MS = 86_400_000;
const LIVE = "https://fr24api.flightradar24.com/api/live/flight-positions/full";
const N206DF = { aircraftUuid: "a-206", registration: "N206DF" };
const N182DF = { aircraftUuid: "a-182", registration: "N182DF" };
const N208DF = { aircraftUuid: "a-208", registration: "N208DF" };
const FR24: TrackingSettings = {
  ...DEFAULT_TRACKING_SETTINGS,
  provider: "flightradar24",
  monthlyBudget: 30_000,
};

describe("the Flightradar24 position request", () => {
  it("asks for one registration's live position with the key as a Bearer token", () => {
    const request = trackingRequest(
      "flightradar24",
      "position",
      { registration: "n206df" },
      KEY,
    );
    expect(request).toEqual({
      url: `${LIVE}?registrations=N206DF`,
      method: "GET",
      headers: {
        Authorization: `Bearer ${KEY}`,
        "Accept-Version": "v1",
        Accept: "application/json",
      },
    });
  });

  it("asks about several registrations in one call, comma-separated", () => {
    const params = positionParams(["N206DF", "N182DF", "C-GABC"]);
    const { url } = trackingRequest("flightradar24", "position", params, KEY);
    expect(new URL(url).searchParams.get("registrations")).toBe(
      "N206DF,N182DF,C-GABC",
    );
  });

  it("carries the key in one header and nowhere else", () => {
    const request = trackingRequest(
      "flightradar24",
      "position",
      { registration: "N206DF" },
      KEY,
    );
    const carriers = Object.values(request.headers).filter((h) =>
      h.includes(KEY),
    );
    expect(carriers).toHaveLength(1);
    expect(request.url).not.toContain(KEY);
    expect(request.body).toBeUndefined();
  });

  it("asks about at most 15 registrations and at least 1", () => {
    const marks = (n: number) => Array.from({ length: n }, (_, i) => `N${i}DF`);
    const ask = (registrations: string[]) => () =>
      trackingRequest("flightradar24", "position", { registrations }, KEY);
    expect(ask(marks(15))).not.toThrow();
    for (const n of [0, 16])
      expect(ask(marks(n))).toThrow(
        "A Flightradar24 position request asks about 1 to 15 registrations.",
      );
  });

  it("refuses a registration that would change the query", () => {
    const params = { registrations: ["N206DF", "N2&limit=30000"] };
    expect(() =>
      trackingRequest("flightradar24", "position", params, KEY),
    ).toThrow("Tracking needs a registration of letters, digits and dashes.");
  });

  it("refuses flights and track calls: it serves positions only", () => {
    for (const call of ["flights", "track"] as const) {
      expect(providerServes("flightradar24", call)).toBe(false);
      expect(() =>
        trackingRequest("flightradar24", call, { registration: "N206DF" }, KEY),
      ).toThrow(`Flightradar24 serves positions only, not ${call}.`);
    }
    expect(providerServes("flightradar24", "position")).toBe(true);
    expect(providerServes("flightaware", "track")).toBe(true);
  });
});

describe("reading a Flightradar24 answer", () => {
  it("reads one aircraft's report, without the registration it names", () => {
    const one = { data: [fr24Positions.data[0]] };
    expect(
      parseProviderPosition("flightradar24", one, N206DF, FETCHED_AT),
    ).toEqual({
      aircraftUuid: "a-206",
      latitude: 38.9123,
      longitude: -104.7456,
      altitudeFt: 8500,
      groundSpeedKt: 142,
      headingDeg: 174,
      reportedAt: "2026-11-28T15:31:40.000Z",
      provider: "flightradar24",
      fetchedAt: FETCHED_AT,
    });
  });

  it("reads one aircraft's report only when it names that aircraft, without dashes or case", () => {
    const n182 = { data: [fr24Positions.data[1]] };
    expect(
      parseProviderPosition("flightradar24", n182, N206DF, FETCHED_AT),
    ).toBeNull();
    const asked = { aircraftUuid: "a-182", registration: "n182df" };
    expect(
      parseProviderPosition("flightradar24", n182, asked, FETCHED_AT),
    ).toMatchObject({ aircraftUuid: "a-182", latitude: 39.5701 });
  });

  it("gives each aircraft of a batch its own report, matching marks without dashes or case", () => {
    const [n206, n182, n208] = parseProviderPositions(
      "flightradar24",
      fr24Positions,
      [N206DF, N182DF, N208DF],
      FETCHED_AT,
    );
    expect(n206).toMatchObject({ aircraftUuid: "a-206", latitude: 38.9123 });
    expect(n182).toEqual({
      aircraftUuid: "a-182",
      latitude: 39.5701,
      longitude: -104.8491,
      altitudeFt: undefined,
      groundSpeedKt: undefined,
      headingDeg: undefined,
      reportedAt: "2026-11-28T15:30:05.000Z",
      provider: "flightradar24",
      fetchedAt: FETCHED_AT,
    });
    expect(n208).toBeNull();
  });

  it("reads a track of 0 as no heading, the spec's 'unknown'", () => {
    const [n182] = parseProviderPositions(
      "flightradar24",
      fr24Positions,
      [N182DF],
      FETCHED_AT,
    );
    expect(n182?.headingDeg).toBeUndefined();
  });

  it("is null for each aircraft of an empty answer, an error body or malformed JSON", () => {
    for (const json of [fr24Empty, fr24Error, null, "not json", { data: 3 }])
      expect(
        parseProviderPositions(
          "flightradar24",
          json,
          [N206DF, N182DF],
          FETCHED_AT,
        ),
      ).toEqual([null, null]);
  });

  it("counts a report naming no registration only when one aircraft was asked about", () => {
    const { reg: _reg, ...unnamed } = fr24Positions.data[0];
    const json = { data: [unnamed] };
    const one = parseProviderPositions(
      "flightradar24",
      json,
      [N206DF],
      FETCHED_AT,
    );
    const two = parseProviderPositions(
      "flightradar24",
      json,
      [N206DF, N182DF],
      FETCHED_AT,
    );
    expect(one[0]).toMatchObject({ latitude: 38.9123 });
    expect(two).toEqual([null, null]);
  });

  it("refuses only with an HTTP status, never inside a success", () => {
    expect(providerRefused("flightradar24", fr24Error)).toBe(false);
    expect(providerRefused("flightradar24", { success: false })).toBe(false);
  });
});

describe("batching a refresh", () => {
  it("puts up to 15 aircraft in one Flightradar24 call, one in each for the others", () => {
    const sixteen = Array.from({ length: 16 }, (_, i) => i);
    expect(
      positionBatches("flightradar24", sixteen).map((b) => b.length),
    ).toEqual([15, 1]);
    expect(positionBatches("flightaware", [1, 2, 3])).toEqual([[1], [2], [3]]);
    expect(positionBatches("airnav", [])).toEqual([]);
  });

  it("names one registration alone and several as a list", () => {
    expect(positionParams(["N206DF"])).toEqual({ registration: "N206DF" });
    expect(positionParams(["N206DF", "N182DF"])).toEqual({
      registrations: ["N206DF", "N182DF"],
    });
  });
});

describe("Flightradar24's price and refunds", () => {
  it("counts a position at 8 credits, $0.0024 at Explorer's $9 for 30,000", () => {
    expect(callCharge(FR24, "position")).toEqual({
      amount: 8_000_000,
      usd: 2400,
    });
    expect(usdEquivalent(FR24, FR24.monthlyBudget)).toBeCloseTo(9);
  });

  it("refunds a refused key, spent credits (402) and the rate limit, nothing else", () => {
    const failure = (reason: `HTTP ${number}` | "timeout") =>
      new TrackingUnavailable("flightradar24", "position", reason);
    for (const status of [401, 402, 403, 429] as const)
      expect(failedCallRefundable(failure(`HTTP ${status}`))).toBe(true);
    for (const reason of ["HTTP 400", "HTTP 500", "timeout"] as const)
      expect(failedCallRefundable(failure(reason))).toBe(false);
    const flightAware402 = new TrackingUnavailable(
      "flightaware",
      "position",
      "HTTP 402",
    );
    expect(failedCallRefundable(flightAware402)).toBe(false);
  });

  it("fills in list prices for settings saved before Flightradar24", () => {
    const { flightradar24: _added, ...older } =
      DEFAULT_TRACKING_SETTINGS.prices;
    const stored = { ...DEFAULT_TRACKING_SETTINGS, prices: older };
    expect(completeTrackingSettings(stored).prices.flightradar24).toEqual(
      DEFAULT_TRACKING_SETTINGS.prices.flightradar24,
    );
    const custom = { ...FR24.prices.flightradar24, position: 9 };
    const saved = {
      ...FR24,
      prices: { ...FR24.prices, flightradar24: custom },
    };
    expect(completeTrackingSettings(saved).prices.flightradar24).toBe(custom);
  });
});

describe("Flightradar24's storage and credit rules", () => {
  const stored = (provider: TrackingPosition["provider"], ageMs: number) => ({
    provider,
    fetchedAt: FETCHED_AT - ageMs,
  });

  it("expires its positions a sweep before 30 days from receipt", () => {
    const expired = (ageMs: number) =>
      positionExpired(
        stored("flightradar24", ageMs),
        FETCHED_AT,
        STORAGE_SWEEP_MS,
      );
    expect(expired(29 * DAY_MS - 1)).toBe(false);
    expect(expired(29 * DAY_MS)).toBe(true);
    expect(expired(30 * DAY_MS)).toBe(true);
  });

  it("never expires a provider whose terms set no limit", () => {
    for (const provider of ["flightaware", "airnav"] as const)
      expect(
        positionExpired(stored(provider, 400 * DAY_MS), FETCHED_AT, DAY_MS),
      ).toBe(false);
  });

  it("credits Flightradar24 once wherever its positions show", () => {
    expect(
      positionCredits([
        "flightaware",
        undefined,
        "flightradar24",
        "flightradar24",
      ]),
    ).toEqual(["Flightradar24"]);
    expect(positionCredits(["flightaware", "airnav"])).toEqual([]);
  });

  it("keeps its positions out of the device's copy of the snapshot", () => {
    const position = (provider: TrackingPosition["provider"]) => ({
      aircraftUuid: provider,
      latitude: 1,
      longitude: 2,
      reportedAt: "2026-11-28T15:30:05Z",
      provider,
      fetchedAt: FETCHED_AT,
    });
    const mixed = {
      tracking: {
        positions: [position("flightaware"), position("flightradar24")],
      },
    } as Snapshot;
    expect(withoutLimitedPositions(mixed).tracking?.positions).toEqual([
      position("flightaware"),
    ]);
    const plain = {
      tracking: { positions: [position("airnav")] },
    } as Snapshot;
    expect(withoutLimitedPositions(plain)).toBe(plain);
  });
});
