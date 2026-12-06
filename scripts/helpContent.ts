/**
 * Responsibility: Turns the user wiki (docs/wiki/*.md) into the generated
 *   help module Ask AI searches, as Prettier-formatted TypeScript.
 * Layer: Script. Run by scripts/generate-help-content.mjs and checked by
 *   scripts/helpContent.test.ts; nothing here ships.
 * Dependencies: node:fs, node:path.
 *
 * Convex cannot read docs/ at run time, so the wiki is compiled into
 * src/domain/helpSections.ts and a test fails whenever the two drift.
 */
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

/** The wiki folder, relative to the repository root. */
export const WIKI_DIR = "docs/wiki";
/** The generated module, relative to the repository root. */
export const HELP_MODULE = "src/domain/helpSections.ts";

// Navigation only: the sidebar repeats the page list and holds no help.
const SKIPPED_PAGES = new Set(["_Sidebar.md"]);
const SECTION_HEADING = /^#{2,3} (.+)$/;
const LIST_ITEM = /^([-*]|\d+\.) /;
const MERMAID_FENCE = "```mermaid";
const CLOSING_FENCE = "```";

/** One section of a wiki page, as the generated module stores it. */
export interface HelpSectionText {
  page: string;
  file: string;
  heading: string;
  anchor: string;
  text: string;
}

/**
 * Reads every wiki page and renders the help module from them. Callers
 * format it with Prettier, which a bundled launcher cannot import here.
 *
 * @param root - The repository root.
 * @returns The module source, before Prettier.
 */
export function helpModuleSource(root: string): string {
  const sections = readWikiPages(path.join(root, WIKI_DIR)).flatMap((page) =>
    splitSections(page.file, page.text),
  );
  return moduleSource(sections);
}

/**
 * Splits one wiki page into its intro and its `##` and `###` sections.
 *
 * @param file - The page's file name, such as "Settings.md".
 * @param markdown - The page's Markdown.
 * @returns The sections in reading order, as plain text; sections with no
 *   text are left out.
 */
export function splitSections(
  file: string,
  markdown: string,
): HelpSectionText[] {
  const lines = markdown.split("\n");
  const page = (lines[0] ?? "").replace(/^# /, "").trim();
  const sections: { heading: string; lines: string[] }[] = [
    { heading: page, lines: [] },
  ];
  for (const line of lines.slice(1)) {
    const heading = SECTION_HEADING.exec(line);
    if (heading) sections.push({ heading: heading[1].trim(), lines: [] });
    else sections[sections.length - 1].lines.push(line);
  }
  return sections
    .map((s) => ({
      page,
      file,
      heading: plainInline(s.heading),
      anchor: slug(s.heading),
      text: plainText(s.lines),
    }))
    .filter((s) => s.text);
}

/**
 * The anchor GitHub gives a heading: lower case, punctuation dropped,
 * spaces as hyphens.
 *
 * @example slug("Who sees what?") === "who-sees-what"
 */
export function slug(heading: string): string {
  return heading
    .toLowerCase()
    .replace(/[^\p{L}\p{N} -]/gu, "")
    .replace(/ /g, "-");
}

function readWikiPages(dir: string): { file: string; text: string }[] {
  return readdirSync(dir)
    .filter((file) => file.endsWith(".md") && !SKIPPED_PAGES.has(file))
    .sort()
    .map((file) => ({
      file,
      text: readFileSync(path.join(dir, file), "utf8"),
    }));
}

// A diagram flattens into node ids and arrows, up to a third of a 1,500
// character search result for a model to untangle, and the prose around it
// already says the same. Every fence in the wiki is a diagram; one left
// open drops the rest of its section, which a test would show.
function withoutDiagrams(lines: string[]): string[] {
  let inDiagram = false;
  return lines.filter((raw) => {
    const line = raw.trim();
    const closes = inDiagram && line === CLOSING_FENCE;
    if (!inDiagram && line === MERMAID_FENCE) inDiagram = true;
    if (closes) inDiagram = false;
    return !inDiagram && !closes;
  });
}

// Wrapped lines are joined back into one line per paragraph, list item or
// table row, so steps still read in order and bold that wraps is stripped.
function plainText(sectionLines: string[]): string {
  const blocks: string[] = [];
  let open = false;
  for (const raw of withoutDiagrams(sectionLines)) {
    const line = keptLine(raw);
    if (line === undefined) continue;
    const row = raw.trim().startsWith("|");
    if (open && line && !row && !LIST_ITEM.test(line))
      blocks[blocks.length - 1] += " " + line;
    else if (line) blocks.push(line);
    open = Boolean(line) && !row;
  }
  return blocks.map(plainInline).join("\n");
}

// undefined drops the line: images, table rules and the link back home.
function keptLine(raw: string): string | undefined {
  const line = raw.trim();
  if (/^!\[/.test(line) || /^\|[\s|:-]+\|$/.test(line)) return undefined;
  if (/^\[User guide\]\(Home\.md\)$/.test(line)) return undefined;
  if (!line.startsWith("|")) return line;
  const cells = line
    .slice(1, -1)
    .split("|")
    .map((c) => plainInline(c.trim()));
  return cells.filter(Boolean).join(" · ");
}

function plainInline(text: string): string {
  return text
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

function moduleSource(sections: HelpSectionText[]): string {
  return `/**
 * Responsibility: The user wiki (docs/wiki/*.md) as plain-text sections, for
 *   Ask AI's help search.
 * Layer: Domain. Generated static data; no I/O, no React.
 * Dependencies: none.
 *
 * Generated by \`npm run generate:help\` (scripts/helpContent.ts); do not edit.
 * scripts/helpContent.test.ts fails when this file no longer matches the wiki.
 */

/** One section of a user-wiki page, as plain text. */
export interface HelpSection {
  /** The page title, its \`#\` heading. */
  page: string;
  /** The page's file in docs/wiki. */
  file: string;
  heading: string;
  /** The heading's anchor on the page. */
  anchor: string;
  text: string;
}

/** Every section of the user wiki, by page file name, in reading order. */
export const HELP_SECTIONS: readonly HelpSection[] = ${JSON.stringify(sections)};
`;
}
