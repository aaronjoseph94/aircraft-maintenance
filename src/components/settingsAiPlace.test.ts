/**
 * Responsibility: Pins where the app says the Ask AI settings, the MCP switch
 *   and a person's AI tool connections live: Settings → AI, never the System
 *   or My account sections they came from.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: node:fs, node:path; reads the source under src/ and convex/.
 *
 * A message or notice that names the wrong section sends a person to a page
 * that no longer holds the control, so the old wording is searched for in
 * every source file rather than in the one place it was last seen.
 */
// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..", "..");
const SOURCE_DIRS = ["src", "convex"];
const SOURCE_FILE = /\.(ts|tsx)$/;
const THIS_FILE = "src/components/settingsAiPlace.test.ts";
const OLD_PLACE = /Settings → (System|My account)/;
const AI_SUBJECT = /ask ai|mcp|ai tool|assistant/i;

// The generated help text holds a whole page on one line, its own lines
// joined by a written \n, so each is judged alone.
const TEXT_BREAK = "\\n";

function namesOldPlace(text: string) {
  return OLD_PLACE.test(text) && AI_SUBJECT.test(text);
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory())
      return entry.name === "_generated" ? [] : sourceFiles(path);
    return SOURCE_FILE.test(entry.name) ? [path] : [];
  });
}

describe("where the AI settings are said to live", () => {
  it("never names Settings → System or My account for Ask AI, MCP or an AI tool", () => {
    const offenders = SOURCE_DIRS.flatMap((dir) => sourceFiles(join(ROOT, dir)))
      .filter((path) => relative(ROOT, path) !== THIS_FILE)
      .flatMap((path) =>
        readFileSync(path, "utf8")
          .split("\n")
          .map((text, index) => ({ path, text, line: index + 1 }))
          .filter(({ text }) => text.split(TEXT_BREAK).some(namesOldPlace))
          .map(({ path: file, line }) => `${relative(ROOT, file)}:${line}`),
      );
    expect(offenders).toEqual([]);
  });
});
