#!/usr/bin/env node
/**
 * Responsibility: Retakes the documentation screenshots listed in a shot
 *   list from the demo app, each at its own viewport and pixel size.
 * Layer: Script. Documentation tooling, run by hand; nothing imports it.
 * Dependencies: playwright, sharp, vite, scripts/serve-dist.mjs,
 *   scripts/screenshots/install-demo.json, node built-ins.
 *
 *   node scripts/screenshots/capture.mjs [--shots <file>] \
 *     [--only overview.png,...] [--port 4174]
 *   node scripts/screenshots/capture.mjs --check [--shots <file>]
 *
 * The build is served as a demo-only install (install-demo.json), which opens
 * the demo with no sign-in and no browser-storage flag. The build goes to a
 * temporary folder, so dist/ is left alone. Each shot gets a fresh browser
 * context, so it starts from the demo's fictional seed; whatever else a
 * picture needs, its actions enter through the app's screens. A shot's
 * "install" swaps the served install config for that shot alone, for the
 * screens a demo-only install never shows (the sign-in card). CHROMIUM_PATH
 * names the browser; without it the container's Chromium is used when
 * present, else Playwright's own.
 */
import { spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const REPO = fileURLToPath(new URL("../../", import.meta.url));
const VITE = path.join(REPO, "node_modules/vite/bin/vite.js");
const SERVE_DIST = path.join(REPO, "scripts/serve-dist.mjs");
const DEFAULT_SHOTS = fileURLToPath(new URL("./shots.json", import.meta.url));
const DEMO_INSTALL = fileURLToPath(
  new URL("./install-demo.json", import.meta.url),
);
const DEFAULT_PORT = "4174";
// Pictures land only in the documentation's image folders.
const OUTPUT_DIRS = ["docs/wiki/images/", "docs/previews/", "docs/images/"];
const SHOT_KEYS = ["file", "route", "viewport", "actions", "install"];
// Install configs a shot may switch to live beside this script.
const INSTALL_DIR = "scripts/screenshots/";
// serve-dist's control path for swapping the served install config.
const INSTALL_CONTROL_PATH = "/__install";
const CONTAINER_CHROMIUM = "/opt/pw-browsers/chromium";
// Above this a picture is re-encoded with a palette, so the docs stay light
// to clone and to load on GitHub.
const MAX_PNG_BYTES = 400 * 1024;
const VIEWPORT_KEYS = ["width", "height", "deviceScaleFactor", "isMobile"];
// A target names one element by role and accessible name, label or text.
// "in" looks inside the last element with that role (the topmost dialog, the
// phone's tab bar); "nth" picks one of several matches, counting from 0.
const TARGET_KEYS = ["role", "name", "label", "text", "in", "nth"];
const ACTION_TIMEOUT_MS = 15_000;
// Charts size themselves from a ResizeObserver after the first paint.
const SETTLE_MS = 500;
// The records' default zone (DEFAULT_RECORDS_TIME_ZONE in
// src/domain/recordsTimeZone.ts), shown on the forms.
const TIME_ZONE = "America/New_York";
// The phone's top bar, which would otherwise cover a scrolled-to card.
const STICKY_BAR_PX = 72;
// A PNG's width and height are 32-bit big-endian integers in its IHDR chunk.
const PNG_WIDTH_OFFSET = 16;
const PNG_HEIGHT_OFFSET = 20;

/** What each action does, and the keys it takes besides `do` and a target. */
const VERBS = {
  click: { keys: [], run: ({ target }) => target.click() },
  check: { keys: [], run: ({ target }) => target.check() },
  fill: { keys: ["value"], run: ({ target }, a) => target.fill(a.value) },
  select: {
    keys: ["option"],
    run: ({ target }, a) => target.selectOption({ label: a.option }),
  },
  upload: {
    keys: ["file"],
    run: ({ target }, a) => target.setInputFiles(path.join(REPO, a.file)),
  },
  wait: { keys: [], run: ({ target }) => target.waitFor() },
  // Brings an element near the top of its scroll area, just below any sticky
  // bar, for pictures of something that starts out below the fold.
  scroll: {
    keys: [],
    run: ({ target }) =>
      target.evaluate((el, barPx) => {
        el.scrollIntoView({ block: "start" });
        if (!el.closest("[role=dialog]")) window.scrollBy(0, -barPx);
      }, STICKY_BAR_PX),
  },
  // A fresh load, as after a restart: the sidebar scrolls back to the top and
  // notices from earlier saves are gone.
  goto: {
    keys: ["route"],
    untargeted: true,
    run: ({ page }, a) => visit(page, a.route),
  },
};

try {
  await main(process.argv.slice(2));
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}

async function main(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      check: { type: "boolean", default: false },
      only: { type: "string" },
      port: { type: "string", default: DEFAULT_PORT },
      shots: { type: "string", default: DEFAULT_SHOTS },
    },
  });
  const shots = validateShotList(readShotFile(values.shots));
  if (values.check) {
    console.log(`${shots.length} shots are valid.`);
    return;
  }
  const chosen = chooseShots(shots, values.only);
  await withDemoServer(values.port, (baseUrl) => captureAll(chosen, baseUrl));
}

