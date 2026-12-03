#!/usr/bin/env node
/**
 * Responsibility: Serves a production build as Cloudflare Workers Static
 *   Assets serves an install (wrangler.jsonc), through the real Worker, so
 *   every browser test runs under production routing and headers.
 * Layer: Script. A test server on 127.0.0.1 only; never deployed.
 * Dependencies: Node.js built-ins, scripts/importBundle.mjs, worker/index.ts,
 *   worker/installConfig.ts, src/domain/installConfig.ts,
 *   scripts/devInstallConfig.ts.
 *
 *   node scripts/serve-dist.mjs [--port 4173] [--dir dist] [--report-csp]
 *     [--install <config.json> | --install-from-env <.env file>]
 *
 * Mirrors _headers, .assetsignore, the /index.html -> / redirect and
 * Cloudflare's routing. --install gives the Worker an install config's
 * variables (loopback http allowed) and opens /__install, where browser specs
 * swap them and age or clear the Worker's edge cache, an in-memory stand-in
 * for Cloudflare's (Node has none). --install-from-env does the same with the
 * config the dev server builds from a dotenv file's values alone, such as the
 * .env.local that names a local backend. Without either flag /config.json
 * answers 500. --report-csp adds a report-uri, collects reports at GET
 * /__csp-report and allows the local Convex backend (npm run dev:local); the
 * published policy is unchanged.
 */
import { createServer } from "node:http";
import { readFileSync, statSync } from "node:fs";
import { basename, extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import { importBundle } from "./importBundle.mjs";

// /__install swaps what /config.json answers, so nothing beyond this
// computer may reach the server.
const LISTEN_HOST = "127.0.0.1";
const REPORT_PATH = "/__csp-report";
const CONTROL_PATH = "/__install";
const CONTROL_USAGE =
  'Send {"config": <install config>}, {"vars": <text variables>}, ' +
  '{"ageEdgeCache": <seconds>} or {"reset": true}.';
const LOCAL_BACKEND =
  "http://127.0.0.1:3210 ws://127.0.0.1:3210 http://127.0.0.1:3211";
// Cloudflare's default for static assets that _headers does not override.
const DEFAULT_CACHE_CONTROL = "public, max-age=0, must-revalidate";
const READ_METHODS = ["GET", "HEAD"];
const REPO = fileURLToPath(new URL("..", import.meta.url));
// Bundled in memory at start-up (scripts/importBundle.mjs). The Worker comes
// first: its first import sets zod's jitless mode.
const WORKER_ENTRY = `
export { default as worker } from "./worker/index.ts";
export { workerVarsFor } from "./worker/installConfig.ts";
export { describeIssues, installConfigSchema } from "./src/domain/installConfig.ts";
export { devInstallConfig } from "./scripts/devInstallConfig.ts";
`;
// Read as configuration, never served as assets.
const CONFIG_FILES = ["_headers", "_redirects", ".assetsignore"];
const CONTENT_TYPES = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".jpg": "image/jpeg",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ttf": "font/ttf",
  ".txt": "text/plain; charset=utf-8",
  ".wasm": "application/wasm",
  ".webmanifest": "application/manifest+json",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

const args = process.argv.slice(2);
if (args.includes("--host"))
  throw Error(`--host: serve-dist listens on ${LISTEN_HOST} only.`);
const port = Number(option("--port", "4173"));
const root = resolve(option("--dir", "dist"));
const reportCsp = args.includes("--report-csp");
const installFile = option("--install", undefined);
const envFile = option("--install-from-env", undefined);
if (installFile && envFile)
  throw Error("Give --install or --install-from-env, not both.");
const installSource = installFile ?? envFile;
const rules = parseHeaders(readOptional(join(root, "_headers")));
const ignored = parseAssetsIgnore(readOptional(join(root, ".assetsignore")));
const reports = [];
const {
  worker,
  workerVarsFor,
  describeIssues,
  installConfigSchema,
  devInstallConfig,
} = await loadWorker();
const startupVars = readStartupVars();
let vars = startupVars;
const edgeCache = installEdgeCache();
const assets = { fetch: async (request) => answerAsset(request) };

createServer(serve).listen(port, LISTEN_HOST, () => {
  console.log(
    `Serving ${root} at http://${LISTEN_HOST}:${port} with ${rules.length} _headers rules${reportCsp ? " (collecting CSP reports)" : ""}${installSource ? ` and the install in ${installSource}` : ""}`,
  );
});

function option(name, fallback) {
  const index = args.indexOf(name);
  return index === -1 ? fallback : args[index + 1];
}

function loadWorker() {
  return importBundle({
    stdin: { contents: WORKER_ENTRY, resolveDir: REPO, loader: "ts" },
  });
}

function readStartupVars() {
  if (installFile) return readInstallVars(installFile);
  if (envFile) return readEnvVars(envFile);
  return {};
}

// A config that does not validate stops the server, as a bad _headers does.
function readInstallVars(file) {
  const parsed = installConfigSchema.safeParse(readInstallJson(file));
  if (!parsed.success)
    throw Error(`--install ${file}: ${describeIssues(parsed.error)}`);
  return workerVarsFor(parsed.data);
}

function readInstallJson(file) {
  const text = readFileSync(file, "utf8");
  try {
    return JSON.parse(text);
  } catch (error) {
    throw Error(`--install ${file}: not JSON (${error.message})`, {
      cause: error,
    });
  }
}

// Settings the dev server would answer as invalid stop the server, as an
// invalid --install file does. No cause: its stack frames would each print
// the Worker bundle's data: URL, burying the one-line reason.
function readEnvVars(file) {
  const env = parseEnv(readFileSync(file, "utf8"));
  try {
    return workerVarsFor(devInstallConfig(env));
  } catch (error) {
    throw Error(`--install-from-env ${file}: ${error.message}`);
  }
}

// A build without _headers or .assetsignore is served as if the file were
// empty, as Cloudflare does.
function readOptional(file) {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return "";
  }
}

