/**
 * Responsibility: Pins the flight tracking rules that stand between a paid
 *   provider and a surprise bill: the shared cache, refunds, the route
 *   window, leg matching, charges, the budget, its program shares and
 *   ceiling, and what a key and the settings must be.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/domain/tracking.ts, ./trackingProviders, ./model (types).
 */
import { describe, expect, it } from "vitest";
import type { Flight } from "./model";
import {
  DEFAULT_TRACKING_SETTINGS,
  LOOKUP_IN_FLIGHT_MS,
  MAX_ROUTE_LEGS,
  NOT_FOUND_RETRY_MS,
  POSITION_CACHE_MS,
  TRACKING_PROVIDERS,
  assertBudgetWithinCeiling,
  assertUnitUnchanged,
  budgetAllows,
  budgetNearCap,
  callCharge,
  defaultMonthlyBudget,
  failedCallRefundable,
  flightWindow,
  lookupFresh,
  lookupInProgress,
  lookupTooSoon,
  matchLegs,
  notFoundRetryable,
  routeOffer,
  shareAllows,
  thinLegs,
  toMillionths,
  trackingKeySchema,
  trackingSettingsSchema,
} from "./tracking";
import {
  TrackingRequestRefused,
  TrackingUnavailable,
} from "./trackingProviders";
import type { FlightTrack, TrackingSettings } from "./trackingTypes";

const START = "2026-12-01T15:00:00.000Z";
const START_MS = Date.parse(START);
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

function flight(fields: Partial<Flight> = {}): Flight {
  return {
    uuid: "f1",
    aircraftUuid: "a1",
    startTime: START,
    status: "accepted",
    ...fields,
  } as Flight;
}

const settings: TrackingSettings = {
  ...DEFAULT_TRACKING_SETTINGS,
  enabled: true,
};

describe("the shared cache and holds", () => {
  it("reuses a lookup under 5 minutes old, and not at 5 minutes", () => {
    expect(lookupFresh(0, POSITION_CACHE_MS - 1)).toBe(true);
    expect(lookupFresh(0, POSITION_CACHE_MS)).toBe(false);
    expect(lookupFresh(undefined, 0)).toBe(false);
  });

  it("holds a second lookup while one is in flight, then lets it lapse", () => {
    expect(lookupInProgress(0, LOOKUP_IN_FLIGHT_MS - 1)).toBe(true);
    expect(lookupInProgress(0, LOOKUP_IN_FLIGHT_MS)).toBe(false);
  });

  it("refuses a person's second uncached lookup within a minute", () => {
    expect(lookupTooSoon(0, 59_999)).toBe(true);
    expect(lookupTooSoon(0, 60_000)).toBe(false);
    expect(lookupTooSoon(undefined, 0)).toBe(false);
  });
});

describe("failedCallRefundable", () => {
  const failed = (
    reason: ConstructorParameters<typeof TrackingUnavailable>[2],
  ) => new TrackingUnavailable("flightaware", "position", reason);

  it("refunds only a call the provider certainly did not bill", () => {
    expect(
      failedCallRefundable(
        new TrackingRequestRefused("flightaware", "position", "no key"),
      ),
    ).toBe(true);
    expect(failedCallRefundable(failed("HTTP 401"))).toBe(true);
    expect(failedCallRefundable(failed("HTTP 403"))).toBe(true);
    expect(failedCallRefundable(failed("HTTP 429"))).toBe(true);
  });

  it("keeps the charge when the call may have run", () => {
    expect(failedCallRefundable(failed("timeout"))).toBe(false);
    expect(failedCallRefundable(failed("network"))).toBe(false);
    expect(failedCallRefundable(failed("HTTP 500"))).toBe(false);
    expect(failedCallRefundable(failed("unreadable"))).toBe(false);
    expect(failedCallRefundable(failed("refused"))).toBe(false);
  });

  it("keeps the charge for an error that cannot prove no request left", () => {
    expect(failedCallRefundable(new TypeError("connection reset"))).toBe(false);
    expect(failedCallRefundable(new Error("no key"))).toBe(false);
  });
});