function readShotFile(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new Error(`Cannot read the shot list ${file}: ${firstLine(error)}`, {
      cause: error,
    });
  }
}

/**
 * Checks a parsed shot list against the format this script reads.
 *
 * @param list - The parsed contents of a shots file.
 * @returns The shots, each with its index in the list.
 * @throws {Error} Naming the shot by index (`shots[3] (file)`), and the action
 *   by index, for a missing or unknown key, a wrong type or a repeated file.
 */
function validateShotList(list) {
  if (!Array.isArray(list) || list.length === 0)
    throw new Error("The shot list must be a non-empty array.");
  const seen = new Set();
  return list.map((shot, index) => {
    const where = shotLabel(shot, index);
    validateShot(shot, where);
    if (seen.has(shot.file)) fail(where, "repeats an earlier shot's file");
    seen.add(shot.file);
    return { ...shot, actions: shot.actions ?? [], index };
  });
}

function validateShot(shot, where) {
  assertObject(shot, where);
  assertKnownKeys(shot, where, SHOT_KEYS);
  if (!isPicturePath(shot.file))
    fail(where, `"file" must be a .png path under ${OUTPUT_DIRS.join(", ")}`);
  if (!isRoute(shot.route)) fail(where, `"route" must start with "/"`);
  if (shot.install !== undefined && !isInstallPath(shot.install))
    fail(where, `"install" must be a .json path under ${INSTALL_DIR}`);
  validateViewport(shot.viewport, `${where}.viewport`);
  if (shot.actions !== undefined && !Array.isArray(shot.actions))
    fail(where, `"actions" must be an array`);
  shot.actions?.forEach((action, i) =>
    validateAction(action, `${where}.actions[${i}]`),
  );
}

function validateViewport(viewport, where) {
  assertObject(viewport, where);
  assertKnownKeys(viewport, where, VIEWPORT_KEYS);
  const { width, height, deviceScaleFactor = 1, isMobile = false } = viewport;
  for (const [key, value] of Object.entries({ width, height }))
    if (!Number.isInteger(value) || value <= 0)
      fail(where, `"${key}" must be a positive whole number of CSS pixels`);
  if (!(deviceScaleFactor > 0) || !imageSize(viewport).every(Number.isInteger))
    fail(where, `"deviceScaleFactor" must give whole image pixels`);
  if (typeof isMobile !== "boolean") fail(where, `"isMobile" must be boolean`);
}

function validateAction(action, where) {
  assertObject(action, where);
  const verb = Object.hasOwn(VERBS, action.do) ? VERBS[action.do] : undefined;
  if (!verb)
    fail(where, `"do" must be one of ${Object.keys(VERBS).join(", ")}`);
  const targetKeys = verb.untargeted ? [] : TARGET_KEYS;
  assertKnownKeys(action, where, ["do", ...verb.keys, ...targetKeys]);
  for (const key of verb.keys)
    if (typeof action[key] !== "string") fail(where, `"${key}" must be text`);
  if ("route" in action && !isRoute(action.route))
    fail(where, `"route" must start with "/"`);
  if (!verb.untargeted) validateTarget(action, where);
}

