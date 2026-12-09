/**
 * Responsibility: Fails when any file under src/components names an HTML
 *   string sink, so a later branch cannot add one without this test noticing.
 * Layer: Test. Reads src/components from disk; never writes a file.
 * Dependencies: vitest, node:fs, node:path.
 *
 * The Markdown renderer shows model-written text and builds elements only.
 * The check reads every file, tests and comments included: a sink named in a
 * comment is one search-and-replace away from being used.
 *
 * @vitest-environment node
 */
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";

const REPO_ROOT = path.resolve(__dirname, "..");
const COMPONENTS_DIR = path.join(REPO_ROOT, "src", "components");
const SINK_WORDS = ["dangerouslySetInnerHTML", "innerHTML"];
// A scan that finds almost nothing would pass for the wrong reason.
const MIN_FILES_SCANNED = 100;
const MARKDOWN_FILES = ["Markdown.tsx", "markdownParse.ts"];

function listComponentFiles(): string[] {
  return readdirSync(COMPONENTS_DIR, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name));
}

function namesASink(file: string): boolean {
  const text = readFileSync(file, "utf8").toLowerCase();
  return SINK_WORDS.some((word) => text.includes(word.toLowerCase()));
}

it("scans the component folder and the Markdown files in it", () => {
  const scanned = listComponentFiles().map((file) => path.basename(file));
  expect(scanned.length).toBeGreaterThanOrEqual(MIN_FILES_SCANNED);
  expect(scanned).toEqual(expect.arrayContaining(MARKDOWN_FILES));
});

it("finds no HTML string sink under src/components", () => {
  const offenders = listComponentFiles()
    .filter(namesASink)
    .map((file) => path.relative(REPO_ROOT, file));
  expect(offenders).toEqual([]);
});
