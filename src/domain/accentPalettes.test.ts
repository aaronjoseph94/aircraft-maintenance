/**
 * Responsibility: Pins the accent presets: each meets WCAG contrast in both
 *   themes, along the header band too, reads as no status colour, and
 *   matches src/styles/tokens.css, cobalt included as the :root and .dark
 *   (Sky) values; the fill is a control's state at 3:1 on every surface.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/domain/accentPalettes.ts, src/domain/branding.ts
 *   (ACCENT_PRESETS), src/styles/tokens.css (read as text).
 */
// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  ACCENT_PALETTES,
  contrastRatio,
  hueSaturation,
  type DarkAccentPalette,
  type LightAccentPalette,
} from "./accentPalettes";
import { ACCENT_PRESETS } from "./branding";

// The card, page and inset colours of each theme in tokens.css, with the
// ink and muted text drawn on the soft wash.
const SURFACES = {
  light: ["#ffffff", "#f3f6fb"],
  dark: ["#111113", "#000000", "#1b1b1e"],
} as const;
const INKS = {
  light: ["#0f1b3d", "#5a6785"],
  dark: ["#f2f2f3", "#94949c"],
} as const;
// The band's focus outline is this ink over a white halo.
const BAND_FOCUS_INK = "#0f1b3d";
const WHITE = "#ffffff";
const TEXT_MIN = 4.5;
const UI_MIN = 3;
const THEMES = ["light", "dark"] as const;
const SHARED_TOKENS = {
  blue: "--blue",
  blueInk: "--blue-ink",
  blueSoft: "--blue-soft",
  blueFill: "--blue-fill",
  blueOnSoft: "--blue-on-soft",
  chart1: "--chart-1",
  chart2: "--chart-2",
  chart3: "--chart-3",
  bandDeep: "--band-deep",
  selectedRing: "--selected-ring",
} as const;
const LIGHT_TOKENS: Record<keyof LightAccentPalette, string> = {
  ...SHARED_TOKENS,
  sky: "--sky",
  skyPale: "--sky-pale",
  bandTextEnd: "--band-text-end",
  rowHoverBg: "--row-hover-bg",
};
const DARK_TOKENS: Record<keyof DarkAccentPalette, string> = {
  ...SHARED_TOKENS,
  bandMid: "--band-mid",
  bandEnd: "--band-end",
};
const css = readFileSync("src/styles/tokens.css", "utf8");
// A hover is a hint, not a state: the wash stays within this ratio of the
// card, and above the floor so a later edit cannot make it invisible.
const ROW_HOVER_MAX_CONTRAST = 1.045;
const ROW_HOVER_MIN_CONTRAST = 1.02;

describe("contrastRatio", () => {
  it("gives WCAG's ratio, the same either way round", () => {
    expect(contrastRatio("#ffffff", "#000000")).toBeCloseTo(21, 5);
    expect(contrastRatio("#1f5fcf", "#ffffff")).toBeCloseTo(5.84, 2);
    expect(contrastRatio("#ffffff", "#1f5fcf")).toBeCloseTo(5.84, 2);
  });
});

describe("hueSaturation", () => {
  it("gives HSL hue in degrees and saturation from 0 to 1", () => {
    expect(hueSaturation("#ff0000")).toEqual({ hue: 0, saturation: 1 });
    expect(hueSaturation("#808080")).toEqual({ hue: 0, saturation: 0 });
    const sky = hueSaturation("#1f5fcf");
    expect(sky.hue).toBeCloseTo(218.2, 1);
    expect(sky.saturation).toBeCloseTo(0.74, 2);
  });
});

