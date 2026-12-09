/**
 * Responsibility: Fails when any file under src/components names an HTML
 *   string sink, so a later branch cannot add one without this test noticing.
 * Layer: Test. Reads src/components from disk; never writes a file.
 * Dependencies: vitest, node:fs, node:path.
 *
 * The Markdown renderer shows model-written text and builds elements only.
 * The check reads every file, tests and comments included: a sink named in a
 * comment is one search-and-replace away from being used. It lists every way
 * the browser turns a string into markup, not only React's and innerHTML.
 *
 * @vitest-environment node
 */
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";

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

function listComponentFiles(): string[] {
  return readdirSync(COMPONENTS_DIR, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name));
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

it("scans the component folder and the Markdown files in it", () => {
  const scanned = listComponentFiles().map((file) => path.basename(file));
  expect(scanned.length).toBeGreaterThanOrEqual(MIN_FILES_SCANNED);
  expect(scanned).toEqual(expect.arrayContaining(MARKDOWN_FILES));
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

it("finds no HTML string sink under src/components", () => {
  const offenders = listComponentFiles().flatMap((file) =>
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