function validateTarget(action, where) {
  const ways = ["role", "label", "text"].filter((key) => key in action);
  if (ways.length !== 1)
    fail(where, `needs exactly one of "role", "label" or "text"`);
  if ("role" in action !== "name" in action)
    fail(where, `"role" and "name" go together`);
  if (action.in !== undefined && typeof action.in !== "string")
    fail(where, `"in" must be a role`);
  if (
    action.nth !== undefined &&
    !(Number.isInteger(action.nth) && action.nth >= 0)
  )
    fail(where, `"nth" must be a whole number from 0`);
}

function isRoute(route) {
  return typeof route === "string" && route.startsWith("/");
}

function isInstallPath(file) {
  if (typeof file !== "string" || file.includes("..")) return false;
  return file.startsWith(INSTALL_DIR) && file.endsWith(".json");
}

function isPicturePath(file) {
  if (typeof file !== "string" || file.includes("..")) return false;
  return file.endsWith(".png") && OUTPUT_DIRS.some((d) => file.startsWith(d));
}

function assertObject(value, where) {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    fail(where, "must be an object");
}

function assertKnownKeys(value, where, allowed) {
  const unknown = Object.keys(value).find((key) => !allowed.includes(key));
  if (unknown) fail(where, `unknown key "${unknown}"`);
}

// Image pixels: the viewport in CSS pixels times the device scale factor.
function imageSize({ width, height, deviceScaleFactor = 1 }) {
  return [width * deviceScaleFactor, height * deviceScaleFactor];
}

function shotLabel(shot, index) {
  const file = typeof shot?.file === "string" ? ` (${shot.file})` : "";
  return `shots[${index}]${file}`;
}

function fail(where, problem) {
  throw new Error(`${where}: ${problem}.`);
}

// --only takes file names (overview.png) or repository paths.
function chooseShots(shots, only) {
  if (!only) return shots;
  const names = only.split(",").map((name) => name.trim());
  const unknown = names.filter(
    (name) => !shots.some((shot) => matchesName(shot, name)),
  );
  if (unknown.length) throw new Error(`No shot for: ${unknown.join(", ")}.`);
  return shots.filter((shot) => names.some((name) => matchesName(shot, name)));
}

function matchesName(shot, name) {
  return shot.file === name || path.basename(shot.file) === name;
}

// The build also writes its source maps beside its own folder
// (scripts/releaseBuild.ts), so it builds one level down and the cleanup
// removes both.
async function withDemoServer(port, run) {
  const dir = mkdtempSync(path.join(tmpdir(), "screenshots-demo-"));
  const site = path.join(dir, "site");
  let server;
  try {
    buildApp(site);
    server = await startServer(site, port);
    await run(`http://127.0.0.1:${port}`);
  } finally {
    server?.kill();
    rmSync(dir, { recursive: true, force: true });
  }
}

// The build takes no settings: the served install gives them at load time.
function buildApp(outDir) {
  const result = spawnSync(
    process.execPath,
    [VITE, "build", "--outDir", outDir, "--emptyOutDir", "--logLevel", "error"],
    { cwd: REPO, stdio: "inherit" },
  );
  if (result.status !== 0)
    throw new Error(`The build failed (${result.status ?? result.signal}).`);
}

// serve-dist prints its first line once it listens; exiting first means the
// port is taken or the build is unreadable.
function startServer(dir, port) {
  const child = spawn(
    process.execPath,
    [SERVE_DIST, "--port", port, "--dir", dir, "--install", DEMO_INSTALL],
    { stdio: ["ignore", "pipe", "inherit"] },
  );
  return new Promise((resolve, reject) => {
    child.once("exit", (code) =>
      reject(new Error(`The demo server on port ${port} stopped (${code}).`)),
    );
    child.stdout.once("data", () => resolve(child));
  });
}

async function captureAll(shots, baseUrl) {
  const { chromium } = await import("playwright");
  const executablePath = chooseChromium();
  const browser = await chromium.launch(
    executablePath ? { executablePath } : {},
  );
  try {
    for (const shot of shots) {
      await captureShot(browser, baseUrl, shot);
      console.log(`Captured ${shot.file}`);
    }
  } finally {
    await browser.close();
  }
}