describe.each(ACCENT_PRESETS)("the %s preset", (id) => {
  it.each(THEMES)(
    "keeps text at 4.5:1, and the fill and charts at 3:1, in the %s theme",
    (theme) => {
      const p = ACCENT_PALETTES[id][theme];
      for (const surface of SURFACES[theme]) {
        expect(contrastRatio(p.blueInk, surface)).toBeGreaterThanOrEqual(
          TEXT_MIN,
        );
        expect(contrastRatio(p.blue, surface)).toBeGreaterThanOrEqual(TEXT_MIN);
        for (const fill of [p.chart1, p.chart2, p.chart3])
          expect(contrastRatio(fill, surface)).toBeGreaterThanOrEqual(UI_MIN);
        // The fill alone marks a chosen chip, a switch that is on and a
        // checked radio (WCAG 1.4.11).
        expect(contrastRatio(p.blueFill, surface)).toBeGreaterThanOrEqual(
          UI_MIN,
        );
      }
      expect(contrastRatio(WHITE, p.blueFill)).toBeGreaterThanOrEqual(TEXT_MIN);
      for (const ink of [p.blueOnSoft, p.blueInk, ...INKS[theme]])
        expect(contrastRatio(ink, p.blueSoft)).toBeGreaterThanOrEqual(TEXT_MIN);
    },
  );

  it("keeps white text at 4.5:1 and the focus ring at 3:1 along the band", () => {
    const { light, dark } = ACCENT_PALETTES[id];
    const underText = [
      light.bandDeep,
      light.blueFill,
      light.bandTextEnd,
      dark.bandDeep,
      dark.bandMid,
      dark.bandEnd,
    ];
    for (const stop of underText)
      expect(contrastRatio(WHITE, stop), stop).toBeGreaterThanOrEqual(TEXT_MIN);
    for (const stop of [...underText, light.blue, light.sky, light.skyPale]) {
      const ring = Math.max(
        contrastRatio(BAND_FOCUS_INK, stop),
        contrastRatio(WHITE, stop),
      );
      expect(ring, stop).toBeGreaterThanOrEqual(UI_MIN);
    }
  });

  it("keeps row text at 4.5:1 on the hovered row's wash", () => {
    const p = ACCENT_PALETTES[id].light;
    for (const ink of [p.blueInk, ...INKS.light])
      expect(contrastRatio(ink, p.rowHoverBg)).toBeGreaterThanOrEqual(TEXT_MIN);
  });

  it("keeps the hovered row within 1.045:1 of the card, and visible", () => {
    const card = declared(":root")["--surface"];
    const ratio = contrastRatio(ACCENT_PALETTES[id].light.rowHoverBg, card);
    expect(ratio).toBeLessThanOrEqual(ROW_HOVER_MAX_CONTRAST);
    expect(ratio).toBeGreaterThan(ROW_HOVER_MIN_CONTRAST);
  });

  it("reads as no status: hue 200–330° or saturation under 20%", () => {
    for (const theme of THEMES)
      for (const colour of Object.values(ACCENT_PALETTES[id][theme])) {
        const { hue, saturation } = hueSaturation(colour);
        expect(
          (hue >= 200 && hue <= 330) || saturation < 0.2,
          `${theme} ${colour}`,
        ).toBe(true);
      }
  });

  it("matches its blocks in tokens.css, light and dark", () => {
    expect(declared(`[data-accent="${id}"]`)).toEqual(
      lightTokensOf(ACCENT_PALETTES[id].light),
    );
    expect(
      declared(`.dark[data-accent="${id}"],\n.dark [data-accent="${id}"]`),
    ).toEqual(tokensOf(ACCENT_PALETTES[id].dark, DARK_TOKENS));
  });
});

describe("the dark row hover", () => {
  it("stays within 1.045:1 of the dark card, and visible", () => {
    const dark = declared(":root.dark,\n.dark");
    const ratio = contrastRatio(dark["--row-hover-bg"], dark["--surface"]);
    expect(ratio).toBeLessThanOrEqual(ROW_HOVER_MAX_CONTRAST);
    expect(ratio).toBeGreaterThan(ROW_HOVER_MIN_CONTRAST);
  });
});

describe("cobalt", () => {
  it("equals the :root and .dark (Sky) values every page starts with", () => {
    const root = declared(":root");
    const dark = { ...root, ...declared(":root.dark,\n.dark") };
    const light = lightTokensOf(ACCENT_PALETTES.cobalt.light);
    const darkOwn = tokensOf(ACCENT_PALETTES.cobalt.dark, DARK_TOKENS);
    expect(pick(root, Object.keys(light))).toEqual(light);
    expect(pick(dark, Object.keys(darkOwn))).toEqual(darkOwn);
  });
});

function pick(all: Record<string, string>, names: string[]) {
  return Object.fromEntries(names.map((name) => [name, all[name]]));
}

// A light block also sets the blue on the band's white chips, which holds
// in both themes.
function lightTokensOf(palette: LightAccentPalette): Record<string, string> {
  return {
    ...tokensOf(palette, LIGHT_TOKENS),
    "--blue-on-white": palette.blue,
  };
}

function tokensOf<P extends object>(
  palette: P,
  tokens: Record<keyof P, string>,
): Record<string, string> {
  return Object.fromEntries(
    (Object.keys(tokens) as (keyof P)[]).map((key) => [
      tokens[key],
      String(palette[key]),
    ]),
  );
}

// The custom properties of the rule with exactly this selector text.
function declared(selector: string): Record<string, string> {
  const start = css.indexOf(`\n${selector} {`);
  if (start < 0) throw new Error(`tokens.css has no rule ${selector}`);
  const body = css.slice(css.indexOf("{", start) + 1, css.indexOf("}", start));
  const found: Record<string, string> = {};
  for (const [, name, value] of body.matchAll(/(--[\w-]+):\s*([^;]+);/g))
    found[name] = value.trim();
  return found;
}
