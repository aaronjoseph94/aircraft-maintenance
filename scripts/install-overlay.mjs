/**
 * Responsibility: Command-line entry for the install overlay, which writes one
 *   install's deploy files from its settings (usage: scripts/installOverlay.ts).
 * Layer: Script. A launcher only: the overlay lives in scripts/installOverlay.ts.
 * Dependencies: wrangler, node:module, node:url, scripts/importBundle.mjs,
 *   scripts/installOverlay.ts.
 *
 * That module shares the install schemas with the app and the Worker, so it
 * is bundled in memory on every run. Run it from the repository root, after
 * `npm ci`. wrangler is loaded only when a run writes files, so `--check`
 * stays quick.
 */
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { importBundle } from "./importBundle.mjs";

// Read from the working directory, as wrangler reads it.
const WRANGLER_TEMPLATE = "wrangler.jsonc";

const require = createRequire(import.meta.url);
const { main } = await importBundle({
  entryPoints: [fileURLToPath(new URL("./installOverlay.ts", import.meta.url))],
});
process.exitCode = await main(process.argv.slice(2), process.env, {
  readWranglerTemplate: () =>
    require("wrangler").experimental_readRawConfig({
      config: WRANGLER_TEMPLATE,
    }).rawConfig,
  readStdin,
});

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}
