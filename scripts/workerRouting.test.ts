/**
 * Responsibility: Pins what the Worker answers at its own paths (/config.json),
 *   the security headers on what it builds, and the routing that reaches it.
 * Layer: Test. Calls the Worker's fetch with a fake ASSETS binding and fake
 *   variables; reads wrangler.jsonc through wrangler, and public/.
 * Dependencies: vitest, wrangler, node:fs, node:path, worker/index.ts,
 *   worker/paths.ts, worker/installConfig.ts, src/domain/installConfig.ts,
 *   tests/fixtures/install-config/v1-live.json.
 *
 * @vitest-environment node
 */
import { readdirSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { experimental_readRawConfig } from "wrangler";
import {
  INSTALL_SETTINGS_INVALID_TEXT,
  installConfigSchema,
} from "../src/domain/installConfig";
import LIVE_CONFIG from "../tests/fixtures/install-config/v1-live.json";
import worker from "../worker/index";
import { workerVarsFor, type WorkerVars } from "../worker/installConfig";
import {
  BRAND_AIRCRAFT_PATH,
  BRAND_LOGO_PATH,
  CONFIG_PATH,
  isWorkerPath,
} from "../worker/paths";

const ROOT = path.resolve(__dirname, "..");
const SITE = "https://ops.example.test";
const CONVEX_URL = "https://happy-otter-123.convex.cloud";
const WORKER_HEADERS = {
  "strict-transport-security": "max-age=63072000; includeSubDomains",
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "content-security-policy": "default-src 'none'; frame-ancestors 'none'",
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe("/config.json", () => {
  it("answers the variables' config, uncached, with the Worker's headers", async () => {
    const vars = workerVarsFor(installConfigSchema.parse(LIVE_CONFIG));

    const { response, assets } = await request(CONFIG_PATH, vars);

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe(
      "application/json; charset=utf-8",
    );
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(workerHeadersOf(response)).toEqual(WORKER_HEADERS);
    expect(await response.json()).toStrictEqual({
      ...LIVE_CONFIG,
      accent: "cobalt",
    });
    expect(assets.fetch).not.toHaveBeenCalled();
  });

  it.each([
    ["invalid variables", { CONVEX_URL, DEMO: "maybe" }, "demo: "],
    ["no variables", {}, "convexUrl: "],
  ])(
    "answers %s with a 500 that holds no config",
    async (_case, vars, issue) => {
      const logged = vi.spyOn(console, "error").mockImplementation(() => {});

      const { response } = await request(CONFIG_PATH, vars);
      const body = await response.text();

      expect(response.status).toBe(500);
      expect(response.headers.get("content-type")).toBe(
        "text/plain; charset=utf-8",
      );
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(workerHeadersOf(response)).toEqual(WORKER_HEADERS);
      expect(body).toBe(INSTALL_SETTINGS_INVALID_TEXT);
      expect(logged).toHaveBeenCalledWith(expect.stringContaining(issue));
    },
  );

  // Only invalid variables read as settings to fix: any other failure is
  // Cloudflare's own 500, which browsers treat as the network's. The getter
  // sits on the env itself, since a spread would call it in the test.
  it("leaves any other failure to Cloudflare, never the invalid answer", async () => {
    const failure = new Error("variable unreadable");
    const env = {
      ASSETS: { fetch: vi.fn(async (_request: Request) => new Response()) },
      get CONVEX_URL(): string {
        throw failure;
      },
    };

    await expect(
      worker.fetch(new Request(SITE + CONFIG_PATH), env),
    ).rejects.toBe(failure);
  });

  it("marks staging noindex, and production not", async () => {
    const staging = await request(CONFIG_PATH, {
      CONVEX_URL,
      INSTALL_ENVIRONMENT: "staging",
    });
    const production = await request(CONFIG_PATH, { CONVEX_URL });

    expect(staging.response.headers.get("x-robots-tag")).toBe("noindex");
    expect(production.response.headers.get("x-robots-tag")).toBeNull();
  });

  it("answers HEAD as it answers GET", async () => {
    const { response } = await request(CONFIG_PATH, { CONVEX_URL }, "HEAD");

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("answers the config whatever the query string", async () => {
    const { response } = await request(`${CONFIG_PATH}?v=1`, { CONVEX_URL });

    expect(response.status).toBe(200);
    expect((await response.json()).convexUrl).toBe(CONVEX_URL);
  });

  it.each(["POST", "PUT", "DELETE"])(
    "refuses %s with a 405 and the Worker's headers",
    async (method) => {
      const { response, assets } = await request(
        CONFIG_PATH,
        { CONVEX_URL },
        method,
      );

      expect(response.status).toBe(405);
      expect(response.headers.get("allow")).toBe("GET, HEAD");
      expect(workerHeadersOf(response)).toEqual(WORKER_HEADERS);
      expect(assets.fetch).not.toHaveBeenCalled();
    },
  );
});

describe("routing to the Worker", () => {
  // Cloudflare's single-page-application docs: run_worker_first as an array
  // "disables the automatic `Sec-Fetch-Mode: navigate` detection", and true
  // runs the Worker before every file. Either would change how today's
  // missing-bundle 404 and app routes are answered. Without it, a request
  // that matches no file and is not a navigation reaches the Worker.
  it("wrangler.jsonc never routes to the Worker first", () => {
    const { rawConfig } = experimental_readRawConfig({
      config: path.join(ROOT, "wrangler.jsonc"),
    });

    expect(JSON.stringify(rawConfig)).not.toContain("run_worker_first");
    expect(rawConfig.assets?.not_found_handling).toBe(
      "single-page-application",
    );
  });

  // A file at a Worker path would be served in the Worker's place.
  it("no file in public/ sits at a Worker path", () => {
    const files = readdirSync(path.join(ROOT, "public"), {
      recursive: true,
      encoding: "utf8",
    }).map((entry) => `/${entry.split(path.sep).join("/")}`);

    for (const pathname of [
      CONFIG_PATH,
      "/manifest.webmanifest",
      "/icons/192.png",
      "/icons/unknown.png",
      BRAND_LOGO_PATH,
      BRAND_AIRCRAFT_PATH,
      "/brand/unknown",
    ])
      expect(isWorkerPath(pathname), pathname).toBe(true);
    // The bundled drawing stays a static file beside the Worker's images.
    expect(isWorkerPath("/branding/aircraft.webp")).toBe(false);
    expect(files.filter(isWorkerPath)).toEqual([]);
  });
});

async function request(
  pathname: string,
  vars: WorkerVars,
  method = "GET",
): Promise<{
  response: Response;
  assets: { fetch: ReturnType<typeof vi.fn> };
}> {
  const assets = { fetch: vi.fn(async (_request: Request) => new Response()) };
  const response = await worker.fetch(
    new Request(SITE + pathname, { method }),
    { ASSETS: assets, ...vars },
  );
  return { response, assets };
}

function workerHeadersOf(response: Response): Record<string, string | null> {
  return Object.fromEntries(
    Object.keys(WORKER_HEADERS).map((name) => [
      name,
      response.headers.get(name),
    ]),
  );
}
