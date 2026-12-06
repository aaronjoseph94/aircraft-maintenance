/**
 * Responsibility: Pins the transparent outline on the five controls whose
 *   focus mark is an accent border or line plus a halo, so forced-colours
 *   mode (which drops box-shadows) still draws where focus is.
 * Layer: Test. Vitest suite; reads the stylesheets, never writes.
 * Dependencies: src/styles/design.css, src/styles/shell.css and the screens'
 *   flight, maintenance and records stylesheets, node:fs, node:path.
 *
 * Each file listed is imported by a component, so its rule reaches the page.
 * Pinning a rule in a stylesheet nothing imports would assert nothing.
 */
// @vitest-environment node
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const STYLES = join(import.meta.dirname);
const TRANSPARENT_OUTLINE = "outline: 2px solid transparent;";

// Each of these had a solid ring before the halo replaced it.
const HALO_CONTROLS: [file: string, selector: string][] = [
  ["design.css", ".ds-search:focus-within"],
  ["screens/records.css", ".rec-select:focus-within"],
  ["screens/maintenance.css", ".mx-select:has(select:focus-visible)"],
  [
    "shell.css",
    ".program-switcher:has(select:focus-visible) .program-switcher-field",
  ],
  [
    "screens/flight.css",
    ".flight-meter .flight-meter-readout input:focus-visible",
  ],
];

describe("focus rules that draw a halo", () => {
  it.each(HALO_CONTROLS)(
    "%s: %s keeps a transparent outline",
    (file, selector) => {
      const css = readFileSync(join(STYLES, file), "utf8");
      expect(ruleBody(css, selector)).toContain(TRANSPARENT_OUTLINE);
    },
  );
});

/** The declarations of the rule whose selector starts a line, as written. */
function ruleBody(css: string, selector: string): string {
  const opening = `\n${selector} {\n`;
  const open = css.indexOf(opening);
  if (open < 0) throw new Error(`No rule for ${selector}`);
  const start = open + opening.length;
  return css.slice(start, css.indexOf("\n}", start));
}
