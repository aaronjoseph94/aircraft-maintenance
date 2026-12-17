/**
 * Responsibility: Pins the palette's promises in both themes: WCAG 2.2 AA
 *   contrast for each text, status, control and chart colour on the surfaces
 *   it is drawn on, white text and the focus ring on the header band, a dark
 *   value for every colour, no brown, orange or cream in the light, dark
 *   or printed palette tokens (translucent ones as painted on the page), and
 *   a browser bar that matches the band, and a hovered row that stays within
 *   the hover limits of the card.
 * Layer: Test. Vitest suite; reads the stylesheets and the page, never writes.
 * Dependencies: src/styles/tokens.css, src/components/planning.css (print
 *   palette), src/styles/screens/work-orders.css (task line hover),
 *   index.html, src/domain/accentPalettes.ts (hover limits), node:fs,
 *   node:path.
 */
// @vitest-environment node
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  ROW_HOVER_MAX_CONTRAST,
  ROW_HOVER_MIN_CONTRAST,
} from "../domain/accentPalettes";

type Palette = Map<string, string>;
type Pair = [front: string, back: string];

const REPO_ROOT = join(import.meta.dirname, "../..");
// WCAG 2.2: SC 1.4.3 for text, SC 1.4.11 for controls and graphics.
const TEXT_MIN_CONTRAST = 4.5;
const UI_MIN_CONTRAST = 3;
// Page, card, inset and a field's fill: every colour below is drawn on each.
// In dark the page is black and the rest near-black greys.
const SURFACES = ["bg", "surface", "surface2", "field"];
const TEXT_ON_SURFACES = [
  "text",
  "muted",
  "faint",
  "blue",
  "blue-ink",
  "good",
  "warn",
  "danger",
  "review",
];
const STATUS_WASHES = [
  "good-bg",
  "warn-bg",
  "danger-bg",
  "active-bg",
  "review-bg",
  "neutral-bg",
];
// A highlighted row keeps its title, its muted lines and its links.
const ROW_WASHES = ["row-hover-bg", "row-selected-bg"];
// Buttons, chips, pills, selected rows and the tinted notices.
const LABELS_ON_FILLS: Pair[] = [
  ["on-blue", "blue-fill"],
  ["blue-on-white", "on-blue"],
  ["blue-on-soft", "blue-soft"],
  ["muted", "blue-soft"],
  ["text", "selected"],
  ...ROW_WASHES.flatMap((wash) =>
    ["text", "muted", "blue-ink"].map((ink): Pair => [ink, wash]),
  ),
  ["good", "good-bg"],
  ["danger", "danger-bg"],
  ["review", "review-bg"],
  ["blue-ink", "active-bg"],
  ...STATUS_WASHES.flatMap((wash) =>
    ["text", "muted"].map((ink): Pair => [ink, wash]),
  ),
];
// The band's colour stops under white text, darkest to lightest.
const BAND_TEXT_STOPS = ["band-deep", "blue-fill", "band-text-end"];
const STATUS_DOTS: Pair[] = [
  ["good-dot", "good-bg"],
  ["warn-dot", "warn-bg"],
  ["danger-dot", "danger-bg"],
  ["active-dot", "active-bg"],
  ["review-dot", "review-bg"],
  ["neutral-dot", "neutral-bg"],
];
// A status icon or dot drawn straight on the page, a card or an inset. A
// caution icon is --warn-icon.
const STATUS_MARKS = [
  "good-dot",
  "danger-dot",
  "active-dot",
  "review-dot",
  "neutral-dot",
  "warn-icon",
];
// The focus ring is --blue, which the text minimum already holds higher.
const CONTROL_EDGES = ["field-border", "switch-off"];
// A card holds the plots; an inset is the track of a stacked bar and a meter.
const CHART_SURFACES = ["surface", "surface2"];
const CHART_FILLS = [
  "chart-1",
  "chart-2",
  "chart-3",
  "chart-4",
  "chart-5",
  "chart-slate",
  "chart-good",
  "chart-warn",
  "chart-danger",
  "series-1",
  "series-2",
  "series-3",
  "series-4",
];
// Gold cannot reach 3:1 on white without turning brown, which the owner
// ruled out; a caution dot or segment always carries a label or a legend
// entry.
const LIGHT_CHART_EXEMPT = ["chart-warn"];
const LIGHT_DOT_EXEMPT = "warn-dot";
// The owner chose a gold caution icon in light too (1.89:1 on white). Caution is
// never colour alone: the icon's shape and the ink status words carry it
// (WCAG 1.4.1). Dark still holds 3:1.
const LIGHT_ICON_EXEMPT = "warn-icon";
// Colours that hold in both themes: white and the labels on white chips,
// and the band's light-only stops.
const SHARED_BY_THEMES = [
  "on-blue",
  "blue-on-white",
  "sky",
  "sky-pale",
  "on-band",
  "on-band-soft",
  "band-ink",
];
// Hue, in degrees. Orange runs from red-orange to gold; a yellow-range hue
// reads as brown, tan or olive once it is dark, and stays gold while light.
const ORANGE_HUES = [12, 38];
const YELLOW_HUES = [38, 70];
const BROWN_MAX_LIGHTNESS = 0.45;
// Above this a yellow-range hue is a pale wash: cream, not gold.
const CREAM_MIN_LIGHTNESS = 0.8;
// Below this a colour is a grey, whatever its hue.
const TINT_MIN_SATURATION = 0.2;
// Colour functions CSS has that the palette reader does not convert.
const UNREAD_COLOUR_FUNCTIONS = /\b(?:oklch|oklab|lab|lch|hwb|color)\(/i;
// CSS Values 4 angle units.
const DEGREES_PER_UNIT = { deg: 1, grad: 0.9, rad: 180 / Math.PI, turn: 360 };

const css = readFileSync(join(REPO_ROOT, "src/styles/tokens.css"), "utf8");
const light = declarations(/:root \{([^}]*)\}/);
const darkOwn = declarations(/\.dark \{([^}]*)\}/);
// Dark overrides light; a token it leaves out keeps the light value.
const dark: Palette = new Map([...light, ...darkOwn]);
const THEMES: [name: string, palette: Palette][] = [
  ["light", light],
  ["dark", dark],
];
// Paper takes the light palette with the Planning sheet's overrides.
const print: Palette = new Map([
  ...light,
  ...blocksOf(
    readFileSync(join(REPO_ROOT, "src/components/planning.css"), "utf8"),
    /\.planning \{([^}]*)\}/g,
  ),
]);

