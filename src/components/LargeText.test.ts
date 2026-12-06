/**
 * Responsibility: Pins the "Larger text" block in Settings: the title shows
 *   the switch's name once, and the switch keeps that name for screen readers.
 * Layer: Test. Vitest suite with server rendering; never shipped in the build.
 * Dependencies: src/components/LargeText.tsx, react-dom/server.
 */
// @vitest-environment node
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { LargeTextBlock } from "./LargeText";

it("names the block by its title and the switch for screen readers only", () => {
  const html = renderToStaticMarkup(h(LargeTextBlock));
  expect(html).toContain("<h3>Larger text</h3>");
  expect(html).toContain(
    "About a fifth larger on this device, for reading and gloves.",
  );
  // Sighted readers get the title; the switch's own label is not drawn twice.
  expect(html).toContain(
    '<span><span class="sr-only">Larger text</span></span>',
  );
  expect(html).toContain('role="switch"');
  expect(html).toContain('aria-checked="false"');
});
