/**
 * Responsibility: Fails when any file under src/components names an HTML
 *   string sink, or when Markdown.tsx writes an element or attribute off its
 *   allow-list, so a later branch cannot add one without this test noticing.
 * Layer: Test. Reads src from disk; never writes a file.
 * Dependencies: vitest, node:fs, node:path.
 *
 * The Markdown renderer shows model-written text and builds elements only.
 * The check reads every shipped file, comments included: a sink named in a
 * comment is one search-and-replace away from being used. It lists every way
 * the browser turns a string into markup, not only React's and innerHTML. The
 * one kind it skips is a file vitest runs, `*.test.ts` (vitest.config.ts): such
 * a file may name a sink word to forbid it, as a pattern or an expectation, and
 * no shipped file imports one, which a test below checks.
 *
 * @vitest-environment node
 */
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const REPO_ROOT = path.resolve(__dirname, "..");
const SRC_DIR = path.join(REPO_ROOT, "src");
const COMPONENTS_DIR = path.join(SRC_DIR, "components");
const SINK_WORDS = [
  "dangerouslySetInnerHTML",
  "innerHTML",
  "outerHTML",
  "insertAdjacentHTML",
  "srcDoc",
  "document.write",
  "createContextualFragment",
  "DOMParser",
];
// A sink a component already used when this check was written. Each entry is
// one file and the exact words it may name; the test below fails when an entry
// is no longer used, so the list cannot outlive the code it excuses.
const KNOWN_USES: Readonly<Record<string, readonly string[]>> = {
  // The sticker print preview: a document the app builds from inventory tag
  // fields, shown in an iframe whose sandbox has no allow-scripts. It never
  // receives an Ask AI answer.
  "src/components/InventoryPrinting.tsx": ["srcDoc"],
};
// A scan that finds almost nothing would pass for the wrong reason.
const MIN_FILES_SCANNED = 100;
const MARKDOWN_FILES = ["Markdown.tsx", "markdownParse.ts"];
// The elements and attributes Markdown.tsx may write, as the browser names
// them. A name outside these lists is a way for an answer's text to reach the
// page (an id, a style, a title, a source address, an image).
const MARKDOWN_ELEMENTS = [
  "a",
  "br",
  "code",
  "div",
  "em",
  "h3",
  "h4",
  "hr",
  "li",
  "ol",
  "p",
  "pre",
  "span",
  "strong",
  "table",
  "tbody",
  "td",
  "th",
  "thead",
  "tr",
  "ul",
];
const MARKDOWN_ATTRIBUTES = [
  "aria-label",
  "class",
  "href",
  "rel",
  "role",
  "scope",
  "start",
  "tabindex",
  "target",
  "value",
];
// What React calls them in JSX; "key" and "onClick" are React's own and reach
// no attribute.
const JSX_ATTRIBUTE_NAMES: Readonly<Record<string, string | null>> = {
  className: "class",
  tabIndex: "tabindex",
  key: null,
  onClick: null,
};
// One attribute of a JSX tag: a name alone, or with a quoted string or a braced
// expression of one nesting level. The name is the first group.
const ATTRIBUTE_PATTERN = String.raw`\s+([\w-]+)(?:=(?:"[^"]*"|\{(?:[^{}]|\{[^{}]*\})*\}))?`;
const ANY_OPENING_TAG = String.raw`<[a-z][a-z0-9]*(?=[\s/>])`;
// Only what vitest.config.ts includes is a test file. A *.test.tsx is never run
// and could be imported like a component, so it is scanned; so is a helper that
// tests import.
const TEST_FILE = /\.test\.ts$/;
// An import, re-export or dynamic import of a module named like a test file.
const TEST_IMPORT =
  /(?:from|import|require)[\s(]*["'][^"']*\.test(?:\.\w+)?["']/;

function listFiles(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name));
}

// The one place a file is left out of a scan, so a test of it covers them all.
function shippedAmong(files: string[]): string[] {
  return files.filter((file) => !TEST_FILE.test(file));
}

function sinksIn(text: string): string[] {
  const lower = text.toLowerCase();
  return SINK_WORDS.filter((word) => lower.includes(word.toLowerCase()));
}

function repoPath(file: string): string {
  return path.relative(REPO_ROOT, file).split(path.sep).join("/");
}

function unexpectedSinks(file: string): string[] {
  const allowed = KNOWN_USES[repoPath(file)] ?? [];
  return sinksIn(readFileSync(file, "utf8")).filter(
    (word) => !allowed.includes(word),
  );
}

it("scans the shipped files of the component folder and the Markdown files in it", () => {
  const scanned = shippedAmong(listFiles(COMPONENTS_DIR)).map((file) =>
    path.basename(file),
  );
  expect(scanned.length).toBeGreaterThanOrEqual(MIN_FILES_SCANNED);
  expect(scanned).toEqual(expect.arrayContaining(MARKDOWN_FILES));
});

it.each([
  ["AskAI.test.ts", true],
  ["Panel.test.tsx", false],
  ["Panel.tsx", false],
  ["test.ts", false],
  ["testHelpers.ts", false],
  ["Panel.test.ts.bak", false],
  ["Panel.test.js", false],
  ["Panel.tests.ts", false],
])("reads the file name %s as a test file: %s", (name, isTest) => {
  expect(TEST_FILE.test(name)).toBe(isTest);
});

