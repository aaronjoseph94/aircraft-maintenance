/**
 * Responsibility: Pins how an invoice total becomes the cost of one unit:
 *   rounding to the cent, and the totals and quantities that give no result.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/domain/invoiceTotal.ts, src/domain/management.ts
 *   (stockSchema).
 */
import { describe, expect, it } from "vitest";
import { unitCostFromTotal } from "./invoiceTotal";
import { stockSchema } from "./management";

const isStoredCost = (cost: number | undefined) =>
  stockSchema.shape.cost.safeParse(cost).success;

describe("unitCostFromTotal", () => {
  // [total, quantity, unit cost]
  const WORKED_OUT: [number, number, number][] = [
    [100, 3, 33.33],
    [100, 4, 25],
    [99.99, 3, 33.33],
    [0, 5, 0],
    [100, 2.5, 40],
    [1e12, 1, 1e12],
    [1234.56, 1, 1234.56],
  ];
  it.each(WORKED_OUT)(
    "%s over %s units is %s each",
    (total, quantity, cost) => {
      expect(unitCostFromTotal(total, quantity)).toBe(cost);
    },
  );

  // [total, quantity, unit cost]: a half cent goes up, never to the even cent.
  const HALF_CENTS: [number, number, number][] = [
    [0.01, 2, 0.01],
    [0.03, 2, 0.02],
    [0.05, 2, 0.03],
    [0.01, 3, 0],
    [0.02, 3, 0.01],
  ];
  it.each(HALF_CENTS)("rounds %s over %s units half up to %s", (t, q, cost) => {
    expect(unitCostFromTotal(t, q)).toBe(cost);
  });

  // Characterizes current behaviour: a total with a third decimal is rounded
  // on the double it arrives as, and 1.005 is held just below the half cent.
  it("reads a total of 1.005 as 100 cents", () => {
    expect(unitCostFromTotal(1.005, 1)).toBe(1);
  });

  it("gives no result for a quantity that is not above zero", () => {
    expect(unitCostFromTotal(5, 0)).toBeUndefined();
    expect(unitCostFromTotal(5, -1)).toBeUndefined();
    expect(unitCostFromTotal(0, 0)).toBeUndefined();
  });

  it("gives no result for a negative total", () => {
    expect(unitCostFromTotal(-5, 2)).toBeUndefined();
    expect(unitCostFromTotal(-0.01, 1)).toBeUndefined();
  });

  it("gives no result for a number that is not finite", () => {
    const NOT_FINITE = [Number.NaN, Infinity, -Infinity];
    for (const bad of NOT_FINITE) {
      expect(unitCostFromTotal(bad, 2)).toBeUndefined();
      expect(unitCostFromTotal(5, bad)).toBeUndefined();
    }
  });

  it("gives no result for a total too large to count in whole cents", () => {
    expect(unitCostFromTotal(9e13, 1)).toBe(9e13);
    expect(unitCostFromTotal(9.1e13, 1)).toBeUndefined();
    expect(unitCostFromTotal(1e300, 1)).toBeUndefined();
  });

  it("gives a cost a stock lot accepts, a half cent a unit from the total", () => {
    const MAX_QUANTITY = 40;
    const MAX_TOTAL_CENTS = 1500;
    for (let quantity = 1; quantity <= MAX_QUANTITY; quantity++)
      for (let cents = 0; cents <= MAX_TOTAL_CENTS; cents++) {
        const cost = unitCostFromTotal(cents / 100, quantity);
        expect(isStoredCost(cost)).toBe(true);
        const gap = Math.abs(Math.round(cost! * 100) * quantity - cents);
        expect(gap).toBeLessThanOrEqual(quantity / 2);
      }
  });

  it("gives the largest total a cost a stock lot accepts", () => {
    expect(isStoredCost(unitCostFromTotal(9e13, 1))).toBe(true);
    expect(isStoredCost(unitCostFromTotal(9e13, 7))).toBe(true);
  });
});
