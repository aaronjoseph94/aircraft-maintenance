/**
 * Responsibility: The pure data shaping behind the shared charts: series
 *   colours, the text table that stands in for a chart, shares of a whole,
 *   the rows the plotting library reads, and where a hover card sits.
 * Layer: UI. Pure functions; no React, no browser, no chart library.
 * Dependencies: none.
 */

/**
 * A series colour: "1" to "5" are the chart palette (cobalt first, then
 * lighter and darker blues and two greys); slate, good, warn and danger are
 * the status fills, for data that is a status and nothing else. A status
 * that only means "on track" takes cobalt ("1"), one not yet started takes
 * slate; green is for airworthy or done.
 */
export type ChartTone =
  "1" | "2" | "3" | "4" | "5" | "slate" | "good" | "warn" | "danger";

/** One measured thing across the chart, such as "Flight hours". */
export type ChartSeries = { key: string; label: string; tone?: ChartTone };

/** One position on the category axis, with a value for each series key. */
export type ChartRow = { label: string; values: Record<string, number> };

/** One part of a whole, for a Donut or a StackedBar. */
export type ChartSlice = { label: string; value: number; tone?: ChartTone };

/** Formats a value for axes, tooltips and the text alternative. */
export type ChartFormat = (value: number) => string;

/** A rectangle in the window, in CSS pixels from its top-left corner. */
export type ChartBox = {
  left: number;
  top: number;
  right: number;
  bottom: number;
};

/** What `tipPosition` needs to place a hover card; all in window pixels. */
export type TipPlacement = {
  /** What the card must not cover: a ring, or the hovered column. */
  clear: ChartBox;
  /**
   * The pointer's height. With it the card sits beside `clear`, centred on
   * this height; without it, above `clear`.
   */
  beside?: number;
  /** The card's measured size. */
  card: { width: number; height: number };
  /** The window's inner size. */
  viewport: { width: number; height: number };
};

const PALETTE: readonly ChartTone[] = ["1", "2", "3", "4", "5"];
const TONE_COLOR: Record<ChartTone, string> = {
  "1": "var(--chart-1)",
  "2": "var(--chart-2)",
  "3": "var(--chart-3)",
  "4": "var(--chart-4)",
  "5": "var(--chart-5)",
  slate: "var(--chart-slate)",
  good: "var(--chart-good)",
  warn: "var(--chart-warn)",
  danger: "var(--chart-danger)",
};
const PERCENT = 100;
// Shares are shown to a tenth of a percent.
const SHARE_PRECISION = 10;
// A hover card's distance from what it describes, and from the window's edge.
const TIP_GAP = 10;
const TIP_EDGE = 8;

/**
 * The CSS colour of a series or slice.
 *
 * @param tone - Its own tone, when it has one.
 * @param index - Its position; without a tone the palette repeats from "1"
 *   every five positions.
 * @returns A `var(--…)` token reference, so both themes follow.
 */
export function chartColor(tone: ChartTone | undefined, index: number): string {
  return TONE_COLOR[tone ?? PALETTE[index % PALETTE.length]];
}

/**
 * The parts of a whole that a ring or bar draws, each with its colour.
 *
 * @param slices - In drawing order; a part without a tone takes its
 *   position's palette colour, as in the legend.
 * @returns The parts above 0, in order. A part of 0 keeps its legend line but
 *   draws nothing, not even a gap.
 */
export function drawnSlices(
  slices: readonly ChartSlice[],
): { label: string; value: number; color: string }[] {
  return slices
    .map((slice, i) => ({
      label: slice.label,
      value: finite(slice.value),
      color: chartColor(slice.tone, i),
    }))
    .filter((slice) => slice.value > 0);
}

/**
 * The chart's data as a text table, for screen readers and for the view
 * shown when the plot cannot load.
 *
 * @returns `head`: the category heading then each series label, in order.
 *   `body`: one line per row in the order given, its label then each
 *   formatted value; a value the row lacks reads as 0.
 */
export function chartTable(
  rows: readonly ChartRow[],
  series: readonly ChartSeries[],
  format: ChartFormat,
  categoryLabel: string,
): { head: string[]; body: string[][] } {
  return {
    head: [categoryLabel, ...series.map((s) => s.label)],
    body: rows.map((row) => [
      row.label,
      ...series.map((s) => format(finite(row.values[s.key]))),
    ]),
  };
}

/**
 * The rows in the flat shape the plotting library reads: `label` plus one
 * property per series key.
 *
 * @returns One object per row, in order; missing or non-finite values are 0.
 */
export function plotRows(
  rows: readonly ChartRow[],
  series: readonly ChartSeries[],
): Record<string, string | number>[] {
  return rows.map((row) => ({
    label: row.label,
    ...Object.fromEntries(
      series.map((s) => [s.key, finite(row.values[s.key])]),
    ),
  }));
}

/**
 * Each value's share of the total, in percent.
 *
 * @returns One share per value, in order, to a tenth of a percent. Negative
 *   and non-finite values count as 0; when nothing is left every share is 0.
 */
export function shares(values: readonly number[]): number[] {
  const amounts = values.map((v) => Math.max(0, finite(v)));
  const total = amounts.reduce((sum, v) => sum + v, 0);
  if (total === 0) return amounts.map(() => 0);
  return amounts.map(
    (v) =>
      Math.round((v / total) * PERCENT * SHARE_PRECISION) / SHARE_PRECISION,
  );
}

/**
 * How full a meter is.
 *
 * @returns `value / max` in percent, clamped to 0–100 and rounded to a whole
 *   number; 0 when either is not finite or `max` is not above 0.
 */
export function meterPercent(value: number, max: number): number {
  if (!Number.isFinite(value) || !Number.isFinite(max) || max <= 0) return 0;
  return Math.round(Math.min(1, Math.max(0, value / max)) * PERCENT);
}

/**
 * Where a chart's hover card sits: clear of what it describes whenever the
 * window has room, and always inside the window.
 *
 * @returns The card's top-left corner, 10px from `clear` and at least 8px
 *   inside the window. Beside a column it is right of it, else left of it;
 *   with no room on either side, and for a ring, it is centred above
 *   `clear`, else below it.
 */
export function tipPosition(placement: TipPlacement): TipCorner {
  const { beside, card, viewport } = placement;
  const left = beside === undefined ? undefined : leftBeside(placement);
  if (beside === undefined || left === undefined) return centredOver(placement);
  const top = beside - card.height / 2;
  return { left, top: keepInside(top, card.height, viewport.height) };
}

type TipCorner = { left: number; top: number };

function centredOver({ clear, card, viewport }: TipPlacement): TipCorner {
  const left = (clear.left + clear.right) / 2 - card.width / 2;
  const above = clear.top - TIP_GAP - card.height;
  const top = above >= TIP_EDGE ? above : clear.bottom + TIP_GAP;
  return {
    left: keepInside(left, card.width, viewport.width),
    top: keepInside(top, card.height, viewport.height),
  };
}

// The card's left edge on the side of `clear` that has room for it.
function leftBeside({ clear, card, viewport }: TipPlacement) {
  const right = clear.right + TIP_GAP;
  if (right + card.width <= viewport.width - TIP_EDGE) return right;
  const left = clear.left - TIP_GAP - card.width;
  return left >= TIP_EDGE ? left : undefined;
}

function keepInside(start: number, size: number, limit: number): number {
  return Math.max(TIP_EDGE, Math.min(start, limit - TIP_EDGE - size));
}

function finite(value: number | undefined): number {
  return value !== undefined && Number.isFinite(value) ? value : 0;
}
