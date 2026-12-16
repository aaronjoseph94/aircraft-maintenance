/**
 * Responsibility: Each accent preset's colours in the light and dark themes,
 *   and the WCAG contrast and HSL maths that checks them.
 * Layer: Domain. Pure data and functions; no I/O, no React.
 * Dependencies: ./branding (AccentId).
 *
 * src/styles/tokens.css holds the same values as CSS custom properties; a
 * test keeps the two equal. The accent is used in the app only, never in
 * PDFs, email or the manifest's theme_color.
 */
import type { AccentId } from "./branding";

/** One theme's accent colours, as `#rrggbb`, named after their CSS tokens. */
export interface AccentPalette {
  /** Links, focus rings and icons. */
  blue: string;
  /** Text in the accent. */
  blueInk: string;
  /** A tinted background, and the wash of a selected option or row. */
  blueSoft: string;
  /** A primary button's fill, under white text. */
  blueFill: string;
  /** Text on {@link AccentPalette.blueSoft}. */
  blueOnSoft: string;
  chart1: string;
  chart2: string;
  chart3: string;
  /** The header band's darkest stop, under the page title. */
  bandDeep: string;
  /** The ring round a selected option or card. */
  selectedRing: string;
}

/**
 * The light theme's accent colours. Its `blue` is also the blue text on the
 * white chips of the header band, in both themes (`--blue-on-white`).
 */
export interface LightAccentPalette extends AccentPalette {
  /** The band's lighter stop, and the second chart series. */
  sky: string;
  /** The band's palest stop, at its right end. */
  skyPale: string;
  /** Where the band behind white text ends (`--band-text`). */
  bandTextEnd: string;
  /** The wash of a hovered or keyboard-focused row. */
  rowHoverBg: string;
}

/** The dark theme's accent colours: its band runs deep, middle, end. */
export interface DarkAccentPalette extends AccentPalette {
  /** The band's middle stop, also the browser bar's colour. */
  bandMid: string;
  bandEnd: string;
}

/**
 * The most a row's hover wash may differ from the card (WCAG ratio). A hover
 * is a hint, not a state: a darker wash reads as a selected row.
 */
export const ROW_HOVER_MAX_CONTRAST = 1.045;

/**
 * The least a row's hover wash may differ from the card, so a later edit
 * cannot make the hover invisible.
 */
export const ROW_HOVER_MIN_CONTRAST = 1.02;

/**
 * Every preset's palettes. Cobalt is the default: the Sky blue, equal to
 * `:root` and `.dark`. Each meets 4.5:1 for text (white on the fill and
 * along the header band, ink and accent on the page, the card and the
 * inset, ink and muted text on the soft wash) and 3:1 for the fill and the
 * chart series on those surfaces, in both themes, keeps a hue of
 * 200–330° so green, gold and red mean status only, and keeps its row hover
 * wash within {@link ROW_HOVER_MAX_CONTRAST} of the card. Each dark fill has
 * its own lighter shade, because the light one is too dark to mark a control
 * on the black page.
 */
export const ACCENT_PALETTES: Readonly<
  Record<AccentId, { light: LightAccentPalette; dark: DarkAccentPalette }>
