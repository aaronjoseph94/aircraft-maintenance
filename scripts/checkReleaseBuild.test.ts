/**
 * Responsibility: Pins check-release-build.mjs, the gate CI runs on the build
 *   it keeps: each refusal and its exact message, all listed in one run.
 * Layer: Test. Runs the script in a child process on fixture builds written
 *   to a temporary folder.
 * Dependencies: vitest, node:child_process, node:fs, node:os, node:path,
 *   scripts/check-release-build.mjs.
 *
 * @vitest-environment node
 */
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const SCRIPT = path.resolve(__dirname, "check-release-build.mjs");
const RELEASE = "0123456789abcdef0123456789abcdef01234567";
const SENTRY_CHUNK = "assets/sentry-CjBXnYKc.js";
// sw.js names the chunk in its on-demand route (src/sw.ts) but must leave it
// out of the precache list.
const SERVICE_WORKER =
  "/^\\/assets\\/(pdfRuntime-|sentry-)/.test(e.pathname);" +
  'precacheAndRoute([{"revision":null,"url":"assets/index-AbC.js"},' +
  '{"revision":"1","url":"index.html"}]);';
// A build as vite.config.ts writes it, reduced to what the checks read.
const GOOD_BUILD: Readonly<Record<string, string>> = {
  "index.html": page(`<meta name="release" content="${RELEASE}" />`),
  "assets/index-AbC.js": 'import("./sentry-CjBXnYKc.js");',
  [SENTRY_CHUNK]: "export {};",
  "sw.js": SERVICE_WORKER,
};

let root: string;
let build: string;

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "release-build-"));
  build = path.join(root, "dist");
  writeBuild(GOOD_BUILD);
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("check-release-build.mjs", () => {
  it("passes a build stamped with the release that is fit to keep", () => {
    const run = check();

    expect(run.stderr).toBe("");
    expect(run.status).toBe(0);
    expect(run.stdout).toBe(
      `${build} is release ${RELEASE} and fit to publish.\n`,
    );
  });

  it("refuses a build stamped with another release, naming both", () => {
    writeBuild({
      "index.html": page('<meta name="release" content="development" />'),
    });

    expect(refusals()).toEqual([
      `The build is release development, not ${RELEASE}.`,
    ]);
  });

  it("refuses a page without a release stamp", () => {
    writeBuild({ "index.html": page("") });

    expect(refusals()).toEqual([`The build is release none, not ${RELEASE}.`]);
  });

  it("refuses source maps anywhere in the build, naming each", () => {
    writeBuild({ "sw.js.map": "{}", "assets/index-AbC.css.map": "{}" });

    expect(refusals()).toEqual([
      "Source maps must never be published: assets/index-AbC.css.map, sw.js.map.",
    ]);
  });

  it("refuses a build without the error-reporting chunk", () => {
    unlinkSync(path.join(build, SENTRY_CHUNK));

    expect(refusals()).toEqual([
      "Expected one error-reporting chunk (assets/sentry-*.js), found 0.",
    ]);
  });

  it("refuses a build with two error-reporting chunks", () => {
    writeBuild({ "assets/sentry-Other.js": "export {};" });

    expect(refusals()).toEqual([
      "Expected one error-reporting chunk (assets/sentry-*.js), found 2.",
    ]);
  });

  // What rolldown does when the chunk group takes in the SDK's dependencies
  // (vite.config.ts, includeDependenciesRecursively).
  it("refuses a page that names the error-reporting chunk", () => {
    writeBuild({
      "index.html": page(
        `<meta name="release" content="${RELEASE}" />` +
          `<link rel="modulepreload" href="/${SENTRY_CHUNK}">`,
      ),
    });

    expect(refusals()).toEqual([
      "index.html names the error-reporting chunk, so an offline start would need it.",
    ]);
  });

  it("refuses a precache that holds the error-reporting chunk", () => {
    writeBuild({
      "sw.js": SERVICE_WORKER.replace(
        "]);",
        `,{"revision":null,"url":"${SENTRY_CHUNK}"}]);`,
      ),
    });

    expect(refusals()).toEqual([
      "sw.js precaches the error-reporting chunk, which is cached on first use to keep the install small.",
    ]);
  });

  it("refuses a page token Vite would fill from the build's environment", () => {
    writeBuild({
      "index.html": page(
        `<meta name="release" content="${RELEASE}" /><title>%VITE_APP_NAME%</title>`,
      ),
    });

    expect(refusals()).toEqual([
      "index.html holds a build-time value (%VITE_APP_NAME%): an install's settings come from /config.json.",
    ]);
  });

  it("lists every problem in one run", () => {
    writeBuild({
      "index.html": page("%VITE_A% %VITE_B%"),
      "assets/a.js.map": "{}",
    });

    expect(refusals()).toEqual([
      `The build is release none, not ${RELEASE}.`,
      "Source maps must never be published: assets/a.js.map.",
      "index.html holds a build-time value (%VITE_A%, %VITE_B%): an install's settings come from /config.json.",
    ]);
  });

  it("refuses a folder with no build, saying to build first", () => {
    const run = check(path.join(root, "missing"));

    expect(run.status).toBe(1);
    expect(run.stderr).toBe(
      `${path.join(root, "missing")}/index.html is missing: build first (npm run build).\n`,
    );
  });

  // An unset GitHub variable expands to an empty string.
  it.each([
    ["no arguments", []],
    ["an empty release", [build, ""]],
  ])("refuses %s with its usage", (_case, args) => {
    const run = spawnSync(process.execPath, [SCRIPT, ...args], {
      encoding: "utf8",
    });

    expect(run.status).toBe(1);
    expect(run.stderr).toBe(
      "Usage: node scripts/check-release-build.mjs <build folder> <release id>\n",
    );
  });
});

/** Writes files into the fixture build, creating their folders. */
function writeBuild(files: Readonly<Record<string, string>>): void {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(build, name)), { recursive: true });
    writeFileSync(path.join(build, name), text);
  }
}

function page(head: string): string {
  return `<!doctype html><html><head>${head}<script type="module" src="/assets/index-AbC.js"></script></head></html>`;
}

function check(folder = build) {
  return spawnSync(process.execPath, [SCRIPT, folder, RELEASE], {
    encoding: "utf8",
  });
}

/** The refusals of a run that must fail, one per stderr line. */
function refusals(): string[] {
  const run = check();
  expect(run.status).toBe(1);
  expect(run.stdout).toBe("");
  return run.stderr.trimEnd().split("\n");
}
