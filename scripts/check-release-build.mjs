#!/usr/bin/env node
/**
 * Responsibility: Refuses a release build that is not fit to publish, listing
 *   every problem (usage: check-release-build.mjs <build folder> <release>).
 * Layer: Script. Build gate in CI; reads the build, exits 1 on any refusal.
 * Dependencies: node:fs, node:path.
 *
 * One build serves every install, so it must carry its release, publish no
 * source map, load the error-reporting chunk only on demand (vite.config.ts:
 * neither the page nor the precache names it) and hold no build-time setting.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";

const USAGE =
  "Usage: node scripts/check-release-build.mjs <build folder> <release id>";
const SENTRY_CHUNK = /^sentry-.+\.js$/;
// Precache entries are quoted URLs; sw.js's on-demand route names the chunk
// too, unquoted, as /^\/assets\/(…|sentry-)/.
const PRECACHED_SENTRY_CHUNK = '"assets/sentry-';

const [folder, release] = process.argv.slice(2);
if (!folder || !release) exitWithError(USAGE);
const pagePath = path.join(folder, "index.html");
if (!existsSync(pagePath))
  exitWithError(`${pagePath} is missing: build first (npm run build).`);

const problems = problemsOf(folder, release);
if (problems.length > 0) exitWithError(problems.join("\n"));
console.log(`${folder} is release ${release} and fit to publish.`);

function problemsOf(dir, expectedRelease) {
  const page = readFileSync(path.join(dir, "index.html"), "utf8");
  const serviceWorker = readFileSync(path.join(dir, "sw.js"), "utf8");
  const stamped = releaseOf(page);
  const maps = listFiles(dir).filter((file) => file.endsWith(".map"));
  const chunks = readdirSync(path.join(dir, "assets")).filter((name) =>
    SENTRY_CHUNK.test(name),
  );
  const tokens = page.match(/%VITE_\w+%/g) ?? [];
  return [
    stamped !== expectedRelease &&
      `The build is release ${stamped}, not ${expectedRelease}.`,
    maps.length > 0 &&
      `Source maps must never be published: ${maps.join(", ")}.`,
    chunks.length !== 1 &&
      `Expected one error-reporting chunk (assets/sentry-*.js), found ${chunks.length}.`,
    page.includes("sentry-") &&
      "index.html names the error-reporting chunk, so an offline start would need it.",
    serviceWorker.includes(PRECACHED_SENTRY_CHUNK) &&
      "sw.js precaches the error-reporting chunk, which is cached on first use to keep the install small.",
    tokens.length > 0 &&
      `index.html holds a build-time value (${tokens.join(", ")}): an install's settings come from /config.json.`,
  ].filter(Boolean);
}

// vite.config.ts writes the release into index.html.
function releaseOf(page) {
  return page.match(/<meta name="release" content="([^"]*)"/)?.[1] ?? "none";
}

function listFiles(dir) {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(dir, path.join(entry.parentPath, entry.name)))
    .sort();
}

function exitWithError(message) {
  console.error(message);
  process.exit(1);
}
