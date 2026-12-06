/**
 * Responsibility: Pins the Settings building blocks: the card, the titled
 *   row, the full-width panel row, the outside-service panel's opening row and
 *   its Update… button.
 * Layer: Test. Vitest suite with server rendering; never shipped in the build.
 * Dependencies: src/components/SettingsBlock.tsx, react-dom/server.
 */
// @vitest-environment node
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  Block,
  Embed,
  Group,
  IntegrationRow,
  UpdateButton,
} from "./SettingsBlock";

const render = (element: Parameters<typeof renderToStaticMarkup>[0]) =>
  renderToStaticMarkup(element);

describe("IntegrationRow", () => {
  const panel = (props: Partial<Parameters<typeof IntegrationRow>[0]> = {}) =>
    render(
      h(IntegrationRow, {
        name: "Address verification",
        status: { tone: "warn", label: "Not set up" },
        summary: "Add a key.",
        action: h(UpdateButton, { label: "Update key", onClick: () => {} }),
        ...props,
      }),
    );

  it("is a region named for the service", () => {
    expect(panel()).toMatch(
      /^<section class="panel set-integration" aria-label="Address verification">/,
    );
  });

  it("puts the status pill in the title element, after the name", () => {
    const html = panel();
    const title = /<div class="set-integration-title">(.*?)<\/div>/.exec(html);
    expect(title?.[1]).toMatch(
      /^<h3>Address verification<\/h3><span class="ds-pill ds-tone-warn">.*Not set up<\/span>$/,
    );
    // The pill is not a second child of the row, where it would drift from
    // the name on a narrow screen.
    expect(html).not.toMatch(/<\/div><span class="ds-pill/);
  });

  it("follows the title with the summary, then the action beside them", () => {
    const html = panel();
    const order = [
      'class="set-integration-title"',
      '<p class="set-integration-summary">Add a key.</p></div><button',
    ].map((part) => html.indexOf(part));
    expect(order).not.toContain(-1);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it("uses h2 where the panel stands alone and leaves out a missing action", () => {
    const html = panel({ heading: "h2", action: undefined });
    expect(html).toContain("<h2>Address verification</h2>");
    expect(html).not.toContain("<button");
  });
});

describe("UpdateButton", () => {
  it("shows Update… under the accessible name it is given", () => {
    const html = render(
      h(UpdateButton, { label: "Update Geoapify API key", onClick: () => {} }),
    );
    expect(html).toContain('aria-label="Update Geoapify API key"');
    expect(html).toContain(">Update…</button>");
    expect(html).not.toContain("disabled");
  });

  it("can be disabled", () => {
    const html = render(
      h(UpdateButton, { label: "Update", disabled: true, onClick: () => {} }),
    );
    expect(html).toContain("disabled");
  });
});

describe("Block", () => {
  it("renders a title, its description and its one control", () => {
    const html = render(
      h(Block, { title: "Theme", description: "Light or dark.", side: "SIDE" }),
    );
    expect(html).toBe(
      '<div class="set-block"><div class="set-block-text"><h3>Theme</h3><p class="set-hint">Light or dark.</p></div><div class="set-block-side">SIDE</div></div>',
    );
  });

  it("is a bare row when it has no title or description, and carries its anchor", () => {
    expect(render(h(Block, { id: "email-sending" }, "BODY"))).toBe(
      '<div id="email-sending" class="set-block">BODY</div>',
    );
  });
});

describe("Group and Embed", () => {
  it("wraps its rows in one card, in the order given", () => {
    const html = render(
      h(
        Group,
        null,
        h(Block, { title: "First" }),
        h(Block, { title: "Second" }),
      ),
    );
    expect(html).toMatch(/^<div class="set-card">/);
    expect(html.indexOf("First")).toBeLessThan(html.indexOf("Second"));
    expect(html.match(/set-card/g)).toHaveLength(1);
  });

  it("holds a moved-in panel as a row that settings.css can hide when empty", () => {
    expect(render(h(Embed, null, h("p", null, "Panel")))).toBe(
      '<div class="set-block set-embed"><p>Panel</p></div>',
    );
    // A panel that renders nothing leaves a truly empty row, which the
    // stylesheet's :empty rules rely on.
    expect(render(h(Embed, null, null))).toBe(
      '<div class="set-block set-embed"></div>',
    );
  });
});
