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
  type UnitCostEntry,
  type UnitCostField,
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

// [field, text, marked]: the third lists the fields the number-entry guard
// holds a mark on as the edit arrives, as it does for every digit typed after
// a refused comma.
type Typed = [UnitCostField, string, UnitCostField[]?];

// The fields after the edits, from a new stock item with nothing typed.
function typed(...edits: Typed[]) {
  return after(startUnitCostEntry(), ...edits);
}

// The fields after more edits on a form that already has some.
function after(entry: UnitCostEntry, ...edits: Typed[]) {
  return edits.reduce(
    (current, [field, text, marked]) =>
      editUnitCost(current, { field, text, marked: marked ?? [] }),
    entry,
  );
}

describe("a stock item's unit cost field", () => {
  it("shows the stored cost, with no invoice total, on a saved item", () => {
    expect(startUnitCostEntry(12.5)).toEqual({
      cost: "12.5",
      total: "",
      quantity: "",
      line: "",
      earlierCost: undefined,
      rewritten: [],
    });
    expect(startUnitCostEntry(0).cost).toBe("0");
    expect(startUnitCostEntry().cost).toBe("");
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
    expect(entry.line).toBe(line);
  });

  it("recomputes when the quantity changes while a total is typed", () => {
    const entry = typed(["total", "100"], ["quantity", "3"]);
    expect(after(entry, ["quantity", "4"]).cost).toBe("25.00");
  });

  it("leaves the cost alone when the quantity changes with no total", () => {
    const entry = typed(["cost", "10"], ["quantity", "5"]);
    expect(entry.cost).toBe("10");
    expect(after(entry, ["quantity", "9"]).cost).toBe("10");
    const saved = after(startUnitCostEntry(12.5), ["quantity", "3"]);
    expect(saved.cost).toBe("12.5");
    expect(saved.line).toBe("");
  });

  it("keeps the person's own unit cost and clears the total", () => {
    const worked = typed(["total", "100"], ["quantity", "3"]);
    const entry = after(worked, ["cost", "40"]);
    expect(entry).toMatchObject({ cost: "40", total: "", quantity: "3" });
    expect(entry.line).toBe("");
    // A later quantity change does not bring the old total back.
    expect(after(entry, ["quantity", "5"]).cost).toBe("40");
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
      expect(entry.line).toBe(QUANTITY_NEEDED);
    },
  );

  it("keeps a worked-out cost when the quantity is then cleared", () => {
    const worked = typed(["total", "100"], ["quantity", "3"]);
    const entry = after(worked, ["quantity", ""]);
    expect(entry.cost).toBe("33.33");
    expect(entry.line).toBe(QUANTITY_NEEDED);
  });

  // Like an empty, zero or marked quantity, a negative one is not a quantity
  // to divide by, so the cost on show stays and so does the one before it.
  it("keeps a filled cost and the earlier one when the quantity turns negative", () => {
    const filled = typed(
      ["cost", "9"],
      ["quantity", "3"],
      ["total", "100"],
      ["quantity", "-2"],
    );
    expect(filled).toMatchObject({
      cost: "33.33",
      earlierCost: "9",
      line: QUANTITY_NEEDED,
      rewritten: [],
    });
    expect(after(filled, ["quantity", "4"]).cost).toBe("25.00");
  });

  it("says nothing before a total is typed, whatever Qty holds", () => {
    expect(typed(["quantity", ""]).line).toBe("");
    expect(typed(["quantity", "0"]).line).toBe("");
  });

  it.each(["-5", "abc", "NaN", "Infinity", "1e300", "9.1e13"])(
    "never puts a cost in the field for a total of %j",
    (total) => {
      const entry = typed(["cost", "9"], ["quantity", "2"], ["total", total]);
      expect(entry.cost).toBe("9");
      expect(entry.line).toBe("");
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
      expect(entry.line).toBe("");
    },
  );
});