// A folder named test is not a test file: only the name vitest runs is skipped.
it.each([
  ["Panel.tsx", true],
  ["Panel.test.tsx", true],
  ["Panel.test.ts.bak", true],
  ["test/Panel.ts", true],
  ["tests/Panel.tsx", true],
  ["__tests__/Panel.ts", true],
  ["src/components/test/Panel.test.tsx", true],
  ["Panel.test.ts", false],
  ["test/Panel.test.ts", false],
])("scans %s for a sink word: %s", (name, scanned) => {
  const sinks = shippedAmong([name]).flatMap(() =>
    sinksIn("<div dangerouslySetInnerHTML />"),
  );
  expect(sinks.length > 0).toBe(scanned);
});

it("skips test files and nothing else", () => {
  const shipped = new Set(shippedAmong(listFiles(COMPONENTS_DIR)));
  const skipped = listFiles(COMPONENTS_DIR).filter(
    (file) => !shipped.has(file),
  );
  expect(skipped.length).toBeGreaterThan(0);
  expect(skipped.map((file) => path.basename(file))).toContain(
    "Markdown.test.ts",
  );
  expect(skipped.filter((file) => !TEST_FILE.test(file))).toEqual([]);
  expect([...shipped].filter((file) => TEST_FILE.test(file))).toEqual([]);
});

it.each([
  'import { x } from "./a.test";',
  "export * from '../a.test.ts';",
  'import a from "./a.test.js";',
  'const a = await import("./a.test");',
  'const a = require("./a.test");',
])("reads %s as an import of a test file", (code) => {
  expect(TEST_IMPORT.test(code)).toBe(true);
});

it.each([
  'import { x } from "./a.tests";',
  'import { x } from "./attest";',
  'import { x } from "./a.testing";',
  'const label = "a.test failed";',
])("does not read %s as an import of a test file", (code) => {
  expect(TEST_IMPORT.test(code)).toBe(false);
});

it("is imported by no shipped file, so a skipped test file never ships", () => {
  const importers = shippedAmong(listFiles(SRC_DIR))
    .filter((file) => TEST_IMPORT.test(readFileSync(file, "utf8")))
    .map(repoPath);
  expect(importers).toEqual([]);
});

it.each([
  [
    "dangerouslySetInnerHTML",
    "<div dangerouslySetInnerHTML={{ __html: x }} />",
  ],
  ["innerHTML", "node.innerHTML = x;"],
  ["outerHTML", "node.outerHTML = x;"],
  ["insertAdjacentHTML", 'node.insertAdjacentHTML("beforeend", x);'],
  ["srcDoc", "<iframe srcDoc={x} />"],
  ["document.write", "document.write(x);"],
  ["createContextualFragment", "range.createContextualFragment(x);"],
  ["DOMParser", 'new DOMParser().parseFromString(x, "text/html");'],
])("names %s as a sink", (word, code) => {
  expect(sinksIn(code)).toContain(word);
});

it("matches a sink in any letter case", () => {
  expect(sinksIn("NODE.OUTERhtml = x")).toContain("outerHTML");
});

it("finds no HTML string sink in a shipped file under src/components", () => {
  const offenders = shippedAmong(listFiles(COMPONENTS_DIR)).flatMap((file) =>
    unexpectedSinks(file).map((word) => `${repoPath(file)}: ${word}`),
  );
  expect(offenders).toEqual([]);
});

it("still finds each known use, so no exception outlives its code", () => {
  for (const [file, words] of Object.entries(KNOWN_USES)) {
    const text = readFileSync(path.join(REPO_ROOT, file), "utf8");
    expect(sinksIn(text)).toEqual(expect.arrayContaining([...words]));
  }
});

describe("Markdown.tsx writes only allowed elements and attributes", () => {
  const source = readFileSync(
    path.join(COMPONENTS_DIR, "Markdown.tsx"),
    "utf8",
  );
  // A lowercase (browser) element's opening tag with all its attributes.
  const openingTag = new RegExp(
    `<([a-z][a-z0-9]*)((?:${ATTRIBUTE_PATTERN})*)\\s*/?>`,
    "g",
  );
  const tags = [...source.matchAll(openingTag)];

  it("is read whole: every opening tag of a browser element parses", () => {
    const anyOpeningTag = new RegExp(ANY_OPENING_TAG, "g");
    expect(tags.length).toBeGreaterThan(MARKDOWN_ELEMENTS.length);
    expect(tags).toHaveLength(source.match(anyOpeningTag)?.length ?? 0);
  });

  it("writes only the elements on its allow-list", () => {
    expect([...new Set(tags.map((tag) => tag[1]))].sort()).toEqual(
      MARKDOWN_ELEMENTS,
    );
  });

  it("sets only the attributes on its allow-list", () => {
    const attribute = new RegExp(ATTRIBUTE_PATTERN, "g");
    const names = tags.flatMap((tag) =>
      [...tag[2].matchAll(attribute)].map((match) => match[1]),
    );
    const attributes = names
      .map((name) =>
        name in JSX_ATTRIBUTE_NAMES ? JSX_ATTRIBUTE_NAMES[name] : name,
      )
      .filter((name) => name !== null);
    expect([...new Set(attributes)].sort()).toEqual(MARKDOWN_ATTRIBUTES);
  });
});
