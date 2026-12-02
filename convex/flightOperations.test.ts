/**
 * Responsibility: Pins that a flight's type of operation is stored as text,
 *   so an install's own types fit, while the zod schema still bounds it.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: convex/validators.ts, src/domain/model.ts.
 *
 * Which labels a flight may hold is the install's list's rule, checked by
 * submission and review (assertFlightType), not by these validators.
 */
import { describe, expect, it } from "vitest";
import { flightFields } from "./validators";
import {
  DEFAULT_FLIGHT_OPERATION,
  FLIGHT_OPERATIONS,
  flightInputSchema,
} from "../src/domain/model";

const operationSchema = flightInputSchema.shape.operation;

describe("the type of operation", () => {
  it("stores the type of operation as required text", () => {
    expect(flightFields.operation.kind).toBe("string");
    expect(flightFields.operation.isOptional).toBe("required");
  });

  it("starts new flights on the first standard type", () => {
    expect(DEFAULT_FLIGHT_OPERATION).toBe("Private (Part 91)");
  });

  it("accepts the four standard labels and any text of 1–40 characters after trimming", () => {
    for (const label of [...FLIGHT_OPERATIONS, "Banner tow", "x".repeat(40)])
      expect(operationSchema.parse(label)).toBe(label);
    expect(operationSchema.parse("  Banner tow ")).toBe("Banner tow");
  });

  it("refuses an empty or 41-character type of operation", () => {
    for (const label of ["", "   ", "x".repeat(41), undefined]) {
      const parsed = operationSchema.safeParse(label);
      expect(parsed.error?.issues[0].message).toBe(
        "Select the type of operation.",
      );
    }
  });
});
