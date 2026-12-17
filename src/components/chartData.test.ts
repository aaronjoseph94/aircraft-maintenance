/**
 * Responsibility: Pins the chart data helpers: colour cycling, the text
 *   table, shares of a whole and the meter's clamp.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/chartData.ts.
 */
// @vitest-environment node
import { describe, expect, it } from "vitest";
import { formatDollars } from "./CostCharts";
import {
  chartColor,
  chartTable,
  drawnSlices,
  formatChartHours,
  meterPercent,
  plotRows,
  shares,
  tipPosition,
  valueAxisWidth,
  type ChartRow,
  type ChartSeries,
} from "./chartData";

const SERIES: ChartSeries[] = [
  { key: "hours", label: "Flight hours" },
  { key: "landings", label: "Landings" },
];
const ROWS: ChartRow[] = [
  { label: "Sep", values: { hours: 12.5, landings: 9 } },
  { label: "Oct", values: { hours: 8 } },
  { label: "Nov", values: { hours: Number.NaN, landings: 4 } },
];
const oneDecimal = (n: number) => n.toFixed(1);

describe("chartColor", () => {
  it("uses a tone when given and otherwise cycles the five-colour palette", () => {
    expect(chartColor("2", 0)).toBe("var(--chart-2)");
    expect(chartColor(undefined, 0)).toBe("var(--chart-1)");
    expect(chartColor(undefined, 4)).toBe("var(--chart-5)");
    expect(chartColor(undefined, 5)).toBe("var(--chart-1)");
  });

  // The status text colours are too dark to fill a ring or a bar.
  it("fills status data with the chart status tokens, not the text ones", () => {
    expect(chartColor("slate", 0)).toBe("var(--chart-slate)");
    expect(chartColor("good", 0)).toBe("var(--chart-good)");
    expect(chartColor("warn", 0)).toBe("var(--chart-warn)");
    expect(chartColor("danger", 0)).toBe("var(--chart-danger)");
  });
});

describe("drawnSlices", () => {
  it("drops parts of zero or less, keeping each part's colour by position", () => {
    expect(
      drawnSlices([
        { label: "Overdue", value: 0, tone: "danger" },
        { label: "Labor", value: 2 },
        { label: "Lost", value: -1 },
        { label: "Parts", value: Number.NaN },
        { label: "Other", value: 3 },
      ]),
    ).toEqual([
      { label: "Labor", value: 2, color: "var(--chart-2)" },
      { label: "Other", value: 3, color: "var(--chart-5)" },
    ]);
  });
});

describe("chartTable", () => {
  it("lists rows in order with formatted values, reading a gap as 0", () => {
    expect(chartTable(ROWS, SERIES, oneDecimal, "Month")).toEqual({
      head: ["Month", "Flight hours", "Landings"],
      body: [
        ["Sep", "12.5", "9.0"],
        ["Oct", "8.0", "0.0"],
        ["Nov", "0.0", "4.0"],
      ],
    });
  });
});

describe("plotRows", () => {
  it("flattens each row to its label and one number per series", () => {
    expect(plotRows(ROWS, SERIES)).toEqual([
      { label: "Sep", hours: 12.5, landings: 9 },
      { label: "Oct", hours: 8, landings: 0 },
      { label: "Nov", hours: 0, landings: 4 },
    ]);
  });
});

describe("shares", () => {
  it("gives each value's percent of the total to one decimal, in order", () => {
    expect(shares([3, 1])).toEqual([75, 25]);
    expect(shares([1, 1, 1])).toEqual([33.3, 33.3, 33.3]);
  });

  it("counts negative and non-finite values as nothing", () => {
    expect(shares([2, -5, Number.NaN, 2])).toEqual([50, 0, 0, 50]);
    expect(shares([0, 0])).toEqual([0, 0]);
    expect(shares([])).toEqual([]);
  });
});

describe("meterPercent", () => {
  it("clamps to 0–100 and rounds to a whole percent", () => {
    expect(meterPercent(8.8, 100)).toBe(9);
    expect(meterPercent(150, 100)).toBe(100);
    expect(meterPercent(-3, 100)).toBe(0);
  });

  it("is 0 without a usable maximum or value", () => {
    expect(meterPercent(5, 0)).toBe(0);
    expect(meterPercent(Number.NaN, 10)).toBe(0);
    expect(meterPercent(5, Number.POSITIVE_INFINITY)).toBe(0);
  });
});

