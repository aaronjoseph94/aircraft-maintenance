/**
 * Responsibility: Pins the staging label: shown on a staging install only, as
 *   a note that screen readers read in place, never announce.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/StagingLabel.tsx, react-dom/server.
 */
// @vitest-environment node
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { StagingLabel } from "./StagingLabel";

describe("StagingLabel", () => {
  it("says a staging install holds test data only", () => {
    expect(
      renderToStaticMarkup(h(StagingLabel, { environment: "staging" })),
    ).toBe('<p class="demo-banner" role="note">Staging · test data only</p>');
  });

  it.each([
    ["a production install", "production"],
    ["an install whose config is not known yet", undefined],
  ] as const)("shows nothing on %s", (_install, environment) => {
    expect(renderToStaticMarkup(h(StagingLabel, { environment }))).toBe("");
  });
});
