/**
 * Responsibility: Turns the development inputs (.env.local and the process
 *   environment) into the install config, and answers the Worker's paths
 *   (config, manifest, icons) from the dev server and vite preview.
 * Layer: Script. Development tooling only; nothing here ships in the bundle.
 * Dependencies: node:fs, node:path, vite (types only),
 *   src/domain/installConfig.ts, src/domain/productIdentity.ts,
 *   worker/manifest.ts, worker/paths.ts.
 *
 * Imports only types from vite, so a script can bundle this file without it.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { Connect, Logger, Plugin, ResolvedConfig } from "vite";
import {
  DEFAULT_ICONS_VERSION,
  INSTALL_CONFIG_SCHEMA_VERSION,
  INSTALL_SETTINGS_INVALID_TEXT,
  describeIssues,
  installConfigSchema,
  type InstallConfig,
} from "../src/domain/installConfig";
import { PRODUCT_NAME } from "../src/domain/productIdentity";
import { manifestFor } from "../worker/manifest";
import {
  CONFIG_PATH,
  DEFAULT_ICONS_DIR,
  ICON_FILES,
  MANIFEST_PATH,
  isWorkerPath,
} from "../worker/paths";

// Development sets no name: the manifest of an install whose Worker has no
// APP_NAME.
const DEV_MANIFEST = JSON.stringify(
  manifestFor({ appName: PRODUCT_NAME, iconsVersion: DEFAULT_ICONS_VERSION }),
);

interface Answer {
  status: number;
  type: string;
  cacheControl: string;
  body: string | Buffer;
}

/** The development inputs that shape the install config. */
export interface DevEnv {
  /** The development backend, which `npx convex dev` writes. */
  VITE_CONVEX_URL?: string;
  /** `"true"` opens only the demo, as `npm run dev:demo` sets it. */
  VITE_DEMO_MODE?: string;
}

/**
 * The install config development runs with. It always has the demo, forced
 * or offered, as development always has.
 *
 * @param env - The development inputs; an empty value counts as unset.
 * @returns Demo only when `VITE_DEMO_MODE` is `"true"`, whatever the URL;
 *   else the demo offered beside `VITE_CONVEX_URL`, or alone without it.
 * @throws {Error} "The development settings in .env.local are not valid: "
 *   followed by the {@link describeIssues} line.
 */
export function devInstallConfig(env: DevEnv): InstallConfig {
  const read = readDevConfig(env);
  if ("problem" in read) throw new Error(read.problem);
  return read.config;
}

/**
 * The plugin that answers the Worker's paths as the Worker does, so
 * development and a preview of the build read the install's contract.
 *
 * @param readEnv - Reads the development inputs for the server's mode
 *   (`production` for `vite preview`). Called at each `/config.json`
 *   request, so a value `npx convex dev` writes later applies at once.
 * @returns A plugin for the dev server and `vite preview` only:
 *   - `/config.json`: {@link devInstallConfig}, `no-store`; invalid inputs
 *     get the Worker's 500, {@link INSTALL_SETTINGS_INVALID_TEXT}, and the
 *     server's log names the problem;
 *   - `/manifest.webmanifest`: the product's manifest, `no-cache`;
 *   - `/icons/*`: the default icon, `no-cache`, read from `public/` by the
 *     dev server and from the build by preview; a 404 for an unknown icon,
 *     and the server's error for a default icon missing from the files.
 * @throws {Error} From `vite preview`, before it listens, when the build is
 *   missing: `The directory "<outDir>" does not exist. Did you build your
 *   project?`
 */
export function serveDevInstallConfig(
  readEnv: (mode: string) => DevEnv,
): Plugin {
  return {
    name: "serve-dev-install-config",
    apply: "serve",
    configureServer(server) {
      const { config } = server;
      server.middlewares.use(
        answerWorkerPaths(readEnv, config, config.publicDir),
      );
    },
    // Ahead of preview's single-page fallback, which would answer the shell.
    configurePreviewServer(server) {
      const { config } = server;
      assertBuilt(config);
      server.middlewares.use(
        answerWorkerPaths(readEnv, config, builtDirOf(config)),
      );
    },
  };
}

