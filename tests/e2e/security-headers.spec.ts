/**
 * Responsibility: Pins the published security headers: the CSP in
 *   public/_headers, headers on pages, routes and the Worker's own answers,
 *   caching, security.txt, what the offline install leaves out, and no
 *   deployment files or provenance notes served.
 * Layer: Test. Playwright spec against the production build's server.
 * Dependencies: @playwright/test, node:fs, src/domain/productIdentity.ts.
 *
 * The suite is served by scripts/serve-dist.mjs, which applies public/_headers
 * and runs the install's Worker the way Cloudflare does. These checks keep the
 * published policy from being loosened by accident; the CSP itself is
 * exercised by every other spec.
 */
import { test, expect, type APIResponse } from "@playwright/test";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { PRODUCT_NAME } from "../../src/domain/productIdentity";

const BUILD_DIR = "dist";
// Only the app's own scripts; WebAssembly for the PDF.js decoders, no eval.
const SCRIPT_SOURCES = ["'self'", "'wasm-unsafe-eval'"];
const SECURITY_TXT = "/.well-known/security.txt";
// Wrangler never publishes its own config files; public/.assetsignore keeps
// out the rest.
const UNPUBLISHED_FILES = [
  "/_headers",
  "/.assetsignore",
  "/.htaccess",
  "/SOURCE.md",
  "/branding/SOURCE.txt",
];
// The Worker answers these per install (worker/paths.ts): the config is never
// kept, and the manifest and icons are revalidated before each use.
const WORKER_ANSWERS = [
  {
    path: "/config.json",
    type: "application/json; charset=utf-8",
    caching: "no-store",
  },
  {
    path: "/manifest.webmanifest",
    type: "application/manifest+json",
    caching: "no-cache",
  },
  { path: "/icons/192.png", type: "image/png", caching: "no-cache" },
];
// public/_headers never reaches what the Worker builds (worker/responses.ts).
const WORKER_SECURITY_HEADERS = {
  "strict-transport-security": "max-age=63072000; includeSubDomains",
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "content-security-policy": "default-src 'none'; frame-ancestors 'none'",
};
// Cloudflare serves a file in the Worker's place.
const WORKER_ONLY_PATHS = ["/config.json", "/manifest.webmanifest", "/icons"];
// Left to the Worker, whose answers change per install, or loaded on demand
// (vite.config.ts globIgnores).
const NEVER_PRECACHED = [
  /manifest\.webmanifest$/,
  /^icons\//,
  /^default-icons\//,
  /^assets\/sentry-/,
];

test("the published policy keeps scripts, framing and plugins locked down", () => {
  const file = readFileSync("public/_headers", "utf8");
  // The header line, not a "#" comment that names it.
  const policy = file.match(/^\s*Content-Security-Policy: (.+)$/m)?.[1] ?? "";
  const csp = directives(policy);
  expect(csp.get("default-src")).toEqual(["'self'"]);
  expect(csp.get("script-src")).toEqual(SCRIPT_SOURCES);
  expect(csp.get("object-src")).toEqual(["'none'"]);
  expect(csp.get("frame-ancestors")).toEqual(["'none'"]);
  expect(csp.get("base-uri")).toEqual(["'self'"]);
  expect(csp.get("form-action")).toEqual(["'self'"]);
  for (const sources of csp.values()) {
    expect(sources).not.toContain("*");
    expect(sources).not.toContain("'unsafe-eval'");
    expect(sources).not.toContain("http:");
    expect(sources).not.toContain("https:");
  }
  expect(csp.get("connect-src")).toEqual(
    expect.arrayContaining([
      "'self'",
      "https://*.convex.cloud",
      "wss://*.convex.cloud",
      "https://*.convex.site",
    ]),
  );
});

test("pages and app routes carry the security headers", async ({ request }) => {
  for (const path of ["/", "/work-orders", "/aircraft/unknown/records"]) {
    const response = await request.get(path);
    expect(response.status(), path).toBe(200);
    expect(response.headers()["content-type"]).toContain("text/html");
    const headers = response.headers();
    const csp = directives(headers["content-security-policy"] ?? "");
    expect(csp.get("script-src"), path).toEqual(SCRIPT_SOURCES);
    expect(csp.get("frame-ancestors"), path).toEqual(["'none'"]);
    expect(headers["strict-transport-security"]).toMatch(
      /max-age=\d{8,}; includeSubDomains/,
    );
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
    expect(headers["permissions-policy"]).toContain("camera=(self)");
    expect(headers["permissions-policy"]).toContain("microphone=()");
    expect(headers["cross-origin-opener-policy"]).toBe("same-origin");
  }
  expect((await request.get("/")).headers()["cache-control"]).toBe("no-cache");
});