// Cloudflare _headers: a path pattern line, then indented "Name: value" lines;
// "! Name" removes a header that an earlier matching rule set.
function parseHeaders(text) {
  const parsed = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    if (/^\s/.test(raw)) addHeaderLine(parsed.at(-1), line);
    else parsed.push(parsePathLine(line));
  }
  return parsed;
}

function parsePathLine(line) {
  if (!line.startsWith("/"))
    throw Error(`_headers: only path patterns are supported: ${line}`);
  const pattern = line
    .split(/(\*|:[A-Za-z]\w*)/)
    .map(patternPart)
    .join("");
  return { match: new RegExp(`^${pattern}$`), set: [], detach: [] };
}

// "*" matches anything, "/" included; ":name" matches one path segment.
function patternPart(part) {
  if (part === "*") return "(.*)";
  if (part.startsWith(":")) return "([^/]+)";
  return escapeLiteral(part);
}

function addHeaderLine(rule, line) {
  if (!rule) throw Error(`_headers: header before any path: ${line}`);
  if (line.startsWith("!")) {
    rule.detach.push(line.slice(1).trim().toLowerCase());
    return;
  }
  const colon = line.indexOf(":");
  if (colon < 1) throw Error(`_headers: expected "Name: value": ${line}`);
  rule.set.push([line.slice(0, colon).trim(), line.slice(colon + 1).trim()]);
}

// Each line is a glob whose "*" stays within one path segment.
function parseAssetsIgnore(text) {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"))
    .map(
      (glob) => new RegExp(`^${escapeLiteral(glob).replace(/\*/g, "[^/]*")}$`),
    );
}

// Leaves "*" alone: parseAssetsIgnore turns it into a segment wildcard.
function escapeLiteral(text) {
  return text.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
}

// Cloudflare answers a Worker that throws with its own 500.
function serve(request, response) {
  handleRequest(request, response).catch((error) => {
    console.error(`${request.method} ${request.url}: ${error?.stack ?? error}`);
    if (!response.headersSent) response.statusCode = 500;
    response.end();
  });
}

async function handleRequest(request, response) {
  const url = new URL(request.url ?? "/", "http://localhost");
  if (reportCsp && url.pathname === REPORT_PATH)
    return handleReports(request, response);
  if (installSource && url.pathname === CONTROL_PATH)
    return send(await answerControl(request), response);
  return send(await route(toFetchRequest(request, url)), response);
}

