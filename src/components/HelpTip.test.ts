/**
 * Responsibility: Pins the help tip's markup: a real button named by its
 *   label that says whether its panel is open, and a panel holding the
 *   guidance; and that its styles size the panel for Larger text.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/HelpTip.tsx, src/styles/helpTip.css, node:fs,
 *   react-dom/server.
 */
// @vitest-environment node
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { HelpTip } from "./HelpTip";

const html = renderToStaticMarkup(
  h(HelpTip, {
    label: "Reading this table",
    children: h("p", null, "Hours are counted from install."),
  }),
);

it("is a closed toggle button named by its label", () => {
  expect(html).toMatch(
    /<button type="button" class="help-tip-button" popoverTarget="[^"]+" aria-expanded="false" aria-label="Reading this table">/,
  );
});

it("holds the guidance in a named popover that Escape closes natively", () => {
  expect(html).toMatch(
    /<div id="[^"]+" popover="auto" role="group" aria-label="Reading this table" tabindex="-1" class="help-tip-panel"><p>Hours are counted from install\.<\/p><\/div>/,
  );
});

it("points its button at its own panel", () => {
  const target = /popoverTarget="([^"]+)"/.exec(html)?.[1];
  expect(target).toBeTruthy();
  expect(html).toContain(`<div id="${target}" popover="auto"`);
});

it("hides the drawn question mark from assistive technology", () => {
  expect(html).toContain('<span aria-hidden="true">?</span>');
});

// The Larger text setting zooms <html>, and zoom scales viewport units too,
// so a size in vh or vw that is not divided back runs off the screen.
it("divides every viewport size in its styles by the larger-text zoom", () => {
  const css = readFileSync(
    join(import.meta.dirname, "../styles/helpTip.css"),
    "utf8",
  );
  const sized = css.split("\n").filter((line) => /\d(vh|vw)\b/.test(line));
  expect(sized.length).toBeGreaterThanOrEqual(3);
  for (const line of sized) expect(line).toContain("var(--text-zoom, 1)");
});
