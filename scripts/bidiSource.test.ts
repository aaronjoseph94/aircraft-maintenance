/**
 * Responsibility: Fails when a source file under src/ or convex/ holds a raw
 *   bidi embedding, override, isolate or direction mark.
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
// U+202A-202E, U+2066-2069, the direction marks U+200E, U+200F and U+061C: the
// Unicode Bidi_Control set the answer cleaner removes, written as escapes for
// the same reason.
const BIDI_CONTROL = /[\u202A-\u202E\u2066-\u2069\u200E\u200F\u061C]/u;

// All twelve Unicode Bidi_Control characters. The scan below only proves the
// pattern against today's files, so each character is checked on its own:
// taking one out of the pattern turns exactly that row red.
const BIDI_CONTROL_CODES = [
  0x061c, 0x200e, 0x200f, 0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066,
  0x2067, 0x2068, 0x2069,
];
// The characters just outside each range: invisible or direction-related, but
// not Bidi_Control, and some of them shape letters in real text.
const NEIGHBOUR_CODES = [
  0x061b, 0x061d, 0x200d, 0x2010, 0x2029, 0x202f, 0x2065, 0x206a,
];
const hex = (code: number) => code.toString(16).toUpperCase().padStart(4, "0");

it.each(BIDI_CONTROL_CODES.map((code) => [hex(code), code] as const))(
  "reads U+%s as a bidi control character",
  (_hex, code) => {
    expect(BIDI_CONTROL.test(String.fromCharCode(code))).toBe(true);
  },
);

it.each(NEIGHBOUR_CODES.map((code) => [hex(code), code] as const))(
  "does not read the neighbour U+%s as one",
  (_hex, code) => {
    expect(BIDI_CONTROL.test(String.fromCharCode(code))).toBe(false);
  },
);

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
