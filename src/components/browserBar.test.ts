/**
 * Responsibility: Pins that the browser bar takes the page's --browser-bar,
 *   and that a page with no window or no stylesheet keeps its <meta>s.
 * Layer: Test. Vitest suite over a fake page; never shipped in the build.
 * Dependencies: src/components/browserBar.ts, vitest.
 */
// @vitest-environment node
import { describe, expect, it } from "vitest";
import { paintBrowserBar } from "./browserBar";

const SKY = "#1f5fcf";
const PLUM_BAND = "#a21caf";

describe("paintBrowserBar", () => {
  it("sets every theme-color meta to the page's --browser-bar", () => {
    const page = fakePage(`  ${PLUM_BAND}`);
    paintBrowserBar(page.doc);
    expect(page.contents()).toEqual([PLUM_BAND, PLUM_BAND]);
  });

  it("keeps the metas before the stylesheets apply", () => {
    const page = fakePage("");
    paintBrowserBar(page.doc);
    expect(page.contents()).toEqual([SKY, SKY]);
  });

  it("keeps the metas on a page with no window", () => {
    const page = fakePage(PLUM_BAND, false);
    paintBrowserBar(page.doc);
    expect(page.contents()).toEqual([SKY, SKY]);
  });
});

// Two theme-color metas, as index.html has, and a computed --browser-bar.
function fakePage(browserBar: string, hasWindow = true) {
  const metas = [SKY, SKY].map((content) => {
    const attributes = new Map([["content", content]]);
    return {
      getAttribute: (name: string) => attributes.get(name),
      setAttribute: (name: string, value: string) =>
        void attributes.set(name, value),
    };
  });
  const view = {
    getComputedStyle: () => ({
      getPropertyValue: (name: string) =>
        name === "--browser-bar" ? browserBar : "",
    }),
  };
  const doc = {
    defaultView: hasWindow ? view : null,
    documentElement: {},
    querySelectorAll: (selector: string) =>
      selector === 'meta[name="theme-color"]' ? metas : [],
  } as unknown as Document;
  return { doc, contents: () => metas.map((m) => m.getAttribute("content")) };
}
