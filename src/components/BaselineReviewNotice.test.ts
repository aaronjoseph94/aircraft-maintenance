/**
 * Responsibility: Pins what the Set baseline caution says: nothing for no
 *   records, each name with its sentence, the first five then a count, and
 *   that it sits in a status region that is present even when empty.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/BaselineReviewNotice.tsx,
 *   src/domain/baselineReview.ts (type), react-dom/server.
 */
// @vitest-environment node
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ComplianceAboveBaseline } from "../domain/baselineReview";
import { BaselineReviewNotice } from "./BaselineReviewNotice";

const listed = (count: number): ComplianceAboveBaseline[] =>
  Array.from({ length: count }, (_, i) => ({
    kind: "requirement",
    uuid: "requirement-" + i,
    name: "Item " + (i + 1),
    measure: "hours",
  }));
const render = (count: number) =>
  renderToStaticMarkup(
    createElement(BaselineReviewNotice, { above: listed(count) }),
  );
const sentence = (names: string) =>
  `Recorded compliance is above this baseline on: ${names}. Saving does not change those records. Review them afterwards.`;

describe("BaselineReviewNotice", () => {
  it("shows nothing when no recorded compliance is above the baseline", () => {
    expect(render(0)).toBe('<div role="status"></div>');
  });
  it("names each record, comma separated, in the order given", () => {
    expect(render(2)).toContain(sentence("Item 1, Item 2"));
  });
  it.each([
    [5, "Item 1, Item 2, Item 3, Item 4, Item 5"],
    [6, "Item 1, Item 2, Item 3, Item 4, Item 5 and 1 more"],
    [9, "Item 1, Item 2, Item 3, Item 4, Item 5 and 4 more"],
  ])("with %i records names %s", (count, names) => {
    expect(render(count)).toContain(sentence(names));
  });
  it("is announced: the caution is inside a status region", () => {
    const html = render(1);
    expect(html).toContain("ds-tone-warn");
    expect(html.startsWith('<div role="status">')).toBe(true);
  });
});
