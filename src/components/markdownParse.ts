/**
 * Responsibility: Parses an Ask AI answer's Markdown subset into a typed tree.
 * Layer: UI. Pure functions; no React, no DOM, no I/O.
 * Dependencies: none.
 *
 * The answer is untrusted model text: raw HTML stays literal, a link survives
 * only as an in-app path or plain https address, and an answer over a limit
 * comes back as plain text. Every pattern and loop is linear in the source.
 */

/** A safe link target: an in-app path, or a plain https address and host. */
export type SafeHref =
  | { href: string; external: false }
  | { href: string; external: true; host: string };

/** A run of text with its inline marks. */
export type Inline =
  | { kind: "text"; text: string }
  | { kind: "strong"; children: Inline[] }
  | { kind: "em"; children: Inline[] }
  | { kind: "code"; text: string }
  | ({ kind: "link"; children: Inline[] } & SafeHref)
  | { kind: "break" };

/** A table column's alignment; numeric columns default to "right". */
export type Align = "left" | "center" | "right";

/**
 * One list item: its first lines, then any nested blocks. `value` is the
 * number the model wrote, set only where an ordered item breaks the count
 * from the item before it (the first item's number is the list's `start`).
 */
export interface ListItem {
  content: Inline[];
  children: Block[];
  value?: number;
}

/** A block of an answer, in reading order. */
export type Block =
  | { kind: "paragraph"; content: Inline[] }
  | { kind: "heading"; level: 3 | 4; content: Inline[] }
  | { kind: "list"; ordered: boolean; start: number; items: ListItem[] }
  | { kind: "table"; align: Align[]; header: Inline[][]; rows: Inline[][][] }
  | { kind: "code"; text: string }
  | { kind: "plain"; text: string }
  | { kind: "rule" };

// The server sends at most 20,000 characters and a short note
// (MAX_ANSWER_CHARS in convex/assistantAdapter.ts). The browser bundle must
// not import from convex/, so the number is restated with room for the note.
const MAX_MARKDOWN_CHARS = 24_000;
// Four nested lists still fit the 420px sidebar; deeper lines stay in their
// parent item as text lines, so no character is dropped.
const MAX_LIST_DEPTH = 4;
// Text cannot reach this depth today (a delimiter closes at its first match,
// so five marks is the most that nest); the limit guards a later change to
// the matchers, and a mark nested deeper is literal text.
const MAX_INLINE_DEPTH = 6;
// A wider table cannot be read in the sidebar; its source lines show as code.
const MAX_TABLE_COLUMNS = 8;
// Body rows, header and separator not counted. Over it the source lines show
// as code, so a hostile table cannot build thousands of cells.
const MAX_TABLE_ROWS = 60;
// Blocks, list items, inline nodes and table cells together, so an item with
// no words (an empty "- " line) still costs one. Keeps what one answer can add
// to the page small; over it the whole answer shows as one block of plain text.
const MAX_NODES = 3_000;
// Longer addresses are refused by common servers and are never an answer's
// useful link; they are also the most room a hostile address can take.
const MAX_HREF_CHARS = 2_000;
// The most one link may span from its "[": an address of MAX_HREF_CHARS and
// about a hundred characters of label and brackets.
const MAX_LINK_SPAN = 2_100;
const UNLIMITED_NODES = Number.POSITIVE_INFINITY;
const NOT_SEARCHED = -2;
const NOT_FOUND = -1;

// A list nests when indented at least this far under its parent item.
const NEST_INDENT = 2;
const NESTED_PREFIX = " ".repeat(NEST_INDENT);
// Sidebar answers have room for two heading sizes: #–### and ####–######.
const SMALL_HEADING_LEVEL = 4;
const HTTPS_PREFIX = "https://";
// The only characters ever removed from an answer, as inclusive code point
// ranges: C0 controls other than tab and line feed, DEL, and the invisible
// marks that reorder text (UAX #9 Bidi_Control: U+061C, U+200E-200F,
// U+202A-202E, U+2066-2069). A right-to-left mark before a number swaps it with
// the next one on screen, so "Hobbs 12 34" could read "Hobbs 34 12".
const REMOVED_RANGES: readonly (readonly [number, number])[] = [
  [0x00, 0x08],
  [0x0b, 0x1f],
  [0x7f, 0x7f],
  [0x061c, 0x061c],
  [0x200e, 0x200f],
  [0x202a, 0x202e],
  [0x2066, 0x2069],
];
// Zero-width characters shape letters in some scripts, so they stay in the
// text. A link label is compared with its address, and there they could only
// make a label that looks like the address differ from it.
const LABEL_REMOVED_CODES: ReadonlySet<number> = new Set([
  0x200b, 0x200c, 0x200d, 0x2060, 0xfeff,
]);

