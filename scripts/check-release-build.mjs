#!/usr/bin/env node
/**
 * Responsibility: Refuses, with exit 1, a release build that is not fit to
 *   publish, listing every problem (usage: check-release-build.mjs <build
 *   folder> <release>).
 * Layer: Script. Reads the build folder; writes nothing.
 * Dependencies: node:fs, node:path.
 *
 * One build serves every install, so it must carry its release, publish no
 * source map, load the error-reporting chunk only on demand (vite.config.ts:
 * neither the page nor the precache names it), hold no build-time setting,
 * keep the hidden files a copy can lose, and leave the Worker's paths
 * (worker/paths.ts) to the Worker.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";

const USAGE =
  "Usage: node scripts/check-release-build.mjs <build folder> <release id>";
const SENTRY_CHUNK = /^assets\/sentry-[^/]+\.js$/;
// Precache entries are quoted URLs; sw.js's on-demand route names the chunk
// too, unquoted, as /^\/assets\/(…|sentry-)/.
const PRECACHED_SENTRY_CHUNK = '"assets/sentry-';
// A copy without hidden files loses both, and with them the list of files
// wrangler must not publish and the security files .well-known/ holds.
const HIDDEN_FILES = [".assetsignore", ".well-known/security.txt"];
// isWorkerPath in worker/paths.ts. Cloudflare runs the Worker only for a path
// no file matches, so a file at one of these would be answered in its place.
// Its HTML handling also answers /config.json from config.json.html, and
// redirects it to /config.json/ when config.json/index.html exists.
const WORKER_FILES = ["config.json", "manifest.webmanifest"];
const WORKER_FOLDERS = ["icons/", "brand/"];

const [folder, release] = process.argv.slice(2);
if (!folder || !release) exitWithError(USAGE);
const pagePath = path.join(folder, "index.html");
if (!existsSync(pagePath))
  exitWithError(`${pagePath} is missing: build first (npm run build).`);

const problems = problemsOf(folder, release);
if (problems.length > 0) exitWithError(problems.join("\n"));
console.log(`${folder} is release ${release} and fit to publish.`);

function problemsOf(dir, expectedRelease) {
  const files = listFiles(dir);
  const page = readFileSync(path.join(dir, "index.html"), "utf8");
  const hasServiceWorker = files.includes("sw.js");
  const serviceWorker = hasServiceWorker
    ? readFileSync(path.join(dir, "sw.js"), "utf8")
    : "";
  const stamped = releaseOf(page);
  const maps = files.filter((file) => file.endsWith(".map"));
  const chunks = files.filter((file) => SENTRY_CHUNK.test(file));
  const tokens = page.match(/%VITE_\w+%/g) ?? [];
  const lost = HIDDEN_FILES.filter((file) => !files.includes(file));
  const shadowing = files.filter(isWorkerFile);
  return [
    stamped !== expectedRelease &&
      `The build is release ${stamped}, not ${expectedRelease}.`,
    maps.length > 0 &&
      `Source maps must never be published: ${maps.join(", ")}.`,
    !hasServiceWorker &&
      "The build has no sw.js, the service worker that lets it work offline.",
    chunks.length !== 1 &&
      `Expected one error-reporting chunk (assets/sentry-*.js), found ${chunks.length}.`,
    page.includes("sentry-") &&
      "index.html names the error-reporting chunk, so an offline start would need it.",
    serviceWorker.includes(PRECACHED_SENTRY_CHUNK) &&
      "sw.js precaches the error-reporting chunk, which is cached on first use to keep the install small.",
    tokens.length > 0 &&
      `index.html holds a build-time value (${tokens.join(", ")}): an install's settings come from /config.json.`,
    ...lost.map(
      (file) =>
        `The build has no ${file}, which a copy without hidden files loses (upload-artifact needs include-hidden-files).`,
    ),
    shadowing.length > 0 &&
      `Files at the Worker's paths would be answered in its place: ${shadowing.join(", ")}.`,
  ].filter(Boolean);
}

// vite.config.ts writes the release into index.html.
function releaseOf(page) {
  return page.match(/<meta name="release" content="([^"]*)"/)?.[1] ?? "none";
}

function isWorkerFile(file) {
  const answers = (name) =>
    file === name || file === `${name}.html` || file.startsWith(`${name}/`);
  return (
    WORKER_FILES.some(answers) ||
    WORKER_FOLDERS.some((folder) => file.startsWith(folder))
  );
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
