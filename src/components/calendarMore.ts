/**
 * Responsibility: Decides where a calendar day's "more" panel sits on screen.
 * Layer: UI. Pure arithmetic on boxes in viewport pixels; no DOM reads.
 * Dependencies: none.
 *
 * The panel is as wide as the day's column and opens under its button. Near
 * the bottom of the screen it opens above instead, so a day in the last week
 * is never covered by its own panel or pushed off the page.
 */

/** Gap between the button and the panel it opens. */
export const MORE_GAP_PX = 4;
/** The least space kept between the panel and a screen edge. */
export const MORE_EDGE_PX = 8;

/** A rectangle in viewport pixels. */
export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** The visible width and height of the viewport. */
export interface Size {
  width: number;
  height: number;
}

/** Where the "more" panel goes, in viewport pixels. */
export interface MorePlacement {
  top: number;
  left: number;
  width: number;
  /** The room the panel has; a longer list scrolls inside it. */
  maxHeight: number;
  above: boolean;
}

/**
 * Places a day's "more" panel under its button, or above it near the bottom
 * of the screen.
 *
 * @param anchor - The button's box.
 * @param column - The day cell's box (left and width are used).
 * @param panelHeight - The panel's natural height.
 * @param viewport - The visible width and height.
 * @returns The panel's position, width and height limit. It opens above only
 *   when it does not fit below and the button has more room above than below.
 *   No size is negative.
 */
export function placeMorePanel(
  anchor: Box,
  column: Box,
  panelHeight: number,
  viewport: Size,
): MorePlacement {
  const width = Math.max(
    0,
    Math.min(column.width, viewport.width - 2 * MORE_EDGE_PX),
  );
  const left = Math.max(
    MORE_EDGE_PX,
    Math.min(column.left, viewport.width - MORE_EDGE_PX - width),
  );
  const roomBelow =
    viewport.height - MORE_EDGE_PX - (anchor.top + anchor.height + MORE_GAP_PX);
  const roomAbove = anchor.top - MORE_GAP_PX - MORE_EDGE_PX;
  const above = panelHeight > roomBelow && roomAbove > roomBelow;
  const maxHeight = Math.max(0, above ? roomAbove : roomBelow);
  const top = above
    ? anchor.top - MORE_GAP_PX - Math.min(panelHeight, maxHeight)
    : anchor.top + anchor.height + MORE_GAP_PX;
  return { top, left, width, maxHeight, above };
}
