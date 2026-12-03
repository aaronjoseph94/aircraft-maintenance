/**
 * Responsibility: Fails when a source file under src/ or convex/ holds a raw
 *   bidi embedding, override or isolate character.
 * Layer: Test. Reads src and convex from disk; never writes a file.
 * Dependencies: vitest, node:fs, node:path.
 *
 * Trojan Source (CVE-2021-42574): such characters make code display in an
 * order other than the one the compiler reads. Write them as \u escapes.
 *
 * @vitest-environment node
 */
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";

const REPO_ROOT = path.resolve(__dirname, "..");
const ROOTS = ["src", "convex"];
// U+202A-202E and U+2066-2069, written as escapes for the same reason.
const BIDI_CONTROL = /[\u202A-\u202E\u2066-\u2069]/u;

it("finds no raw bidi control character in src or convex", () => {
  const offenders = ROOTS.flatMap((root) =>
    readdirSync(path.join(REPO_ROOT, root), {
      recursive: true,
      withFileTypes: true,
    })
      .filter((entry) => entry.isFile())
      .map((entry) => path.join(entry.parentPath, entry.name))
      .filter((file) => BIDI_CONTROL.test(readFileSync(file, "utf8")))
      .map((file) => path.relative(REPO_ROOT, file)),
  );
  expect(offenders).toEqual([]);
});