describe.each(THEMES)("the %s palette", (_name, palette) => {
  it("keeps text at 4.5:1 on the page, a card and an inset", () => {
    const pairs = TEXT_ON_SURFACES.flatMap(onEachSurface);
    expect(below(palette, pairs, TEXT_MIN_CONTRAST)).toEqual([]);
  });

  it("keeps labels at 4.5:1 on their fills, and ink on every status wash", () => {
    expect(below(palette, LABELS_ON_FILLS, TEXT_MIN_CONTRAST)).toEqual([]);
  });

  it("draws a focused field's border in the accent, at 3:1 on every surface", () => {
    expect(palette.get("field-focus-border")).toBe("var(--blue)");
    const pairs = SURFACES.map((back): Pair => ["field-focus-border", back]);
    expect(below(palette, pairs, UI_MIN_CONTRAST)).toEqual([]);
  });

  it("keeps white text at 4.5:1 along the header band", () => {
    const pairs = BAND_TEXT_STOPS.map((stop): Pair => ["on-band", stop]);
    expect(below(palette, pairs, TEXT_MIN_CONTRAST)).toEqual([]);
  });

  it("keeps the band's focus ring at 3:1 on every stop of the band", () => {
    const ink = colour(palette, "band-focus-ink");
    const halo = colour(palette, haloToken(palette));
    const faint = bandStops(palette).filter(
      (stop) =>
        Math.max(contrast(ink, stop), contrast(halo, stop)) < UI_MIN_CONTRAST,
    );
    expect(faint).toEqual([]);
  });

  it("keeps status icons and dots at 3:1 on each surface, all but the gold icon in light", () => {
    const pairs = STATUS_MARKS.filter(
      (mark) => palette === dark || mark !== LIGHT_ICON_EXEMPT,
    ).flatMap(onEachSurface);
    expect(below(palette, pairs, UI_MIN_CONTRAST)).toEqual([]);
  });

  it("keeps each status dot at 3:1 on its wash, all but gold in light", () => {
    const pairs = STATUS_DOTS.filter(
      ([dot]) => palette === dark || dot !== LIGHT_DOT_EXEMPT,
    );
    expect(below(palette, pairs, UI_MIN_CONTRAST)).toEqual([]);
  });
});

