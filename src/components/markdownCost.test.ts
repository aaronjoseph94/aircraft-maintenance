/**
 * Responsibility: Pins that parsing an answer costs time in proportion to its
 *   length for every mark the inline parser knows, on runs of that mark
 *   followed by a letter, a digit, a combining mark or a space, and on
 *   alternating and nested runs.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/components/markdownParse.ts.
 *
 * A run of marks before a word character once cost time in the square of the
 * run's length (a refused emphasis re-walked the run from each of its marks).
 * Each case is held to a fixed limit and to a growth rate, because a limit
 * alone passes a quadratic parser on a small input. A timing is the best of a
 * few runs: a busy machine slows a run now and then, a quadratic parse is slow
 * in every run, and for the capped and the large size a run inside its bound
 * ends the sampling, so the usual case costs one run.
 */
// @vitest-environment node
import { describe, expect, it } from "vitest";
import { parseBlocks, parseMarkdown } from "./markdownParse";

const CAPPED_SIZE = 24_000;
const SMALL_SIZE = 20_000;
const LARGE_SIZE = 200_000;
// The 24,000-character answer limit is held tighter than the uncapped limit:
// the quadratic run took 480 to 800 ms there, a linear parse a few.
const CAPPED_LIMIT_MS = 250;
const LARGE_LIMIT_MS = 2000;
// Ten times the text should take about ten times as long; a square would take
// a hundred. The floor keeps a parse too quick to time from deciding the ratio.
const MAX_GROWTH = 25;
const GROWTH_FLOOR_MS = 10;
const SMALL_SAMPLES = 3;
const MAX_SAMPLES = 3;
// Retrying stops at a run this slow: a linear parse of 200,000 characters takes
// a fraction of it, so only a broken parser takes this long, and a third run of
// it would only make a failing build slower.
const GIVE_UP_MS = 10_000;

type Build = (size: number) => string;

const COMBINING_MARK = "́";
const TAILS: [string, string][] = [
  ["a letter", "a"],
  ["a digit", "1"],
  ["a combining mark", COMBINING_MARK],
  ["a space", " "],
];

// Every character the inline parser reads as syntax, in a block or a table, or
// as an escape; a two-character mark is its own entry because its run is read
// in pairs.
const MARKS = [
  "*",
  "**",
  "_",
  "__",
  "`",
  "[",
  "]",
  "(",
  ")",
  "![",
  "!",
  "|",
  "\\",
  "~",
  "#",
  "-",
  ">",
  "](",
];

const run = (mark: string, length: number) =>
  mark.repeat(Math.ceil(length / mark.length)).slice(0, length);
const repeated =
  (piece: string): Build =>
  (size) =>
    run(piece, size);

const CASES: [string, Build][] = [
  ...MARKS.flatMap((mark): [string, Build][] =>
    TAILS.flatMap(([tail, text]): [string, Build][] => [
      [
        `a run of ${mark} then ${tail}`,
        (size) => run(mark, size - text.length) + text,
      ],
      [
        `text, a space, a run of ${mark}, then ${tail}`,
        (size) => `a ${run(mark, size - 2 - text.length)}${text}`,
      ],
    ]),
  ),
  ["star then letter, repeated", repeated("*a")],
  ["letter then star, repeated", repeated("a*")],
  ["two stars then letter, repeated", repeated("**a")],
  ["alternating star and underscore", repeated("*_")],
  ["alternating underscore and star", repeated("_*")],
  ["star, bracket, repeated", repeated("*[")],
  ["bracket, star, repeated", repeated("[*")],
  ["bracket, star, bracket, repeated", repeated("[*]")],
  ["a link opener behind each star", repeated("*[a](")],
  ["star behind a backtick, repeated", repeated("*`")],
  ["parenthesis, star, repeated", repeated("(*")],
  ["star, exclamation mark, repeated", repeated("*!")],
  ["star, pipe, repeated", repeated("*|")],
  ["stars of one run closing, then a letter", repeated("* *a")],
  [
    "open run, a word, close run (stars)",
    (size) => `${run("*", size / 2)}a${run("*", size / 2 - 1)}`,
  ],
  [
    "open run, a word, close run (underscores)",
    (size) => `${run("_", size / 2)}a${run("_", size / 2 - 1)}`,
  ],
  [
    "nested pairs of stars and underscores",
    (size) => `${run("*_", size / 2)}a${run("_*", size / 2 - 1)}`,
  ],
  ["emphasis closers that never close", repeated("a *b ")],
  ["emphasis then a letter, repeated", repeated("*a*b")],
];

function milliseconds(parse: () => unknown): number {
  const started = performance.now();
  parse();
  return performance.now() - started;
}

function fastest(parse: () => unknown, samples: number): number {
  return Math.min(
    ...Array.from({ length: samples }, () => milliseconds(parse)),
  );
}

/** The fastest of up to MAX_SAMPLES runs, ending at the first under `limit`. */
function fastestUnder(parse: () => unknown, limit: number): number {
  let best = Number.POSITIVE_INFINITY;
  for (let attempt = 0; attempt < MAX_SAMPLES && best >= limit; attempt++) {
    const sample = milliseconds(parse);
    best = Math.min(best, sample);
    if (sample >= GIVE_UP_MS) break;
  }
  return best;
}

describe("parsing cost is linear for every mark", () => {
  it("has a case for each mark followed by each kind of character", () => {
    expect(CASES.length).toBeGreaterThanOrEqual(MARKS.length * TAILS.length);
    for (const [, build] of CASES)
      expect(build(CAPPED_SIZE)).toHaveLength(CAPPED_SIZE);
  });

  it.each(CASES)("%s", (_name, build) => {
    const capped = fastestUnder(
      () => parseMarkdown(build(CAPPED_SIZE)),
      CAPPED_LIMIT_MS,
    );
    expect(capped).toBeLessThan(CAPPED_LIMIT_MS);

    const small = fastest(() => parseBlocks(build(SMALL_SIZE)), SMALL_SAMPLES);
    const growthLimit = MAX_GROWTH * Math.max(small, GROWTH_FLOOR_MS);
    const large = fastestUnder(
      () => parseBlocks(build(LARGE_SIZE)),
      Math.min(LARGE_LIMIT_MS, growthLimit),
    );
    expect(large).toBeLessThan(LARGE_LIMIT_MS);
    expect(large / Math.max(small, GROWTH_FLOOR_MS)).toBeLessThan(MAX_GROWTH);
  });
});
