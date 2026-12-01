/**
 * Responsibility: Reads the parts of a GitHub workflow file that the workflow
 *   tests pin, by its text.
 * Layer: Test. Vitest support; reads .github/workflows, never contacts GitHub.
 * Dependencies: node:fs, node:url.
 *
 * Text, not a YAML parser: the repository has no YAML package, and every
 * workflow here keeps one layout (two-space indents, one key per line).
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const WORKFLOWS = fileURLToPath(
  new URL("../../.github/workflows/", import.meta.url),
);

/**
 * One workflow file's lines, as written.
 *
 * @param file - Its name in .github/workflows, such as `ci.yml`.
 * @throws What the file system throws for a missing file.
 */
export function readWorkflow(file: string): string[] {
  return readFileSync(`${WORKFLOWS}${file}`, "utf8").split("\n");
}

/**
 * The lines under one key: those after the first line equal to `keyLine`, up
 * to the next content line indented no deeper.
 *
 * @param lines - A workflow's lines, or a part of them.
 * @param keyLine - The key's whole line, indentation included (`    with:`).
 * @returns The block's lines as written, without the blank lines that end it.
 * @throws Error when no line equals `keyLine`.
 */
export function blockUnder(
  lines: readonly string[],
  keyLine: string,
): string[] {
  const start = lines.indexOf(keyLine);
  if (start < 0) throw new Error(`The workflow has no line "${keyLine}".`);
  const depth = indentOf(keyLine);
  const body = lines.slice(start + 1);
  const end = body.findIndex(
    (line) => line.trim() !== "" && indentOf(line) <= depth,
  );
  const block = body.slice(0, end < 0 ? body.length : end);
  while (block.length > 0 && block[block.length - 1].trim() === "") block.pop();
  return block;
}

function indentOf(line: string): number {
  return line.search(/\S/);
}
