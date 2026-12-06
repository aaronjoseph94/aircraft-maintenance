/**
 * Responsibility: Pins Ask AI's monthly cap: the $200 ceiling, prices above
 *   $0, the cost of a call, the 80% warning, the used-up refusal and month.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/domain/assistantCap.ts.
 */
import { describe, expect, it } from "vitest";
import {
  ASSISTANT_CAP_CEILING_USD,
  capMonth,
  capNearlyReached,
  capReached,
  capUsedUpMessage,
  microsToUsd,
  monthlyCapSchema,
  tokenPriceSchema,
  usageCostMicros,
} from "./assistantCap";

const CAP_MESSAGE = "Enter a monthly cap from $0 to $200.";

describe("monthlyCapSchema", () => {
  it("accepts $0 up to the $200 ceiling, in cents", () => {
    expect(ASSISTANT_CAP_CEILING_USD).toBe(200);
    for (const cap of [0, 19.99, 200])
      expect(monthlyCapSchema.parse(cap)).toBe(cap);
  });

  it.each([-1, 200.01, 10.001])("refuses $%s", (cap) => {
    const result = monthlyCapSchema.safeParse(cap);
    expect(result.error?.issues[0].message).toBe(CAP_MESSAGE);
  });
});

describe("tokenPriceSchema", () => {
  it("refuses a free price, which would let calls past the cap", () => {
    expect(tokenPriceSchema.safeParse(0).success).toBe(false);
    expect(tokenPriceSchema.safeParse(0.01).success).toBe(true);
    expect(tokenPriceSchema.safeParse(1000.01).success).toBe(false);
  });
});

describe("usageCostMicros", () => {
  it("is a micro-dollar per token per dollar a million, rounded up", () => {
    const prices = { inputUsdPerMillion: 4, outputUsdPerMillion: 20 };
    const usage = { inputTokens: 1000, outputTokens: 500 };
    expect(usageCostMicros(usage, prices)).toBe(14_000);
    expect(microsToUsd(14_000)).toBe(0.014);
    const odd = { inputUsdPerMillion: 0.27, outputUsdPerMillion: 1.1 };
    expect(usageCostMicros({ inputTokens: 1, outputTokens: 0 }, odd)).toBe(1);
  });
});

describe("the cap", () => {
  it("is reached at the cap, and at once for a $0 cap", () => {
    expect(capReached(10, 9_999_999)).toBe(false);
    expect(capReached(10, 10_000_000)).toBe(true);
    expect(capReached(0, 0)).toBe(true);
  });

  it("warns from 80%, but not before the first call", () => {
    expect(capNearlyReached(10, 7_999_999)).toBe(false);
    expect(capNearlyReached(10, 8_000_000)).toBe(true);
    expect(capNearlyReached(0, 0)).toBe(false);
  });

  it("counts by UTC month and names the month it resets", () => {
    expect(capMonth(Date.UTC(2026, 11, 31, 23, 59))).toBe("2026-12");
    expect(capUsedUpMessage("2026-12")).toBe(
      "This month's Ask AI budget is used up; it resets on 1 January.",
    );
    expect(() => capMonth(Number.NaN)).toThrow("Not a time: NaN");
  });
});
