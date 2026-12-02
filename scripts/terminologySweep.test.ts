/**
 * Responsibility: Pins what the terminology sweep counts as a hard-coded
 *   term, which files it skips, and the fixed-wording list.
 * Layer: Test. Parses source fixtures and reads the repository; writes only
 *   a temporary folder.
 * Dependencies: vitest, node:fs, node:os, node:path,
 *   scripts/terminologySweep.ts, scripts/terminologyBaseline.json.
 *
 * @vitest-environment node
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";
import baseline from "./terminologyBaseline.json";
import {
  FIXED_WORDING_FILES,
  SWEEP_ROOTS,
  countStandardTerms,
  sweepRepository,
} from "./terminologySweep";

const REPO_ROOT = path.resolve(__dirname, "..");
const SCREEN = "src/components/Example.tsx";
const ONE_TERM = 'const s = "Open a work order";';
// Parsing every source file takes about 2 s alone, and the full suite runs it
// beside hundreds of other files.
const REPOSITORY_SWEEP_TIMEOUT_MS = 30_000;

describe("countStandardTerms", () => {
  it("counts standard terms in text people read, and skips imports, object keys and fixed wording", () => {
    const source =
      'import a from "work order"; const o = { "Work order": 1 }; const s = "Open a work order";' +
      " const f = fixed`Work order`; const j = <p>Job cards</p>;";
    expect(countStandardTerms(source, SCREEN)).toBe(2);
  });

  it("matches plural and hyphenated forms", () => {
    const source =
      'const p = "Flight Programs"; const h = `Each work-order line`;';
    expect(countStandardTerms(source, SCREEN)).toBe(2);
  });

  it.each([
    ["JSX text", "const j = <p>Open problem reports</p>;", 1],
    [
      "JSX text wrapped across lines",
      "const j = <p>Open a work\n    order</p>;",
      1,
    ],
    [
      "a lower-case string with a space",
      'const s = count + " job cards to sign";',
      1,
    ],
    ["a string that starts with a capital", 'const s = "Discrepancies";', 1],
    ["a JSX attribute", 'const j = <B label="New purchase order" />;', 1],
    ["template text", "const t = `${n} open parts requests`;", 1],
    [
      "every term in one string",
      'const s = "Move the work order to another Flight Program";',
      2,
    ],
    [
      "a link's text, but not its target",
      'const g = "One [Flight Program](flight-program) each";',
      1,
    ],
    [
      "text inside a phrase",
      "const p = phrase`Open a work order for ${T.one.jobCard}`;",
      1,
    ],
  ])("finds a term in %s", (_case, source, expected) => {
    expect(countStandardTerms(source, SCREEN)).toBe(expected);
  });

  it.each([
    [
      "identifiers and element names",
      "const workOrder = jobCard; function Discrepancies() { return <WorkOrders />; }" +
        " type PurchaseOrder = { flightProgram: string }; w.one.workOrder;",
    ],
    [
      "imports and re-exports",
      'import a from "work order"; import { b } from "./Job Cards"; export * from "Owner portal";' +
        ' export { c } from "Board view"; const d = import("Purchase orders");',
    ],
    [
      "comments",
      "// Open a work order\n/* Job cards */\n/** Discrepancies */ const x = <p>{/* Flight Programs */}</p>;",
    ],
    [
      "object, class and interface keys",
      'const o = { "Work order": 1, ["Job card"]: 2 }; class C { "Parts request" = 3; }' +
        ' interface I { "Purchase order": string }',
    ],
    [
      "fixed wording",
      'const f = fixed`Work order ${n}: ${"Open a work order"}`;',
    ],
    [
      "one lower-case word, as a kind or an id",
      'const kind = "discrepancy"; const entity = "work-order";',
    ],
    [
      "class names",
      'const j = <><div className="panel work-order-panel" /><div className={open ? "job-card open" : "job-card"} /></>;',
    ],
    [
      "console messages",
      'console.warn("Alert digest skipped for a Flight Program");',
    ],
    ["a path", "const u = `${origin}/work-orders/${id}#job-cards`;"],
    ["a pattern", "const p = /Work orders? /i;"],
  ])("counts nothing in %s", (_case, source) => {
    expect(countStandardTerms(source, SCREEN)).toBe(0);
  });

  it.each([
    "src/domain/workOrders.test.ts",
    "convex/workOrders.test.ts",
    "src/fixtures/terms.ts",
  ])("counts nothing in a test or fixture: %s", (fileName) => {
    expect(countStandardTerms(ONE_TERM, fileName)).toBe(0);
  });

  it("refuses a file it cannot parse, naming it", () => {
    expect(() =>
      countStandardTerms("const = ;", "src/domain/broken.ts"),
    ).toThrow("src/domain/broken.ts");
  });
});

it("skips files listed as fixed wording, each listed with a reason and present on disk", () => {
  const [first, ...rest] = Object.entries(FIXED_WORDING_FILES);
  expect(first).toEqual([
    "src/domain/releaseStatements.ts",
    "43.11(b) wording, never renamed",
  ]);
  for (const [file, reason] of [first, ...rest]) {
    expect(existsSync(path.join(REPO_ROOT, file)), file).toBe(true);
    expect(
      SWEEP_ROOTS.some((root) => file.startsWith(`${root}/`)),
      file,
    ).toBe(true);
    expect(reason.trim(), file).not.toBe("");
    expect(countStandardTerms(ONE_TERM, file)).toBe(0);
  }
});

it("sweeps the source files under each root, in path order, leaving out files at zero", () => {
  const root = mkdtempSync(path.join(tmpdir(), "terminology-sweep-"));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const files = {
    "src/components/b/Two.tsx": "const j = <p>Job cards and work orders</p>;",
    "src/domain/none.ts": 'const s = "Open an aircraft";',
    "src/styles.css": "/* Work orders */",
    "src/domain/a.test.ts": ONE_TERM,
    "convex/one.ts": ONE_TERM,
  };
  for (const [file, source] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), source);
  }
  expect(Object.entries(sweepRepository(root))).toEqual([
    ["convex/one.ts", 1],
    ["src/components/b/Two.tsx", 2],
  ]);
});

it(
  "keeps every file at its baseline count",
  () => {
    const counts = sweepRepository(REPO_ROOT);
    const message =
      "Each file must count exactly its entry in scripts/terminologyBaseline.json," +
      " and a file not listed must count zero. New text takes its terms from" +
      " the install's words (docs/terminology.md); a commit that removes a term" +
      ` lowers the file's entry. The counts now:\n${JSON.stringify(counts, null, 2)}`;
    expect(counts, message).toEqual(baseline);
  },
  REPOSITORY_SWEEP_TIMEOUT_MS,
);
