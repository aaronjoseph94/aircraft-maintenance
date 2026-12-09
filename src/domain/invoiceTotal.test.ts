/**
 * Responsibility: Pins how an invoice total becomes the cost of one unit
 *   (rounding to the cent, and the totals and quantities that give no result)
 *   and how the stock form's Unit cost, Invoice total and Qty fields answer
 *   each edit.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/domain/invoiceTotal.ts, src/domain/management.ts
 *   (stockSchema).
 */
import { describe, expect, it } from "vitest";
import {
  editUnitCost,
  startUnitCostEntry,
  unitCostFromTotal,
  unitCostLine,
  type UnitCostEdit,
} from "./invoiceTotal";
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

  // [total, quantity]: a quantity near zero overflows to Infinity or passes the
  // largest cost a stock lot records.
  const PAST_THE_LARGEST_COST: [number, number][] = [
    [100, 1e-320],
    [100, 5e-324],
    [9e13, 0.001],
    [0.01, 1e-300],
    [9e13, 0.9],
  ];
  it.each(PAST_THE_LARGEST_COST)(
    "gives no result for %s over %s units",
    (total, quantity) => {
      expect(unitCostFromTotal(total, quantity)).toBeUndefined();
    },
  );

  it("gives a cost for a small quantity while the result stays storable", () => {
    expect(unitCostFromTotal(900, 0.00001)).toBe(9e7);
    expect(isStoredCost(unitCostFromTotal(9e13, 1))).toBe(true);
  });

  it("never gives a cost a stock lot would refuse", () => {
    const TOTALS = [0, 0.01, 1, 99.99, 1e6, 9e13];
    const QUANTITIES = [5e-324, 1e-320, 1e-22, 1e-9, 0.001, 0.5, 1, 7, 1e9];
    for (const total of TOTALS)
      for (const quantity of QUANTITIES) {
        const cost = unitCostFromTotal(total, quantity);
        if (cost !== undefined) expect(isStoredCost(cost)).toBe(true);
      }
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

const QUANTITY_NEEDED = "Enter the quantity to work out the unit cost.";

// [field, text, refused]: the third is true when the number-entry guard has
// marked the field, as it does for every digit typed after a refused comma.
type Typed = [UnitCostEdit["field"], string, boolean?];
const REFUSED = true;

// The fields after the edits, from a new stock item with nothing typed.
function typed(...edits: Typed[]) {
  return edits.reduce(
    (entry, [field, text, refused]) =>
      editUnitCost(entry, { field, text, refused }),
    startUnitCostEntry(),
  );
}

describe("a stock item's unit cost field", () => {
  it("shows the stored cost, with no invoice total, on a saved item", () => {
    expect(startUnitCostEntry(12.5)).toEqual({
      cost: "12.5",
      total: "",
      quantity: "",
      refused: [],
      rewritten: [],
    });
    expect(startUnitCostEntry(0).cost).toBe("0");
    expect(startUnitCostEntry().cost).toBe("");
    expect(unitCostLine(startUnitCostEntry(12.5))).toBe("");
  });

  it("works the unit cost out from the total and the quantity", () => {
    expect(typed(["total", "100"], ["quantity", "3"]).cost).toBe("33.33");
    expect(typed(["quantity", "4"], ["total", "100"]).cost).toBe("25.00");
    expect(typed(["total", " 100 "], ["quantity", "3"]).cost).toBe("33.33");
    expect(typed(["total", "0"], ["quantity", "3"]).cost).toBe("0.00");
  });

  // [total, quantity, line]
  const LINES: [string, string, string][] = [
    ["99.99", "3", "Unit cost 33.33 × 3 = 99.99"],
    ["100", "4", "Unit cost 25.00 × 4 = 100.00"],
    ["100", "3", "Unit cost 33.33 × 3 = 99.99 (1 cent rounding)"],
    ["100", "7", "Unit cost 14.29 × 7 = 100.03 (3 cents rounding)"],
    ["0.01", "3", "Unit cost 0.00 × 3 = 0.00 (1 cent rounding)"],
    ["10", "2.5", "Unit cost 4.00 × 2.5 = 10.00"],
  ];
  it.each(LINES)("reads %s over %s as: %s", (total, quantity, line) => {
    const entry = typed(["total", total], ["quantity", quantity]);
    expect(unitCostLine(entry)).toBe(line);
  });

  it("recomputes when the quantity changes while a total is typed", () => {
    const entry = typed(["total", "100"], ["quantity", "3"]);
    expect(editUnitCost(entry, { field: "quantity", text: "4" }).cost).toBe(
      "25.00",
    );
  });

  it("leaves the cost alone when the quantity changes with no total", () => {
    const entry = typed(["cost", "10"], ["quantity", "5"]);
    expect(entry.cost).toBe("10");
    expect(editUnitCost(entry, { field: "quantity", text: "9" }).cost).toBe(
      "10",
    );
    const saved = editUnitCost(startUnitCostEntry(12.5), {
      field: "quantity",
      text: "3",
    });
    expect(saved.cost).toBe("12.5");
    expect(unitCostLine(saved)).toBe("");
  });

  it("keeps the person's own unit cost and clears the total", () => {
    const worked = typed(["total", "100"], ["quantity", "3"]);
    const entry = editUnitCost(worked, { field: "cost", text: "40" });
    expect(entry).toMatchObject({ cost: "40", total: "", quantity: "3" });
    expect(unitCostLine(entry)).toBe("");
    // A later quantity change does not bring the old total back.
    expect(editUnitCost(entry, { field: "quantity", text: "5" }).cost).toBe(
      "40",
    );
  });

  it("keeps the last cost when the total is cleared", () => {
    const worked = typed(["total", "100"], ["quantity", "3"]);
    const entry = editUnitCost(worked, { field: "total", text: "" });
    expect(entry.cost).toBe("33.33");
    expect(unitCostLine(entry)).toBe("");
  });

  it.each(["", "0", "-2", "abc"])(
    "asks for the quantity when a total is typed and Qty is %j",
    (quantity) => {
      const entry = typed(
        ["cost", "9"],
        ["total", "100"],
        ["quantity", quantity],
      );
      expect(entry.cost).toBe("9");
      expect(unitCostLine(entry)).toBe(QUANTITY_NEEDED);
    },
  );

  it("keeps a worked-out cost when the quantity is then cleared", () => {
    const worked = typed(["total", "100"], ["quantity", "3"]);
    const entry = editUnitCost(worked, { field: "quantity", text: "" });
    expect(entry.cost).toBe("33.33");
    expect(unitCostLine(entry)).toBe(QUANTITY_NEEDED);
  });

  it("says nothing before a total is typed, whatever Qty holds", () => {
    expect(unitCostLine(typed(["quantity", ""]))).toBe("");
    expect(unitCostLine(typed(["quantity", "0"]))).toBe("");
  });

  it.each(["-5", "abc", "NaN", "Infinity", "1e300", "9.1e13"])(
    "never puts a cost in the field for a total of %j",
    (total) => {
      const entry = typed(["cost", "9"], ["quantity", "2"], ["total", total]);
      expect(entry.cost).toBe("9");
      expect(unitCostLine(entry)).toBe("");
    },
  );

  // [label, quantity]: dividing by these gives a cost no stock lot can hold.
  const TINY_QUANTITIES: [string, string][] = [
    ["21 zeros then a one", "0." + "0".repeat(21) + "1"],
    ["denormal", "0." + "0".repeat(320) + "1"],
    ["exponent form", "1e-300"],
  ];
  it.each(TINY_QUANTITIES)(
    "fills nothing and shows no line for a quantity that is %s",
    (_label, quantity) => {
      const entry = typed(
        ["cost", "9"],
        ["total", "100"],
        ["quantity", quantity],
      );
      expect(entry.cost).toBe("9");
      expect(unitCostLine(entry)).toBe("");
    },
  );
});

describe("text the number-entry guard refused", () => {
  // The browser reads a typed "99,50" as 9950 and the guard marks the field.
  it("fills nothing from a total that was refused", () => {
    const entry = typed(
      ["quantity", "3"],
      ["total", "9"],
      ["total", "99"],
      ["total", "995", REFUSED],
      ["total", "9950", REFUSED],
    );
    // Characterizes current behaviour: the cost typed from "99" stays.
    expect(entry.cost).toBe("33.00");
    expect(unitCostLine(entry)).toBe("");
  });

  it("works the cost out again once the total is no longer refused", () => {
    const refused = typed(["quantity", "3"], ["total", "9950", REFUSED]);
    expect(refused.cost).toBe("");
    const fixed = editUnitCost(refused, { field: "total", text: "99.50" });
    expect(fixed.cost).toBe("33.17");
    expect(unitCostLine(fixed)).toBe(
      "Unit cost 33.17 × 3 = 99.51 (1 cent rounding)",
    );
  });

  it("keeps a total refused while the quantity changes", () => {
    const entry = typed(
      ["cost", "9"],
      ["total", "9950", REFUSED],
      ["quantity", "3"],
      ["quantity", "4"],
    );
    expect(entry.cost).toBe("9");
    expect(unitCostLine(entry)).toBe("");
  });

  it("fills nothing from a quantity that was refused", () => {
    const entry = typed(
      ["cost", "9"],
      ["total", "100"],
      ["quantity", "15", REFUSED],
    );
    expect(entry.cost).toBe("9");
    expect(unitCostLine(entry)).toBe(QUANTITY_NEEDED);
    const fixed = editUnitCost(entry, { field: "quantity", text: "1.5" });
    expect(fixed.cost).toBe("66.67");
  });

  it("holds each refusal on its own field", () => {
    const both = typed(
      ["cost", "9"],
      ["total", "9950", REFUSED],
      ["quantity", "15", REFUSED],
    );
    const totalFixed = editUnitCost(both, { field: "total", text: "99.5" });
    expect(totalFixed.cost).toBe("9");
    expect(totalFixed.refused).toEqual(["quantity"]);
    const quantityFixed = editUnitCost(totalFixed, {
      field: "quantity",
      text: "3",
    });
    expect(quantityFixed.cost).toBe("33.17");
    expect(quantityFixed.refused).toEqual([]);
  });

  // Typing a unit cost empties the total from code, with no input event, so
  // the form must lift the mark the guard left on it.
  it("hands back the total it cleared, no longer refused", () => {
    const entry = typed(
      ["quantity", "3"],
      ["total", "1000", REFUSED],
      ["cost", "40"],
    );
    expect(entry).toMatchObject({
      cost: "40",
      total: "",
      refused: [],
      rewritten: ["total"],
    });
    expect(editUnitCost(entry, { field: "total", text: "100" }).cost).toBe(
      "33.33",
    );
  });

  // A worked-out cost replaces what was typed there, a refused entry too.
  it("hands back the unit cost it wrote", () => {
    const entry = typed(
      ["cost", "15", REFUSED],
      ["quantity", "4"],
      ["total", "100"],
    );
    expect(entry.cost).toBe("25.00");
    expect(entry.rewritten).toEqual(["cost"]);
    expect(entry.refused).toEqual([]);
  });

  it("hands back nothing when an edit writes no field", () => {
    const worked = typed(["quantity", "4"], ["total", "100"]);
    expect(worked.rewritten).toEqual(["cost"]);
    expect(
      editUnitCost(worked, { field: "total", text: "abc" }).rewritten,
    ).toEqual([]);
    expect(typed(["total", "100"]).rewritten).toEqual([]);
  });
});
