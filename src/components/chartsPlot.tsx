/**
 * Responsibility: Draws the shared charts' plots (bars and donut) with
 *   Recharts, themed only through the design tokens.
 * Layer: UI. Presentational; loaded on demand by ./charts.tsx, the only
 *   module that may import this one.
 * Dependencies: react, recharts, ./chartData.ts, ./chartsTip.tsx.
 *
 * Recharts and its d3 and state libraries are about a third of a megabyte,
 * so they live in this chunk and never in the first load. The plots are
 * hidden from screen readers: charts.tsx renders the text alternative.
 */
import {
  useEffect,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
  type RefObject,
} from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  AXIS_FONT_PX,
  AXIS_LABEL_GAP_PX,
  chartColor,
  drawnSlices,
  type ChartFormat,
  type ChartSeries,
  type ChartSlice,
} from "./chartData";
import { PlotTip } from "./chartsTip";

/** What a bar plot draws: flat rows from `plotRows` and its series. */
export type PlotProps = {
  rows: Record<string, string | number>[];
  series: readonly ChartSeries[];
  format: ChartFormat;
  /** Keeps axis ticks to whole numbers, for counts. */
  wholeNumbers?: boolean;
  /** The value axis width from `valueAxisWidth`, so its labels fit. */
  axisWidth: number;
};

// SPEC rule 11: entry motion only for a mouse, and never against the
// reduced-motion preference.
const ENTRY_MOTION_QUERY =
  "(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)";
const ENTRY_MS = 300;
const AXIS_TICK = { fill: "var(--chart-axis)", fontSize: AXIS_FONT_PX };
// The top value label is centred on the top grid line, so half of it rises
// above the plot; 14px leaves it clear of the frame's edge.
const PLOT_MARGIN = { top: 14, right: 8, bottom: 0, left: 0 };
// The chart library keeps a hidden 6px tick even with `tickLine={false}`, so
// the gap between labels and plot is set through `tickSize={0}` and a
// `tickMargin` of `AXIS_LABEL_GAP_PX`.
const CATEGORY_LABEL_GAP = 12;
const CATEGORY_MIN_TICK_GAP = 16;
const MAX_BAR_WIDTH = 36;
const BAR_TOP_RADIUS: [number, number, number, number] = [6, 6, 0, 0];
// A slim ring keeps the bright status fills calm beside the legend.
const DONUT_HOLE = "74%";
// Card-coloured gaps part the segments, so neighbours need no contrast.
const DONUT_GAP = 2;
// 12 o'clock, clockwise: how people read a share ring.
const DONUT_START_DEG = 90;
const DONUT_END_DEG = -270;

/**
 * Vertical bars, grouped side by side or stacked.
 *
 * @param props.stacked - Stacks the series; only the last series' bars are
 *   rounded then, as the top of the stack.
 */
export function BarPlot({
  rows,
  series,
  format,
  wholeNumbers,
  axisWidth,
  stacked,
}: PlotProps & { stacked: boolean }) {
  const animate = entryMotionAllowed();
  const top = series.length - 1;
  const frame = useRef<HTMLDivElement>(null);
  // What the value axis and the margins take from the plot's width; the
  // category columns share the rest.
  const columnWidth = (plotWidth: number) =>
    (plotWidth - axisWidth - PLOT_MARGIN.left - PLOT_MARGIN.right) /
    rows.length;
  return (
    <WhenSized frame={frame}>
      <BarChart data={rows} margin={PLOT_MARGIN} accessibilityLayer={false}>
        {axes(format, axisWidth, wholeNumbers)}
        <Tooltip
          content={
            <PlotTip format={format} frame={frame} columnWidth={columnWidth} />
          }
          cursor={{ fill: "var(--chart-cursor)" }}
        />
        {series.map((s, i) => (
          <Bar
            key={s.key}
            dataKey={s.key}
            name={s.label}
            fill={chartColor(s.tone, i)}
            stackId={stacked ? "stack" : undefined}
            radius={!stacked || i === top ? BAR_TOP_RADIUS : undefined}
            maxBarSize={MAX_BAR_WIDTH}
            isAnimationActive={animate}
            animationDuration={ENTRY_MS}
          />
        ))}
      </BarChart>
    </WhenSized>
  );
}

/**
 * A ring of shares, read clockwise from 12 o'clock in the order given; a
 * share of 0 draws nothing. It has no hover card: the legend beside it
 * already lists every part with its value and share.
 */
export function DonutPlot({ slices }: { slices: readonly ChartSlice[] }) {
  const data = drawnSlices(slices).map(({ color, ...slice }) => ({
    ...slice,
    fill: color,
  }));
  return (
    <WhenSized>
      <PieChart accessibilityLayer={false}>
        <Pie
          data={data}
          dataKey="value"
          nameKey="label"
          innerRadius={DONUT_HOLE}
          outerRadius="100%"
          startAngle={DONUT_START_DEG}
          endAngle={DONUT_END_DEG}
          stroke="var(--surface)"
          strokeWidth={DONUT_GAP}
          isAnimationActive={entryMotionAllowed()}
          animationDuration={ENTRY_MS}
        />
      </PieChart>
    </WhenSized>
  );
}

// A plot hidden on phones (display: none) or not yet laid out has no size;
// Recharts warns "width(0) and height(0)" for it. Draw it once it has one.
// A plot with a hover card passes `frame`, which the card is placed from.
function WhenSized({
  children,
  frame: given,
}: {
  children: ReactElement;
  frame?: RefObject<HTMLDivElement | null>;
}) {
  const own = useRef<HTMLDivElement>(null);
  const frame = given ?? own;
  const [sized, setSized] = useState(false);
  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    const observer = new ResizeObserver(() =>
      setSized(el.clientWidth > 0 && el.clientHeight > 0),
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [frame]);
  return (
    <div ref={frame} className="ds-plot-frame">
      {sized && (
        <ResponsiveContainer width="100%" height="100%">
          {children}
        </ResponsiveContainer>
      )}
    </div>
  );
}

function axes(
  format: ChartFormat,
  axisWidth: number,
  wholeNumbers = false,
): ReactNode {
  return (
    <>
      <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
      <XAxis
        dataKey="label"
        tick={AXIS_TICK}
        axisLine={false}
        tickLine={false}
        tickMargin={CATEGORY_LABEL_GAP}
        minTickGap={CATEGORY_MIN_TICK_GAP}
      />
      <YAxis
        tick={AXIS_TICK}
        axisLine={false}
        tickLine={false}
        tickSize={0}
        tickMargin={AXIS_LABEL_GAP_PX}
        tickFormatter={format}
        allowDecimals={!wholeNumbers}
        width={axisWidth}
      />
    </>
  );
}

function entryMotionAllowed(): boolean {
  return window.matchMedia(ENTRY_MOTION_QUERY).matches;
}
