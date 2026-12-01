/**
 * Responsibility: Builds and serves the app: the eval-free zod alias, the
 *   PDF.js files published beside the bundle, the offline PWA from its own
 *   service worker (src/sw.ts), the release stamp, hidden source maps kept
 *   out of the build, /config.json in development and preview from
 *   .env.local, and no build at all in Cloudflare's Git builder.
 * Layer: Config. Build tooling only; nothing here ships in the bundle.
 * Dependencies: vite, @vitejs/plugin-react, vite-plugin-pwa,
 *   @sentry/vite-plugin, pdfjs-dist, src/cspSafeZod.ts, src/sw.ts,
 *   src/data/pdfCompatibility.js, scripts/cloudflareBuildGuard.ts,
 *   scripts/devInstallConfig.ts, scripts/releaseBuild.ts,
 *   src/domain/productIdentity.ts.
 */
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { version as pdfVersion } from "pdfjs-dist/package.json";
import { defineConfig, loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";
import { sentryVitePlugin } from "@sentry/vite-plugin";
import { assertNotCloudflareGitBuild } from "./scripts/cloudflareBuildGuard";
import { serveDevInstallConfig } from "./scripts/devInstallConfig";
import { moveSourceMaps, releaseIdFrom } from "./scripts/releaseBuild";
import { PRODUCT_NAME } from "./src/domain/productIdentity";

const PDF_ROOT = dirname(
  createRequire(import.meta.url).resolve("pdfjs-dist/package.json"),
);
const PDF_VIEWER_FILES = collectPdfViewerFiles();
const RELEASE_ID = releaseIdFrom(process.env);
const LOCAL_ONLY = "localhost";

/** The app's build, dev server and offline service worker. */
export default defineConfig({
  define: {
    // The PDF viewer files fetched on demand, which src/data/pdfOffline.ts
    // caches ahead of need for manuals kept on the device.
    __PDF_VIEWER_FILES__: JSON.stringify(
      [...PDF_VIEWER_FILES.keys()].filter(
        (name) => !/LICENSE|quickjs/.test(name),
      ),
    ),
    __RELEASE_ID__: JSON.stringify(RELEASE_ID),
  },
  resolve: {
    // Load zod with eval-free parsing so the app runs under the production
    // Content-Security-Policy without violations (src/cspSafeZod.ts).
    alias: [
      {
        find: /^zod$/,
        replacement: fileURLToPath(
          new URL("./src/cspSafeZod.ts", import.meta.url),
        ),
      },
    ],
  },
  // This computer only: the hangar Wi-Fi is shared.
  // The development container passes --host 0.0.0.0 behind a port it
  // publishes on the host's loopback only (README).
  server: {
    host: LOCAL_ONLY,
    port: 5173,
    strictPort: true,
    // Container-mounted edits do not always produce filesystem notifications.
    watch: { usePolling: true, interval: 500 },
  },
  preview: { host: LOCAL_ONLY },
  build: {
    // Hidden: no bundle names its map. Every build makes them, so the one
    // build CI tests is the one whose maps the deploy uploads; the last
    // plugin moves them out of the build, so none is published.
    sourcemap: "hidden",
    rolldownOptions: {
      output: {
        codeSplitting: {
          // The error-reporting SDK in one named chunk, cached on first use
          // (globIgnores). Without the last option, rolldown also pulls in
          // what the SDK imports, React included, and the page then loads
          // this chunk at start-up. Rolldown's advice to pair it with
          // strictExecutionOrder does not apply: only one import() reaches
          // the SDK, and nothing imports back into the chunk.
          groups: [
            {
              name: "sentry",
              test: /[\\/]node_modules[\\/]@sentry[\\/]/,
              includeDependenciesRecursively: false,
            },
          ],
        },
      },
    },
  },
  plugins: [
    refuseCloudflareGitBuild(),
    fillPageTokens(),
    publishPdfViewerFiles(),
    retireOfflineWorkerInDevelopment(),
    // .env.local sits beside this file. loadEnv lets process variables win,
    // so `npm run dev:demo` still opens only the demo.
    serveDevInstallConfig((mode) =>
      loadEnv(mode, fileURLToPath(new URL(".", import.meta.url)), "VITE_"),
    ),
    react(),
    VitePWA({
      registerType: "prompt",
      // Our own worker (src/sw.ts): the same caching generateSW produced,
      // plus the push handlers for urgent alerts (ADR-0012).
      strategies: "injectManifest",
      srcDir: "src",
      filename: "sw.ts",
      includeAssets: ["icon.svg", "apple-touch-icon.png"],
      manifest: {
        name: PRODUCT_NAME,
        short_name: PRODUCT_NAME,
        description: "Aircraft flights, discrepancies, and maintenance status",
        theme_color: "#ffffff",
        background_color: "#ffffff",
        display: "standalone",
        start_url: "/",
        scope: "/",
        icons: [
          {
            src: "/icon-192.png",
            sizes: "192x192",
            type: "image/png",
            purpose: "any",
          },
          {
            src: "/icon-512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "any",
          },
          {
            src: "/icon-maskable.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "maskable",
          },
        ],
      },
      injectManifest: {
        globPatterns: ["**/*.{js,mjs,css,html,png,webp,svg,woff2,ttf,wasm}"],
        // Keep the install download small on older phones: the PDF viewer,
        // PDF export, the print font and error reporting are cached the
        // first time they are used online instead of at install
        // (src/sw.ts). Screens and the QR scanner stay precached so the app
        // still works offline out of the box.
        globIgnores: [
          "pdfjs/**",
          "fonts/*.ttf",
          "assets/pdfRuntime-*.js",
          "assets/jspdf*.js",
          "assets/html2canvas-*.js",
          "assets/sentry-*.js",
        ],
        // Otherwise it follows build.sourcemap and publishes sw.js with a
        // visible map; the worker runs no Sentry code, so it needs none.
        sourcemap: false,
      },
    }),
    // Debug IDs tie each chunk to its map, so the deploy can upload the maps
    // later with the vendor's token (docs/runbooks/monitoring.md). The build
    // itself talks to no Sentry server, even with a token in its
    // environment, and injects no release: __RELEASE_ID__ above names it.
    sentryVitePlugin({
      sourcemaps: { disable: "disable-upload" },
      release: {
        // Empty, or the plugin names a release from git and warns on every
        // build that it has no token to create it.
        name: "",
        create: false,
        finalize: false,
        inject: false,
        setCommits: false,
      },
      telemetry: false,
    }),
    keepSourceMapsOutOfBuild(),
  ],
});

// First plugin, so the refusal comes before any work. Builds only: the dev
// server and vitest never publish.
function refuseCloudflareGitBuild(): Plugin {
  return {
    name: "refuse-cloudflare-git-build",
    apply: "build",
    config() {
      assertNotCloudflareGitBuild(process.env);
    },
  };
}

// index.html cannot import modules, so it carries tokens. "pre" runs before
// Vite's own %ENV% replacement, which would not know them. The release id
// also changes the page, and so the shell's precache revision, every
// release.
function fillPageTokens(): Plugin {
  return {
    name: "fill-page-tokens",
    transformIndexHtml: {
      order: "pre",
      handler: (html) =>
        html
          .replaceAll("%PRODUCT_NAME%", escapeHtml(PRODUCT_NAME))
          .replaceAll("%RELEASE_ID%", escapeHtml(RELEASE_ID)),
    },
  };
}

// The maps go to <outDir>-sourcemaps (scripts/releaseBuild.ts). "post" and
// sequential: after the service worker build, so no later step writes a map.
function keepSourceMapsOutOfBuild(): Plugin {
  let outDir = "";
  return {
    name: "keep-source-maps-out-of-build",
    apply: "build",
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    closeBundle: {
      order: "post",
      sequential: true,
      handler(error) {
        if (!error) moveSourceMaps(outDir);
      },
    },
  };
}

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll('"', "&quot;");
}