describe.each([
  ["light", light],
  ["dark", dark],
])("the %s row hover", (_theme, palette) => {
  it("stays within 1.045:1 of the card and above 1.02:1", () => {
    const ratio = contrast(
      colour(palette, "row-hover-bg"),
      colour(palette, "surface"),
    );
    expect(ratio).toBeLessThanOrEqual(ROW_HOVER_MAX_CONTRAST);
    expect(ratio).toBeGreaterThan(ROW_HOVER_MIN_CONTRAST);
  });
});

describe("a work order's task line", () => {
  it("hovers with the row wash, not the selected-option wash", () => {
    const sheet = readFileSync(
      join(REPO_ROOT, "src/styles/screens/work-orders.css"),
      "utf8",
    );
    const rule = sheet.match(
      /work-order-task-summary:hover\s*\{([^}]*)\}/,
    )?.[1];
    expect(rule).toBeDefined();
    expect(rule).toMatch(/background:\s*var\(--row-hover-bg\)/);
  });
});

describe("the light palette's graphics", () => {
  it("draws a caution icon in the gold of the caution dot", () => {
    expect(colour(light, "warn-icon")).toBe(colour(light, "warn-dot"));
  });

  it("keeps chart fills at 3:1 on a card, all but gold", () => {
    const pairs = CHART_FILLS.map((fill): Pair => [fill, "surface"]);
    expect(below(light, pairs, UI_MIN_CONTRAST)).toEqual(
      LIGHT_CHART_EXEMPT.map((fill) => expect.stringContaining(`--${fill} `)),
    );
  });
});

describe("the dark palette's graphics", () => {
  it("keeps a caution chip's icon at 3:1 on its wash", () => {
    const pairs: Pair[] = [["warn-icon", "warn-bg"]];
    expect(below(dark, pairs, UI_MIN_CONTRAST)).toEqual([]);
  });

  it("keeps field borders and the off switch at 3:1", () => {
    const pairs = CONTROL_EDGES.flatMap(onEachSurface);
    expect(below(dark, pairs, UI_MIN_CONTRAST)).toEqual([]);
  });

  it("draws caution in gold, apart from the neutral chip", () => {
    expect(colour(dark, "warn-icon")).toBe(colour(dark, "warn-dot"));
    expect(colour(dark, "warn-dot")).not.toBe(colour(dark, "neutral-dot"));
    expect(dark.get("warn-line")).not.toBe("transparent");
  });

  it("keeps chart fills at 3:1 on a card and on a bar's track", () => {
    const pairs = CHART_FILLS.flatMap((fill) =>
      CHART_SURFACES.map((surface): Pair => [fill, surface]),
    );
    expect(below(dark, pairs, UI_MIN_CONTRAST)).toEqual([]);
  });
});

const PALETTES = [...THEMES, ["print", print] as const];

it.each(PALETTES)(
  "the %s palette has no brown, tan, orange or amber, translucent or not",
  (_name, palette) => {
    expect(tokensPainted(palette, isBrownOrOrange)).toEqual([]);
  },
);

