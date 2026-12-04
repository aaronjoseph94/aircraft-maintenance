/**
 * Responsibility: Pins that the public branding schema stays light enough
 *   for the Worker: its runtime import graph never reaches the fleet model.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: node:fs, node:path, esbuild (transform only, to drop
 *   type-only imports as the bundler does), src/domain/branding.ts.
 *
 * The Worker imports this module to check what Convex answers before sign-in.
 * Pulling in fleet.ts drags most of the domain into every Worker request's
 * cold start, about four times the Worker's size.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { transformSync } from "esbuild";
import { expect, it } from "vitest";

const ROOT = resolve(import.meta.dirname, "../..");
const HEAVY = ["src/domain/fleet.ts", "src/domain/model.ts"];

it("keeps the public branding schema's imports clear of the fleet model", () => {
  const reached = runtimeImportGraph("src/domain/branding.ts");
  expect(reached).toContain("src/domain/installConfig.ts");
  for (const heavy of HEAVY) expect(reached, heavy).not.toContain(heavy);
});

// Proves the walk follows imports through a module, so the test above cannot
// pass by reaching nothing.
it("finds the fleet model through the organization's imports", () => {
  expect(runtimeImportGraph("src/domain/organization.ts")).toContain(
    "src/domain/fleet.ts",
  );
});

function runtimeImportGraph(entry: string): string[] {
  const seen = new Set<string>();
  const pending = [resolve(ROOT, entry)];
  for (let file = pending.pop(); file; file = pending.pop()) {
    if (seen.has(file)) continue;
    seen.add(file);
    pending.push(...localImportsOf(file));
  }
  return [...seen].map((file) => relative(ROOT, file));
}

function localImportsOf(file: string): string[] {
  const { code } = transformSync(readFileSync(file, "utf8"), {
    loader: file.endsWith(".tsx") ? "tsx" : "ts",
    format: "esm",
  });
  const specifiers = [
    ...code.matchAll(/(?:from\s*|import\s*\(?\s*)"(\.[^"]+)"/g),
  ].map((match) => match[1]);
  return specifiers.map((specifier) =>
    resolveModule(resolve(dirname(file), specifier)),
  );
}

function resolveModule(base: string): string {
  const found = [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`].find(
    (candidate) => candidate.match(/\.tsx?$/) && existsSync(candidate),
  );
  if (!found) throw new Error(`Cannot resolve import ${base}`);
  return found;
}