describe("fields the number-entry guard marked", () => {
  const TOTAL: UnitCostField[] = ["total"];
  const QUANTITY: UnitCostField[] = ["quantity"];

  // The browser reads a typed "99,50" as 9950 and the guard marks the field.
  it("fills nothing from a total that was marked", () => {
    const entry = typed(
      ["quantity", "3"],
      ["total", "9"],
      ["total", "99"],
      ["total", "995", TOTAL],
      ["total", "9950", TOTAL],
    );
    // The 33.00 worked out from "99" is taken back: it came from a total that
    // was never what the person meant.
    expect(entry.cost).toBe("");
    expect(entry.line).toBe("");
  });

  it("works the cost out again once the total is no longer marked", () => {
    const marked = typed(["quantity", "3"], ["total", "9950", TOTAL]);
    expect(marked.cost).toBe("");
    const fixed = after(marked, ["total", "99.50"]);
    expect(fixed.cost).toBe("33.17");
    expect(fixed.line).toBe("Unit cost 33.17 × 3 = 99.51 (1 cent rounding)");
  });

  it("fills nothing from a quantity that was marked", () => {
    const entry = typed(
      ["cost", "9"],
      ["total", "100"],
      ["quantity", "15", QUANTITY],
    );
    expect(entry.cost).toBe("9");
    expect(entry.line).toBe(QUANTITY_NEEDED);
    expect(after(entry, ["quantity", "1.5"]).cost).toBe("66.67");
  });

  // Save is blocked while Qty is marked and the cost shown was worked out from
  // a valid total and the last valid Qty, so it stays; only a marked total
  // takes the form's cost back.
  it("keeps a filled cost and the earlier one while the quantity is marked", () => {
    const filled = typed(
      ["cost", "9"],
      ["quantity", "3"],
      ["total", "100"],
      ["quantity", "35", QUANTITY],
    );
    expect(filled).toMatchObject({
      cost: "33.33",
      earlierCost: "9",
      line: QUANTITY_NEEDED,
      rewritten: [],
    });
    expect(after(filled, ["quantity", "4"])).toMatchObject({
      cost: "25.00",
      earlierCost: "9",
    });
  });

  // The guard marks a refused comma with no event and lifts its mark at a
  // typed point with none, so each edit brings the marks of every field.
  it("reads the total's mark at an edit of the quantity", () => {
    const worked = typed(["quantity", "3"], ["total", "99"]);
    expect(worked.cost).toBe("33.00");
    // "99," was typed: the comma was refused, and no event told the form.
    const entry = after(worked, ["quantity", "4", TOTAL]);
    expect(entry.cost).toBe("");
    expect(entry.line).toBe("Unit cost cleared.");
  });

  it("reads the quantity's mark at an edit of the total", () => {
    const entry = typed(
      ["quantity", "2"],
      // "2," was typed in Qty; the refused comma fired no event.
      ["total", "100", QUANTITY],
    );
    expect(entry.cost).toBe("");
    expect(entry.line).toBe(QUANTITY_NEEDED);
  });

  it("works out from a total whose mark the guard has since lifted", () => {
    const marked = typed(
      ["quantity", "3"],
      ["total", "99"],
      ["total", "995", TOTAL],
      ["total", "9950", TOTAL],
    );
    // A point typed into 9950 lifted the mark; no event told the form.
    const entry = after(marked, ["quantity", "5"]);
    expect(entry.cost).toBe("1990.00");
    expect(entry.line).toBe("Unit cost 1990.00 × 5 = 9950.00");
  });

  // Typing a unit cost empties the total from code, with no input event, so
  // the form must lift the mark the guard left on it.
  it("hands back the total it cleared", () => {
    const entry = typed(
      ["quantity", "3"],
      ["total", "1000", TOTAL],
      ["cost", "40"],
    );
    expect(entry).toMatchObject({
      cost: "40",
      total: "",
      rewritten: ["total"],
    });
    expect(after(entry, ["total", "100"]).cost).toBe("33.33");
  });

  // A worked-out cost replaces what was typed there, a marked entry too.
  it("hands back the unit cost it wrote", () => {
    const entry = typed(
      ["cost", "15", ["cost"]],
      ["quantity", "4"],
      ["total", "100"],
    );
    expect(entry.cost).toBe("25.00");
    expect(entry.rewritten).toEqual(["cost"]);
  });

  it("hands back nothing when an edit writes no field", () => {
    const worked = typed(["quantity", "4"], ["total", "100"]);
    expect(worked.rewritten).toEqual(["cost"]);
    expect(after(worked, ["quantity", "0"]).rewritten).toEqual([]);
    expect(typed(["total", "100"]).rewritten).toEqual([]);
  });
});

