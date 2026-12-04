/**
 * Responsibility: Characterizes serve-dist.mjs, the Cloudflare-like server the
 *   browser tests use: _headers rules, ignored assets, redirects, routing to
 *   the shell or the real Worker, the install from a config or a dotenv
 *   file, the install control endpoint, the Worker's edge cache, caching and
 *   CSP report collection.
 * Layer: Test. Starts the script on a fixture build and requests it over HTTP.
 * Dependencies: vitest, node built-ins, scripts/serve-dist.mjs,
 *   src/domain/installConfig.ts, src/domain/productIdentity.ts,
 *   worker/installConfig.ts, tests/fixtures/install-config/v1-live.json,
 *   tests/fixtures/brandImages.ts, tests/fixtures/fakeConvexSite.ts.
 *
 * @vitest-environment node
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import {
  request as httpRequest,
  type IncomingHttpHeaders,
  type IncomingMessage,
} from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { text } from "node:stream/consumers";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  BACKEND_URL_RULE,
  INSTALL_SETTINGS_INVALID_TEXT,
  installConfigSchema,
} from "../src/domain/installConfig";
import { PRODUCT_NAME } from "../src/domain/productIdentity";
import LIVE_CONFIG from "../tests/fixtures/install-config/v1-live.json";
import { pngOf } from "../tests/fixtures/brandImages";
import { startFakeConvexSite } from "../tests/fixtures/fakeConvexSite";
import { workerVarsFor } from "../worker/installConfig";

const SCRIPT = path.resolve(__dirname, "serve-dist.mjs");
const LIVE_CONFIG_FILE = path.resolve(
  __dirname,
  "../tests/fixtures/install-config/v1-live.json",
);
const CONTROL_PATH = "/__install";
// The Worker's own policy (worker/responses.ts): none of the fixture rules.
const WORKER_POLICY = "default-src 'none'; frame-ancestors 'none'";
const INDEX = "<h1>app</h1>";
const HEADERS = `# Fixture rules
/*
  X-Frame-Options: DENY
  Content-Security-Policy: default-src 'self'; img-src 'self'; connect-src 'self'
  X-Multi: one
/assets/*
  Cache-Control: public, max-age=31536000, immutable
  X-Multi: two
  ! X-Frame-Options
/users/:id
  X-User: yes
`;
const ASSETS_IGNORE = "# Fixture globs\n*.map\nreadme.txt\n";
// As `npx convex dev --local` writes .env.local: a comment line, and a
// comment after a value. The value read is quoted and commented too, so a
// parser that keeps either gives a URL the schema refuses.
const LOCAL_ENV = `# Deployment used by \`npx convex dev\`
CONVEX_DEPLOYMENT=anonymous:anonymous-local # team: none, project: local
VITE_CONVEX_URL="http://127.0.0.1:3210" # local backend
`;
// What the dev server would take over the file; serve-dist ignores it.
const PROCESS_ENV = {
  ...process.env,
  VITE_DEMO_MODE: "true",
  VITE_CONVEX_URL: "https://elsewhere.convex.cloud",
};

let parent: string;
let root: string;
const servers: ChildProcess[] = [];
let plain: string;
let reporting: string;
let installed: string;
let fromEnv: string;

beforeAll(async () => {
  parent = mkdtempSync(path.join(tmpdir(), "serve-dist-"));
  root = path.join(parent, "dist");
  writeFixture("index.html", INDEX);
  writeFixture("about.html", "about");
  writeFixture("data.json", "{}");
  writeFixture("assets/app.js", "app()");
  writeFixture("assets/app.js.map", "{}");
  writeFixture("notes/readme.txt", "notes");
  writeFixture("_headers", HEADERS);
  writeFixture(".assetsignore", ASSETS_IGNORE);
  writeFileSync(path.join(parent, "outside.txt"), "outside");
  plain = await startServer([]);
  reporting = await startServer(["--report-csp"]);
  installed = await startServer(["--install", LIVE_CONFIG_FILE]);
  fromEnv = await startServer(
    ["--install-from-env", writeOutside("local.env", LOCAL_ENV)],
    PROCESS_ENV,
  );
});

afterAll(() => {
  for (const server of servers) server.kill();
  rmSync(parent, { recursive: true, force: true });
});

describe("serve-dist.mjs", () => {
  it("serves a file with its type, rule headers and the default cache", async () => {
    const response = await fetch(`${plain}/data.json`);

    expect(response.status).toBe(200);
    expect(await response.text()).toBe("{}");
    expect(response.headers.get("content-type")).toBe(
      "application/json; charset=utf-8",
    );
    expect(response.headers.get("cache-control")).toBe(
      "public, max-age=0, must-revalidate",
    );
    expect(response.headers.get("x-frame-options")).toBe("DENY");
    expect(response.headers.get("x-multi")).toBe("one");
    expect(response.headers.get("content-length")).toBe("2");
  });

  it("lets a later rule add to, override and detach headers", async () => {
    const response = await fetch(`${plain}/assets/app.js`);

    expect(response.headers.get("x-multi")).toBe("one, two");
    expect(response.headers.get("cache-control")).toBe(
      "public, max-age=31536000, immutable",
    );
    expect(response.headers.has("x-frame-options")).toBe(false);
    expect(response.headers.get("content-type")).toBe(
      "text/javascript; charset=utf-8",
    );
  });

  it("matches a :placeholder to exactly one path segment", async () => {
    const one = await navigate(plain, "/users/42");
    const two = await navigate(plain, "/users/42/edit");

    expect(one.headers["x-user"]).toBe("yes");
    expect(two.headers["x-user"]).toBeUndefined();
  });

  it("redirects .html paths that exist, keeping the query", async () => {
    const index = await fetch(`${plain}/index.html?tab=1`, {
      redirect: "manual",
    });
    const about = await fetch(`${plain}/about.html`, { redirect: "manual" });

    expect(index.status).toBe(307);
    expect(index.headers.get("location")).toBe("/?tab=1");
    expect(about.status).toBe(307);
    expect(about.headers.get("location")).toBe("/about");
    expect(await (await fetch(`${plain}/about`)).text()).toBe("about");
  });

  it.each([
    "/work-orders",
    "/missing.html",
    "/_headers",
    "/.assetsignore",
    "/notes/readme.txt",
    "/..%2Foutside.txt",
    "/__csp-report",
    CONTROL_PATH,
  ])("answers %s with index.html", async (pathname) => {
    const response = await fetch(`${plain}${pathname}`, {
      redirect: "manual",
    });

    expect(response.status).toBe(200);
    expect(await response.text()).toBe(INDEX);
  });

  it.each(["/assets/index-0ld.js", "/assets/app.js.map"])(
    "answers the missing bundle %s with the Worker's uncached 404",
    async (pathname) => {
      const response = await fetch(`${plain}${pathname}`);

      expect(response.status).toBe(404);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.has("x-multi")).toBe(false);
      expect(response.headers.get("content-security-policy")).toBe(
        WORKER_POLICY,
      );
      expect(await response.text()).toBe("Not found");
    },
  );

  it("answers 304 to a matching ETag and no body to HEAD", async () => {
    const first = await fetch(`${plain}/data.json`);
    const etag = first.headers.get("etag") ?? "";
    const again = await fetch(`${plain}/data.json`, {
      headers: { "If-None-Match": etag },
    });
    const head = await fetch(`${plain}/data.json`, { method: "HEAD" });

    expect(etag).toMatch(/^"[0-9a-f]+-[0-9a-f]+"$/);
    expect(again.status).toBe(304);
    expect(head.status).toBe(200);
    expect(head.headers.get("content-length")).toBe("2");
    expect(await head.text()).toBe("");
  });

  // Cloudflare's assets send the path's _headers rules on a 405, with no
  // Allow and no default Cache-Control.
  it("refuses other methods on a file or a page as Cloudflare's assets do", async () => {
    const post = await fetch(`${plain}/data.json`, { method: "POST" });
    const page = await navigate(plain, "/users/42", "POST");

    expect(post.status).toBe(405);
    expect(post.headers.has("allow")).toBe(false);
    expect(post.headers.has("cache-control")).toBe(false);
    expect(post.headers.get("x-frame-options")).toBe("DENY");
    expect(page.status).toBe(405);
    expect(page.headers.allow).toBeUndefined();
    expect(page.headers["x-user"]).toBe("yes");
  });

  it("refuses undecodable paths", async () => {
    const malformed = await fetch(`${plain}/%E0%A4%A`);

    expect(malformed.status).toBe(400);
  });

  it("with --report-csp, allows the local backend and adds a report-uri", async () => {
    const response = await fetch(`${reporting}/`);

    expect(response.headers.get("content-security-policy")).toBe(
      "default-src 'self'; img-src 'self' http://127.0.0.1:3210; " +
        "connect-src 'self' http://127.0.0.1:3210 ws://127.0.0.1:3210 " +
        "http://127.0.0.1:3211; report-uri /__csp-report",
    );
  });

  it("with --report-csp, collects reports, keeping unreadable ones", async () => {
    const report = {
      "effective-directive": "img-src",
      "blocked-uri": "https://cdn.example.org/a.png",
      "document-uri": "http://127.0.0.1/",
    };
    const posts = [JSON.stringify({ "csp-report": report }), "not json"];
    for (const body of posts) {
      const sent = await fetch(`${reporting}/__csp-report`, {
        method: "POST",
        body,
      });
      expect(sent.status).toBe(204);
    }

    const collected = await fetch(`${reporting}/__csp-report`);

    expect(collected.headers.get("x-csp-report-collector")).toBe("1");
    expect(collected.headers.get("content-type")).toBe("application/json");
    expect(await collected.json()).toEqual([
      report,
      { unreadable: "not json" },
    ]);
  });

  it.each([
    [
      "does not validate",
      JSON.stringify({ schemaVersion: 1, demo: "maybe" }),
      "demo: ",
    ],
    ["is not JSON", "{", "not JSON ("],
  ])(
    "refuses to start on an install file that %s, naming it",
    (problem, contents, issue) => {
      const file = path.join(parent, `install that ${problem}.json`);
      writeFileSync(file, contents);

      const run = spawnSync(
        process.execPath,
        [SCRIPT, "--dir", root, "--port", "0", "--install", file],
        { encoding: "utf8", timeout: 10_000 },
      );

      expect(run.status).toBe(1);
      expect(run.stderr).toContain(`--install ${file}: ${issue}`);
    },
  );

  // A test server: its /__install endpoint swaps what /config.json answers.
  it("refuses --host, so it never listens beyond 127.0.0.1", () => {
    const run = spawnSync(
      process.execPath,
      [SCRIPT, "--dir", root, "--port", "0", "--host", "0.0.0.0"],
      { encoding: "utf8", timeout: 10_000 },
    );

    expect(run.status).toBe(1);
    expect(run.stderr).toContain(
      "--host: serve-dist listens on 127.0.0.1 only",
    );
  });

  // Every 127.x address reaches this computer, but only a server bound to
  // all addresses answers on 127.0.0.2.
  it("listens on 127.0.0.1 alone", async () => {
    const elsewhere = installed.replace("127.0.0.1", "127.0.0.2");

    await expect(fetch(elsewhere)).rejects.toThrow();
  });

  it.each([
    ["X-Frame-Options: DENY\n", "_headers: only path patterns are supported"],
    ["  X-Frame-Options: DENY\n", "_headers: header before any path"],
    ["/*\n  X-Frame-Options DENY\n", '_headers: expected "Name: value"'],
  ])("refuses to start on a bad _headers line", (headers, message) => {
    const bad = path.join(parent, "bad");
    mkdirSync(bad, { recursive: true });
    writeFileSync(path.join(bad, "_headers"), headers);

    const run = spawnSync(process.execPath, [SCRIPT, "--dir", bad], {
      encoding: "utf8",
      timeout: 10_000,
    });

    expect(run.status).toBe(1);
    expect(run.stderr).toContain(message);
  });
});

// Cloudflare (wrangler.jsonc, no run_worker_first): a file answers first; a
// navigation that matches no file gets index.html; anything else runs the
// Worker.
describe("serve-dist.mjs routing", () => {
  it("answers a navigation to an unknown path with the shell and its rules", async () => {
    const page = await navigate(plain, "/users/42");

    expect(page.status).toBe(200);
    expect(page.body).toBe(INDEX);
    expect(page.headers["x-user"]).toBe("yes");
  });

  it("answers a navigation to /config.json with the shell", async () => {
    const page = await navigate(installed, "/config.json");

    expect(page.status).toBe(200);
    expect(page.body).toBe(INDEX);
    expect(page.headers["content-type"]).toBe("text/html; charset=utf-8");
  });

  // The Worker asks ASSETS for "/", so the shell carries the rules for "/",
  // never the requested path's.
  it("sends any other unmatched request to the Worker, which answers the shell", async () => {
    const response = await fetch(`${plain}/users/42`);

    expect(response.status).toBe(200);
    expect(await response.text()).toBe(INDEX);
    expect(response.headers.get("x-frame-options")).toBe("DENY");
    expect(response.headers.has("x-user")).toBe(false);
  });

  it("lets the Worker refuse other methods on an unmatched path", async () => {
    const response = await fetch(`${plain}/work-orders`, { method: "POST" });

    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("GET, HEAD");
    expect(response.headers.get("content-security-policy")).toBe(WORKER_POLICY);
  });

  it("answers /config.json with the --install config, uncached", async () => {
    const response = await fetch(`${installed}/config.json`);

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toStrictEqual({
      ...LIVE_CONFIG,
      accent: "cobalt",
    });
  });

  it("answers /config.json with the Worker's 500 without --install", async () => {
    const response = await fetch(`${plain}/config.json`);

    expect(response.status).toBe(500);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.text()).toBe(INSTALL_SETTINGS_INVALID_TEXT);
  });

  it("gives the Worker's answers none of the _headers rules", async () => {
    const response = await fetch(`${installed}/config.json`);

    expect(response.headers.has("x-frame-options")).toBe(false);
    expect(response.headers.has("x-multi")).toBe(false);
    expect(response.headers.get("content-security-policy")).toBe(WORKER_POLICY);
  });
});

describe("serve-dist.mjs --install control endpoint", () => {
  it("refuses changes without --install: the Worker answers instead", async () => {
    const refused = await fetch(plain + CONTROL_PATH, {
      method: "POST",
      body: JSON.stringify({ config: { schemaVersion: 1, demo: "only" } }),
    });
    const config = await fetch(`${plain}/config.json`);

    expect(refused.status).toBe(405);
    expect(refused.headers.has("x-install-control")).toBe(false);
    expect(config.status).toBe(500);
  });

  const startupVars = workerVarsFor(installConfigSchema.parse(LIVE_CONFIG));
  const localConfig = {
    schemaVersion: 1,
    convexUrl: "http://127.0.0.1:3210",
    demo: "offered",
  };

  afterEach(async () => {
    await control({ reset: true });
  });

  it("answers GET with the variables the Worker runs with", async () => {
    const response = await fetch(installed + CONTROL_PATH);

    expect(response.status).toBe(200);
    expect(response.headers.get("x-install-control")).toBe("1");
    expect(await response.json()).toEqual(startupVars);
  });

  it("swaps in a config, loopback http included, and resets to --install", async () => {
    const swapped = await control({ config: localConfig });
    const served = await (await fetch(`${installed}/config.json`)).json();
    const reset = await control({ reset: true });
    const after = await (await fetch(`${installed}/config.json`)).json();

    expect(swapped.status).toBe(200);
    expect(swapped.headers.get("x-install-control")).toBe("1");
    expect(served).toMatchObject(localConfig);
    expect(await reset.json()).toEqual(startupVars);
    expect(after).toStrictEqual({ ...LIVE_CONFIG, accent: "cobalt" });
  });

  it("sets raw variables, so invalid ones reach the Worker", async () => {
    const swapped = await control({ vars: { DEMO: "maybe" } });
    const response = await fetch(`${installed}/config.json`);

    expect(await swapped.json()).toEqual({ DEMO: "maybe" });
    expect(response.status).toBe(500);
    expect(await response.text()).toBe(INSTALL_SETTINGS_INVALID_TEXT);
  });

  it("refuses a config that does not validate, keeping the variables", async () => {
    const refused = await control({
      config: { schemaVersion: 1, convexUrl: "http://ops.example.org" },
    });
    const kept = await (await fetch(installed + CONTROL_PATH)).json();

    expect(refused.status).toBe(400);
    expect(refused.headers.get("x-install-control")).toBe("1");
    expect(await refused.text()).toBe(`convexUrl: ${BACKEND_URL_RULE}`);
    expect(kept).toEqual(startupVars);
  });

  it("keeps the Worker's edge copies of the branding until aged or reset", async () => {
    const site = await startFakeConvexSite();
    const branded = { ...startupVars, CONVEX_SITE_URL: site.url };
    const appName = async () =>
      (await (await fetch(`${installed}/config.json`)).json()).appName;
    try {
      site.set({ schemaVersion: 1, name: "Skyline Air Ops", accent: "plum" });
      await control({ vars: branded });
      expect(await appName()).toBe("Skyline Air Ops");

      site.set({ schemaVersion: 1, name: "Hangar Ops", accent: "plum" });
      expect(await appName()).toBe("Skyline Air Ops");
      await control({ ageEdgeCache: 61 });
      expect(await appName()).toBe("Hangar Ops");

      // Past the fresh copy, an answer off the schema leaves the last good
      // copy; the timeout on a hanging site is pinned with fake timers in
      // workerBranding.test.ts.
      site.fail("invalid");
      expect((await control({ ageEdgeCache: 61 })).status).toBe(200);
      expect(await appName()).toBe("Hangar Ops");

      site.fail("down");
      await control({ reset: true });
      await control({ vars: branded });
      expect(await appName()).toBe(LIVE_CONFIG.appName);
    } finally {
      await site.close();
    }
  });

  // Images hold bytes that are not UTF-8 text, such as a PNG's signature.
  it("keeps an image the Worker kept at the edge byte for byte", async () => {
    const site = await startFakeConvexSite();
    const version = "0123456789abcdef";
    const photo = new Uint8Array(pngOf(1280, 500, 300));
    const read = async () =>
      new Uint8Array(
        await (
          await fetch(`${installed}/brand/aircraft?v=${version}`)
        ).arrayBuffer(),
      );
    try {
      site.set({
        schemaVersion: 1,
        accent: "cobalt",
        aircraftPhoto: { version },
      });
      site.setImage(`aircraft-photo/${version}`, photo.buffer);
      await control({ vars: { ...startupVars, CONVEX_SITE_URL: site.url } });
      expect(await read()).toEqual(photo);

      site.setImage(`aircraft-photo/${version}`, null);
      expect(await read()).toEqual(photo);
    } finally {
      await site.close();
    }
  });

  it("refuses an edge cache age that is not a whole number of seconds", async () => {
    const refused = await control({ ageEdgeCache: -1 });

    expect(refused.status).toBe(400);
  });

  it.each([
    ["no JSON", "{"],
    ["no known change", JSON.stringify({ swap: true })],
    ["variables that are not text", JSON.stringify({ vars: { DEMO: 1 } })],
  ])("answers a body with %s with a 400", async (_case, body) => {
    const response = await fetch(installed + CONTROL_PATH, {
      method: "POST",
      body,
    });

    expect(response.status).toBe(400);
    expect(response.headers.get("x-install-control")).toBe("1");
  });
});

describe("serve-dist.mjs --install-from-env", () => {
  const localConfig = installConfigSchema.parse({
    schemaVersion: 1,
    convexUrl: "http://127.0.0.1:3210",
    demo: "offered",
  });

  it("answers /config.json with the config development reads from the file alone", async () => {
    const response = await fetch(`${fromEnv}/config.json`);

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toStrictEqual({
      schemaVersion: 1,
      convexUrl: "http://127.0.0.1:3210",
      demo: "offered",
      environment: "production",
      appName: PRODUCT_NAME,
      iconsVersion: "default",
      accent: "cobalt",
    });
  });

  it("opens the control endpoint, whose reset restores the file's install", async () => {
    const swapped = await control({ vars: { DEMO: "maybe" } }, fromEnv);
    const broken = await fetch(`${fromEnv}/config.json`);
    const reset = await control({ reset: true }, fromEnv);
    const restored = await fetch(`${fromEnv}/config.json`);

    expect(swapped.headers.get("x-install-control")).toBe("1");
    expect(broken.status).toBe(500);
    expect(await reset.json()).toEqual(workerVarsFor(localConfig));
    expect(await restored.json()).toStrictEqual(localConfig);
  });

  // The error comes from inside the Worker bundle, loaded from a long data:
  // URL that a chained cause would print in each of its stack frames.
  it("refuses to start on settings development would refuse, in a short report naming the file", () => {
    const file = writeOutside(
      "invalid.env",
      "VITE_CONVEX_URL=https://x.convex.cloud:8443\n",
    );

    const run = runToExit(["--install-from-env", file]);

    expect(run.status).toBe(1);
    expect(run.stderr).toContain(
      `--install-from-env ${file}: The development settings in .env.local ` +
        `are not valid: convexUrl: ${BACKEND_URL_RULE}`,
    );
    expect(run.stderr).not.toContain("data:text/javascript");
  });

  it("refuses to start with both --install and --install-from-env", () => {
    const run = runToExit([
      "--install",
      LIVE_CONFIG_FILE,
      "--install-from-env",
      writeOutside("both.env", LOCAL_ENV),
    ]);

    expect(run.status).toBe(1);
    expect(run.stderr).toContain(
      "Give --install or --install-from-env, not both.",
    );
  });
});

// A server that should refuse to start, on the fixture build.
function runToExit(flags: string[]) {
  return spawnSync(
    process.execPath,
    [SCRIPT, "--dir", root, "--port", "0", ...flags],
    { encoding: "utf8", timeout: 10_000 },
  );
}

function control(change: object, base = installed): Promise<Response> {
  return fetch(base + CONTROL_PATH, {
    method: "POST",
    body: JSON.stringify(change),
  });
}

// Node's fetch always sends Sec-Fetch-Mode: cors, so a navigation goes
// through node:http.
async function navigate(
  base: string,
  pathname: string,
  method = "GET",
): Promise<{ status: number; headers: IncomingHttpHeaders; body: string }> {
  const headers = { "Sec-Fetch-Mode": "navigate" };
  const sent = httpRequest(base + pathname, { method, headers });
  sent.end();
  const [response] = (await once(sent, "response")) as [IncomingMessage];
  const body = await text(response);
  return { status: response.statusCode ?? 0, headers: response.headers, body };
}

// Beside the build, so the server never serves it.
function writeOutside(name: string, contents: string): string {
  const file = path.join(parent, name);
  writeFileSync(file, contents);
  return file;
}

function writeFixture(relativePath: string, text: string) {
  const file = path.join(root, relativePath);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
}

async function startServer(
  flags: string[],
  env = process.env,
): Promise<string> {
  const port = await findFreePort();
  const server = spawn(
    process.execPath,
    [SCRIPT, "--dir", root, "--port", String(port), ...flags],
    { env },
  );
  servers.push(server);
  await new Promise<void>((resolve, reject) => {
    server.stdout?.on("data", (chunk: Buffer) => {
      if (chunk.toString().startsWith("Serving ")) resolve();
    });
    server.on("exit", () => reject(new Error("serve-dist.mjs exited")));
  });
  return `http://127.0.0.1:${port}`;
}

function findFreePort(): Promise<number> {
  return new Promise((resolve) => {
    const probe = createServer().listen(0, "127.0.0.1", () => {
      const address = probe.address();
      const port = typeof address === "object" && address ? address.port : 0;
      probe.close(() => resolve(port));
    });
  });
}
