/**
 * Responsibility: Names a release build (its release id) and moves its source
 *   maps out of the folder that gets published.
 * Layer: Script. Read by vite.config.ts at build time; nothing here ships.
 * Dependencies: node:fs, node:path.
 *
 * One build serves every install, and its source maps go only to the
 * vendor's Sentry, never into a published site (ADR-0016).
 */
import { mkdirSync, readdirSync, renameSync } from "node:fs";
import path from "node:path";

// A release named on purpose (a tag, say), then the commit GitHub Actions
// builds.
const RELEASE_ID_SOURCES = ["RELEASE_ID", "GITHUB_SHA"] as const;
const DEVELOPMENT_RELEASE = "development";
// The id goes into index.html, the bundle and Sentry's release names, so
// only characters safe in all three pass.
const RELEASE_ID_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;

/**
 * The release this build belongs to: `RELEASE_ID`, else the commit
 * (`GITHUB_SHA`), else `"development"`. An empty variable counts as unset.
 *
 * @param env - The build's environment variables.
 * @returns The first non-empty source, unchanged.
 * @throws {Error} `<variable> is not a release id: use 1 to 64 letters,
 *   digits, ".", "_" or "-".` when that first non-empty source breaks the
 *   rule.
 */
export function releaseIdFrom(
  env: Readonly<Record<string, string | undefined>>,
): string {
  for (const name of RELEASE_ID_SOURCES) {
    const id = env[name];
    if (id) return assertReleaseId(name, id);
  }
  return DEVELOPMENT_RELEASE;
}

/**
 * Moves every `.map` file under a build folder to the same path under the
 * sibling folder `<outDir>-sourcemaps`, replacing a map of the same name.
 *
 * @param outDir - The build's output folder, such as `dist`.
 * @returns The moved maps' paths relative to `outDir`, sorted; empty when
 *   the folder holds no map, so a second run moves nothing.
 */
export function moveSourceMaps(outDir: string): string[] {
  const target = `${outDir}-sourcemaps`;
  const maps = listSourceMaps(outDir);
  for (const map of maps) {
    mkdirSync(path.dirname(path.join(target, map)), { recursive: true });
    renameSync(path.join(outDir, map), path.join(target, map));
  }
  return maps;
}

function assertReleaseId(name: string, id: string): string {
  if (RELEASE_ID_PATTERN.test(id)) return id;
  throw new Error(
    `${name} is not a release id: use 1 to 64 letters, digits, ".", "_" or "-".`,
  );
}

function listSourceMaps(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".map"))
    .map((entry) => path.relative(dir, path.join(entry.parentPath, entry.name)))
    .sort();
}
