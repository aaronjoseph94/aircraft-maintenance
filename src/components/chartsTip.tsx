/**
 * Responsibility: The hover card of the shared plots: what it lists, and
 *   placing it beside the column it describes.
 * Layer: UI. Presentational; part of the on-demand plot chunk, imported only
 *   by ./chartsPlot.tsx.
 * Dependencies: react, recharts (types), ./chartData.ts.
 *
 * The card is a popover the app places itself. Left to the chart library it
 * stays inside the chart's box, where the chart's frame cut its shadow off
 * and a dialog's edge clipped it. A popover
 * is drawn in the top layer, above everything, dialogs included.
 */
import { useLayoutEffect, useRef, type RefObject } from "react";
import type { TooltipContentProps } from "recharts";
import { tipPosition, type ChartFormat, type TipPlacement } from "./chartData";

/** What a plot tells its hover card about itself. */
export type TipPlot = {
  format: ChartFormat;
  /** The plot's element: the card is placed from where it is on screen. */
  frame: RefObject<HTMLElement | null>;
  /**
   * The width of one category's column in a plot this wide. With it the card
   * sits beside the hovered column; without it, above the whole plot.
   */
  columnWidth?: (plotWidth: number) => number;
};

type Hovered = Pick<
  TooltipContentProps,
  "active" | "payload" | "label" | "coordinate"
>;
type Pointer = NonNullable<Hovered["coordinate"]>;

/**
 * A plot's hover card. Pass it as the `content` of the plot's Tooltip, which
 * adds what the pointer is on.
 *
 * @returns Nothing until the pointer is on a bar or slice, then a card in
 *   the top layer: the category and each series with its colour and value.
 *   It stays inside the library's tooltip element, so Escape hides it as the
 *   library hides that element.
 */
export function PlotTip({
  active,
  payload,
  label,
  coordinate,
  format,
  frame,
  columnWidth,
}: TipPlot & Partial<Hovered>) {
  const card = usePlacedCard(frame, coordinate, columnWidth);
  if (!active || !payload?.length) return null;
  // The plots are hidden from screen readers; so is their card.
  return (
    <div ref={card} className="ds-chart-tip" popover="manual" aria-hidden>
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

// Opens the card and keeps it on its plot. A layout effect with no
// dependency list: the card is placed before every paint, from the pointer's
// latest position. It is then re-placed each frame while it shows, because
// the card is fixed to the window and the plot can move under a still
// pointer without a scroll: a card rising in, a strip above it settling, a
// web font arriving. A stale card covered the bars it describes.
function usePlacedCard(
  frame: TipPlot["frame"],
  pointer: Pointer | undefined,
  columnWidth: TipPlot["columnWidth"],
) {
  const card = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const shown = card.current;
    // Browsers from before 2024 have no popovers: there the library keeps
    // placing the card inside the chart.
    if (!shown || !("showPopover" in shown)) return;
    let nextFrame = 0;
    const follow = () => {
      const plot = frame.current?.getBoundingClientRect();
      if (plot) moveCard(shown, plot, pointer, columnWidth);
      nextFrame = requestAnimationFrame(follow);
    };
    if (!shown.matches(":popover-open")) shown.showPopover();
    follow();
    return () => cancelAnimationFrame(nextFrame);
  });
  return card;
}

// Rectangles are measured in screen pixels. The library's pointer, the
// plot's column width and the card's `left` and `top` are in the page's own
// pixels, which the "Larger text" setting zooms (as in TermTip.tsx).
function moveCard(
  card: HTMLElement,
  plot: DOMRect,
  pointer: Pointer | undefined,
  columnWidth: TipPlot["columnWidth"],
): void {
  const zoom = parseFloat(getComputedStyle(document.documentElement).zoom) || 1;
  const { width, height } = card.getBoundingClientRect();
  const spot = tipPosition({
    ...describedPart(plot, zoom, pointer, columnWidth),
    card: { width, height },
    viewport: { width: window.innerWidth, height: window.innerHeight },
  });
  card.style.left = `${spot.left / zoom}px`;
  card.style.top = `${spot.top / zoom}px`;
}

function describedPart(
  plot: DOMRect,
  zoom: number,
  pointer: Pointer | undefined,
  columnWidth: TipPlot["columnWidth"],
): Pick<TipPlacement, "clear" | "beside"> {
  // Before the library reports a pointer, keep the card off the whole plot.
  if (!columnWidth || !pointer) return { clear: plot };
  const centre = plot.left + pointer.x * zoom;
  const half = (columnWidth(plot.width / zoom) * zoom) / 2;
  return {
    clear: { ...plot.toJSON(), left: centre - half, right: centre + half },
    beside: plot.top + pointer.y * zoom,
  };
}
