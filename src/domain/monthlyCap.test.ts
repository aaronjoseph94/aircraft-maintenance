/**
 * Responsibility: Pins the monthly dollar cap rules: the cap's range and
 *   whole cents, a budget kept within it, and how messages write the cap.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/domain/monthlyCap.ts, src/domain/rejection.ts.
 */
import { describe, expect, it } from "vitest";
import {
  MAX_MONTHLY_CAP_USD,
  assertMonthlyCap,
  assertWithinMonthlyCap,
  formatCapUsd,
  isWholeCents,
} from "./monthlyCap";
import { Rejection } from "./rejection";

const OUT_OF_RANGE = new Rejection(
  "The monthly tracking cap must be more than $0 and at most $200.",
);
const WHOLE_CENTS = new Rejection(
  "The monthly tracking cap must be in whole cents, such as $12.34.",
);

describe("assertMonthlyCap", () => {
  it("holds the most a cap may be at $200", () => {
    expect(MAX_MONTHLY_CAP_USD).toBe(200);
  });

  it("accepts a cap above $0 up to the maximum", () => {
    expect(() => assertMonthlyCap(0.01, "tracking")).not.toThrow();
    expect(() => assertMonthlyCap(50, "tracking")).not.toThrow();
    expect(() => assertMonthlyCap(200, "tracking")).not.toThrow();
  });

  it("refuses $0, a negative cap, one over $200 and a non-number", () => {
    const refused = [
      0,
      -5,
      -Infinity,
      200.01,
      201,
      Number.NaN,
      Number.POSITIVE_INFINITY,
    ];
    for (const cap of refused)
      expect(() => assertMonthlyCap(cap, "tracking")).toThrow(OUT_OF_RANGE);
  });

  it("names the feature it guards", () => {
    expect(() => assertMonthlyCap(0, "Ask AI")).toThrow(
      "The monthly Ask AI cap must be more than $0 and at most $200.",
    );
    expect(() => assertMonthlyCap(0.001, "Ask AI")).toThrow(
      "The monthly Ask AI cap must be in whole cents, such as $12.34.",
    );
  });

  it("accepts a cap of exactly one cent, and any cap in whole cents", () => {
    for (const cap of [0.01, 1.14, 12.3, 75.55, 199.99])
      expect(() => assertMonthlyCap(cap, "tracking")).not.toThrow();
  });

  it("refuses a cap with a fraction of a cent, however small", () => {
    const refused = [0.001, 0.005, 75.555, 75.5500000001, 1e-7, 1e-9];
    for (const cap of refused)
      expect(() => assertMonthlyCap(cap, "tracking")).toThrow(WHOLE_CENTS);
  });

  it("words a cap out of range before one with fractions of a cent", () => {
    expect(() => assertMonthlyCap(200.005, "tracking")).toThrow(OUT_OF_RANGE);
    expect(() => assertMonthlyCap(-0.001, "tracking")).toThrow(OUT_OF_RANGE);
  });
});

describe("isWholeCents", () => {
  it("is true for every cent from $0.01 to $200 as it is typed", () => {
    for (let cents = 1; cents <= 20_000; cents += 1)
      expect(isWholeCents(Number((cents / 100).toFixed(2)))).toBe(true);
  });

  it("is false below a cent, for fractions of one, and for NaN", () => {
    for (const amount of [0, 0.004, 0.015, 1.005, 1e-7, Number.NaN])
      expect(isWholeCents(amount)).toBe(false);
  });
});

describe("assertWithinMonthlyCap", () => {
  it("accepts a budget worth exactly the cap despite float drift", () => {
    expect(() => assertWithinMonthlyCap(0.1 + 0.2, 0.3, "x")).not.toThrow();
    expect(() => assertWithinMonthlyCap(75, 75, "tracking")).not.toThrow();
  });

  it("refuses a budget over the cap, naming the cap", () => {
    expect(() => assertWithinMonthlyCap(51, 50, "tracking")).toThrow(
      new Rejection("The monthly tracking budget can't be more than $50."),
    );
    expect(() => assertWithinMonthlyCap(80, 75.5, "tracking")).toThrow(
      "The monthly tracking budget can't be more than $75.50.",
    );
  });

  it("refuses a budget that is not a number", () => {
    for (const budget of [Number.NaN, Number.POSITIVE_INFINITY])
      expect(() => assertWithinMonthlyCap(budget, 50, "tracking")).toThrow(
        "The monthly tracking budget can't be more than $50.",
      );
  });
});

describe("formatCapUsd", () => {
  it("writes whole dollars without cents and others with them", () => {
    expect(formatCapUsd(50)).toBe("$50");
    expect(formatCapUsd(200)).toBe("$200");
    expect(formatCapUsd(75.5)).toBe("$75.50");
  });
});
