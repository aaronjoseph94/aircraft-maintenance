/**
 * Responsibility: Pins the list of flight operation types and keeps the
 *   Convex validator and the zod schema from drifting apart.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: convex/validators.ts, src/domain/model.ts.
 */
import { describe, expect, it } from "vitest";
import { flightFields } from "./validators";
import {
  DEFAULT_FLIGHT_OPERATION,
  FLIGHT_OPERATIONS,
  flightInputSchema,
} from "../src/domain/model";

describe("flight operation types", () => {
  it("offers the zod options in the order of FLIGHT_OPERATIONS", () => {
    expect(flightInputSchema.shape.operation.options).toEqual([
      ...FLIGHT_OPERATIONS,
    ]);
  });

  it("starts new flights on the first listed operation", () => {
    expect(DEFAULT_FLIGHT_OPERATION).toBe("Private (Part 91)");
  });

  it("stores exactly the values the form can offer", () => {
    const stored = flightFields.operation.members.map((m) => m.value);
    expect(stored).toEqual([...FLIGHT_OPERATIONS]);
  });
});
