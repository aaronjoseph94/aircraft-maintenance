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
import { MAX_MONTHLY_CAP_USD } from "./monthlyCap";
import {
  DEFAULT_TRACKING_CAP_USD,
  DEFAULT_TRACKING_SETTINGS,
  LOOKUP_IN_FLIGHT_MS,
  MAX_ROUTE_LEGS,
  NOT_FOUND_RETRY_MS,
  POSITION_CACHE_MS,
  TRACKING_PROVIDERS,
  assertBudgetWithinCap,
  assertBudgetWithinCeiling,
  assertUnitUnchanged,
  budgetAllows,
  budgetForCap,
  budgetNearCap,
  callCharge,
  completeTrackingSettings,
  defaultMonthlyBudget,
  failedCallRefundable,
  flightWindow,
  lookupFresh,
  lookupInProgress,
  lookupTooSoon,
  matchLegs,
  notFoundRetryable,
  routeOffer,
  settingsChange,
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

describe("the monthly dollar cap", () => {
  const CAP_RANGE_MESSAGE =
    "The monthly tracking cap must be more than $0 and at most $200.";
  const withCap = (monthlyCapUsd: number, fields: Partial<TrackingSettings>) =>
    ({ ...settings, monthlyCapUsd, ...fields }) as TrackingSettings;

  it("starts at $50, with the budget at the cap", () => {
    expect(DEFAULT_TRACKING_CAP_USD).toBe(50);
    expect(DEFAULT_TRACKING_SETTINGS.monthlyCapUsd).toBe(50);
    expect(DEFAULT_TRACKING_SETTINGS.monthlyBudget).toBe(50);
  });

  it("allows a budget up to the cap and refuses one cent over", () => {
    expect(() =>
      assertBudgetWithinCap(withCap(75.5, { monthlyBudget: 75.5 })),
    ).not.toThrow();
    expect(() =>
      assertBudgetWithinCap(withCap(75.5, { monthlyBudget: 75.51 })),
    ).toThrow("The monthly tracking budget can't be more than $75.50.");
    expect(() =>
      assertBudgetWithinCap(withCap(50, { monthlyBudget: 50.01 })),
    ).toThrow("The monthly tracking budget can't be more than $50.");
  });

  it("allows the least and the most a cap can be", () => {
    expect(MAX_MONTHLY_CAP_USD).toBe(200);
    for (const cap of [0.01, 200]) {
      expect(() =>
        assertBudgetWithinCap(withCap(cap, { monthlyBudget: cap })),
      ).not.toThrow();
    }
  });

  it.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY, 200.01, 201])(
    "refuses a cap of %s before looking at the budget",
    (cap) => {
      expect(() =>
        assertBudgetWithinCap(withCap(cap, { monthlyBudget: 1 })),
      ).toThrow(CAP_RANGE_MESSAGE);
    },
  );

  it("holds a credit plan to the cap by the dollars its credits cost", () => {
    const airnav = { provider: "airnav" as const };
    expect(() =>
      assertBudgetWithinCap(withCap(50, { ...airnav, monthlyBudget: 4166 })),
    ).not.toThrow();
    expect(() =>
      assertBudgetWithinCap(withCap(50, { ...airnav, monthlyBudget: 4167 })),
    ).toThrow("The monthly tracking budget can't be more than $50.");
  });

  it("finds the budget that spends the cap in each provider's unit", () => {
    const budgetAt = (provider: TrackingSettings["provider"], cap: number) =>
      budgetForCap(withCap(cap, { provider }));
    expect(budgetAt("flightaware", 75.5)).toBe(75.5);
    expect(budgetAt("airnav", 50)).toBe(4166);
    expect(budgetAt("flightradar24", 50)).toBe(166_666);
    // 0.6 / 0.012 is 49.999… in floating point; 50 credits cost exactly $0.60.
    expect(budgetAt("airnav", 0.6)).toBe(50);
  });

  it("never finds a budget over the cap, nor one a credit short of it", () => {
    for (const provider of TRACKING_PROVIDERS) {
      for (let cents = 1; cents <= MAX_MONTHLY_CAP_USD * 100; cents += 7) {
        const cap = cents / 100;
        const chosen = withCap(cap, { provider });
        const monthlyBudget = budgetForCap(chosen);
        const { unit, usdPerCredit = 1 } = chosen.prices[provider];
        const rate = unit === "usd" ? 0 : usdPerCredit;
        const usd = (credits: number) => (rate ? credits * rate : credits);
        const within = { ...chosen, monthlyBudget };
        expect(() => assertBudgetWithinCap(within)).not.toThrow();
        if (rate)
          expect(toMillionths(usd(monthlyBudget + 1))).toBeGreaterThan(
            toMillionths(cap),
          );
      }
    }
  });

  it("fills the $50 cap into settings stored before the cap was settable", () => {
    const { monthlyCapUsd: _cap, ...old } = DEFAULT_TRACKING_SETTINGS;
    expect(completeTrackingSettings(old).monthlyCapUsd).toBe(50);
    expect(
      completeTrackingSettings({ ...old, monthlyCapUsd: 75 }).monthlyCapUsd,
    ).toBe(75);
  });

  it("records the cap in the audit trail's before and after", () => {
    const after = withCap(80, { version: 2 });
    expect(settingsChange(after, settings)).toMatchObject({
      monthlyCapUsd: 80,
      version: 2,
    });
    expect(settingsChange(settings, after)).toMatchObject({
      monthlyCapUsd: 50,
    });
  });

  it("takes any number as a cap in the schema and leaves its range to the assertion", () => {
    const parse = (cap: unknown) =>
      trackingSettingsSchema.safeParse({ ...settings, monthlyCapUsd: cap });
    expect(parse(Number.NaN).success).toBe(true);
    expect(parse("50").success).toBe(false);
    expect(parse(undefined).success).toBe(false);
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
