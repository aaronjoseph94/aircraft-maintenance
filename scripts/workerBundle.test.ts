/**
 * Responsibility: Pins the Worker's bundle size and what it reaches: zod's
 *   locales and the fleet model stay out of every request's cold start.
 * Layer: Test. Vitest suite; bundles the Worker in memory, writes nothing.
 * Dependencies: node:path, esbuild, worker/index.ts.
 *
 * The Worker checks Convex's public branding with the domain's own schema. A
 * named zod import (`{ z }`) keeps all of zod's locales, and a value import
 * of the organization module pulls in most of the domain: either one makes
 * the bundle about five times larger.
 */
import { resolve } from "node:path";
import { build } from "esbuild";
import { expect, it } from "vitest";

const ROOT = resolve(import.meta.dirname, "..");
// About 95 KB today; a locale or fleet leak adds well over 300 KB.
const WORKER_BUNDLE_BUDGET_BYTES = 150_000;
const HEAVY = ["src/domain/fleet.ts", "src/domain/model.ts"];

it("keeps the Worker's bundle under its budget, clear of the fleet model", async () => {
  const { outputFiles, metafile } = await build({
    entryPoints: [resolve(ROOT, "worker/index.ts")],
    absWorkingDir: ROOT,
    bundle: true,
    minify: true,
    platform: "neutral",
    format: "esm",
    write: false,
    metafile: true,
    logLevel: "silent",
  });
  const [output] = Object.values(metafile.outputs);
  const kept = Object.entries(output.inputs)
    .filter(([, input]) => input.bytesInOutput > 0)
    .map(([file]) => file);

  expect(kept).toContain("src/domain/branding.ts");
  for (const heavy of HEAVY) expect(kept, heavy).not.toContain(heavy);
  expect(outputFiles[0].contents.byteLength).toBeLessThan(
    WORKER_BUNDLE_BUDGET_BYTES,
  );
});