// Cloudflare's order without run_worker_first: a file answers first; a
// navigation that matches none gets index.html (single-page-application);
// anything else runs the Worker.
function route(request) {
  const pathname = decodePath(new URL(request.url).pathname);
  if (pathname === null) return new Response(null, { status: 400 });
  const isNavigation = request.headers.get("sec-fetch-mode") === "navigate";
  if (isNavigation || fileFor(pathname)) return answerAsset(request);
  return worker.fetch(request, { ...vars, ASSETS: assets });
}

// The static assets, as served directly and through the ASSETS binding:
// _headers rules for the path asked for, html_handling, then the
// single-page-application fallback.
function answerAsset(request) {
  const url = new URL(request.url);
  const pathname = decodePath(url.pathname);
  if (pathname === null) return new Response(null, { status: 400 });
  const headers = buildRuleHeaders(pathname);
  // Cloudflare's assets refuse with the path's rules alone: no Allow and no
  // default Cache-Control.
  if (!READ_METHODS.includes(request.method))
    return new Response(null, { status: 405, headers });
  if (!headers.has("Cache-Control"))
    headers.set("Cache-Control", DEFAULT_CACHE_CONTROL);
  // html_handling "auto-trailing-slash": /index.html -> /, /page.html -> /page.
  const html = pathname.match(/^(.*\/)index\.html$|^(.+)\.html$/);
  if (html && fileFor(pathname)) {
    headers.set("Location", (html[1] ?? html[2]) + url.search);
    return new Response(null, { status: 307, headers });
  }
  const found = fileFor(pathname) ?? fileFor("/");
  if (!found) return new Response(null, { status: 404, headers });
  return answerFile(request, found, headers);
}

// The Worker reads a fetch Request. The body stays behind: it reads none.
function toFetchRequest(request, url) {
  const headers = new Headers();
  for (const [name, values] of Object.entries(request.headersDistinct))
    for (const value of values) headers.append(name, value);
  return new Request(url, { method: request.method, headers });
}

async function send(answer, response) {
  const body = answer.body
    ? Buffer.from(await answer.arrayBuffer())
    : undefined;
  response.statusCode = answer.status;
  for (const [name, value] of answer.headers) response.setHeader(name, value);
  response.end(body);
}

// POST swaps the Worker's variables: a config's, raw ones (invalid ones
// reach the Worker's 500) or the startup ones. Any other method reads them.
async function answerControl(request) {
  if (request.method !== "POST") return respondControl(200, vars);
  const change = resolveChange(parseJson(await readText(request)));
  if (change.refusal) return respondControl(400, change.refusal);
  if (change.reset) edgeCache.clear();
  if (change.ageSeconds) edgeCache.age(change.ageSeconds);
  vars = change.vars;
  return respondControl(200, vars);
}

// A reset also empties the edge cache, so no spec sees another's branding.
function resolveChange(body) {
  if (body?.reset === true) return { vars: startupVars, reset: true };
  if (Number.isInteger(body?.ageEdgeCache) && body.ageEdgeCache > 0)
    return { vars, ageSeconds: body.ageEdgeCache };
  if (isTextRecord(body?.vars)) return { vars: body.vars };
  if (body?.config === undefined) return { refusal: CONTROL_USAGE };
  const parsed = installConfigSchema.safeParse(body.config);
  if (!parsed.success) return { refusal: describeIssues(parsed.error) };
  return { vars: workerVarsFor(parsed.data) };
}

// Cloudflare's caches.default, as the Worker uses it: match and put by URL,
// each entry kept for its Cache-Control max-age. Aging moves every entry
// toward expiry, standing in for the time a spec cannot wait.
function installEdgeCache() {
  const entries = new Map();
  const keyOf = (key) => (typeof key === "string" ? key : key.url);
  const cache = {
    async match(key) {
      const entry = entries.get(keyOf(key));
      if (!entry || entry.expiresAt <= Date.now()) return undefined;
      return new Response(entry.body, { headers: entry.headers });
    },
    async put(key, response) {
      const maxAge = /max-age=(\d+)/.exec(
        response.headers.get("Cache-Control") ?? "",
      );
      const seconds = maxAge ? Number(maxAge[1]) : 0;
      entries.set(keyOf(key), {
        // Bytes, not text: an image is not UTF-8 and would come back altered.
        body: await response.arrayBuffer(),
        headers: [...response.headers],
        expiresAt: Date.now() + seconds * 1000,
      });
    },
    clear: () => entries.clear(),
    age(seconds) {
      for (const entry of entries.values()) entry.expiresAt -= seconds * 1000;
    },
  };
  globalThis.caches = { default: cache };
  return cache;
}

