/**
 * Responsibility: Fails when the app's source reads a build-time setting
 *   other than `import.meta.env.BASE_URL`.
 * Layer: Test. Reads src from disk; never writes a file.
 * Dependencies: vitest, node:fs, node:path.
 *
 * One build serves every install, so whatever Vite bakes in at build time is
 * the same for every customer; each install's values come from /config.json
 * at load time (CONTEXT.md invariant 5).
 *
 * @vitest-environment node
 */
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const REPO_ROOT = path.resolve(__dirname, "..");
const SOURCE_ROOT = path.join(REPO_ROOT, "src");
// Any script Vite could bundle, not only the .ts, .tsx and .js src has today.
const SCRIPT_FILE = /\.[cm]?[jt]sx?$/;
const TEST_FILE = /\.test\.tsx?$/;

describe("findBuildTimeReads", () => {
  it.each([
    ["dot access", "import.meta.env.VITE_X"],
    ["double-quoted bracket access", 'import.meta.env["VITE_X"]'],
    ["single-quoted bracket access", "import.meta.env['VITE_X']"],
    ["destructuring", "const { VITE_X } = import.meta.env;"],
    ["the whole object passed on", "report(import.meta.env);"],
    ["DEV", "if (import.meta.env.DEV) log();"],
    ["PROD", "if (import.meta.env.PROD) log();"],
    ["MODE", "const mode = import.meta.env.MODE;"],
    ["SSR", "if (!import.meta.env.SSR) log();"],
    ["optional chaining", "import.meta.env?.VITE_X"],
    ["a chain broken across lines", "import.meta\n  .env.VITE_X"],
    ["a name that only starts with BASE_URL", "import.meta.env.BASE_URL_2"],
  ])("flags %s", (_, text) => {
    expect(findBuildTimeReads(text)).toEqual([1]);
  });

  it("allows BASE_URL and other import.meta properties", () => {
    const text =
      "fetch(`${import.meta.env.BASE_URL}fonts/a.ttf`);\n" +
      "fetch(import.meta . env . BASE_URL + file);\n" +
      'new Worker(new URL("./w.ts", import.meta.url));\n';
    expect(findBuildTimeReads(text)).toEqual([]);
  });

  it("flags a mention in a comment or a string, so the scan fails closed", () => {
    const text = '// Not import.meta.env.MODE:\nconst s = "import.meta.env";\n';
    expect(findBuildTimeReads(text)).toEqual([1, 2]);
  });

  it("gives the line of each read, in order", () => {
    const text =
      "const a = 1;\n" +
      "const b = import.meta.env.BASE_URL;\n" +
      "const c = import.meta.env.MODE + import.meta.env.VITE_X;\n" +
      "const d = import.meta.env.DEV;\n";
    expect(findBuildTimeReads(text)).toEqual([3, 3, 4]);
  });
});

describe("the app's source", () => {
  const files = listSourceFiles();

  it("covers the service worker, type declarations and plain modules, not tests", () => {
    expect(files).toEqual(
      expect.arrayContaining([
        "src/main.tsx",
        "src/sw.ts",
        "src/vite-env.d.ts",
        "src/data/pdfCompatibility.js",
      ]),
    );
    expect(files).not.toContain("src/main.test.ts");
  });

  it("the bundle reads no build-time setting but BASE_URL", () => {
    const reads = files.flatMap((file) =>
      findBuildTimeReads(readFileSync(path.join(REPO_ROOT, file), "utf8")).map(
        (line) => `${file}:${line}`,
      ),
    );
    expect(reads).toEqual([]);
  });
});

/**
 * Finds where `text` names Vite's build-time env, other than as
 * `import.meta.env.BASE_URL`.
 *
 * Vite 8 replaces the dotted chain across spaces and line breaks, and turns a
 * bracket, a destructuring or a bare `import.meta.env` into an object literal
 * of build-time values (every `VITE_` one, for a bracket). MODE, DEV, PROD
 * and SSR hold no secret but are flagged too, so a new build-time read
 * cannot land without changing this test, which a reviewer weighs against
 * invariant 5.
 *
 * The scan reads text, not syntax: a mention in a comment or a string counts,
 * so it fails closed. A comment that must name the object calls it "Vite's
 * env".
 *
 * @returns The 1-based line of each one, in source order.
 */
function findBuildTimeReads(text: string): number[] {
  const envChain = /import\s*\.\s*meta\s*\.\s*env\b(?!\s*\.\s*BASE_URL\b)/g;
  return [...text.matchAll(envChain)].map(
    (match) => text.slice(0, match.index).split("\n").length,
  );
}

function listSourceFiles(): string[] {
  return readdirSync(SOURCE_ROOT, { recursive: true, encoding: "utf8" })
    .filter((name) => SCRIPT_FILE.test(name) && !TEST_FILE.test(name))
    .map((name) => `src/${name.split(path.sep).join("/")}`)
    .sort();
}