test("hashed assets are cached for good; the shell and worker are revalidated", async ({
  request,
}) => {
  const asset = readdirSync(`${BUILD_DIR}/assets`).find((name) =>
    name.endsWith(".js"),
  );
  const cached = await request.get(`/assets/${asset}`);
  expect(cached.status()).toBe(200);
  expect(cached.headers()["cache-control"]).toBe(
    "public, max-age=31536000, immutable",
  );
  expect(cached.headers()["content-security-policy"]).toBeTruthy();
  const worker = await request.get("/sw.js");
  expect(worker.status()).toBe(200);
  expect(worker.headers()["cache-control"]).toBe("no-cache");
  const theme = await request.get("/theme-init.js");
  expect(theme.headers()["cache-control"]).not.toContain("immutable");
  // A bundle an older release named is gone: a real 404, never cached.
  const removed = await request.get("/assets/index-removed.js");
  expect(removed.status()).toBe(404);
  expect(removed.headers()["cache-control"]).toBe("no-store");
});

for (const { path, type, caching } of WORKER_ANSWERS)
  test(`the Worker answers ${path} with its own type, caching and headers`, async ({
    request,
  }) => {
    expect(workerHeadersOf(await request.get(path))).toEqual({
      status: 200,
      "content-type": type,
      "cache-control": caching,
      ...WORKER_SECURITY_HEADERS,
    });
  });

test("the manifest is named after the product when the install names nothing", async ({
  request,
}) => {
  const manifest = await (await request.get("/manifest.webmanifest")).json();
  expect(manifest.name).toBe(PRODUCT_NAME);
});

test("the offline install leaves out the Worker's answers and the error-reporting code", async ({
  request,
}) => {
  const precached = precachedUrls(await (await request.get("/sw.js")).text());
  expect(precached).toContain("index.html");
  expect(
    precached.filter((url) => NEVER_PRECACHED.some((rule) => rule.test(url))),
  ).toEqual([]);
  // One chunk, reached through import() alone: a page that named it would
  // load it at every start, and an offline start would fail without it.
  const reporting = readdirSync(`${BUILD_DIR}/assets`).filter((name) =>
    /^sentry-.+\.js$/.test(name),
  );
  expect(reporting).toHaveLength(1);
  expect(await (await request.get("/")).text()).not.toContain("sentry-");
});

test("the build holds no file at a path the Worker answers", () => {
  expect(
    WORKER_ONLY_PATHS.filter((path) => existsSync(BUILD_DIR + path)),
  ).toEqual([]);
});

test("security.txt names the security contact and has not expired", async ({
  request,
}) => {
  for (const path of [SECURITY_TXT, "/.well-known/security-policy.txt"]) {
    const response = await request.get(path);
    expect(response.status(), path).toBe(200);
    expect(response.headers()["content-type"], path).toContain("text/plain");
  }
  const text = await (await request.get(SECURITY_TXT)).text();
  expect(text).toMatch(/^Contact: mailto:\S+@\S+$/m);
  // RFC 9116 says to treat an expired file as absent: renew it before the
  // date.
  const expires = Date.parse(text.match(/^Expires: (.+)$/m)?.[1] ?? "");
  expect(expires).toBeGreaterThan(Date.now());
});

test("an installed app still opens security.txt, not the app", async ({
  page,
}) => {
  await page.goto("/");
  // The service worker controls only pages loaded after it activates.
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  const controlled = await page.evaluate(
    () => navigator.serviceWorker.controller !== null,
  );
  expect(controlled).toBe(true);
  await page.goto(SECURITY_TXT);
  await expect(page.locator("body")).toContainText("Contact: mailto:");
});

test("deployment files and provenance notes are not published", async ({
  request,
}) => {
  for (const path of UNPUBLISHED_FILES) {
    const response = await request.get(path);
    // Unknown paths fall back to the app shell, as on Cloudflare.
    expect(response.headers()["content-type"], path).toContain("text/html");
    expect(await response.text(), path).toContain('<div id="root">');
  }
  const licence = await request.get("/fonts/DejaVu-LICENSE.txt");
  expect(await licence.text()).toContain("Bitstream Vera");
});

/** A CSP's directives by name, each with its sources in order. */
function directives(policy: string) {
  return new Map(
    policy
      .split(";")
      .map((part) => part.trim().split(/\s+/))
      .filter((tokens) => tokens[0])
      .map(([name, ...sources]) => [name, sources]),
  );
}

/** The status and each header the Worker sets, by lower-case name. */
function workerHeadersOf(response: APIResponse) {
  const headers = response.headers();
  const names = ["content-type", "cache-control"].concat(
    Object.keys(WORKER_SECURITY_HEADERS),
  );
  return {
    status: response.status(),
    ...Object.fromEntries(names.map((name) => [name, headers[name]])),
  };
}

/**
 * The URLs sw.js precaches, in its order. vite-plugin-pwa writes the list
 * as JSON in place of self.__WB_MANIFEST; sw.js also names the manifest and
 * icon paths in its routes, so only this list says what is precached.
 */
function precachedUrls(worker: string): string[] {
  const list = worker.match(/\[\{"(?:revision|url)":[\s\S]*?\}\]/)?.[0];
  if (list === undefined) throw new Error("sw.js holds no precache list.");
  return (JSON.parse(list) as { url: string }[]).map(({ url }) => url);
}
