/**
 * Responsibility: Turns the development inputs (.env.local and the process
 *   environment) into the install config the dev server and vite preview
 *   answer.
 * Layer: Script. Development tooling only; nothing here ships in the bundle.
 * Dependencies: node:fs, node:path, vite (types only),
 *   src/domain/installConfig.ts.
 *
 * Imports only types from vite, so a script can bundle this file without it.
 */
import { existsSync } from "node:fs";
import path from "node:path";
import type { Connect, Logger, Plugin, ResolvedConfig } from "vite";
import {
  INSTALL_CONFIG_SCHEMA_VERSION,
  INSTALL_SETTINGS_INVALID_TEXT,
  describeIssues,
  installConfigSchema,
  type InstallConfig,
} from "../src/domain/installConfig";

const CONFIG_PATH = "/config.json";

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
 * The plugin that answers `/config.json` with {@link devInstallConfig},
 * uncached, so development and a preview of the build read the install
 * contract the Worker serves in production.
 *
 * @param readEnv - Reads the development inputs for the server's mode
 *   (`production` for `vite preview`). Called at each request, so a value
 *   `npx convex dev` writes later applies without a restart.
 * @returns A plugin for the dev server and `vite preview` only. Invalid inputs
 *   get the Worker's 500, a plain-text {@link INSTALL_SETTINGS_INVALID_TEXT},
 *   so the app shows its set-up screen; the server's log names the problem.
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
      server.middlewares.use(answerConfigRequests(readEnv, server.config));
    },
    // Ahead of preview's single-page fallback, which would answer the shell.
    configurePreviewServer(server) {
      assertBuilt(server.config);
      server.middlewares.use(answerConfigRequests(readEnv, server.config));
    },
  };
}

function answerConfigRequests(
  readEnv: (mode: string) => DevEnv,
  { mode, logger }: ResolvedConfig,
): Connect.NextHandleFunction {
  return (request, response, next) => {
    if (request.url?.split("?")[0] !== CONFIG_PATH) return next();
    const answer = configAnswerFor(readEnv(mode), logger);
    response.statusCode = answer.status;
    response.setHeader("Content-Type", `${answer.type}; charset=utf-8`);
    response.setHeader("Cache-Control", "no-store");
    response.end(answer.body);
  };
}

// Vite's CLI makes this check only while no plugin configures preview.
function assertBuilt({ root, build }: ResolvedConfig): void {
  if (existsSync(path.resolve(root, build.outDir))) return;
  throw new Error(
    `The directory "${build.outDir}" does not exist. Did you build your project?`,
  );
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
function configAnswerFor(
  env: DevEnv,
  logger: Logger,
): { status: number; type: string; body: string } {
  const read = readDevConfig(env);
  if ("config" in read)
    return {
      status: 200,
      type: "application/json",
      body: JSON.stringify(read.config),
    };
  logger.error(read.problem);
  return {
    status: 500,
    type: "text/plain",
    body: INSTALL_SETTINGS_INVALID_TEXT,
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
