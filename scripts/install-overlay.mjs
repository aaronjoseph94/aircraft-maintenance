/**
 * Responsibility: Command-line entry for the install overlay, which writes one
 *   install's deploy files from its settings (usage: scripts/installOverlay.ts).
 * Layer: Script. A launcher only: the overlay lives in scripts/installOverlay.ts.
 * Dependencies: esbuild (a pinned devDependency), wrangler, node:module,
 *   node:url, scripts/installOverlay.ts.
 *
 * That module shares the install schemas with the app and the Worker:
 * TypeScript with extensionless imports that Node cannot load, so it is
 * bundled in memory on every run, as scripts/bootstrap-admin.mjs does. Run it
 * from the repository root, after `npm ci`. wrangler is loaded only when a
 * run writes files, so `--check` stays quick.
 */
import { build } from "esbuild";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

// Read from the working directory, as wrangler reads it.
const WRANGLER_TEMPLATE = "wrangler.jsonc";

const require = createRequire(import.meta.url);
const bundle = await build({
  entryPoints: [fileURLToPath(new URL("./installOverlay.ts", import.meta.url))],
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  write: false,
  logLevel: "silent",
});
const source = Buffer.from(bundle.outputFiles[0].contents).toString("base64");
const { main } = await import(`data:text/javascript;base64,${source}`);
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
