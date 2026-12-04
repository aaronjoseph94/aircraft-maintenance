/**
 * Responsibility: Pins how Cloudflare splits the e2e install's requests
 *   between its static assets and its Worker, in workerd itself.
 * Layer: Test. Playwright spec; starts the install's Worker with wrangler.
 * Dependencies: @playwright/test, node:fs, wrangler,
 *   src/domain/productIdentity.ts, tests/fixtures/fakeConvexSite.ts.
 *
 * The rest of the suite runs on scripts/serve-dist.mjs, which mirrors this
 * routing in Node. This spec runs the real routing on the files the suite's
 * web server writes (playwright.config.ts). Each request names its
 * Sec-Fetch-Mode: Cloudflare gives a page navigation the app shell, and
 * passes any other request no file matches to the Worker.
 */
import { test, expect, type APIRequestContext } from "@playwright/test";
import { existsSync, readFileSync } from "node:fs";
import { unstable_startWorker } from "wrangler";
import { PRODUCT_NAME } from "../../src/domain/productIdentity";
import { startFakeConvexSite } from "../fixtures/fakeConvexSite";

// The overlaid build and the wrangler config a deploy of it would use.
const INSTALL_DIR = ".install/e2e";
const WRANGLER_CONFIG = `${INSTALL_DIR}/wrangler.json`;
const SITE_DIR = `${INSTALL_DIR}/site`;
// The policy of everything the Worker builds (worker/responses.ts).
const WORKER_POLICY = "default-src 'none'; frame-ancestors 'none'";

type FetchMode = "navigate" | "cors" | "no-cors" | "same-origin";
type RunningWorker = Awaited<ReturnType<typeof unstable_startWorker>>;

let worker: RunningWorker | undefined;
let api: APIRequestContext | undefined;

test.beforeAll(async ({ playwright }) => {
  assertInstallWritten();
  worker = await startInstallWorker();
  const { origin } = await worker.url;
  api = await playwright.request.newContext({ baseURL: origin });
});

test.afterAll(async () => {
  await api?.dispose();
  await worker?.dispose();
});

test("a navigation to /config.json gets the app shell", async () => {
  const response = await send("/config.json", "navigate");
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toContain("text/html");
  expect(await response.text()).toBe(siteFile("index.html"));
});

test("a fetch of /config.json gets the install's config, never cached", async () => {
  const response = await send("/config.json", "cors");
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toBe(
    "application/json; charset=utf-8",
  );
  expect(response.headers()["cache-control"]).toBe("no-store");
  // tests/fixtures/install-e2e-settings.json, through the Worker's variables.
  expect(await response.json()).toMatchObject({
    installId: "e2e",
    demo: "offered",
    environment: "production",
  });
});

test("a fetch of the manifest gets the install's manifest", async () => {
  const response = await send("/manifest.webmanifest", "cors");
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toBe("application/manifest+json");
  expect((await response.json()).name).toBe(PRODUCT_NAME);
});

test("an icon is the bundled default under the Worker's policy", async () => {
  const response = await send("/icons/192.png", "no-cors");
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toBe("image/png");
  expect(response.headers()["content-security-policy"]).toBe(WORKER_POLICY);
  expect(await response.body()).toEqual(
    readFileSync(`${SITE_DIR}/default-icons/icon-192.png`),
  );
});

test("a missing bundle is a 404 that no cache keeps", async () => {
  const response = await send("/assets/missing.js", "no-cors");
  expect(response.status()).toBe(404);
  expect(response.headers()["cache-control"]).toBe("no-store");
});

test("a navigation to an app route gets the shell under the install's policy", async () => {
  const response = await send("/work-orders/1", "navigate");
  expect(response.status()).toBe(200);
  expect(response.headers()["content-security-policy"]).toBe(pinnedPolicy());
  expect(await response.text()).toBe(siteFile("index.html"));
});

test("sw.js is the install's static file, revalidated before each use", async () => {
  const response = await send("/sw.js", "same-origin");
  expect(response.status()).toBe(200);
  expect(response.headers()["cache-control"]).toBe("no-cache");
  expect(await response.text()).toBe(siteFile("sw.js"));
});

// The Cache API of workerd itself, which serve-dist only imitates.
test("the edge copy of the branding answers after the site fails", async ({
  playwright,
}) => {
  const site = await startFakeConvexSite();
  site.set({ schemaVersion: 1, name: "Skyline Air Ops", accent: "plum" });
  const branded = await startInstallWorker({
    CONVEX_SITE_URL: { type: "plain_text", value: site.url },
  });
  const client = await playwright.request.newContext({
    baseURL: (await branded.url).origin,
  });
  try {
    const appName = async () => {
      const response = await client.get("/config.json", {
        headers: { "Sec-Fetch-Mode": "cors" },
      });
      return (await response.json()).appName;
    };
    expect(await appName()).toBe("Skyline Air Ops");
    site.fail("down");
    expect(await appName()).toBe("Skyline Air Ops");
  } finally {
    await client.dispose();
    await branded.dispose();
    await site.close();
  }
});

// The type checker passes any option name here: wrangler's types import
// these from a package it does not ship. The names follow its dev code.
function startInstallWorker(
  bindings: Record<string, { type: "plain_text"; value: string }> = {},
): Promise<RunningWorker> {
  return unstable_startWorker({
    config: WRANGLER_CONFIG,
    bindings,
    // A test run sends Cloudflare no usage data.
    sendMetrics: false,
    dev: {
      server: { hostname: "127.0.0.1", port: 0 },
      inspector: false,
      watch: false,
      persist: false,
      logLevel: "warn",
    },
  });
}

// Playwright starts the web server before any spec, so a run of this spec
// alone writes the files too. They are missing only when it reused a server
// that another checkout started.
function assertInstallWritten(): void {
  if (existsSync(WRANGLER_CONFIG) && existsSync(`${SITE_DIR}/index.html`))
    return;
  throw new Error(
    `${WRANGLER_CONFIG} or ${SITE_DIR} is missing. The web server in ` +
      "playwright.config.ts writes both: stop any other server on its port " +
      "and run the spec again.",
  );
}

function send(path: string, mode: FetchMode) {
  if (api === undefined) throw new Error("The install's Worker never started.");
  return api.get(path, { headers: { "Sec-Fetch-Mode": mode } });
}

function siteFile(name: string): string {
  return readFileSync(`${SITE_DIR}/${name}`, "utf8");
}

// The policy line of the site's _headers, which the overlay pinned to the
// install's hosts; the header line, not a "#" comment that names it.
function pinnedPolicy(): string {
  const headers = siteFile("_headers");
  const policy = headers.match(/^\s*Content-Security-Policy: (.+)$/m)?.[1];
  if (policy === undefined)
    throw new Error(`${SITE_DIR}/_headers sets no Content-Security-Policy.`);
  return policy;
}