describe("tipPosition", () => {
  const card = { width: 120, height: 40 };
  const viewport = { width: 1000, height: 800 };
  const ring = { left: 300, top: 400, right: 448, bottom: 548 };
  const column = { left: 480, top: 200, right: 520, bottom: 420 };

  it("centres the card above what it describes, 10px clear of it", () => {
    expect(tipPosition({ clear: ring, card, viewport })).toEqual({
      left: 314,
      top: 350,
    });
  });

  it("drops below when there is no room above", () => {
    const high = { ...ring, top: 30, bottom: 178 };
    expect(tipPosition({ clear: high, card, viewport })).toEqual({
      left: 314,
      top: 188,
    });
  });

  it("puts the card right of a column, level with the pointer", () => {
    expect(tipPosition({ clear: column, beside: 300, card, viewport })).toEqual(
      { left: 530, top: 280 },
    );
  });

  it("takes the left side when the right would leave the window", () => {
    const last = { ...column, left: 880, right: 920 };
    expect(tipPosition({ clear: last, beside: 300, card, viewport })).toEqual({
      left: 750,
      top: 280,
    });
  });

  it("goes above a column with no room on either side, as on a phone", () => {
    const phone = { width: 360, height: 640 };
    const middle = { ...column, left: 150, right: 190 };
    const wide = { width: 190, height: 40 };
    expect(
      tipPosition({ clear: middle, beside: 300, card: wide, viewport: phone }),
    ).toEqual({ left: 75, top: 150 });
  });

  it("stays 8px inside the window's edges", () => {
    const corner = { left: 0, top: 400, right: 60, bottom: 460 };
    expect(tipPosition({ clear: corner, card, viewport })).toEqual({
      left: 8,
      top: 350,
    });
    expect(tipPosition({ clear: column, beside: 795, card, viewport })).toEqual(
      { left: 530, top: 752 },
    );
  });
});

describe("formatChartHours", () => {
  it("joins the unit with a no-break space so a label never wraps", () => {
    expect(formatChartHours(60)).toBe("60.0\u00a0h");
    expect(formatChartHours(60)).not.toContain(" ");
  });
});

describe("valueAxisWidth", () => {
  const hoursSeries: ChartSeries[] = [
    { key: "a", label: "A" },
    { key: "b", label: "B" },
  ];
  const row = (a: number, b = 0): ChartRow => ({
    label: "x",
    values: { a, b },
  });
  const wide = (rows: ChartRow[], opts = {}) =>
    valueAxisWidth(rows, hoursSeries, formatChartHours, opts);
  const dollars = (n: number) => `$${n.toFixed(2)}`;

  it("sizes twice the peak: a 54.4 h peak shows 108.8 h, 63px", () => {
    expect(wide([row(54.4), row(10)])).toBe(63);
  });

  it("sizes a stacked chart from the largest row sum, so it is wider", () => {
    const rows = [row(40, 40)];
    expect(wide(rows)).toBe(55);
    expect(wide(rows, { stacked: true })).toBe(63);
  });

  it("also sizes the fractional tick of a small axis, longest wins", () => {
    expect(valueAxisWidth([row(3.8)], hoursSeries, dollars)).toBe(48);
  });

  it("skips the fractional tick for whole numbers", () => {
    // Only a fractional tick gets the long suffix.
    const count = (n: number) => (Number.isInteger(n) ? `${n}` : `${n} items`);
    const rows = [row(3)];
    expect(valueAxisWidth(rows, hoursSeries, count)).toBe(85);
    expect(
      valueAxisWidth(rows, hoursSeries, count, { wholeNumbers: true }),
    ).toBe(40);
  });

  it("is 40 with no rows or only zeros when no fractional label is longer", () => {
    expect(valueAxisWidth([], hoursSeries, oneDecimal)).toBe(40);
    expect(valueAxisWidth([row(0)], hoursSeries, oneDecimal)).toBe(40);
  });

  // The real formatters write "0.9 h" and "$0.95" for the small-axis sample,
  // five characters, so an empty or all-zero chart is 48, not 40.
  it("is 48 with no rows or only zeros for the real hours and dollar labels", () => {
    expect(wide([])).toBe(48);
    expect(wide([row(0)])).toBe(48);
    expect(valueAxisWidth([], hoursSeries, formatDollars)).toBe(48);
  });

  it("sizes a $3.00 peak by its fractional label: $6 is shorter than $0.95", () => {
    expect(valueAxisWidth([row(3)], hoursSeries, formatDollars)).toBe(48);
    expect(valueAxisWidth([row(3.8)], hoursSeries, formatDollars)).toBe(48);
  });

  it("sizes a large dollar peak from its comma-grouped label", () => {
    expect(valueAxisWidth([row(98885.43)], hoursSeries, formatDollars)).toBe(
      93,
    );
  });

  it("ignores keys that are not series", () => {
    const stray: ChartRow = { label: "x", values: { a: 1, other: 5000 } };
    expect(wide([stray])).toBe(wide([row(1)]));
  });

  it("counts a negative value as 0, so it cannot lower a stacked sum", () => {
    expect(wide([row(-900, 50)], { stacked: true })).toBe(
      wide([row(0, 50)], { stacked: true }),
    );
    expect(wide([row(40, -900)], { stacked: true })).toBe(
      wide([row(40, 0)], { stacked: true }),
    );
  });

  it("counts a non-finite value as 0 instead of sizing 'Infinity h'", () => {
    expect(wide([row(Number.POSITIVE_INFINITY)])).toBe(48);
    expect(wide([row(Number.NaN, 20)])).toBe(wide([row(0, 20)]));
  });
});
