/**
 * Responsibility: Command-line entry for `npm run generate:help`: rewrites
 *   src/domain/helpSections.ts from the user wiki.
 * Layer: Script. A launcher only: the conversion lives in
 *   scripts/helpContent.ts. Reads docs/wiki, writes that one module.
 * Dependencies: prettier, scripts/importBundle.mjs, scripts/helpContent.ts,
 *   node:fs, node:url.
 *
 * The converter is TypeScript, so it is bundled in memory on every run. Run
 * `npm ci` first.
 */
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { format, resolveConfig } from "prettier";
import { importBundle } from "./importBundle.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const { helpModuleSource, HELP_MODULE } = await importBundle({
  entryPoints: [fileURLToPath(new URL("./helpContent.ts", import.meta.url))],
});
const target = fileURLToPath(new URL(`../${HELP_MODULE}`, import.meta.url));
const options = await resolveConfig(target);
const formatted = await format(helpModuleSource(root), {
  ...options,
  filepath: target,
});
writeFileSync(target, formatted);
console.log(`Wrote ${HELP_MODULE}.`);