it.each(PALETTES)(
  "the %s palette has no cream or pale yellow, translucent or not",
  (_name, palette) => {
    expect(tokensPainted(palette, isCream)).toEqual([]);
  },
);

describe("the palette reader", () => {
  const onWhite = (value: string): Palette =>
    new Map([
      ["bg", "#ffffff"],
      ["token", value],
    ]);

  it.each([
    "rgb(100% 96% 82%)",
    "hsl(0.133turn 100% 91%)",
    "hsl(75grad 100% 91%)",
    "hsl(0.836rad 100% 91%)",
    "rgba(255 245 209 / 100%)",
  ])("reads %s as cream", (value) => {
    expect(tokensPainted(onWhite(value), isCream)).toEqual(["token"]);
  });

  it.each(["oklch(97% 0.05 95)", "color(srgb 1 0.96 0.82)", "#fff5d"])(
    "refuses %s rather than pass it unread",
    (value) => {
      expect(() => tokensPainted(onWhite(value), isCream)).toThrow();
    },
  );

  it("passes a colour-mix of known colours through", () => {
    const mixed = onWhite("color-mix(in srgb, #fff5d1 90%, white)");
    expect(tokensPainted(mixed, isCream)).toEqual(["token"]);
  });
});

it("gives every colour a dark value, but the few that hold in both", () => {
  const lightOnly = [...light]
    .filter(([name, value]) => /#[0-9a-f]{6}/.test(value) && !darkOwn.has(name))
    .map(([name]) => name);
  expect(lightOnly).toEqual(SHARED_BY_THEMES);
});

it("colours the browser bar as the header band in each theme", () => {
  const page = readFileSync(join(REPO_ROOT, "index.html"), "utf8");
  expect(themeColor(page, "light")).toBe(colour(light, "browser-bar"));
  expect(themeColor(page, "dark")).toBe(colour(dark, "browser-bar"));
});

/** The custom properties declared in the first block `block` matches. */
function declarations(block: RegExp): Palette {
  const body = css.match(block)?.[1];
  if (!body) throw new Error(`tokens.css has no block matching ${block}.`);
  return customProperties(body);
}

/**
 * The custom properties of every block `blocks` (a global regex) matches in
 * `sheet`, later blocks overriding earlier ones.
 */
function blocksOf(sheet: string, blocks: RegExp): Palette {
  const bodies = [...sheet.matchAll(blocks)].map((m) => m[1]);
  if (!bodies.length) throw new Error(`No block matches ${blocks}.`);
  return new Map(bodies.flatMap((body) => [...customProperties(body)]));
}

function customProperties(body: string): Palette {
  return new Map(
    [...body.matchAll(/--([a-z0-9-]+):\s*([^;]+);/g)].map((m) => [
      m[1],
      m[2].trim(),
    ]),
  );
}

/** A token's colour as #rrggbb, following `var(--other)` aliases. */
function colour(palette: Palette, name: string): string {
  const value = palette.get(name);
  if (!value) throw new Error(`tokens.css does not define --${name}.`);
  const alias = value.match(/^var\(--([a-z0-9-]+)\)$/);
  if (alias) return colour(palette, alias[1]);
  if (!/^#[0-9a-f]{6}$/.test(value))
    throw new Error(`--${name} is not a #rrggbb colour: ${value}`);
  return value;
}

/** The colours of the `--band` gradient's stops, left to right. */
function bandStops(palette: Palette): string[] {
  const band = palette.get("band") ?? "";
  const stops = [...band.matchAll(/(var\(--([a-z0-9-]+)\)|#[0-9a-f]{6})/g)];
  if (stops.length === 0) throw new Error(`--band has no colour stops.`);
  return stops.map((m) => (m[2] ? colour(palette, m[2]) : m[1]));
}

/** The token that colours the white halo inside the band's focus outline. */
function haloToken(palette: Palette): string {
  const name = palette.get("band-focus-halo")?.match(/var\(--([a-z0-9-]+)\)/);
  if (!name) throw new Error("--band-focus-halo names no colour token.");
  return name[1];
}

function channels(hex: string): number[] {
  return [1, 3, 5].map((start) => parseInt(hex.slice(start, start + 2), 16));
}

/**
 * The colours written in a CSS value as #rgb to #rrggbbaa, rgb(), rgba(),
 * hsl() or hsla(), as [red, green, blue, alpha] with channels 0 to 255.
 * Named colours are not read; the other colour functions (oklch() and the
 * like) throw, so a token written in one cannot pass unread.
 *
 * @throws Error naming the colour function or channel it cannot read.
 */
function colourLiterals(value: string): number[][] {
  const unread = value.match(UNREAD_COLOUR_FUNCTIONS);
  if (unread)
    throw new Error(`The colour reader cannot read ${unread[0]}): ${value}`);
  const literals = value.matchAll(/#([0-9a-f]+)\b|(rgba?|hsla?)\(([^)]*)\)/gi);
  return [...literals].map(([, hex, fn, args]) =>
    hex ? hexChannels(hex) : functionChannels(fn.toLowerCase(), args),
  );
}

function hexChannels(hex: string): number[] {
  if (![3, 4, 6, 8].includes(hex.length))
    throw new Error(`#${hex} is not a CSS hex colour.`);
  const full =
    hex.length <= 4 ? [...hex].map((digit) => digit + digit).join("") : hex;
  const [red, green, blue, alpha = 255] = (full.match(/../g) ?? []).map(
    (pair) => parseInt(pair, 16),
  );
  return [red, green, blue, alpha / 255];
}

// Both the comma and the space syntax: "rgba(245, 176, 20, 0.7)" and
// "hsl(48 100% 90% / 0.5)"; an rgb() channel may be a percentage and an
// hsl() hue may carry an angle unit.
function functionChannels(fn: string, args: string): number[] {
  const parts = args.split(/[\s,/]+/).filter(Boolean);
  if (parts.length < 3 || parts.length > 4)
    throw new Error(`The colour reader cannot read ${fn}(${args}).`);
  const [a, b, c, alpha = "1"] = parts;
  const opacity = scalar(alpha, 1);
  if (fn.startsWith("rgb"))
    return [scalar(a, 255), scalar(b, 255), scalar(c, 255), opacity];
  return [...hslToRgb(degrees(a), scalar(b, 100), scalar(c, 100)), opacity];
}

// A channel: "50%" is half of `whole`, and a bare number is itself.
function scalar(token: string, whole: number): number {
  const { value, unit } = numberToken(token);
  if (unit === "%") return (value / 100) * whole;
  if (unit) throw new Error(`A colour channel cannot be an angle: ${token}`);
  return value;
}

// A hue in degrees; a bare number is already degrees.
function degrees(token: string): number {
  const { value, unit } = numberToken(token);
  if (unit === "%") throw new Error(`A hue cannot be a percentage: ${token}`);
  return unit ? value * DEGREES_PER_UNIT[unit] : value;
}

function numberToken(token: string) {
  const match = token.match(
    /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(%|deg|grad|rad|turn)?$/i,
  );
  if (!match) throw new Error(`The colour reader cannot read "${token}".`);
  const unit = match[2]?.toLowerCase() as
    keyof typeof DEGREES_PER_UNIT | "%" | undefined;
  return { value: Number(match[1]), unit };
}

// CSS Color 4's hsl-to-rgb, with saturation and lightness in percent.
function hslToRgb(hue: number, saturation: number, light: number): number[] {
  const s = saturation / 100;
  const l = light / 100;
  const turn = ((hue % 360) + 360) % 360;
  const at = (n: number) => {
    const k = (n + turn / 30) % 12;
    return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return [0, 8, 4].map((n) => at(n) * 255);
}

/**
 * The tokens with a colour that `ruledOut` rejects, a translucent one judged
 * as drawn on the page.
 */
function tokensPainted(
  palette: Palette,
  ruledOut: (hex: string) => boolean,
): string[] {
  const backdrop = paintedBg(palette);
  return [...palette]
    .filter(([, value]) =>
      colourLiterals(value).some((c) => ruledOut(toHex(over(c, backdrop)))),
    )
    .map(([name]) => name);
}

// The page colour as [r, g, b]; paper writes it as #fff.
function paintedBg(palette: Palette): number[] {
  const value = palette.get("bg") ?? "";
  const alias = value.match(/^var\(--([a-z0-9-]+)\)$/);
  const opaque = alias ? colour(palette, alias[1]) : value;
  return colourLiterals(opaque)[0].slice(0, 3);
}

// A translucent [r, g, b, a] composited over an opaque backdrop.
function over([red, green, blue, alpha]: number[], backdrop: number[]) {
  return [red, green, blue].map(
    (c, i) => c * alpha + backdrop[i] * (1 - alpha),
  );
}

function toHex(rgb: number[]): string {
  const pairs = rgb.map((c) => Math.round(c).toString(16).padStart(2, "0"));
  return `#${pairs.join("")}`;
}

// WCAG 2.2 relative luminance of an sRGB colour.
function luminance(hex: string): number {
  const [red, green, blue] = channels(hex).map((value) => {
    const c = value / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

// Hue in degrees, then saturation and lightness from 0 to 1 (HSL).
function hsl(hex: string): [hue: number, saturation: number, light: number] {
  const [red, green, blue] = channels(hex).map((value) => value / 255);
  const max = Math.max(red, green, blue);
  const min = Math.min(red, green, blue);
  const lightness = (max + min) / 2;
  if (max === min) return [0, 0, lightness];
  const spread = max - min;
  const saturation = spread / (1 - Math.abs(2 * lightness - 1));
  if (max === red)
    return [
      (60 * ((green - blue) / spread) + 360) % 360,
      saturation,
      lightness,
    ];
  if (max === green)
    return [60 * ((blue - red) / spread) + 120, saturation, lightness];
  return [60 * ((red - green) / spread) + 240, saturation, lightness];
}

function isBrownOrOrange(hex: string): boolean {
  const [hue, saturation, lightness] = hsl(hex);
  if (saturation < TINT_MIN_SATURATION) return false;
  const within = ([from, to]: number[]) => hue >= from && hue < to;
  return (
    within(ORANGE_HUES) ||
    (within(YELLOW_HUES) && lightness < BROWN_MAX_LIGHTNESS)
  );
}

// A pale yellow wash reads as cream, which the owner ruled out with brown.
function isCream(hex: string): boolean {
  const [hue, saturation, lightness] = hsl(hex);
  return (
    saturation >= TINT_MIN_SATURATION &&
    hue >= YELLOW_HUES[0] &&
    hue < YELLOW_HUES[1] &&
    lightness > CREAM_MIN_LIGHTNESS
  );
}

function onEachSurface(front: string): Pair[] {
  return SURFACES.map((surface): Pair => [front, surface]);
}

/** The pairs under `minimum`, as "--a on --b: ratio", for a readable diff. */
function below(palette: Palette, pairs: Pair[], minimum: number): string[] {
  return pairs
    .map(([front, back]) => ({
      pair: `--${front} on --${back}`,
      ratio: contrast(colour(palette, front), colour(palette, back)),
    }))
    .filter(({ ratio }) => ratio < minimum)
    .map(({ pair, ratio }) => `${pair}: ${ratio.toFixed(2)}`);
}

/** The `theme-color` the page declares for a device in `scheme`. */
function themeColor(page: string, scheme: "light" | "dark"): string {
  const meta = [...page.matchAll(/<meta\b[^>]*>/g)]
    .map((m) => m[0])
    .find(
      (tag) =>
        tag.includes('name="theme-color"') &&
        tag.includes(`(prefers-color-scheme: ${scheme})`),
    );
  const content = meta?.match(/content="([^"]+)"/)?.[1];
  if (!content) throw new Error(`index.html has no ${scheme} theme-color.`);
  return content;
}
