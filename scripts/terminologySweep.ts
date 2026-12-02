/**
 * Responsibility: Counts the standard terms still hard-coded in text people
 *   read, file by file, for the ratchet that lets no file's count rise.
 * Layer: Script. Development and CI only; nothing here ships in the bundle.
 * Dependencies: node:fs, node:path, oxc-parser, src/domain/terminology.ts.
 *
 * A term in text people read must come from the install's words, so a rename
 * reaches it. Each count is a site still to move onto those words, or to mark
 * as wording that never follows a rename.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { parseSync, visitorKeys, type Node } from "oxc-parser";
import { STANDARD_TERMS } from "../src/domain/terminology";

/** The folders swept: every source file the app and its server ship from. */
export const SWEEP_ROOTS = ["src", "convex"] as const;

/**
 * Files whose wording never follows a rename, by repository path, each with
 * its reason. The sweep counts nothing in them.
 */
export const FIXED_WORDING_FILES: Readonly<Record<string, string>> = {
  "src/domain/releaseStatements.ts": "43.11(b) wording, never renamed",
  "src/domain/terminology.ts": "The standard forms every rename starts from",
  "src/data/demo.ts": "The demo's seed records: stored text, never renamed",
  "convex/sampleProgram.ts":
    "The SAMPLE program's seed records: stored text, never renamed",
};

const SOURCE_FILE = /\.tsx?$/;
// Tests and fixtures pin today's wording; no person reads them in the app.
const TEST_OR_FIXTURE = /\.test\.tsx?$|(^|\/)fixtures\//;
// One lower-case word is a kind, an id or a route, not a sentence.
const READABLE_LITERAL = /\s|^[A-Z]/;
// Module specifiers and keys name code, never text.
const SKIPPED_FIELDS = new Set(["source", "key"]);
// Every standard form, any case. Its words may be split by a run of white
// space, as wrapped JSX text shows them, or joined by a hyphen
// ("work-order number").
const TERM_PATTERN = `\\b(?:${Object.values(STANDARD_TERMS)
  .flatMap((term) => [term.one, term.many])
  .map((form) => form.split(" ").join("(?:\\s+|-)"))
  .join("|")})\\b`;
// Before a hyphenated form, these start a link target, a path or an anchor
// ("[Flight Program](flight-program)", "/work-orders/12"): an id a rename
// never changes.
const ID_START = /[(/#]/;

/**
 * How many standard terms one file hard-codes in text people read: JSX text,
 * template text, and string literals with white space or a leading capital.
 * Imports, keys, class names, console calls, `fixed` templates, link targets
 * and paths are skipped.
 *
 * @param source - The file's contents.
 * @param fileName - Its repository path, such as
 *   `src/components/WorkOrders.tsx`; `.tsx` parses with JSX.
 * @returns The count; 0 for a test, a fixture or a
 *   {@link FIXED_WORDING_FILES} file.
 * @throws {Error} "Cannot sweep <fileName>: <parser message>" when the
 *   source does not parse.
 */
export function countStandardTerms(source: string, fileName: string): number {
  if (TEST_OR_FIXTURE.test(fileName)) return 0;
  if (Object.hasOwn(FIXED_WORDING_FILES, fileName)) return 0;
  const lang = fileName.endsWith(".tsx") ? "tsx" : "ts";
  const parsed = parseSync(fileName, source, { lang });
  const [error] = parsed.errors;
  if (error) throw new Error(`Cannot sweep ${fileName}: ${error.message}`);
  return countIn(parsed.program);
}

/**
 * Sweeps every source file under {@link SWEEP_ROOTS}, in the baseline's shape.
 *
 * @param repoRoot - The repository's root folder.
 * @returns Each file that hard-codes a term, by repository path in path
 *   order, with its count; a file at zero is left out.
 * @throws {Error} As {@link countStandardTerms}, for a file that does not
 *   parse.
 */
export function sweepRepository(repoRoot: string): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const file of sourceFiles(repoRoot)) {
    const source = readFileSync(path.join(repoRoot, file), "utf8");
    const count = countStandardTerms(source, file);
    if (count > 0) counts[file] = count;
  }
  return counts;
}

function sourceFiles(repoRoot: string): string[] {
  return SWEEP_ROOTS.flatMap((root) =>
    readdirSync(path.join(repoRoot, root), {
      recursive: true,
      encoding: "utf8",
    }).map((entry) => `${root}/${entry.split(path.sep).join("/")}`),
  )
    .filter((file) => SOURCE_FILE.test(file))
    .sort();
}

function countIn(node: Node): number {
  if (isSkipped(node)) return 0;
  return childrenOf(node).reduce(
    (total, child) => total + countIn(child),
    termsIn(readableText(node)),
  );
}

// Wording marked `fixed`, class names and console messages: none is text a
// rename may change.
function isSkipped(node: Node): boolean {
  if (node.type === "TaggedTemplateExpression")
    return node.tag.type === "Identifier" && node.tag.name === "fixed";
  if (node.type === "JSXAttribute")
    return node.name.type === "JSXIdentifier" && node.name.name === "className";
  if (node.type === "CallExpression")
    return (
      node.callee.type === "MemberExpression" &&
      node.callee.object.type === "Identifier" &&
      node.callee.object.name === "console"
    );
  return false;
}

function readableText(node: Node): string {
  if (node.type === "JSXText") return node.value;
  if (node.type === "TemplateElement")
    return node.value.cooked ?? node.value.raw;
  if (node.type !== "Literal" || typeof node.value !== "string") return "";
  return READABLE_LITERAL.test(node.value) ? node.value : "";
}

function childrenOf(node: Node): Node[] {
  // visitorKeys names the fields holding child nodes for each node type; the
  // node types cannot be indexed by a field name held in a string.
  const fields = node as unknown as Readonly<Record<string, unknown>>;
  return (visitorKeys[node.type] ?? [])
    .filter((field) => !SKIPPED_FIELDS.has(field))
    .flatMap((field) => [fields[field]].flat())
    .filter(isNode);
}

function isNode(value: unknown): value is Node {
  return typeof value === "object" && value !== null && "type" in value;
}

function termsIn(text: string): number {
  return [...text.matchAll(new RegExp(TERM_PATTERN, "gi"))].filter(
    (match) => !isId(text, match),
  ).length;
}

function isId(text: string, match: RegExpExecArray): boolean {
  return match[0].includes("-") && ID_START.test(text.charAt(match.index - 1));
}
