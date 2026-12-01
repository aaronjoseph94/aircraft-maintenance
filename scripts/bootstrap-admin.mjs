/**
 * Responsibility: Command-line entry for `npm run setup:admin`.
 * Layer: Script. A launcher only: the setup lives in scripts/bootstrapAdmin.ts.
 * Dependencies: node:url, scripts/importBundle.mjs, scripts/bootstrapAdmin.ts.
 *
 * That module shares the app's password rule, so it is bundled in memory on
 * every run. Run `npm ci` first.
 */
import { fileURLToPath } from "node:url";
import { importBundle } from "./importBundle.mjs";

const { main } = await importBundle({
  entryPoints: [fileURLToPath(new URL("./bootstrapAdmin.ts", import.meta.url))],
});
process.exitCode = await main(process.argv.slice(2));