function isTextRecord(value) {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.values(value).every((item) => typeof item === "string")
  );
}

// Variables as JSON; a refusal as its text.
function respondControl(status, body) {
  const isText = typeof body === "string";
  const type = isText ? "text/plain; charset=utf-8" : "application/json";
  return new Response(isText ? body : JSON.stringify(body), {
    status,
    headers: { "Content-Type": type, "X-Install-Control": "1" },
  });
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    // Not JSON: refused below as no known change.
    return undefined;
  }
}

async function readText(request) {
  let text = "";
  for await (const chunk of request) text += chunk;
  return text;
}

async function handleReports(request, response) {
  response.setHeader("X-CSP-Report-Collector", "1");
  if (request.method !== "POST") {
    response.setHeader("Content-Type", "application/json");
    response.end(JSON.stringify(reports));
    return;
  }
  recordReport(await readText(request));
  response.writeHead(204).end();
}

function recordReport(body) {
  try {
    const report = JSON.parse(body)["csp-report"] ?? JSON.parse(body);
    reports.push(report);
    console.error(
      `CSP violation: ${report["effective-directive"] ?? report["violated-directive"]} blocked ${report["blocked-uri"]} on ${report["document-uri"]}`,
    );
  } catch {
    // Kept anyway: the browser-test teardown fails on any report.
    reports.push({ unreadable: body });
  }
}

function decodePath(pathname) {
  try {
    return decodeURIComponent(pathname);
  } catch {
    return null;
  }
}

function buildRuleHeaders(pathname) {
  const headers = new Headers();
  for (const [name, value] of headersFor(pathname)) {
    const isPolicy =
      reportCsp && name.toLowerCase() === "content-security-policy";
    headers.set(name, isPolicy ? withLocalReporting(value) : value);
  }
  return headers;
}

// Every matching rule applies in file order; a repeated header is joined
// with ", ".
function headersFor(pathname) {
  const headers = new Map();
  for (const rule of rules) {
    if (!rule.match.test(pathname)) continue;
    for (const name of rule.detach) headers.delete(name);
    for (const [name, value] of rule.set) {
      const key = name.toLowerCase();
      const old = headers.get(key);
      headers.set(key, [name, old ? `${old[1]}, ${value}` : value]);
    }
  }
  return [...headers.values()];
}

function withLocalReporting(policy) {
  const connect = policy.replace(/(connect-src [^;]*)/, `$1 ${LOCAL_BACKEND}`);
  const images = connect.replace(/(img-src [^;]*)/, `$1 http://127.0.0.1:3210`);
  return `${images}; report-uri ${REPORT_PATH}`;
}

function fileFor(pathname) {
  const candidates = pathname.endsWith("/")
    ? [`${pathname}index.html`]
    : [pathname, `${pathname}.html`];
  for (const candidate of candidates) {
    const file = resolve(join(root, candidate));
    if (file !== root && !file.startsWith(root + sep)) return null;
    const relative = file
      .slice(root.length + 1)
      .split(sep)
      .join("/");
    if (isIgnored(relative)) continue;
    const stats = statIfPresent(file);
    if (stats?.isFile()) return { file, stats };
  }
  return null;
}

function isIgnored(relative) {
  return (
    CONFIG_FILES.includes(relative) ||
    ignored.some((glob) => glob.test(relative) || glob.test(basename(relative)))
  );
}

function statIfPresent(file) {
  try {
    return statSync(file);
  } catch {
    // Not found: the caller tries its next candidate.
    return undefined;
  }
}

function answerFile(request, { file, stats }, headers) {
  const etag = `"${stats.size.toString(16)}-${Math.round(stats.mtimeMs).toString(16)}"`;
  headers.set(
    "Content-Type",
    CONTENT_TYPES[extname(file)] ?? "application/octet-stream",
  );
  headers.set("ETag", etag);
  if (request.headers.get("if-none-match") === etag)
    return new Response(null, { status: 304, headers });
  headers.set("Content-Length", String(stats.size));
  const body = request.method === "HEAD" ? null : readFileSync(file);
  return new Response(body, { headers });
}
