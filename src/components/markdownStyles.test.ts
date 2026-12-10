/**
 * Responsibility: Pins the two style declarations of src/styles/markdown.css
 *   that keep an answer from breaking the page, by reading the stylesheet.
 * Layer: Test. Reads one stylesheet from disk; never writes a file.
 * Dependencies: vitest, node:fs, node:path, src/styles/markdown.css.
 *
 * Vitest has no layout engine, so no test here can see a page scroll sideways
 * or a line break collapse. The source is what can be pinned: removing either
 * declaration turns a test red, and a browser test (q-11's) still owns the
 * painted result.
 *
 * @vitest-environment node
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const STYLESHEET = path.join(__dirname, "..", "styles", "markdown.css");

/** The declarations of every rule that names `selector`, as "prop: value". */
function declarationsFor(css: string, selector: string): string[] {
  const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const rule = /([^{}]+)\{([^{}]*)\}/g;
  return [...withoutComments.matchAll(rule)]
    .filter((match) =>
      match[1].split(",").some((part) => part.trim() === selector),
    )
    .flatMap((match) => match[2].split(";"))
    .map((declaration) => declaration.trim().replace(/\s*:\s*/, ": "))
    .filter((declaration) => declaration !== "");
}

describe("markdown.css", () => {
  const css = readFileSync(STYLESHEET, "utf8");

  it("reads a rule's declarations, and none for a selector that is not there", () => {
    expect(declarationsFor(css, ".md .md-nowrap")).toContain(
      "white-space: nowrap",
    );
    expect(declarationsFor(css, ".md .md-no-such-class")).toEqual([]);
  });

  it("ignores a declaration inside a comment", () => {
    const hidden = ".md .md-table { /* position: relative; */ margin: 0; }";
    expect(declarationsFor(hidden, ".md .md-table")).toEqual(["margin: 0"]);
  });

  // The visually hidden ", opens in a new tab" after an outside link is
  // absolutely positioned. Without a positioned box around it, a link in a
  // scrolled-away column put that text beyond the wrapper and the page itself
  // scrolled sideways (631 px wide on a 390 px screen).
  it("positions the table wrapper, so hidden link text stays inside its scroll", () => {
    expect(declarationsFor(css, ".md .md-table")).toContain(
      "position: relative",
    );
  });

  // The plain fallback is one element holding the whole text; without this its
  // line breaks and blank lines would collapse into one run-on paragraph.
  it("keeps the line breaks of the plain fallback", () => {
    expect(declarationsFor(css, ".md .md-plain")).toContain(
      "white-space: pre-wrap",
    );
  });
});
