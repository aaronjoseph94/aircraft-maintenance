/**
 * Responsibility: Fails when any file under src/components names an HTML
 *   string sink, or when Markdown.tsx writes an element or attribute off its
 *   allow-list, so a later branch cannot add one without this test noticing.
 * Layer: Test. Reads src/components from disk; never writes a file.
 * Dependencies: vitest, node:fs, node:path.
 *
 * The Markdown renderer shows model-written text and builds elements only.
 * The check reads every shipped file, comments included: a sink named in a
 * comment is one search-and-replace away from being used. It lists every way
 * the browser turns a string into markup, not only React's and innerHTML. A
 * test file is the one kind it skips, because a test file never ships: a test
 * may name a sink word to forbid it, as a pattern or an expectation.
 *
 * @vitest-environment node
 */
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const REPO_ROOT = path.resolve(__dirname, "..");
const COMPONENTS_DIR = path.join(REPO_ROOT, "src", "components");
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
// The repository's test-file name (vitest's own default). A helper that tests
// import is not one: it is scanned like any other file.
const TEST_FILE = /\.test\.tsx?$/;

function listComponentFiles(): string[] {
  return readdirSync(COMPONENTS_DIR, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name));
}

function listShippedFiles(): string[] {
  return listComponentFiles().filter((file) => !TEST_FILE.test(file));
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
  const scanned = listShippedFiles().map((file) => path.basename(file));
  expect(scanned.length).toBeGreaterThanOrEqual(MIN_FILES_SCANNED);
  expect(scanned).toEqual(expect.arrayContaining(MARKDOWN_FILES));
});

it.each([
  ["AskAI.test.ts", true],
  ["Panel.test.tsx", true],
  ["Panel.tsx", false],
  ["test.ts", false],
  ["testHelpers.ts", false],
  ["Panel.test.ts.bak", false],
  ["Panel.test.js", false],
  ["Panel.tests.ts", false],
])("reads the file name %s as a test file: %s", (name, isTest) => {
  expect(TEST_FILE.test(name)).toBe(isTest);
});

it("skips test files and nothing else", () => {
  const shipped = new Set(listShippedFiles());
  const skipped = listComponentFiles().filter((file) => !shipped.has(file));
  expect(skipped.length).toBeGreaterThan(0);
  expect(skipped.map((file) => path.basename(file))).toContain(
    "Markdown.test.ts",
  );
  expect(skipped.filter((file) => !TEST_FILE.test(file))).toEqual([]);
  expect([...shipped].filter((file) => TEST_FILE.test(file))).toEqual([]);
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
  const offenders = listShippedFiles().flatMap((file) =>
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