// staticDir holds the files the server publishes, the default icons among
// them, as the Worker's ASSETS binding does.
function answerWorkerPaths(
  readEnv: (mode: string) => DevEnv,
  { mode, logger }: ResolvedConfig,
  staticDir: string,
): Connect.NextHandleFunction {
  return (request, response, next) => {
    const pathname = request.url?.split("?")[0] ?? "";
    if (!isWorkerPath(pathname)) return next();
    const answer = answerFor(pathname, () => readEnv(mode), logger, staticDir);
    response.statusCode = answer.status;
    response.setHeader("Content-Type", answer.type);
    response.setHeader("Cache-Control", answer.cacheControl);
    response.end(answer.body);
  };
}

// In the Worker's order (worker/index.ts): the config and the manifest by
// name, and any other path under /icons/ as an icon.
function answerFor(
  pathname: string,
  readEnv: () => DevEnv,
  logger: Logger,
  staticDir: string,
): Answer {
  if (pathname === CONFIG_PATH) return configAnswerFor(readEnv(), logger);
  if (pathname === MANIFEST_PATH)
    return {
      status: 200,
      type: "application/manifest+json",
      cacheControl: "no-cache",
      body: DEV_MANIFEST,
    };
  return iconAnswerFor(pathname, staticDir);
}

// Vite's CLI makes this check only while no plugin configures preview.
function assertBuilt(config: ResolvedConfig): void {
  if (existsSync(builtDirOf(config))) return;
  throw new Error(
    `The directory "${config.build.outDir}" does not exist. Did you build your project?`,
  );
}

function builtDirOf({ root, build }: ResolvedConfig): string {
  return path.resolve(root, build.outDir);
}

function readDevConfig(
  env: DevEnv,
): { config: InstallConfig } | { problem: string } {
  const parsed = installConfigSchema.safeParse(devShapeOf(env));
  if (parsed.success) return { config: parsed.data };
  return {
    problem:
      "The development settings in .env.local are not valid: " +
      describeIssues(parsed.error),
  };
}

// As worker/index.ts answers, so development shows the same screens.
function configAnswerFor(env: DevEnv, logger: Logger): Answer {
  const read = readDevConfig(env);
  if ("config" in read)
    return {
      status: 200,
      type: "application/json; charset=utf-8",
      cacheControl: "no-store",
      body: JSON.stringify(read.config),
    };
  logger.error(read.problem);
  return {
    status: 500,
    type: "text/plain; charset=utf-8",
    cacheControl: "no-store",
    body: INSTALL_SETTINGS_INVALID_TEXT,
  };
}

// Every default icon is a PNG (worker/paths.ts). A missing one throws, and
// the server answers its own error: the checkout or the build is broken.
function iconAnswerFor(pathname: string, staticDir: string): Answer {
  const file = ICON_FILES.get(pathname);
  if (file === undefined)
    return {
      status: 404,
      type: "text/plain; charset=utf-8",
      cacheControl: "no-store",
      body: "Not found",
    };
  return {
    status: 200,
    type: "image/png",
    cacheControl: "no-cache",
    body: readFileSync(path.join(staticDir, DEFAULT_ICONS_DIR, file)),
  };
}

function devShapeOf(
  env: DevEnv,
): Pick<InstallConfig, "schemaVersion" | "demo" | "convexUrl"> {
  const schemaVersion = INSTALL_CONFIG_SCHEMA_VERSION;
  if (env.VITE_DEMO_MODE === "true") return { schemaVersion, demo: "only" };
  if (!env.VITE_CONVEX_URL) return { schemaVersion, demo: "offered" };
  return { schemaVersion, demo: "offered", convexUrl: env.VITE_CONVEX_URL };
}