describe("the cost that stood before the form filled it", () => {
  const TOTAL: UnitCostField[] = ["total"];
  // A cost the person typed, then a quantity: nothing is filled yet.
  const own = typed(["cost", "12.00"], ["quantity", "3"]);
  const filled = after(own, ["total", "100"]);

  it("fills over the cost and remembers what stood there", () => {
    expect(filled).toMatchObject({
      cost: "33.33",
      earlierCost: "12.00",
      rewritten: ["cost"],
    });
  });

  it("keeps remembering the same cost as the total and quantity change", () => {
    const edited = after(filled, ["total", "99"], ["quantity", "4"]);
    expect(edited).toMatchObject({ cost: "24.75", earlierCost: "12.00" });
  });

  it("puts the earlier cost back when the total is emptied", () => {
    const entry = after(filled, ["total", ""]);
    expect(entry).toMatchObject({
      cost: "12.00",
      earlierCost: undefined,
      rewritten: ["cost"],
    });
  });

  it("puts it back when the total is marked", () => {
    expect(after(filled, ["total", "1000", TOTAL]).cost).toBe("12.00");
  });

  it("says in the line that the cost was put back", () => {
    const emptied = after(filled, ["total", ""]);
    expect(emptied.line).toBe("Unit cost put back to 12.00.");
    const marked = after(filled, ["total", "1000", TOTAL]);
    expect(marked.line).toBe("Unit cost put back to 12.00.");
  });

  it("gives the put back cost in dollars and cents", () => {
    const saved = after(startUnitCostEntry(12.5), ["quantity", "3"]);
    const entry = after(saved, ["total", "100"], ["total", ""]);
    expect(entry.cost).toBe("12.5");
    expect(entry.line).toBe("Unit cost put back to 12.50.");
  });

  it("says in the line that the cost was cleared when none stood there", () => {
    const entry = typed(["quantity", "3"], ["total", "99"]);
    expect(after(entry, ["total", ""]).line).toBe("Unit cost cleared.");
    expect(after(entry, ["total", "995", TOTAL]).line).toBe(
      "Unit cost cleared.",
    );
  });

  it("drops the note at the next edit and works out again", () => {
    const emptied = after(filled, ["total", ""]);
    expect(after(emptied, ["quantity", "5"]).line).toBe("");
    expect(after(emptied, ["total", "100"]).line).toBe(
      "Unit cost 33.33 × 3 = 99.99 (1 cent rounding)",
    );
  });

  it("says nothing when a restore changes nothing", () => {
    const byHand = after(filled, ["cost", "40"]);
    expect(after(byHand, ["total", ""]).line).toBe("");
    expect(after(byHand, ["total", "1000", TOTAL]).line).toBe("");
    const saved = after(startUnitCostEntry(7.25), ["quantity", "3"]);
    expect(after(saved, ["total", ""]).line).toBe("");
    expect(after(saved, ["total", "100", TOTAL]).line).toBe("");
  });

  it("puts it back at an edit of the quantity that finds the total marked", () => {
    expect(after(filled, ["quantity", "4", TOTAL]).cost).toBe("12.00");
  });

  it("puts back an empty cost when none stood there", () => {
    const entry = typed(["quantity", "3"], ["total", "99"]);
    expect(entry.cost).toBe("33.00");
    expect(after(entry, ["total", "995", TOTAL]).cost).toBe("");
    expect(after(entry, ["total", ""]).cost).toBe("");
  });

  it("takes back a stored cost the same way", () => {
    const saved = after(startUnitCostEntry(12.5), ["quantity", "3"]);
    const entry = after(saved, ["total", "100"]);
    expect(entry.cost).toBe("33.33");
    expect(after(entry, ["total", ""]).cost).toBe("12.5");
  });

  it("fills again from the same earlier cost when the total is retyped", () => {
    const emptied = after(filled, ["total", ""]);
    const again = after(emptied, ["total", "100"]);
    expect(again).toMatchObject({ cost: "33.33", earlierCost: "12.00" });
    expect(after(again, ["total", ""]).cost).toBe("12.00");
  });

  it("puts the earlier cost back for a negative total", () => {
    const entry = after(filled, ["total", "-5"]);
    expect(entry).toMatchObject({
      cost: "12.00",
      earlierCost: undefined,
      line: "Unit cost put back to 12.00.",
    });
  });

  // Typing 1e13 fills 3333333333333.33; one more zero is past the largest
  // cost, and the cost of the shorter total must not stay beside it.
  it("puts the earlier cost back for a valid total past the largest cost", () => {
    const own = typed(["cost", "9"], ["quantity", "3"]);
    const nearly = after(own, ["total", "10000000000000"]);
    expect(nearly).toMatchObject({
      cost: "3333333333333.33",
      earlierCost: "9",
    });
    const entry = after(nearly, ["total", "100000000000000"]);
    expect(entry).toMatchObject({
      cost: "9",
      earlierCost: undefined,
      line: "Unit cost put back to 9.00.",
      rewritten: ["cost"],
    });
    expect(after(entry, ["total", "100"]).earlierCost).toBe("9");
  });

  it("puts the earlier cost back for a quantity too small to divide by", () => {
    const entry = after(filled, ["quantity", "1e-300"]);
    expect(entry).toMatchObject({ cost: "12.00", earlierCost: undefined });
    expect(entry.line).toBe("Unit cost put back to 12.00.");
  });

  it("clears the cost a total past the largest one had filled before it", () => {
    const entry = typed(
      ["quantity", "3"],
      ["total", "10000000000000"],
      ["total", "100000000000000"],
    );
    expect(entry).toMatchObject({ cost: "", line: "Unit cost cleared." });
  });

  it("never replaces a cost typed by hand, and forgets the earlier one", () => {
    const byHand = after(filled, ["cost", "40"]);
    expect(byHand).toMatchObject({
      cost: "40",
      total: "",
      earlierCost: undefined,
    });
    expect(after(byHand, ["total", ""]).cost).toBe("40");
    expect(after(byHand, ["total", "1000", TOTAL]).cost).toBe("40");
    expect(after(byHand, ["quantity", "5", TOTAL]).cost).toBe("40");
  });

  it("does not put back a cost the guard had marked", () => {
    const entry = typed(
      ["cost", "15", ["cost"]],
      ["quantity", "4", ["cost"]],
      ["total", "100", ["cost"]],
    );
    expect(entry).toMatchObject({ cost: "25.00", earlierCost: "" });
    expect(after(entry, ["total", "1000", TOTAL]).cost).toBe("");
  });

  // [stored cost]: what the saved form shows, as the browser reads it back.
  it.each([123.45, 0.1, 0, 1000000, 33.3, 90071992547409.91])(
    "leaves a saved cost of %s as it is until a total is used",
    (stored) => {
      const opened = after(startUnitCostEntry(stored), ["quantity", "7"]);
      expect(opened).toMatchObject({
        cost: String(stored),
        earlierCost: undefined,
        rewritten: [],
      });
      expect(after(opened, ["quantity", "8"], ["total", ""]).cost).toBe(
        String(stored),
      );
      expect(after(opened, ["total", "1000", TOTAL]).cost).toBe(String(stored));
    },
  );
});
