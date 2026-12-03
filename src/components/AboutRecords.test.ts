/**
 * Responsibility: Pins the About these records page's title and lead line.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/AboutRecords.tsx, react-dom/server.
 */
// @vitest-environment node
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AboutRecords } from "./AboutRecords";

describe("AboutRecords", () => {
  it("titles the page About these records under one lead line", () => {
    const html = renderToStaticMarkup(createElement(AboutRecords));
    expect(html).toContain("<h1>About these records</h1>");
    expect(html).toContain(
      "How this install keeps its maintenance records, for everyone who reads them.",
    );
  });
});