> = {
  cobalt: {
    light: {
      blue: "#1f5fcf",
      blueInk: "#174aa3",
      blueSoft: "#e3eeff",
      blueFill: "#1f5fcf",
      blueOnSoft: "#174aa3",
      chart1: "#1f5fcf",
      chart2: "#3f86e6",
      chart3: "#12357f",
      bandDeep: "#12357f",
      selectedRing: "#bcd6fb",
      sky: "#3f86e6",
      skyPale: "#9cc8f6",
      bandTextEnd: "#2c6fd9",
      rowHoverBg: "#f8fbff",
    },
    dark: {
      blue: "#9cbcff",
      blueInk: "#b4ceff",
      blueSoft: "#15264f",
      blueFill: "#2a69d8",
      blueOnSoft: "#c4d8ff",
      chart1: "#5b8cff",
      chart2: "#4a78e6",
      chart3: "#a9c4ff",
      bandDeep: "#08184a",
      selectedRing: "#3f5fb0",
      bandMid: "#123a96",
      bandEnd: "#1f5fcf",
    },
  },
  navy: {
    light: {
      blue: "#1e40af",
      blueInk: "#1e3a8a",
      blueSoft: "#eef2fb",
      blueFill: "#1e40af",
      blueOnSoft: "#1e3a8a",
      chart1: "#1e40af",
      chart2: "#4372e2",
      chart3: "#13285e",
      bandDeep: "#14287d",
      selectedRing: "#bdcefa",
      sky: "#4372e2",
      skyPale: "#9ebdf4",
      bandTextEnd: "#305ad5",
      rowHoverBg: "#f9fafe",
    },
    dark: {
      blue: "#8fa8e8",
      blueInk: "#b0c2f0",
      blueSoft: "#1a2647",
      blueFill: "#4267df",
      blueOnSoft: "#b8c8f2",
      chart1: "#7590dc",
      chart2: "#4d66e3",
      chart3: "#b8c8f2",
      bandDeep: "#091149",
      selectedRing: "#4152ae",
      bandMid: "#152b93",
      bandEnd: "#1e40af",
    },
  },
  indigo: {
    light: {
      blue: "#4f46e5",
      blueInk: "#4338ca",
      blueSoft: "#eef0ff",
      blueFill: "#4f46e5",
      blueOnSoft: "#4338ca",
      chart1: "#4f46e5",
      chart2: "#3d3ee8",
      chart3: "#312e81",
      bandDeep: "#1c1180",
      selectedRing: "#bcbbfc",
      sky: "#3d3ee8",
      skyPale: "#9ba1f7",
      bandTextEnd: "#302adb",
      rowHoverBg: "#f9faff",
    },
    dark: {
      blue: "#8b93ff",
      blueInk: "#a5b4fc",
      blueSoft: "#25235a",
      blueFill: "#645ce8",
      blueOnSoft: "#c7d2fe",
      chart1: "#818cf8",
      chart2: "#604ee8",
      chart3: "#c7d2fe",
      bandDeep: "#13074b",
      selectedRing: "#4e3eb1",
      bandMid: "#211197",
      bandEnd: "#4f46e5",
    },
  },
  violet: {
    light: {
      blue: "#7c3aed",
      blueInk: "#6d28d9",
      blueSoft: "#f3eeff",
      blueFill: "#7c3aed",
      blueOnSoft: "#6d28d9",
      chart1: "#7c3aed",
      chart2: "#6e34f1",
      chart3: "#4c1d95",
      bandDeep: "#3e0b86",
      selectedRing: "#cfb8ff",
      sky: "#6e34f1",
      skyPale: "#af96fc",
      bandTextEnd: "#6421e4",
      rowHoverBg: "#fbfaff",
    },
    dark: {
      blue: "#a78bfa",
      blueInk: "#c4b5fd",
      blueSoft: "#2e1f5c",
      blueFill: "#8649ee",
      blueOnSoft: "#ddd6fe",
      chart1: "#9f7aea",
      chart2: "#8d40f0",
      chart3: "#ddd6fe",
      bandDeep: "#28044e",
      selectedRing: "#7138b7",
      bandMid: "#490a9e",
      bandEnd: "#7c3aed",
    },
  },
  plum: {
    light: {
      blue: "#a21caf",
      blueInk: "#86198f",
      blueSoft: "#fbeefc",
      blueFill: "#a21caf",
      blueOnSoft: "#86198f",
      chart1: "#a21caf",
      chart2: "#cc41e4",
      chart3: "#5b0f63",
      bandDeep: "#79137e",
      selectedRing: "#f2bdfa",
      sky: "#cc41e4",
      skyPale: "#e29df5",
      bandTextEnd: "#c028d2",
      rowHoverBg: "#fef9fe",
    },
    dark: {
      blue: "#e48bf0",
      blueInk: "#f0abfc",
      blueSoft: "#3d1645",
      blueFill: "#bc20cb",
      blueOnSoft: "#f5c6fb",
      chart1: "#d670e3",
      chart2: "#e14ce4",
      chart3: "#f5c6fb",
      bandDeep: "#490947",
      selectedRing: "#ae40af",
      bandMid: "#911395",
      bandEnd: "#a21caf",
    },
  },
  slate: {
    light: {
      blue: "#475569",
      blueInk: "#334155",
      blueSoft: "#f1f5f9",
      blueFill: "#475569",
      blueOnSoft: "#334155",
      chart1: "#475569",
      chart2: "#7a8ea6",
      chart3: "#1e293b",
      bandDeep: "#3a4557",
      selectedRing: "#d3dbe4",
      sky: "#7a8ea6",
      skyPale: "#bdcad5",
      bandTextEnd: "#63768e",
      rowHoverBg: "#fafbfc",
    },
    dark: {
      blue: "#a3b1c6",
      blueInk: "#cbd5e1",
      blueSoft: "#202c3e",
      blueFill: "#5e718b",
      blueOnSoft: "#d5dde8",
      chart1: "#94a3b8",
      chart2: "#8492ac",
      chart3: "#cbd5e1",
      bandDeep: "#202532",
      selectedRing: "#697386",
      bandMid: "#434f65",
      bandEnd: "#475569",
    },
  },
};

// WCAG 2.2 relative luminance: sRGB channels at or under this are linear.
const SRGB_LINEAR_LIMIT = 0.04045;
const LUMINANCE_FLARE = 0.05;

/**
 * The WCAG 2.2 contrast ratio of two colours.
 *
 * @param a - `#rrggbb`.
 * @param b - `#rrggbb`.
 * @returns From 1 (the same luminance) to 21 (black on white), whichever
 *   colour is lighter.
 */
export function contrastRatio(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + LUMINANCE_FLARE) / (dark + LUMINANCE_FLARE);
}

/**
 * A colour's HSL hue and saturation, to tell an accent from a status colour.
 *
 * @param hex - `#rrggbb`.
 * @returns The hue in degrees, from 0 up to 360 (0 for a grey), and the
 *   saturation from 0 to 1.
 */
export function hueSaturation(hex: string): {
  hue: number;
  saturation: number;
} {
  const [r, g, b] = channels(hex);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  if (delta === 0) return { hue: 0, saturation: 0 };
  const lightness = (max + min) / 2;
  const saturation = delta / (1 - Math.abs(2 * lightness - 1));
  return { hue: hueOf(r, g, b, max, delta), saturation };
}

function hueOf(r: number, g: number, b: number, max: number, delta: number) {
  let sector: number;
  if (max === r) sector = (g - b) / delta;
  else if (max === g) sector = (b - r) / delta + 2;
  else sector = (r - g) / delta + 4;
  return (sector * 60 + 360) % 360;
}

function luminance(hex: string): number {
  const [r, g, b] = channels(hex).map((c) =>
    c <= SRGB_LINEAR_LIMIT ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4,
  );
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

// Each channel from 0 to 1.
function channels(hex: string): [number, number, number] {
  const n = Number.parseInt(hex.slice(1), 16);
  return [(n >> 16) / 255, ((n >> 8) & 0xff) / 255, (n & 0xff) / 255];
}
