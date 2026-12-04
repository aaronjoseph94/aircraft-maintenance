/**
 * Responsibility: Pins the accent presets: each meets WCAG contrast in both
 *   themes, reads as no status colour, and matches src/styles/tokens.css,
 *   cobalt included as today's :root and .dark values; the fill is a
 *   control's state at 3:1 on every surface.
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
  type AccentPalette,
} from "./accentPalettes";
import { ACCENT_PRESETS } from "./branding";

// The page, card and field colours of each theme in tokens.css.
const SURFACES = {
  light: ["#ffffff", "#f5f7fa"],
  dark: ["#121930", "#0b1020", "#1a2238"],
} as const;
const THEMES = ["light", "dark"] as const;
const TOKENS: Record<keyof AccentPalette, string> = {
  blue: "--blue",
  blueInk: "--blue-ink",
  blueSoft: "--blue-soft",
  blueFill: "--blue-fill",
  blueOnSoft: "--blue-on-soft",
  chart1: "--chart-1",
  chart2: "--chart-2",
  chart3: "--chart-3",
};
const css = readFileSync("src/styles/tokens.css", "utf8");

describe("contrastRatio", () => {
  it("gives WCAG's ratio, the same either way round", () => {
    expect(contrastRatio("#ffffff", "#000000")).toBeCloseTo(21, 5);
    expect(contrastRatio("#2563eb", "#ffffff")).toBeCloseTo(5.17, 2);
    expect(contrastRatio("#ffffff", "#2563eb")).toBeCloseTo(5.17, 2);
  });
});

describe("hueSaturation", () => {
  it("gives HSL hue in degrees and saturation from 0 to 1", () => {
    expect(hueSaturation("#ff0000")).toEqual({ hue: 0, saturation: 1 });
    expect(hueSaturation("#808080")).toEqual({ hue: 0, saturation: 0 });
    const cobalt = hueSaturation("#2563eb");
    expect(cobalt.hue).toBeCloseTo(221.2, 1);
    expect(cobalt.saturation).toBeCloseTo(0.83, 2);
  });
});

describe.each(ACCENT_PRESETS)("the %s preset", (id) => {
  it.each(THEMES)(
    "keeps text at 4.5:1, and the fill and charts at 3:1, in the %s theme",
    (theme) => {
      const p = ACCENT_PALETTES[id][theme];
      for (const surface of SURFACES[theme]) {
        expect(contrastRatio(p.blueInk, surface)).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(p.blue, surface)).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(p.chart1, surface)).toBeGreaterThanOrEqual(3);
        expect(contrastRatio(p.chart3, surface)).toBeGreaterThanOrEqual(3);
        // The fill alone marks a chosen chip, a switch that is on and a
        // checked radio (WCAG 1.4.11).
        expect(contrastRatio(p.blueFill, surface)).toBeGreaterThanOrEqual(3);
      }
      expect(contrastRatio("#ffffff", p.blueFill)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(p.blueOnSoft, p.blueSoft)).toBeGreaterThanOrEqual(
        4.5,
      );
      expect(contrastRatio(p.blueInk, p.blueSoft)).toBeGreaterThanOrEqual(4.5);
    },
  );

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
      tokensOf(ACCENT_PALETTES[id].light),
    );
    expect(
      declared(`.dark[data-accent="${id}"],\n.dark [data-accent="${id}"]`),
    ).toEqual(tokensOf(ACCENT_PALETTES[id].dark));
  });
});

describe("cobalt", () => {
  it("equals the :root and .dark values every page starts with", () => {
    const root = declared(":root");
    const dark = { ...root, ...declared(":root.dark,\n.dark") };
    const pick = (all: Record<string, string>) =>
      Object.fromEntries(Object.values(TOKENS).map((t) => [t, all[t]]));
    expect(pick(root)).toEqual(tokensOf(ACCENT_PALETTES.cobalt.light));
    expect(pick(dark)).toEqual(tokensOf(ACCENT_PALETTES.cobalt.dark));
  });
});

function tokensOf(palette: AccentPalette): Record<string, string> {
  return Object.fromEntries(
    Object.entries(TOKENS).map(([key, token]) => [
      token,
      palette[key as keyof AccentPalette],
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
