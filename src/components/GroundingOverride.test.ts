/**
 * Responsibility: Pins what the flight log shows of a grounding override:
 *   the pill with its details, and the card's whole record, including an
 *   override recorded before the grounding items were kept.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/GroundingOverride.tsx, react,
 *   react-dom/server.
 */
// @vitest-environment node
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  GroundingOverrideNote,
  GroundingOverridePill,
} from "./GroundingOverride";

const OVERRIDE = {
  by: "demo-pilot",
  name: "Jordan Lee",
  reason: "Inspected the alternator myself",
  at: Date.parse("2026-12-06T15:00:00Z"),
  items: [
    {
      kind: "discrepancy" as const,
      label: "Open discrepancy: Alternator inoperative",
      entityUuid: "d1",
    },
  ],
};

describe("GroundingOverridePill", () => {
  it("names the override and carries who, why and the items as its title", () => {
    const html = renderToStaticMarkup(
      h(GroundingOverridePill, { override: OVERRIDE }),
    );
    expect(html).toContain("Grounding overridden");
    expect(html).toContain(
      'title="Jordan Lee · Inspected the alternator myself · Open discrepancy: Alternator inoperative"',
    );
  });
});

describe("GroundingOverrideNote", () => {
  it("shows who, the reason and the grounding items at that moment", () => {
    const html = renderToStaticMarkup(
      h(GroundingOverrideNote, { override: OVERRIDE }),
    );
    expect(html).toContain("<h3>Grounding overridden</h3>");
    expect(html).toContain("Jordan Lee · ");
    expect(html).toContain("<p>Inspected the alternator myself</p>");
    expect(html).toContain(
      '<ul aria-label="Grounding items when overridden"><li>Open discrepancy: Alternator inoperative</li></ul>',
    );
  });

  it("shows an override recorded before the items were kept without a list", () => {
    const { items, ...older } = OVERRIDE;
    expect(items).toHaveLength(1);
    const html = renderToStaticMarkup(
      h(GroundingOverrideNote, { override: older }),
    );
    expect(html).toContain("Inspected the alternator myself");
    expect(html).not.toContain("<ul");
  });
});
