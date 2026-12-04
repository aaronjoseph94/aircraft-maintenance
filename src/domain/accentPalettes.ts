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
  /** A tinted background. */
  blueSoft: string;
  /** A primary button's fill, under white text. */
  blueFill: string;
  /** Text on {@link AccentPalette.blueSoft}. */
  blueOnSoft: string;
  chart1: string;
  /** The soft chart series, parted from the others by card-coloured gaps. */
  chart2: string;
  chart3: string;
}

/**
 * Every preset's palettes. Cobalt is today's `:root` and `.dark` values.
 * Each meets 4.5:1 for text (white on the fill, ink and accent on the page,
 * the card and the field) and 3:1 for the fill and the strong chart series
 * on those surfaces, in both themes, and keeps a hue of 200–330° so green,
 * amber and red mean status only. Each dark fill has its own lighter shade,
 * because the light one is too dark to mark a control on the dark page.
 */
export const ACCENT_PALETTES: Readonly<
  Record<AccentId, { light: AccentPalette; dark: AccentPalette }>
> = {
  cobalt: {
    light: {
      blue: "#2563eb",
      blueInk: "#1d4ed8",
      blueSoft: "#eef4ff",
      blueFill: "#2563eb",
      blueOnSoft: "#1d4ed8",
      chart1: "#2563eb",
      chart2: "#93b4f8",
      chart3: "#1e3a8a",
    },
    dark: {
      blue: "#7aa2ff",
      blueInk: "#9dbbff",
      blueSoft: "#1a2a52",
      blueFill: "#2563eb",
      blueOnSoft: "#a9c4ff",
      chart1: "#5b8cff",
      chart2: "#2c4a94",
      chart3: "#a9c4ff",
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
      chart2: "#9fb3e0",
      chart3: "#13285e",
    },
    dark: {
      blue: "#8fa8e8",
      blueInk: "#b0c2f0",
      blueSoft: "#1a2647",
      blueFill: "#4267df",
      blueOnSoft: "#b8c8f2",
      chart1: "#7590dc",
      chart2: "#2a3c70",
      chart3: "#b8c8f2",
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
      chart2: "#a5b4fc",
      chart3: "#312e81",
    },
    dark: {
      blue: "#8b93ff",
      blueInk: "#a5b4fc",
      blueSoft: "#25235a",
      blueFill: "#645ce8",
      blueOnSoft: "#c7d2fe",
      chart1: "#818cf8",
      chart2: "#3730a3",
      chart3: "#c7d2fe",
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
      chart2: "#c4b5fd",
      chart3: "#4c1d95",
    },
    dark: {
      blue: "#a78bfa",
      blueInk: "#c4b5fd",
      blueSoft: "#2e1f5c",
      blueFill: "#8649ee",
      blueOnSoft: "#ddd6fe",
      chart1: "#9f7aea",
      chart2: "#4c2a99",
      chart3: "#ddd6fe",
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
      chart2: "#e9a8f0",
      chart3: "#5b0f63",
    },
    dark: {
      blue: "#e48bf0",
      blueInk: "#f0abfc",
      blueSoft: "#3d1645",
      blueFill: "#bc20cb",
      blueOnSoft: "#f5c6fb",
      chart1: "#d670e3",
      chart2: "#6b2475",
      chart3: "#f5c6fb",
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
      chart2: "#b4bfcd",
      chart3: "#1e293b",
    },
    dark: {
      blue: "#a3b1c6",
      blueInk: "#cbd5e1",
      blueSoft: "#263247",
      blueFill: "#5e718b",
      blueOnSoft: "#d5dde8",
      chart1: "#94a3b8",
      chart2: "#3b4a63",
      chart3: "#cbd5e1",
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