describe("the route window", () => {
  it("offers an accepted flight from its start to 7 days after it", () => {
    expect(routeOffer(flight(), START_MS)).toBe("eligible");
    expect(routeOffer(flight(), START_MS + 7 * DAY_MS)).toBe("eligible");
    expect(routeOffer(flight(), START_MS + 7 * DAY_MS + 1)).toBe("too-old");
    expect(routeOffer(flight(), START_MS - 1)).toBe("not-yet");
  });

  it("offers no route for a held or rejected flight", () => {
    expect(routeOffer(flight({ status: "review" }), START_MS)).toBe(
      "not-accepted",
    );
    expect(routeOffer(flight({ status: "rejected" }), START_MS)).toBe(
      "not-accepted",
    );
  });

  it("retries a stored not-found only after 24 hours, and never a found one", () => {
    const track: FlightTrack = {
      flightUuid: "f1",
      aircraftUuid: "a1",
      provider: "flightaware",
      fetchedAt: START_MS,
      found: false,
      legs: [],
    };
    const later = START_MS + NOT_FOUND_RETRY_MS;
    expect(notFoundRetryable(track, flight(), later - 1)).toBe(false);
    expect(notFoundRetryable(track, flight(), later)).toBe(true);
    expect(notFoundRetryable({ ...track, found: true }, flight(), later)).toBe(
      false,
    );
  });
});

describe("matchLegs", () => {
  const departs = (offsetMs: number, id = String(offsetMs)) => ({
    providerFlightId: id,
    departedAt: new Date(START_MS + offsetMs).toISOString(),
  });

  it("matches departures inside the window, earliest first", () => {
    const { to } = flightWindow(flight());
    const legs = matchLegs(flight(), [
      departs(HOUR_MS, "back"),
      departs(-HOUR_MS, "out"),
      departs(to - START_MS + 1, "late"),
      { providerFlightId: "no time" },
    ]);
    expect(legs.map((l) => l.providerFlightId)).toEqual(["out", "back"]);
  });

  it(`keeps at most ${MAX_ROUTE_LEGS} legs, those nearest the logged start`, () => {
    const many = Array.from({ length: MAX_ROUTE_LEGS + 2 }, (_, i) =>
      departs(i * 10 * 60_000),
    );
    const legs = matchLegs(flight(), many);
    expect(legs).toHaveLength(MAX_ROUTE_LEGS);
    expect(legs.at(-1)?.providerFlightId).toBe(
      String((MAX_ROUTE_LEGS - 1) * 10 * 60_000),
    );
  });
});

