/**
 * Responsibility: Draws the shared charts' plots (bars and donut) with
 *   Recharts, themed only through the design tokens.
 * Layer: UI. Presentational; loaded on demand by ./charts.tsx, the only
 *   module that may import this one.
 * Dependencies: react, recharts, ./chartData.ts.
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
  type TooltipContentProps,
} from "recharts";
import {
  chartColor,
  drawnSlices,
  type ChartFormat,
  type ChartSeries,
  type ChartSlice,
} from "./chartData";

/** What a bar plot draws: flat rows from `plotRows` and its series. */
export type PlotProps = {
  rows: Record<string, string | number>[];
  series: readonly ChartSeries[];
  format: ChartFormat;
  /** Keeps axis ticks to whole numbers, for counts. */
  wholeNumbers?: boolean;
};

// SPEC rule 11: entry motion only for a mouse, and never against the
// reduced-motion preference.
const ENTRY_MOTION_QUERY =
  "(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)";
const ENTRY_MS = 700;
const AXIS_TICK = { fill: "var(--chart-axis)", fontSize: 12 };
const PLOT_MARGIN = { top: 8, right: 8, bottom: 0, left: 0 };
const Y_AXIS_WIDTH = 44;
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
  stacked,
}: PlotProps & { stacked: boolean }) {
  const animate = entryMotionAllowed();
  const top = series.length - 1;
  return (
    <WhenSized>
      <BarChart data={rows} margin={PLOT_MARGIN} accessibilityLayer={false}>
        {axes(format, wholeNumbers)}
        <Tooltip
          content={tipContent(format)}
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
 * share of 0 draws nothing.
 */
export function DonutPlot({
  slices,
  format,
}: {
  slices: readonly ChartSlice[];
  format: ChartFormat;
}) {
  const data = drawnSlices(slices).map(({ color, ...slice }) => ({
    ...slice,
    fill: color,
  }));
  return (
    <WhenSized>
      <PieChart accessibilityLayer={false}>
        <Tooltip content={tipContent(format)} />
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
function WhenSized({ children }: { children: ReactElement }) {
  const frame = useRef<HTMLDivElement>(null);
  const [sized, setSized] = useState(false);
  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    const observer = new ResizeObserver(() =>
      setSized(el.clientWidth > 0 && el.clientHeight > 0),
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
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

function axes(format: ChartFormat, wholeNumbers = false): ReactNode {
  return (
    <>
      <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
      <XAxis
        dataKey="label"
        tick={AXIS_TICK}
        axisLine={false}
        tickLine={false}
        tickMargin={8}
      />
      <YAxis
        tick={AXIS_TICK}
        axisLine={false}
        tickLine={false}
        tickFormatter={format}
        allowDecimals={!wholeNumbers}
        width={Y_AXIS_WIDTH}
      />
    </>
  );
}

type TipProps = Pick<TooltipContentProps, "active" | "payload" | "label">;

function tipContent(format: ChartFormat) {
  return ({ active, payload, label }: TipProps) => (
    <PlotTip active={active} payload={payload} label={label} format={format} />
  );
}

// The hover card: the category, then each series with its colour and value.
function PlotTip({
  active,
  payload,
  label,
  format,
}: TipProps & { format: ChartFormat }) {
  if (!active || !payload.length) return null;
  return (
    <div className="ds-chart-tip">
      {label !== undefined && <strong>{label}</strong>}
      {payload.map((entry) => (
        <span key={`${entry.dataKey}-${entry.name}`}>
          <i style={{ background: entry.color ?? entry.payload?.fill }} />
          {entry.name}
          <b>{format(Number(entry.value))}</b>
        </span>
      ))}
    </div>
  );
}

function entryMotionAllowed(): boolean {
  return window.matchMedia(ENTRY_MOTION_QUERY).matches;
}