function chooseChromium() {
  if (process.env.CHROMIUM_PATH) return process.env.CHROMIUM_PATH;
  return existsSync(CONTAINER_CHROMIUM) ? CONTAINER_CHROMIUM : undefined;
}

async function captureShot(browser, baseUrl, shot) {
  if (!shot.install) return captureInContext(browser, baseUrl, shot);
  await switchInstall(baseUrl, { config: readInstall(shot) });
  try {
    await captureInContext(browser, baseUrl, shot);
  } finally {
    await switchInstall(baseUrl, { reset: true });
  }
}

function readInstall(shot) {
  try {
    return JSON.parse(readFileSync(path.join(REPO, shot.install), "utf8"));
  } catch (error) {
    throw new Error(
      `${shotLabel(shot, shot.index)} cannot read ${shot.install}: ${firstLine(error)}`,
      { cause: error },
    );
  }
}

async function switchInstall(baseUrl, change) {
  const response = await fetch(new URL(INSTALL_CONTROL_PATH, baseUrl), {
    method: "POST",
    body: JSON.stringify(change),
  });
  if (!response.ok)
    throw new Error(
      `The demo server refused the install change: ${await response.text()}`,
    );
}

async function captureInContext(browser, baseUrl, shot) {
  const where = shotLabel(shot, shot.index);
  const {
    width,
    height,
    deviceScaleFactor = 1,
    isMobile = false,
  } = shot.viewport;
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor,
    isMobile,
    hasTouch: isMobile,
    colorScheme: "light",
    reducedMotion: "reduce",
    serviceWorkers: "block",
    locale: "en-US",
    timezoneId: TIME_ZONE,
    baseURL: baseUrl,
  });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(ACTION_TIMEOUT_MS);
    await openRoute(page, shot.route, where);
    await runActions(page, shot.actions, where);
    await savePicture(page, shot, where);
  } finally {
    await context.close();
  }
}

async function openRoute(page, route, where) {
  try {
    await visit(page, route);
  } catch (error) {
    throw new Error(`${where} could not open ${route}: ${firstLine(error)}`, {
      cause: error,
    });
  }
}

function visit(page, route) {
  return page.goto(route, { waitUntil: "networkidle" });
}

async function runActions(page, actions, where) {
  for (const [i, action] of actions.entries()) {
    const verb = VERBS[action.do];
    const target = verb.untargeted ? undefined : locate(page, action);
    try {
      await verb.run({ page, target }, action);
    } catch (error) {
      const step = `${where}.actions[${i}] ${JSON.stringify(action)}`;
      throw new Error(`${step} failed: ${firstLine(error)}`, { cause: error });
    }
  }
}

function locate(page, action) {
  const scope = action.in ? page.getByRole(action.in).last() : page;
  const matches = findMatches(scope, action);
  return action.nth === undefined ? matches : matches.nth(action.nth);
}

function findMatches(scope, action) {
  if (action.role)
    return scope.getByRole(action.role, { name: action.name, exact: true });
  if (action.label) return scope.getByLabel(action.label, { exact: true });
  return scope.getByText(action.text, { exact: true });
}

async function savePicture(page, shot, where) {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(SETTLE_MS);
  const png = await page.screenshot({ animations: "disabled", caret: "hide" });
  const expected = imageSize(shot.viewport).join("x");
  const actual = `${png.readUInt32BE(PNG_WIDTH_OFFSET)}x${png.readUInt32BE(PNG_HEIGHT_OFFSET)}`;
  if (actual !== expected)
    throw new Error(`${where} came out ${actual} pixels, not ${expected}.`);
  writeFileSync(path.join(REPO, shot.file), await compress(png));
}

// A palette of 256 colours keeps UI text sharp; the size check above has
// already passed, and re-encoding keeps the dimensions.
async function compress(png) {
  if (png.length <= MAX_PNG_BYTES) return png;
  const { default: sharp } = await import("sharp");
  return sharp(png).png({ palette: true, compressionLevel: 9 }).toBuffer();
}

function firstLine(error) {
  return String(error instanceof Error ? error.message : error).split("\n")[0];
}
