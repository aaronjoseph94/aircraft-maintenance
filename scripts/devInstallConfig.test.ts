/**
 * Responsibility: Pins the install config development answers at
 *   /config.json, from .env.local and the environment, and the plugin that
 *   serves it, the manifest and the icons from the dev server and from vite
 *   preview.
 * Layer: Test. Runs the plugin inside a real Vite dev server in middleware
 *   mode, behind a local HTTP server, and inside a real vite preview server.
 * Dependencies: vitest, vite, node:fs, node:http, node:os, node:path,
 *   scripts/devInstallConfig.ts, src/domain/installConfig.ts,
 *   src/domain/productIdentity.ts, worker/manifest.ts, worker/paths.ts.
 *
 * @vitest-environment node
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  createLogger,
  createServer as createViteServer,
  preview,
  type Logger,
} from "vite";
import { describe, expect, it } from "vitest";
import {
  BACKEND_URL_RULE,
  INSTALL_SETTINGS_INVALID_TEXT,
} from "../src/domain/installConfig";
import { PRODUCT_NAME } from "../src/domain/productIdentity";
import { manifestFor } from "../worker/manifest";
import { ICON_FILES } from "../worker/paths";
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
  accent: "cobalt",
};
const OFFERED = { ...DEFAULTS, demo: "offered" };
// The build vite preview serves: its shell answers any unknown path.
const SHELL = "<h1>app</h1>";
const INVALID_ENV = { VITE_CONVEX_URL: "https://x.convex.cloud:8443" };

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

type WithServer = (
  readEnv: (mode: string) => DevEnv,
  check: (origin: string) => Promise<void>,
  customLogger?: Logger,
) => Promise<void>;

// A path the plugin passes on reaches the test's last handler behind the dev
// server, and the build's shell in vite preview: its fallback had answered
// /config.json with that shell too, which the app read as invalid settings.
const SERVERS: {
  name: string;
  withServer: WithServer;
  passedOn: { status: number; body: string };
}[] = [
  {
    name: "the dev server",
    withServer: withDevServer,
    passedOn: { status: 404, body: "passed on" },
  },
  {
    name: "vite preview",
    withServer: withPreviewServer,
    passedOn: { status: 200, body: SHELL },
  },
];

describe.each(SERVERS)("serveDevInstallConfig in $name", (server) => {
  const { withServer, passedOn } = server;

  it("answers /config.json, uncached, from the server's mode", async () => {
    const modes: string[] = [];
    const readEnv = (mode: string) => {
      modes.push(mode);
      return { VITE_CONVEX_URL: CONVEX_URL };
    };

    await withServer(readEnv, async (origin) => {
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

    await withServer(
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

    await withServer(
      () => INVALID_ENV,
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

  it("answers the Worker's manifest for the product, whatever the settings", async () => {
    await withServer(
      () => INVALID_ENV,
      async (origin) => {
        const response = await fetch(`${origin}/manifest.webmanifest`);

        expect(response.status).toBe(200);
        expect(response.headers.get("content-type")).toBe(
          "application/manifest+json",
        );
        expect(response.headers.get("cache-control")).toBe("no-cache");
        expect(await response.json()).toEqual(
          manifestFor({ appName: PRODUCT_NAME, iconsVersion: "default" }),
        );
      },
    );
  });

  it("answers each of the Worker's icon paths with its default icon", async () => {
    await withServer(
      () => ({}),
      async (origin) => {
        for (const [iconPath, file] of ICON_FILES) {
          const response = await fetch(`${origin}${iconPath}?v=default`);

          expect(response.status, iconPath).toBe(200);
          expect(response.headers.get("content-type")).toBe("image/png");
          expect(response.headers.get("cache-control")).toBe("no-cache");
          expect(await response.text()).toBe(file);
        }
      },
    );
  });

  it("answers an icon the Worker does not know with a 404, never the shell", async () => {
    await withServer(
      () => ({}),
      async (origin) => {
        const response = await fetch(`${origin}/icons/unknown.png`);

        expect(response.status).toBe(404);
        expect(response.headers.get("cache-control")).toBe("no-store");
        expect(await response.text()).toBe("Not found");
      },
    );
  });

  it("passes every other path on", async () => {
    await withServer(
      () => ({}),
      async (origin) => {
        const response = await fetch(`${origin}/config.json.bak`);

        expect(response.status).toBe(passedOn.status);
        expect(await response.text()).toBe(passedOn.body);
      },
    );
  });
});

describe("serveDevInstallConfig in vite preview", () => {
  it("refuses a build that does not exist, which Vite's CLI checks only while no plugin configures preview", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "dev-install-config-"));
    try {
      await expect(startPreview(root, () => ({}))).rejects.toThrow(
        new Error(
          'The directory "dist" does not exist. Did you build your project?',
        ),
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

// A dev server in middleware mode, behind an HTTP server whose last handler
// answers 404 "passed on" for anything no middleware answered. Its default
// icons sit in public/, where development keeps them.
async function withDevServer(
  readEnv: (mode: string) => DevEnv,
  check: (origin: string) => Promise<void>,
  customLogger?: Logger,
): Promise<void> {
  const root = mkdtempSync(path.join(tmpdir(), "dev-install-config-"));
  writeDefaultIcons(path.join(root, "public"));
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

// vite preview of a build that holds only its shell and the default icons.
async function withPreviewServer(
  readEnv: (mode: string) => DevEnv,
  check: (origin: string) => Promise<void>,
  customLogger?: Logger,
): Promise<void> {
  const root = mkdtempSync(path.join(tmpdir(), "dev-install-config-"));
  writeDefaultIcons(path.join(root, "dist"));
  writeFileSync(path.join(root, "dist", "index.html"), SHELL);
  try {
    const server = await startPreview(root, readEnv, customLogger);
    const { port } = server.httpServer.address() as AddressInfo;
    try {
      await check(`http://127.0.0.1:${port}`);
    } finally {
      await server.close();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function startPreview(
  root: string,
  readEnv: (mode: string) => DevEnv,
  customLogger?: Logger,
) {
  return preview({
    configFile: false,
    root,
    mode: "staging",
    logLevel: "silent",
    customLogger,
    preview: { host: "127.0.0.1", port: 0, strictPort: true },
    plugins: [serveDevInstallConfig(readEnv)],
  });
}

// Each default icon holds its own file name, so a test can tell them apart.
function writeDefaultIcons(staticDir: string): void {
  const iconsDir = path.join(staticDir, "default-icons");
  mkdirSync(iconsDir, { recursive: true });
  for (const file of ICON_FILES.values())
    writeFileSync(path.join(iconsDir, file), file);
}
