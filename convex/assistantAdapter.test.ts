/**
 * Responsibility: Pins what every Ask AI provider call shares: the three texts
 *   a provider failure may become, which token counts are believed, and the
 *   high estimate a call is metered by when they are not.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: vitest, convex/assistantAdapter.ts.
 *
 * Texts and limits are written out here, not imported, so changing one in the
 * module fails a test.
 */
import { describe, expect, it } from "vitest";
import {
  ASSISTANT_MAX_OUTPUT_TOKENS,
  ASSISTANT_REQUEST_TIMEOUT_MS,
  MAX_REPORTED_TOKENS,
  isTokenCount,
  meteredUsage,
  providerFailure,
  unusableTurn,
} from "./assistantAdapter";

const REFUSED_KEY =
  "The Ask AI provider refused its key. A system administrator can update it in Settings → System.";
const BUSY = "The Ask AI provider is busy. Try again in a minute.";
const UNREACHABLE = "Ask AI could not reach its provider. Try again later.";

describe("providerFailure", () => {
  it.each([
    [401, REFUSED_KEY],
    [403, REFUSED_KEY],
    [429, BUSY],
    [500, BUSY],
    [502, BUSY],
    [503, BUSY],
    [529, BUSY],
    [599, BUSY],
    [400, UNREACHABLE],
    [402, UNREACHABLE],
    [404, UNREACHABLE],
    [408, UNREACHABLE],
    [307, UNREACHABLE],
    [200, UNREACHABLE],
    [499, UNREACHABLE],
    [600, UNREACHABLE],
    [undefined, UNREACHABLE],
  ])("turns HTTP %s into its one fixed text", (status, message) => {
    expect(providerFailure(status).data).toBe(message);
  });

  it("never carries a cause that could hold the provider's words", () => {
    const failure = providerFailure(500);
    expect(failure.cause).toBeUndefined();
    expect(failure.message).not.toContain("500");
  });
});

describe("the call limits", () => {
  it("keeps one answer to 4,096 tokens and one call to 60 seconds", () => {
    expect(ASSISTANT_MAX_OUTPUT_TOKENS).toBe(4096);
    expect(ASSISTANT_REQUEST_TIMEOUT_MS).toBe(60_000);
    expect(MAX_REPORTED_TOKENS).toBe(10_000_000);
  });
});

describe("isTokenCount", () => {
  it.each([0, 1, 4096, 10_000_000])("believes %s", (count) => {
    expect(isTokenCount(count)).toBe(true);
  });

  it.each([
    -1,
    10_000_001,
    1e12,
    1.5,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
    "5",
    null,
    undefined,
    {},
    [],
  ])("does not believe %s", (count) => {
    expect(isTokenCount(count)).toBe(false);
  });
});

describe("meteredUsage", () => {
  it("meters a call by the counts the provider reported", () => {
    expect(meteredUsage(120, 30, 9999)).toEqual({
      usage: { inputTokens: 120, outputTokens: 30 },
      reported: true,
    });
  });

  it.each([
    ["a negative input", -1, 30],
    ["a negative output", 120, -1],
    ["an input of a trillion", 1e12, 30],
    ["an output over the bound", 120, 10_000_001],
    ["a count that is not a number", Number.NaN, 30],
    ["a fractional count", 120, 0.5],
    ["a count written as text", "120", 30],
    ["a missing input", undefined, 30],
    ["a missing output", 120, undefined],
    ["no usage at all", undefined, undefined],
  ])("meters %s by the estimate", (_name, input, output) => {
    expect(meteredUsage(input, output, 3000)).toEqual({
      usage: { inputTokens: 1000, outputTokens: 4096 },
      reported: false,
    });
  });

  it("estimates input at one token per three characters, rounded up", () => {
    const estimate = (chars: number) =>
      meteredUsage(undefined, undefined, chars).usage.inputTokens;
    expect(estimate(0)).toBe(0);
    expect(estimate(3)).toBe(1);
    expect(estimate(4)).toBe(2);
    expect(estimate(10)).toBe(4);
  });
});

describe("unusableTurn", () => {
  it("is a turn with nothing to read, metered by what it is given", () => {
    expect(unusableTurn({ inputTokens: 7, outputTokens: 9 })).toEqual({
      text: "",
      toolCalls: [],
      stop: "unusable",
      usage: { inputTokens: 7, outputTokens: 9 },
    });
  });
});
