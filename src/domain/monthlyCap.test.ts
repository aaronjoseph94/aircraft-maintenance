/**
 * Responsibility: Pins the monthly dollar cap rules: the cap's range, a
 *   budget kept within it, and how messages write the cap.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/domain/monthlyCap.ts, src/domain/rejection.ts.
 */
import { describe, expect, it } from "vitest";
import {
  MAX_MONTHLY_CAP_USD,
  assertMonthlyCap,
  assertWithinMonthlyCap,
  formatCapUsd,
} from "./monthlyCap";
import { Rejection } from "./rejection";

const OUT_OF_RANGE = new Rejection(
  "The monthly tracking cap must be more than $0 and at most $200.",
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
