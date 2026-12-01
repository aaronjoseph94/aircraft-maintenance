/**
 * Responsibility: Turns the development inputs (.env.local and the process
 *   environment) into the install config the dev server answers.
 * Layer: Script. Development tooling, loaded by vite.config.ts; nothing here
 *   ships in the bundle.
 * Dependencies: vite (types only), src/domain/installConfig.ts.
 *
 * Imports only types from vite, so a script can bundle this file without it.
 */
import type { Plugin } from "vite";
import {
  INSTALL_CONFIG_SCHEMA_VERSION,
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
  const parsed = installConfigSchema.safeParse(devShapeOf(env));
  if (!parsed.success)
    throw new Error(
      "The development settings in .env.local are not valid: " +
        describeIssues(parsed.error),
    );
  return parsed.data;
}

/**
 * The dev server plugin that answers `/config.json` with
 * {@link devInstallConfig}, uncached, so development reads the install
 * contract the Worker serves in production.
 *
 * @param readEnv - Reads the development inputs for the dev server's mode.
 *   Called at each request, so a value `npx convex dev` writes later applies
 *   without a restart.
 * @returns A plugin for the dev server only. An invalid input throws from
 *   the request, into Vite's error handling.
 */
export function serveDevInstallConfig(
  readEnv: (mode: string) => DevEnv,
): Plugin {
  return {
    name: "serve-dev-install-config",
    apply: "serve",
    configureServer(server) {
      const { mode } = server.config;
      server.middlewares.use((request, response, next) => {
        if (request.url?.split("?")[0] !== CONFIG_PATH) return next();
        const body = JSON.stringify(devInstallConfig(readEnv(mode)));
        response.setHeader("Content-Type", "application/json; charset=utf-8");
        response.setHeader("Cache-Control", "no-store");
        response.end(body);
      });
    },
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
