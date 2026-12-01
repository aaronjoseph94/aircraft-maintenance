/**
 * Responsibility: Pins the install config development answers at
 *   /config.json, from .env.local and the environment, and the dev server
 *   plugin that serves it.
 * Layer: Test. Runs the plugin inside a real Vite dev server in middleware
 *   mode, behind a local HTTP server.
 * Dependencies: vitest, vite, node:fs, node:http, node:os, node:path,
 *   scripts/devInstallConfig.ts, src/domain/installConfig.ts,
 *   src/domain/productIdentity.ts.
 *
 * @vitest-environment node
 */
import { mkdtempSync, rmSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  createLogger,
  createServer as createViteServer,
  type Logger,
} from "vite";
import { describe, expect, it } from "vitest";
import {
  BACKEND_URL_RULE,
  INSTALL_SETTINGS_INVALID_TEXT,
} from "../src/domain/installConfig";
import { PRODUCT_NAME } from "../src/domain/productIdentity";
import {
  devInstallConfig,
  serveDevInstallConfig,
  type DevEnv,
} from "./devInstallConfig";

const CONVEX_URL = "https://happy-otter-123.convex.cloud";
const DEFAULTS = {
  schemaVersion: 1,
  environment: "production",
  appName: PRODUCT_NAME,
  iconsVersion: "default",
};
const OFFERED = { ...DEFAULTS, demo: "offered" };

describe("devInstallConfig", () => {
  it("forces the demo when VITE_DEMO_MODE is true, even with a backend", () => {
    const env = { VITE_DEMO_MODE: "true", VITE_CONVEX_URL: CONVEX_URL };

    expect(devInstallConfig(env)).toStrictEqual({ ...DEFAULTS, demo: "only" });
  });

  it("offers the demo beside the backend .env.local names", () => {
    const env = { VITE_DEMO_MODE: "false", VITE_CONVEX_URL: CONVEX_URL };

    expect(devInstallConfig(env)).toStrictEqual({
      ...OFFERED,
      convexUrl: CONVEX_URL,
    });
  });

  it.each([{}, { VITE_CONVEX_URL: "", VITE_DEMO_MODE: "false" }])(
    "offers the demo with no backend for %j",
    (env) => {
      expect(devInstallConfig(env)).toStrictEqual(OFFERED);
    },
  );

  it("accepts a backend on this computer", () => {
    const env = { VITE_CONVEX_URL: "http://127.0.0.1:3210" };

    expect(devInstallConfig(env).convexUrl).toBe("http://127.0.0.1:3210");
  });

  it("names .env.local when a value is invalid", () => {
    const env = { VITE_CONVEX_URL: "https://x.convex.cloud:8443" };

    expect(() => devInstallConfig(env)).toThrow(
      new Error(
        "The development settings in .env.local are not valid: " +
          `convexUrl: ${BACKEND_URL_RULE}`,
      ),
    );
  });
});

describe("serveDevInstallConfig", () => {
  it("answers /config.json, uncached, from the server's mode", async () => {
    const modes: string[] = [];
    const readEnv = (mode: string) => {
      modes.push(mode);
      return { VITE_CONVEX_URL: CONVEX_URL };
    };

    await withDevServer(readEnv, async (origin) => {
      const response = await fetch(`${origin}/config.json?t=1`);

      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe(
        "application/json; charset=utf-8",
      );
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(await response.json()).toEqual({
        ...OFFERED,
        convexUrl: CONVEX_URL,
      });
    });
    expect(modes).toEqual(["staging"]);
  });

  it("reads the settings again at each request", async () => {
    const envs: DevEnv[] = [{}, { VITE_DEMO_MODE: "true" }];

    await withDevServer(
      () => envs.shift() ?? {},
      async (origin) => {
        const first = await fetch(`${origin}/config.json`);
        const second = await fetch(`${origin}/config.json`);

        expect((await first.json()).demo).toBe("offered");
        expect((await second.json()).demo).toBe("only");
      },
    );
  });

  it("answers invalid settings as the Worker does, and logs why", async () => {
    const logged: string[] = [];
    const logger = createLogger("silent");
    logger.error = (message) => logged.push(message);

    await withDevServer(
      () => ({ VITE_CONVEX_URL: "https://x.convex.cloud:8443" }),
      async (origin) => {
        const response = await fetch(`${origin}/config.json`);

        expect(response.status).toBe(500);
        expect(response.headers.get("content-type")).toBe(
          "text/plain; charset=utf-8",
        );
        expect(response.headers.get("cache-control")).toBe("no-store");
        expect(await response.text()).toBe(INSTALL_SETTINGS_INVALID_TEXT);
      },
      logger,
    );
    expect(logged).toEqual([
      "The development settings in .env.local are not valid: " +
        `convexUrl: ${BACKEND_URL_RULE}`,
    ]);
  });

  it("passes every other path on", async () => {
    await withDevServer(
      () => ({}),
      async (origin) => {
        const response = await fetch(`${origin}/config.json.bak`);

        expect(response.status).toBe(404);
        expect(await response.text()).toBe("passed on");
      },
    );
  });
});

// A dev server in middleware mode, behind an HTTP server whose last handler
// answers 404 "passed on" for anything no middleware answered.
async function withDevServer(
  readEnv: (mode: string) => DevEnv,
  check: (origin: string) => Promise<void>,
  customLogger?: Logger,
): Promise<void> {
  const root = mkdtempSync(path.join(tmpdir(), "dev-install-config-"));
  const vite = await createViteServer({
    configFile: false,
    root,
    mode: "staging",
    logLevel: "silent",
    customLogger,
    appType: "custom",
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, hmr: false, watch: null },
    plugins: [serveDevInstallConfig(readEnv)],
  });
  const http = createHttpServer((request, response) =>
    vite.middlewares(request, response, () => {
      response.statusCode = 404;
      response.end("passed on");
    }),
  );
  await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve));
  const { port } = http.address() as AddressInfo;
  try {
    await check(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise((resolve) => http.close(resolve));
    await vite.close();
    rmSync(root, { recursive: true, force: true });
  }
}