// PDF.js image decoders and its worker, keyed by the path the app fetches.
function collectPdfViewerFiles(): Map<string, Buffer> {
  const prefix = `pdfjs/${pdfVersion}/`;
  const files = new Map(
    readdirSync(join(PDF_ROOT, "wasm")).map((name) => [
      `${prefix}wasm/${name}`,
      readFileSync(join(PDF_ROOT, "wasm", name)),
    ]),
  );
  // Keep the worker as an ES module with its exports intact for PDF.js's
  // main-thread fallback, and include the same compatibility shim as the page.
  files.set(
    `${prefix}pdf.worker.compat.mjs`,
    Buffer.concat([
      readFileSync(new URL("./src/data/pdfCompatibility.js", import.meta.url)),
      Buffer.from("\n"),
      readFileSync(join(PDF_ROOT, "legacy/build/pdf.worker.min.mjs")),
    ]),
  );
  return files;
}

// Serves the PDF.js files in development and emits them into the build.
function publishPdfViewerFiles(): Plugin {
  return {
    name: "pdf-image-decoders",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const name = req.url?.split("?")[0].replace(/^\//, "");
        const data = name && PDF_VIEWER_FILES.get(name);
        if (!data) return next();
        res.setHeader("Content-Type", contentTypeOf(name));
        res.end(data);
      });
    },
    generateBundle() {
      for (const [fileName, source] of PDF_VIEWER_FILES)
        this.emitFile({ type: "asset", fileName, source });
    },
  };
}

// Replaces a previously installed production worker when development uses the
// same address, while keeping app data and offline caches intact.
function retireOfflineWorkerInDevelopment(): Plugin {
  return {
    name: "retire-offline-worker-in-development",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.url?.split("?")[0] !== "/sw.js") return next();
        res.setHeader("Content-Type", "application/javascript");
        res.setHeader("Cache-Control", "no-store");
        res.end(`
            self.addEventListener("install", () => self.skipWaiting());
            self.addEventListener("activate", (event) => {
              event.waitUntil(self.registration.unregister());
            });
            self.addEventListener("fetch", (event) => {
              event.respondWith(fetch(event.request));
            });
          `);
      });
    },
  };
}

function contentTypeOf(name: string): string {
  if (name.endsWith(".wasm")) return "application/wasm";
  if (/\.m?js$/.test(name)) return "application/javascript";
  return "text/plain";
}
