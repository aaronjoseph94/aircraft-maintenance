/**
 * Responsibility: Pins where a calendar day's "more" panel is placed: below,
 *   above near the bottom, clamped to the screen and never negative.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/calendarMore.ts.
 */
import { describe, expect, it } from "vitest";
import {
  MORE_EDGE_PX,
  MORE_GAP_PX,
  placeMorePanel,
  type Box,
} from "./calendarMore";

const VIEWPORT = { width: 1000, height: 800 };
const box = (left: number, top: number, width = 120, height = 44): Box => ({
  left,
  top,
  width,
  height,
});

describe("placeMorePanel", () => {
  it("opens under the button, on the column's left edge and width", () => {
    const p = placeMorePanel(
      box(300, 200),
      box(300, 100, 120, 160),
      150,
      VIEWPORT,
    );
    expect(p).toMatchObject({ above: false, left: 300, width: 120 });
    expect(p.top).toBe(200 + 44 + MORE_GAP_PX);
  });

  it("opens above, its bottom a gap over the button, near the bottom", () => {
    const p = placeMorePanel(
      box(300, 700),
      box(300, 600, 120, 160),
      150,
      VIEWPORT,
    );
    expect(p.above).toBe(true);
    expect(p.top + 150).toBe(700 - MORE_GAP_PX);
  });

  it("stays below when below has more room, and limits its height", () => {
    const p = placeMorePanel(
      box(300, 100),
      box(300, 0, 120, 160),
      900,
      VIEWPORT,
    );
    expect(p.above).toBe(false);
    expect(p.maxHeight).toBe(800 - MORE_EDGE_PX - (100 + 44 + MORE_GAP_PX));
  });

  it("limits the height above too, never past the top edge", () => {
    const p = placeMorePanel(
      box(300, 500),
      box(300, 400, 120, 160),
      900,
      VIEWPORT,
    );
    expect(p.above).toBe(true);
    expect(p.maxHeight).toBe(500 - MORE_GAP_PX - MORE_EDGE_PX);
    expect(p.top).toBe(MORE_EDGE_PX);
  });

  it("clamps to the left and right edges", () => {
    const left = placeMorePanel(
      box(2, 100),
      box(2, 0, 120, 160),
      100,
      VIEWPORT,
    );
    expect(left.left).toBe(MORE_EDGE_PX);
    const right = placeMorePanel(
      box(950, 100),
      box(950, 0, 120, 160),
      100,
      VIEWPORT,
    );
    expect(right.left + right.width).toBe(VIEWPORT.width - MORE_EDGE_PX);
  });

  it("never returns a negative size", () => {
    const tiny = { width: 10, height: 20 };
    const p = placeMorePanel(box(0, 10, 50), box(0, 0, 50, 60), 100, tiny);
    expect(p.width).toBeGreaterThanOrEqual(0);
    expect(p.maxHeight).toBeGreaterThanOrEqual(0);
  });
});
