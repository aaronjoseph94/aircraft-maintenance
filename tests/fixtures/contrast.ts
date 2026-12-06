/**
 * Responsibility: WCAG 2.2 contrast arithmetic for specs that sample colours
 *   from a page or from its screenshots.
 * Layer: Test. Fixture for the Playwright specs; pure functions, no browser.
 * Dependencies: none.
 */

/** An sRGB colour as red, green and blue channels, each 0 to 255. */
export type Rgb = readonly [red: number, green: number, blue: number];

const CHANNEL_PATTERN = /\d+(\.\d+)?/g;
const CHANNEL_COUNT = 3;
const LINEAR_CUTOFF = 0.04045;
const FLARE = 0.05;

/**
 * Reads the channels of a browser-computed `rgb()` or `rgba()` colour. The
 * alpha, if any, is ignored: sample opaque colours.
 *
 * @param css - A computed colour, such as `rgb(255, 255, 255)`.
 * @throws Error naming `css` when it holds fewer than three channels.
 */
export function parseRgb(css: string): Rgb {
  const channels = css.match(CHANNEL_PATTERN)?.slice(0, CHANNEL_COUNT);
  if (channels?.length !== CHANNEL_COUNT)
    throw new Error(`Not an rgb() colour: ${css}`);
  const [red, green, blue] = channels.map(Number);
  return [red, green, blue];
}

/**
 * The WCAG contrast ratio of two colours, from 1 (identical) to 21.
 *
 * @param a - One colour.
 * @param b - The other; the order does not matter.
 */
export function contrastRatio(a: Rgb, b: Rgb): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + FLARE) / (dark + FLARE);
}

// The constants are those of the WCAG 2.2 definition of relative luminance.
function luminance([red, green, blue]: Rgb): number {
  const [r, g, b] = [red, green, blue].map((channel) => {
    const level = channel / 255;
    return level <= LINEAR_CUTOFF
      ? level / 12.92
      : ((level + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