describe("charges and the monthly budget", () => {
  it("counts a call rounded up to the next millionth of a dollar", () => {
    const priced: TrackingSettings = {
      ...settings,
      prices: {
        ...settings.prices,
        flightaware: { ...settings.prices.flightaware, position: 0.0000001 },
      },
    };
    expect(callCharge(priced, "position")).toEqual({ amount: 1, usd: 1 });
  });

  it("lets a call through only while the month's dollars stay within budget", () => {
    const budget = toMillionths(settings.monthlyBudget);
    expect(budgetAllows(settings, budget - 10, 10)).toBe(true);
    expect(budgetAllows(settings, budget - 10, 11)).toBe(false);
  });

  it("splits the budget equally between programs with aircraft", () => {
    const half = toMillionths(settings.monthlyBudget) / 2;
    expect(shareAllows(settings, 2, half - 1, 1)).toBe(true);
    expect(shareAllows(settings, 2, half, 1)).toBe(false);
  });

  it("warns at 80% of the budget, never before the first call", () => {
    const budget = toMillionths(settings.monthlyBudget);
    expect(budgetNearCap(settings, budget * 0.8)).toBe(true);
    expect(budgetNearCap(settings, budget * 0.8 - 1)).toBe(false);
    expect(budgetNearCap({ ...settings, monthlyBudget: 0 }, 0)).toBe(false);
  });

  it("refuses a monthly budget worth more than $50", () => {
    expect(() =>
      assertBudgetWithinCeiling({ ...settings, monthlyBudget: 50 }),
    ).not.toThrow();
    expect(() =>
      assertBudgetWithinCeiling({ ...settings, monthlyBudget: 50.01 }),
    ).toThrow("The monthly tracking budget can't be more than $50.");
  });

  it("starts each provider at the $50 ceiling in its own unit", () => {
    const { prices } = settings;
    expect(defaultMonthlyBudget(prices.flightaware)).toBe(50);
    expect(defaultMonthlyBudget(prices.airnav)).toBe(4166);
    expect(defaultMonthlyBudget(prices.flightradar24)).toBe(166_666);
    expect(
      defaultMonthlyBudget({ ...prices.airnav, usdPerCredit: undefined }),
    ).toBe(0);
    for (const provider of TRACKING_PROVIDERS) {
      const monthlyBudget = defaultMonthlyBudget(prices[provider]);
      const chosen = { ...settings, provider, monthlyBudget };
      expect(() => assertBudgetWithinCeiling(chosen)).not.toThrow();
      expect(trackingSettingsSchema.safeParse(chosen).success).toBe(true);
    }
  });

  it("refuses changing a provider's unit while it has spend this month", () => {
    const credits: TrackingSettings = {
      ...settings,
      prices: {
        ...settings.prices,
        flightaware: {
          ...settings.prices.flightaware,
          unit: "credits",
          usdPerCredit: 0.01,
        },
      },
    };
    expect(() => assertUnitUnchanged(settings, credits, {})).not.toThrow();
    expect(() =>
      assertUnitUnchanged(settings, credits, { flightaware: 1 }),
    ).toThrow("Change the billing unit at the start of a month");
  });
});

describe("the key and settings schemas", () => {
  it("takes a key of 16 to 256 printable characters, trimmed, and nothing else", () => {
    expect(trackingKeySchema.parse("  abcdefghijklmnop  ")).toBe(
      "abcdefghijklmnop",
    );
    expect(trackingKeySchema.safeParse("short").success).toBe(false);
    expect(trackingKeySchema.safeParse("abcdefgh ijklmnop").success).toBe(
      false,
    );
    expect(trackingKeySchema.safeParse("a".repeat(257)).success).toBe(false);
  });

  it("refuses a free call, which would pass the budget uncounted", () => {
    const free = {
      ...settings,
      prices: {
        ...settings.prices,
        airnav: { ...settings.prices.airnav, track: 0 },
      },
    };
    expect(trackingSettingsSchema.safeParse(settings).success).toBe(true);
    expect(trackingSettingsSchema.safeParse(free).success).toBe(false);
  });

  it("takes a fractional budget in dollars but only whole credits", () => {
    const dollars = { ...settings, provider: "flightaware" as const };
    const credits = { ...settings, provider: "flightradar24" as const };
    const parse = (s: TrackingSettings) => trackingSettingsSchema.safeParse(s);
    expect(parse({ ...dollars, monthlyBudget: 12.5 }).success).toBe(true);
    expect(parse({ ...credits, monthlyBudget: 30_000 }).success).toBe(true);
    const fraction = parse({ ...credits, monthlyBudget: 12.5 });
    expect(fraction.error?.issues.map((i) => i.message)).toEqual([
      "Enter the monthly budget as a whole number of credits.",
    ]);
  });
});

describe("thinLegs", () => {
  it("keeps each leg's first and last point within its share of the limit", () => {
    const points = Array.from({ length: 10 }, (_, i) => ({
      latitude: i,
      longitude: 0,
      at: START,
    }));
    const [leg] = thinLegs([{ providerFlightId: "x", points }], 4);
    expect(leg.points.map((p) => p.latitude)).toEqual([0, 3, 6, 9]);
  });
});
