/**
 * Responsibility: Command-line entry for `npm run setup:code`.
 * Layer: Script. A launcher only: the command lives in scripts/setupCode.ts.
 * Dependencies: node:url, scripts/importBundle.mjs, scripts/setupCode.ts.
 *
 * That module shares the app's setup-code rules, so it is bundled in memory
 * on every run. Run `npm ci` first.
 */
import { fileURLToPath } from "node:url";
import { importBundle } from "./importBundle.mjs";

const { main } = await importBundle({
  entryPoints: [fileURLToPath(new URL("./setupCode.ts", import.meta.url))],
});
process.exitCode = await main(process.argv.slice(2));
