/**
 * Responsibility: The install's Worker: answers /config.json from its
 *   variables, and each other request no static asset matched.
 * Layer: Config. wrangler's main module; Cloudflare runs it only for a
 *   request no file in dist/ matches that is not a page navigation.
 * Dependencies: src/cspSafeZod.ts, src/domain/installConfig.ts,
 *   worker/assets.ts, worker/installConfig.ts, worker/paths.ts,
 *   worker/responses.ts.
 *
 * Its only export is the default handler: Cloudflare reads the main module's
 * named exports as entrypoints.
 */
// First, because zod reads its jitless setting when a schema is created. Not
// a wrangler alias for "zod": esbuild would also rewrite the "zod/v4" import
// inside src/cspSafeZod.ts.
import "../src/cspSafeZod";
import {
  INSTALL_SETTINGS_INVALID_TEXT,
  type InstallConfig,
} from "../src/domain/installConfig";
import { answerUnmatched, type AssetsEnv } from "./assets";
import {
  InstallVarsError,
  brandingFor,
  configFromVars,
  type WorkerVars,
} from "./installConfig";
import { CONFIG_PATH } from "./paths";
import { isReadMethod, methodNotAllowed, uncachedAnswer } from "./responses";

type WorkerEnv = AssetsEnv & WorkerVars;

/**
 * The Worker module Cloudflare loads. `/config.json` answers GET and HEAD
 * with the Worker's security headers, and other methods there with a 405;
 * every other request goes to worker/assets.ts.
 */
export default { fetch: answer };

// Each Worker path is matched by name, so a path added to worker/paths.ts
// without its own answer falls through to the shell, never the config.
async function answer(request: Request, env: WorkerEnv): Promise<Response> {
  if (new URL(request.url).pathname !== CONFIG_PATH)
    return answerUnmatched(request, env);
  if (!isReadMethod(request.method)) return methodNotAllowed(env);
  return answerConfig(env);
}

// Never a partial config: variables that do not validate get the one answer
// browsers read as settings an administrator must fix. Any other error
// reaches Cloudflare's own 500, which browsers treat as the network's.
async function answerConfig(env: WorkerEnv): Promise<Response> {
  const branding = await brandingFor(env);
  let config: InstallConfig;
  try {
    config = configFromVars(env, branding);
  } catch (error) {
    if (!(error instanceof InstallVarsError)) throw error;
    // Field paths and rules, never a value, so the log holds no secret.
    console.error(`${CONFIG_PATH}: ${error.message}`);
    return uncachedAnswer(
      INSTALL_SETTINGS_INVALID_TEXT,
      500,
      "text/plain",
      env,
    );
  }
  return uncachedAnswer(JSON.stringify(config), 200, "application/json", env);
}
