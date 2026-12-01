/**
 * Responsibility: Loads TypeScript into a Node script: bundles it in memory
 *   with esbuild and imports the bundle, writing nothing to disk.
 * Layer: Script. Launcher support for scripts/; nothing here ships.
 * Dependencies: esbuild (a pinned devDependency).
 *
 * The scripts share TypeScript with the app and the Worker, whose
 * extensionless imports Node cannot load. A module imported from a data: URL
 * resolves only Node built-ins and absolute URLs, so the bundle carries
 * everything else.
 */
import { build } from "esbuild";

/**
 * Bundles one TypeScript entry for this Node and imports it.
 *
 * @param {{ entryPoints: string[] } | { stdin: import("esbuild").StdinOptions }} entry
 *   esbuild's entry: absolute paths, or source with its `resolveDir`.
 * @returns {Promise<Record<string, unknown>>} The bundle's exports.
 * @throws What esbuild throws when the entry does not build.
 */
export async function importBundle(entry) {
  const bundle = await build({
    ...entry,
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node22",
    write: false,
    logLevel: "silent",
  });
  const source = Buffer.from(bundle.outputFiles[0].contents).toString("base64");
  return import(`data:text/javascript;base64,${source}`);
}