// "-", "*", "+" or "1." / "1)" after at most any indent: "12) item" gives
// indent 0, marker "12)".
const LIST_MARKER = /^( *)([-*+]|\d{1,9}[.)])\s+/;
// One to six "#", at least one space and a title: "## Title" matches, "#Title",
// "####### Title" and a marker with nothing after it do not. An empty heading
// would hide the "#" the model wrote.
const HEADING_MARKER = /^(#{1,6})[ ]+(?=\S)/;
const RULE = /^ {0,3}([-*_])( *\1){2,} *$/;
// Backticks after at most three spaces: "```ts" and "   ```" match.
const FENCE_MARK = /^ {0,3}`{3,}/;
// What may follow the backticks of an opening fence: one language name such as
// "ts", "c++" or "objective-c". A longer or odder word is the answer's own
// text, which a fence line must never swallow.
const FENCE_LANGUAGE = /^[\w+#.-]{1,20}$/;
const SEPARATOR_CELL = /^:?-+:?$/;
// A count, hours, money or a percentage, with an optional unit: "12",
// "1,204.5", "$80", "45%", "12.5 h", "30 days". Registrations and dates such
// as "18 Dec" or "2026-12-01" are text.
const NUMERIC_CELL =
  /^[-+−]?[$€£]?\d[\d,]*(\.\d+)?( ?(%|h|hrs?|hours?|d|days?|cycles?|qt|gal|lbs?|kg))?$/i;
// "—" or "n/a" in a number column means no value; it does not make the
// column text.
const EMPTY_CELL = /^([-–—]|n\/a)$/i;
// A path made only of the characters an app route and its query use, with
// one leading "/": "/inspections?item=x#y" matches, "//host" does not.
const APP_PATH = /^\/(?!\/)[\w\-./~?#=&%+]*$/;
// A letter, mark or digit of any script, or "_": the characters a word is made
// of. "2*3*4" and "snake_case_name" are one word each, so no mark inside them
// opens or closes emphasis; "a *word* b" and "(*word*)" are not inside a word.
const WORD_CHARACTER = /[\p{L}\p{M}\p{N}_]/u;
// Emphasis may not start or end on one: the characters String.trim removes.
const WHITESPACE = /\s/;
// A character that draws something: a letter, number, punctuation mark or
// symbol. Not a default-ignorable one, nor the blank braille cell U+2800:
// U+115F, U+3164 and U+FFA0 are letters that draw nothing, and a lone mark has
// no base to sit on. A link whose label has none is unnamed and takes a Tab
// stop with nothing to see.
const DRAWN_CHARACTER =
  /(?![\p{Default_Ignorable_Code_Point}\u2800])[\p{L}\p{N}\p{P}\p{S}]/u;
const ESCAPABLE = /[\\`*_[\]()#+\-.!|>]/;
// Stands in for "\|" while a table row splits. cleanMarkdownSource removes
// every U+0000 first, so it cannot collide with the answer's own text.
const ESCAPED_PIPE = "\u0000";

interface ParseContext {
  /** Nodes still allowed; one object shared by every level of one parse. */
  budget: { left: number };
  listDepth: number;
  inlineDepth: number;
}

interface Parsed {
  block: Block;
  next: number;
}

/** Thrown inside a parse that would build more than MAX_NODES nodes. */
class NodeLimitError extends Error {}

/**
 * Parses an answer into blocks. An answer over 24,000 characters (after
 * control characters are removed), or one that would build more than 3,000
 * nodes, comes back as one block of plain text instead: the reader sees the
 * same characters, unformatted. A table with no body row, or with a row that
 * has more cells than its header, is not formatted either: its lines show as
 * one plain paragraph, so no cell or separator is hidden (a table over its
 * size limits shows as code).
 *
 * @param source - Markdown as the model wrote it.
 * @returns The blocks in order; blank input gives [].
 */
export function parseMarkdown(source: string): Block[] {
  const cleaned = cleanMarkdownSource(source);
  if (cleaned.length > MAX_MARKDOWN_CHARS) return plainText(cleaned);
  try {
    return buildBlocks(cleaned.split("\n"), newContext(MAX_NODES, 0));
  } catch (error) {
    // The one expected failure: more nodes than a sidebar should build. Any
    // other error is a defect and goes on to the caller.
    if (error instanceof NodeLimitError) return plainText(cleaned);
    throw error;
  }
}

/**
 * The answer as plain text: one block holding the whole cleaned text, with its
 * line breaks and blank lines as written, no marks and no links. The fallback
 * for an answer that cannot be formatted safely. It is one block so that an
 * answer of thousands of short lines adds one element to the page, not
 * thousands.
 *
 * @param source - The answer as received; control characters are removed.
 * @returns One plain block, or [] when only whitespace is left.
 */
export function plainText(source: string): Block[] {
  const text = cleanMarkdownSource(source);
  return text.trim() ? [{ kind: "plain", text }] : [];
}

/**
 * Where a link may point. An in-app path starts with one "/", holds only
 * route characters and has no "//", backslash or ".." segment, even
 * percent-encoded. An https address is written in lower case as "https://",
 * has a name with a dot (no IP address), and has no user name, password or
 * port. Anything else, such as javascript:, data:, http: or "//host", is
 * not a link.
 *
 * @param target - The text between the parentheses of a link.
 * @returns The target to use, or null when the label must render as text.
 */
export function safeHref(target: string): SafeHref | null {
  const url = target.trim();
  if (url.length === 0 || url.length > MAX_HREF_CHARS) return null;
  if (hasUnsafeCharacter(url)) return null;
  return url.startsWith("/") ? appPathHref(url) : httpsHref(url);
}

/**
 * The text a run of inline nodes shows, marks removed; a line break counts
 * as one space.
 *
 * @param nodes - Inline nodes from a parsed block.
 * @returns The visible characters, in order.
 */
export function inlineText(nodes: Inline[]): string {
  return nodes.map(nodeText).join("");
}

/**
 * Parses blocks with no length or node limit, for tests that time the parser
 * on hostile input (the limits would end such a run early).
 *
 * @internal
 * @param source - Markdown; control characters are removed first.
 * @returns The blocks in order.
 */
export function parseBlocks(source: string): Block[] {
  const lines = cleanMarkdownSource(source).split("\n");
  return buildBlocks(lines, newContext(UNLIMITED_NODES, 0));
}

/**
 * Parses inline marks with no node limit, starting at a given nesting depth,
 * for tests of the depth limit (text alone cannot nest past five marks).
 *
 * @internal
 * @param text - One run of inline Markdown.
 * @param depth - Marks already open around this run.
 * @returns Nodes in order, adjacent text merged.
 */
export function parseInline(text: string, depth = 0): Inline[] {
  const ctx = newContext(UNLIMITED_NODES, depth);
  return inlineNodes(cleanMarkdownSource(text), ctx);
}

function nodeText(node: Inline): string {
  if (node.kind === "text" || node.kind === "code") return node.text;
  return node.kind === "break" ? " " : inlineText(node.children);
}

function newContext(limit: number, inlineDepth: number): ParseContext {
  return { budget: { left: limit }, listDepth: 0, inlineDepth };
}

function spend(ctx: ParseContext, count = 1): void {
  ctx.budget.left -= count;
  if (ctx.budget.left < 0) throw new NodeLimitError("Too many Markdown nodes");
}

/* ───────────────────────────── Cleaning ───────────────────────────── */

// Line ends become "\n" and tabs one space, then REMOVED_RANGES go. A loop,
// not a regex: a pattern over control characters is a lint error, and this
// stays one linear pass.
function cleanMarkdownSource(source: string): string {
  const unified = source.replace(/\r\n?/g, "\n").replaceAll("\t", " ");
  return removeCodes(unified, isRemovedCode);
}

function isRemovedCode(code: number): boolean {
  return REMOVED_RANGES.some(([from, to]) => code >= from && code <= to);
}

function removeCodes(
  text: string,
  isRemoved: (code: number) => boolean,
): string {
  let kept = "";
  for (let i = 0; i < text.length; i++) {
    if (!isRemoved(text.charCodeAt(i))) kept += text[i];
  }
  return kept;
}

function plainParagraph(
  lines: string[],
): Extract<Block, { kind: "paragraph" }> {
  const content: Inline[] = [];
  for (const line of lines) {
    if (content.length > 0) content.push({ kind: "break" });
    content.push({ kind: "text", text: line });
  }
  return { kind: "paragraph", content };
}

/* ───────────────────────────── Links ──────────────────────────────── */

// The URL parser silently drops tabs and newlines inside an address, so
// "ht\ntps://x.example" would parse as https; any space, control or bidi
// character left in the target means it is not a link.
function hasUnsafeCharacter(url: string): boolean {
  for (let i = 0; i < url.length; i++) {
    if (isRemovedCode(url.charCodeAt(i)) || /\s/.test(url[i])) return true;
  }
  return false;
}

function appPathHref(url: string): SafeHref | null {
  if (!APP_PATH.test(url) || hasPathTrick(url)) return null;
  return { href: url, external: false };
}

// A browser or router may decode "%2F", "%5C" and "%2E" before it matches a
// path, so an encoded "//", backslash or ".." segment is refused like the
// plain one: each could turn an app path into another site or another route.
function hasPathTrick(url: string): boolean {
  const decoded = url.toLowerCase().replaceAll("%2f", "/");
  if (decoded.includes("//") || decoded.includes("%5c")) return true;
  const path = decoded.split(/[?#]/, 1)[0];
  return path.split("/").some((part) => part.replaceAll("%2e", ".") === "..");
}

function httpsHref(url: string): SafeHref | null {
  if (!url.startsWith(HTTPS_PREFIX)) return null;
  const authority = url.slice(HTTPS_PREFIX.length).split(/[/?#]/, 1)[0];
  if (/[:@]/.test(authority)) return null;
  const parsed = tryParseUrl(url);
  if (!parsed || !isPlainHost(parsed)) return null;
  return { href: parsed.href, external: true, host: parsed.hostname };
}

// The static URL check is missing in browsers this app still serves, so the
// constructor's throw is the test: it means "not a link", an expected failure.
function tryParseUrl(url: string): URL | null {
  try {
    return new URL(url);
  } catch {
    return null;
  }
}

function isPlainHost(parsed: URL): boolean {
  const host = parsed.hostname;
  const labels = host.split(".");
  const isName = labels.length >= 2 && labels.every((label) => label !== "");
  const isIpAddress = /^[\d.]+$/.test(host) || /[:[]/.test(host);
  const hasNoCredentialsOrPort =
    parsed.protocol === "https:" &&
    parsed.username === "" &&
    parsed.password === "" &&
    parsed.port === "";
  return isName && !isIpAddress && hasNoCredentialsOrPort;
}

/* ───────────────────────────── Blocks ─────────────────────────────── */

function buildBlocks(lines: string[], ctx: ParseContext): Block[] {
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    if (!lines[i].trim()) {
      i++;
      continue;
    }
    const parsed = parseBlockAt(lines, i, ctx);
    spend(ctx);
    blocks.push(parsed.block);
    i = parsed.next;
  }
  return blocks;
}

function parseBlockAt(lines: string[], i: number, ctx: ParseContext): Parsed {
  return (
    parseFence(lines, i) ??
    parseHeading(lines, i, ctx) ??
    parseRule(lines, i) ??
    parseTable(lines, i, ctx) ??
    parseList(lines, i, ctx) ??
    parseParagraph(lines, i, ctx)
  );
}

function startsBlock(lines: string[], i: number): boolean {
  const line = lines[i];
  return (
    opensFence(line) ||
    HEADING_MARKER.test(line) ||
    RULE.test(line) ||
    isTopItem(line) ||
    tableStartsAt(lines, i)
  );
}

function parseFence(lines: string[], i: number): Parsed | null {
  if (!opensFence(lines[i])) return null;
  let end = i + 1;
  while (end < lines.length && !closesFence(lines[end])) end++;
  const text = lines.slice(i + 1, end).join("\n");
  return { block: { kind: "code", text }, next: end + 1 };
}

// A fence line is dropped from the code, so only a line made of nothing but
// backticks and one language name may be one: any other line that starts with
// backticks is text of the answer, or a line of the code inside a fence. The
// rest of the line is cut by hand, not matched, so a long run of spaces cannot
// make a pattern backtrack.
function afterFenceMark(line: string): string | null {
  const mark = FENCE_MARK.exec(line);
  return mark ? line.slice(mark[0].length).trim() : null;
}

function opensFence(line: string): boolean {
  const rest = afterFenceMark(line);
  return rest !== null && (rest === "" || FENCE_LANGUAGE.test(rest));
}

function closesFence(line: string): boolean {
  return afterFenceMark(line) === "";
}

function parseHeading(
  lines: string[],
  i: number,
  ctx: ParseContext,
): Parsed | null {
  const marker = HEADING_MARKER.exec(lines[i]);
  if (!marker) return null;
  const level = marker[1].length >= SMALL_HEADING_LEVEL ? 4 : 3;
  const rest = lines[i].slice(marker[0].length).trimEnd();
  const content = inlineNodes(withoutClosingHashes(rest), ctx);
  return { block: { kind: "heading", level, content }, next: i + 1 };
}

// A pattern with a lazy group before an optional group and "$" backtracks
// quadratically on a line of many spaces, so the marker is matched on its own
// and the closing run of "#" is cut by hand, only after a space:
// "Title ##" gives "Title", "Title#" and "###" stay as they are.
function withoutClosingHashes(text: string): string {
  let end = text.length;
  while (end > 0 && text[end - 1] === "#") end--;
  const hasClosingRun = end > 0 && end < text.length && text[end - 1] === " ";
  return hasClosingRun ? text.slice(0, end).trimEnd() : text;
}

function parseRule(lines: string[], i: number): Parsed | null {
  return RULE.test(lines[i]) ? { block: { kind: "rule" }, next: i + 1 } : null;
}

function parseParagraph(lines: string[], i: number, ctx: ParseContext): Parsed {
  const taken = [lines[i]];
  let next = i + 1;
  while (
    next < lines.length &&
    lines[next].trim() &&
    !startsBlock(lines, next)
  ) {
    taken.push(lines[next]);
    next++;
  }
  const content = inlineNodes(taken.join("\n").trim(), ctx);
  return { block: { kind: "paragraph", content }, next };
}

/* ───────────────────────────── Tables ─────────────────────────────── */

interface TableHead {
  header: string[];
  align: (Align | undefined)[];
}

// Reads only the header and separator rows: startsBlock asks this of every
// line of a paragraph, so it must not build the table (cells and all) just
// to learn that one begins here.
function readTableHead(lines: string[], i: number): TableHead | null {
  const header = splitRow(lines[i]);
  const align = header && parseSeparator(lines[i + 1], header.length);
  return header && align ? { header, align } : null;
}

function tableStartsAt(lines: string[], i: number): boolean {
  return readTableHead(lines, i) !== null;
}

function parseTable(
  lines: string[],
  i: number,
  ctx: ParseContext,
): Parsed | null {
  const head = readTableHead(lines, i);
  if (!head) return null;
  const columns = head.header.length;
  const { rows, next } = collectRows(lines, i + 2);
  const source = lines.slice(i, next);
  if (columns > MAX_TABLE_COLUMNS || rows.length > MAX_TABLE_ROWS)
    return { block: { kind: "code", text: source.join("\n") }, next };
  if (rows.length === 0 || rows.some((row) => row.length > columns))
    return plainTable(source, next, ctx);
  const padded = rows.map((row) => padRow(row, columns));
  spend(ctx, columns * (padded.length + 1));
  const block: Block = {
    kind: "table",
    align: head.align.map((a, column) => a ?? autoAlign(padded, column)),
    header: head.header.map((cell) => inlineNodes(cell, ctx)),
    rows: padded.map((row) => row.map((cell) => inlineNodes(cell, ctx))),
  };
  return { block, next };
}

// GFM cuts a row's extra cells, which would drop characters the reader was
// meant to see, and a header with no row below its separator would show a
// table with nothing in it and hide the separator line. Either way the table's
// own lines show as one plain paragraph.
function plainTable(source: string[], next: number, ctx: ParseContext): Parsed {
  const block = plainParagraph(source);
  spend(ctx, block.content.length);
  return { block, next };
}

// Rows stay as the cells the line split into: padding them to the header's
// width happens only after the limits are checked, or a table with a very
// wide header and thousands of one-cell rows would build millions of cells.
function collectRows(
  lines: string[],
  from: number,
): { rows: string[][]; next: number } {
  const rows: string[][] = [];
  let next = from;
  while (next < lines.length) {
    const row = splitRow(lines[next]);
    if (!row) break;
    rows.push(row);
    next++;
  }
  return { rows, next };
}

// An escaped pipe is part of its cell; it is set aside while the row splits.
function splitRow(line: string): string[] | null {
  const trimmed = line.trim().replaceAll("\\|", ESCAPED_PIPE);
  if (!trimmed.includes("|")) return null;
  const inner = trimmed.replace(/^\|/, "").replace(/\|$/, "");
  return inner
    .split("|")
    .map((cell) => cell.trim().replaceAll(ESCAPED_PIPE, "|"));
}

function parseSeparator(
  line: string | undefined,
  columns: number,
): (Align | undefined)[] | null {
  const cells = line === undefined ? null : splitRow(line);
  if (!cells || cells.length !== columns) return null;
  if (!cells.every((cell) => SEPARATOR_CELL.test(cell))) return null;
  return cells.map(separatorAlign);
}

function separatorAlign(cell: string): Align | undefined {
  const left = cell.startsWith(":");
  const right = cell.endsWith(":");
  if (left && right) return "center";
  if (right) return "right";
  return left ? "left" : undefined;
}

// GFM: a short row is padded with empty cells. A long row never gets here:
// parseTable shows such a table as plain text.
function padRow(row: string[], columns: number): string[] {
  return Array.from({ length: columns }, (_, i) => row[i] ?? "");
}

function autoAlign(rows: string[][], column: number): Align {
  const cells = rows
    .map((row) => row[column])
    .filter((cell) => cell && !EMPTY_CELL.test(cell));
  const numeric = cells.length > 0 && cells.every((c) => NUMERIC_CELL.test(c));
  return numeric ? "right" : "left";
}

/* ───────────────────────────── Lists ──────────────────────────────── */

interface RawItem {
  marker: string;
  lines: string[];
  nested: string[];
}

interface ListLine {
  indent: number;
  marker: string;
  text: string;
}

type ListStep =
  | { kind: "item"; item: ListLine }
  | { kind: "nested" | "lazy" | "end" }
  | { kind: "skip"; to: number };

const END_OF_LIST: ListStep = { kind: "end" };

function matchItem(line: string): ListLine | null {
  const match = LIST_MARKER.exec(line);
  if (!match) return null;
  return {
    indent: match[1].length,
    marker: match[2],
    text: line.slice(match[0].length),
  };
}

function isTopItem(line: string): boolean {
  const item = matchItem(line);
  return item !== null && item.indent < NEST_INDENT;
}

function isOrderedMarker(marker: string): boolean {
  return /\d/.test(marker);
}

function parseList(
  lines: string[],
  i: number,
  ctx: ParseContext,
): Parsed | null {
  const first = matchItem(lines[i]);
  if (!first || first.indent >= NEST_INDENT) return null;
  const ordered = isOrderedMarker(first.marker);
  const inner = { ...ctx, listDepth: ctx.listDepth + 1 };
  const { items, next } = collectItems(lines, i, first, ordered);
  const start = ordered ? Number.parseInt(first.marker, 10) : 1;
  const numbers = ordered ? ownNumbers(items, start) : [];
  const block: Block = {
    kind: "list",
    ordered,
    start,
    items: items.map((item, index) =>
      withNumber(toListItem(item, inner), numbers[index]),
    ),
  };
  return { block, next };
}

// The browser numbers an item one past the item before it. An item the model
// numbered otherwise keeps its own number (rule 11: the reader sees what was
// written), so "3. a / 7. b / 2. c" reads 3, 7, 2.
function ownNumbers(items: RawItem[], start: number): (number | undefined)[] {
  let counted = start;
  return items.map((item) => {
    const written = Number.parseInt(item.marker, 10);
    const own = written === counted ? undefined : written;
    counted = written + 1;
    return own;
  });
}

function withNumber(item: ListItem, value: number | undefined): ListItem {
  return value === undefined ? item : { ...item, value };
}

function rawItem(line: ListLine): RawItem {
  return { marker: line.marker, lines: [line.text], nested: [] };
}

function collectItems(
  lines: string[],
  i: number,
  first: ListLine,
  ordered: boolean,
): { items: RawItem[]; next: number } {
  let current = rawItem(first);
  const items = [current];
  let next = i + 1;
  while (next < lines.length) {
    const step = classifyListLine(lines, next, ordered);
    if (step.kind === "end" || endsAfterNested(step, current)) break;
    if (step.kind === "skip") {
      next = step.to;
      continue;
    }
    if (step.kind === "item") {
      current = rawItem(step.item);
      items.push(current);
    } else if (step.kind === "nested") current.nested.push(lines[next]);
    else current.lines.push(lines[next].trim());
    next++;
  }
  return { items, next };
}

// An item keeps its own lines apart from its indented ones and shows the own
// lines first, so an unindented line that came after indented ones would be
// shown before them. It ends the list instead and starts the paragraph after.
function endsAfterNested(step: ListStep, item: RawItem): boolean {
  return step.kind === "lazy" && item.nested.length > 0;
}

// Indented lines belong to the last item; a blank run ends the list unless
// another item of the same kind, or indented text, follows it.
function classifyListLine(
  lines: string[],
  i: number,
  ordered: boolean,
): ListStep {
  const line = lines[i];
  const item = matchItem(line);
  if (item && item.indent < NEST_INDENT)
    return isOrderedMarker(item.marker) === ordered
      ? { kind: "item", item }
      : END_OF_LIST;
  if (!line.trim()) return classifyBlankRun(lines, i, ordered);
  if (line.startsWith(NESTED_PREFIX)) return { kind: "nested" };
  return startsBlock(lines, i) ? END_OF_LIST : { kind: "lazy" };
}

// The run's end is found once and the whole run is skipped: looking ahead
// again from every blank line of a long run is quadratic in the run's length.
function classifyBlankRun(
  lines: string[],
  i: number,
  ordered: boolean,
): ListStep {
  let after = i;
  while (after < lines.length && !lines[after].trim()) after++;
  return continuesList(lines, after, ordered)
    ? { kind: "skip", to: after }
    : END_OF_LIST;
}

function continuesList(lines: string[], at: number, ordered: boolean): boolean {
  if (at >= lines.length) return false;
  const item = matchItem(lines[at]);
  if (!item) return lines[at].startsWith(NESTED_PREFIX);
  return item.indent >= NEST_INDENT || isOrderedMarker(item.marker) === ordered;
}

// ctx.listDepth is the depth of the list this item belongs to. At the limit
// an item's deeper lines stay in it as text lines, so nothing is dropped.
function toListItem(raw: RawItem, ctx: ParseContext): ListItem {
  spend(ctx);
  if (ctx.listDepth >= MAX_LIST_DEPTH) {
    const folded = [...raw.lines, ...raw.nested.map((line) => line.trim())];
    return { content: inlineNodes(folded.join("\n"), ctx), children: [] };
  }
  const indent = commonIndent(raw.nested);
  const nested = raw.nested.map((line) =>
    line.slice(Math.min(indent, line.length)),
  );
  return {
    content: inlineNodes(raw.lines.join("\n"), ctx),
    children: buildBlocks(nested, ctx),
  };
}

// A reduce, not Math.min(...lines): spreading thousands of arguments can
// throw a RangeError.
function commonIndent(lines: string[]): number {
  return lines.reduce(
    (least, line) => (line.trim() ? Math.min(least, line.search(/\S/)) : least),
    Number.POSITIVE_INFINITY,
  );
}

/* ──────────────────────────── Inline ──────────────────────────────── */

interface InlineMatch {
  nodes: Inline[];
  end: number;
}

interface LinkParts {
  label: string;
  url: string;
  end: number;
}

/** Where a token was last found, so a run of "[" does not search again. */
interface TokenMemo {
  token: string;
  from: number;
  at: number;
}

interface InlineScan {
  closeLabel: TokenMemo;
  closeUrl: TokenMemo;
  /** Where the run of one repeated character at each position ends; lazy. */
  runEnds: Int32Array | null;
}

function inlineNodes(text: string, ctx: ParseContext): Inline[] {
  const out: Inline[] = [];
  const scan = newInlineScan();
  let i = 0;
  while (i < text.length) {
    const match = matchInlineAt(text, i, ctx, scan);
    if (!match) {
      pushInline(out, { kind: "text", text: text[i] }, ctx);
      i++;
      continue;
    }
    match.nodes.forEach((node) => pushInline(out, node, ctx));
    i = match.end;
  }
  return out;
}

function matchInlineAt(
  text: string,
  i: number,
  ctx: ParseContext,
  scan: InlineScan,
): InlineMatch | null {
  const char = text[i];
  if (char === "\\" && ESCAPABLE.test(text[i + 1] ?? ""))
    return { nodes: [{ kind: "text", text: text[i + 1] }], end: i + 2 };
  if (char === "\n") return { nodes: [{ kind: "break" }], end: i + 1 };
  if (char === "`") return matchCode(text, i);
  if (char === "!" && text[i + 1] === "[") return matchImage(text, i, scan);
  if (char === "[") return matchLink(text, i, ctx, scan);
  if (char === "*" || char === "_") return matchEmphasis(text, i, ctx, scan);
  return null;
}

function matchCode(text: string, i: number): InlineMatch | null {
  const close = text.indexOf("`", i + 1);
  if (close <= i + 1) return null;
  return {
    nodes: [{ kind: "code", text: text.slice(i + 1, close) }],
    end: close + 1,
  };
}

function matchLink(
  text: string,
  i: number,
  ctx: ParseContext,
  scan: InlineScan,
): InlineMatch | null {
  if (ctx.inlineDepth >= MAX_INLINE_DEPTH) return null;
  const parts = splitLink(text, i, scan);
  if (!parts) return null;
  const target = linkTarget(parts.url);
  if (!target) return showWritten(text, i, parts);
  const label = removeCodes(parts.label, (code) =>
    LABEL_REMOVED_CODES.has(code),
  );
  const nodesLeft = ctx.budget.left;
  const deeper = { ...ctx, inlineDepth: ctx.inlineDepth + 1 };
  const children = inlineNodes(label, deeper);
  if (!DRAWN_CHARACTER.test(inlineText(children))) {
    // Dropped with the label, so its nodes must not count against the answer.
    ctx.budget.left = nodesLeft;
    return showWritten(text, i, parts);
  }
  return { nodes: [{ kind: "link", ...target, children }], end: parts.end };
}

// Not a link, so none of it is a mark: the reader sees what was written.
function showWritten(text: string, i: number, parts: LinkParts): InlineMatch {
  return {
    nodes: [{ kind: "text", text: text.slice(i, parts.end) }],
    end: parts.end,
  };
}

// A link goes only where its target is one word that safeHref accepts (it
// refuses a space, so a title or more words make no link) and holds no "(".
// The target ends at the first ")", so "A_(b)" would point at "A_(b", an
// address the model did not write; a ")" cannot be inside it.
function linkTarget(url: string): SafeHref | null {
  return url.includes("(") ? null : safeHref(url);
}

// No images in a sidebar answer, and none of one is dropped: the whole source
// stays as text, so a safe target is not read as a link behind a stray "!".
function matchImage(
  text: string,
  i: number,
  scan: InlineScan,
): InlineMatch | null {
  const parts = splitLink(text, i + 1, scan);
  if (!parts) return null;
  return {
    nodes: [{ kind: "text", text: text.slice(i, parts.end) }],
    end: parts.end,
  };
}

// A link must fit in MAX_LINK_SPAN characters from its "[" and on one line.
// Searching the whole rest of the text from every "[" is quadratic on a long
// run of them, so each token is searched once per run and remembered (see
// findToken); the window is then a comparison, not a scan.
function splitLink(
  text: string,
  i: number,
  scan: InlineScan,
): LinkParts | null {
  const limit = i + MAX_LINK_SPAN;
  const closeLabel = findToken(text, scan.closeLabel, i + 1);
  if (closeLabel < 0 || closeLabel >= limit) return null;
  if (holdsOpener(text, i + 1, closeLabel)) return null;
  const closeUrl = findToken(text, scan.closeUrl, closeLabel + 2);
  if (closeUrl < 0 || closeUrl >= limit) return null;
  const label = text.slice(i + 1, closeLabel);
  const target = text.slice(closeLabel + 2, closeUrl);
  if (label.includes("\n") || target.includes("\n")) return null;
  return { label, url: target.trim(), end: closeUrl + 1 };
}

// A label holds no "[": one that did would start at the first of two brackets
// and end on the second one's "](", so in "[![a](x)](y)" the outer link would
// take the image's address. The first "[" is then plain text and the scan goes
// on at the next character, where the nearer "[" gets its own turn. The search
// stops at the next "[", so a run of them costs the run's length once.
function holdsOpener(text: string, from: number, to: number): boolean {
  const next = text.indexOf("[", from);
  return next >= 0 && next < to;
}

function newInlineScan(): InlineScan {
  return {
    closeLabel: { token: "](", from: 0, at: NOT_SEARCHED },
    closeUrl: { token: ")", from: 0, at: NOT_SEARCHED },
    runEnds: null,
  };
}

// The first position of the token at or after `from`. Callers ask with a
// start that never goes back, so one search answers every later question
// until the match is passed (or, when there is none, for the rest of the run).
function findToken(text: string, memo: TokenMemo, from: number): number {
  const known = memo.at !== NOT_SEARCHED && from >= memo.from;
  if (known && (memo.at === NOT_FOUND || memo.at >= from)) return memo.at;
  memo.from = from;
  memo.at = text.indexOf(memo.token, from);
  return memo.at;
}

// A mark closes at the end of the run that holds the first match of its
// delimiter ("**due *soon***" closes on the run's last two marks), and a word
// after that run refuses it. That depends on the run, not on which of its
// marks is tried, so the run is measured once (see runEndAt) and the refusals
// that need no copy of the inner text come first: re-walking a run from each of
// its marks cost the square of the run's length.
function matchEmphasis(
  text: string,
  i: number,
  ctx: ParseContext,
  scan: InlineScan,
): InlineMatch | null {
  if (ctx.inlineDepth >= MAX_INLINE_DEPTH) return null;
  const char = text[i];
  if (isWordCharacter(text[i - 1])) return null;
  const delimiter = text[i + 1] === char ? char + char : char;
  const start = i + delimiter.length;
  const found = text.indexOf(delimiter, start);
  if (found < 0) return null;
  const end = runEndAt(text, scan, found);
  const close = end - delimiter.length;
  if (close <= start || isWordCharacter(text[end])) return null;
  if (WHITESPACE.test(text[start]) || WHITESPACE.test(text[close - 1]))
    return null;
  const deeper = { ...ctx, inlineDepth: ctx.inlineDepth + 1 };
  const kind = delimiter.length === 2 ? "strong" : "em";
  const children = inlineNodes(text.slice(start, close), deeper);
  return { nodes: [{ kind, children }], end };
}

// All runs of the text are measured in one backward pass the first time one is
// asked for, so each run costs its length once however many of its marks are
// tried as an opening.
function runEndAt(text: string, scan: InlineScan, at: number): number {
  scan.runEnds ??= measureRuns(text);
  return scan.runEnds[at];
}

function measureRuns(text: string): Int32Array {
  const ends = new Int32Array(text.length);
  for (let i = text.length - 1; i >= 0; i--)
    ends[i] = text[i] === text[i + 1] ? ends[i + 1] : i + 1;
  return ends;
}

function isWordCharacter(char: string | undefined): boolean {
  return char !== undefined && WORD_CHARACTER.test(char);
}

// Adjacent text joins one node, so a run of plain characters costs one.
function pushInline(out: Inline[], node: Inline, ctx: ParseContext): void {
  const last = out.at(-1);
  if (node.kind === "text" && last?.kind === "text") {
    last.text += node.text;
    return;
  }
  spend(ctx);
  out.push(node);
}
