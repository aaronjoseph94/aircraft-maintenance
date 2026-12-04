/**
 * Responsibility: The install's Worker: answers /config.json, the manifest,
 *   the icons and the install's images under /brand/, and each other
 *   request no static asset matched.
 * Layer: Config. wrangler's main module; Cloudflare runs it only for a
 *   request no file in dist/ matches that is not a page navigation.
 * Dependencies: src/cspSafeZod.ts, src/domain/installConfig.ts,
 *   worker/assets.ts, worker/brandAssets.ts, worker/brandingSource.ts,
 *   worker/installConfig.ts, worker/manifest.ts, worker/paths.ts,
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
  DEFAULT_ICONS_VERSION,
  INSTALL_SETTINGS_INVALID_TEXT,
  type InstallConfig,
} from "../src/domain/installConfig";
import { answerUnmatched, type AssetsEnv } from "./assets";
import { answerBrandImage, readUploadedIcon } from "./brandAssets";
import {
  brandingFor,
  defaultBrandingDeps,
  readBranding,
  type BrandingDeps,
} from "./brandingSource";
import {
  InstallVarsError,
  configFromVars,
  type WorkerVars,
} from "./installConfig";
import { manifestFor } from "./manifest";
import {
  BRAND_AIRCRAFT_PATH,
  BRAND_LOGO_PATH,
  CONFIG_PATH,
  DEFAULT_ICONS_DIR,
  ICON_FILES,
  MANIFEST_PATH,
  isWorkerPath,
} from "./paths";
import {
  isReadMethod,
  methodNotAllowed,
  revalidatedAnswer,
  uncachedAnswer,
} from "./responses";

type WorkerEnv = AssetsEnv & WorkerVars;
// Cloudflare always passes it; the routing tests call the handler without.
type WorkerContext = Pick<BrandingDeps, "waitUntil">;

// What an icon keeps from the static assets' answer; its caching and
// security headers are the Worker's own.
const ICON_HEADERS_KEPT = ["Content-Type", "ETag"];

/**
 * The Worker module Cloudflare loads. Its own paths (worker/paths.ts), the
 * config, the manifest, the icons, the logo and the default aircraft photo,
 * answer GET and HEAD, and other methods with a 405, all with the Worker's
 * security headers; every other request goes to worker/assets.ts.
 */
export default { fetch: answer };

// Each path is matched by name, so a path added to worker/paths.ts without
// its own answer gets the unknown icon's 404, never the config.
async function answer(
  request: Request,
  env: WorkerEnv,
  ctx?: WorkerContext,
): Promise<Response> {
  const { pathname } = new URL(request.url);
  if (!isWorkerPath(pathname)) return answerUnmatched(request, env);
  if (!isReadMethod(request.method)) return methodNotAllowed(env);
  const deps = defaultBrandingDeps(ctx);
  if (pathname === CONFIG_PATH) return answerConfig(env, deps);
  if (pathname === MANIFEST_PATH) return answerManifest(env, deps);
  if (pathname === BRAND_LOGO_PATH)
    return answerBrandImage("logo", request, env, deps);
  if (pathname === BRAND_AIRCRAFT_PATH)
    return answerBrandImage("aircraftPhoto", request, env, deps);
  return answerIcon(request, pathname, env, deps);
}

// Never a partial config: variables that do not validate get the one answer
// browsers read as settings an administrator must fix. Any other error
// reaches Cloudflare's own 500, which browsers treat as the network's.
async function answerConfig(
  env: WorkerEnv,
  deps: BrandingDeps,
): Promise<Response> {
  const branding = await brandingFor(env, deps);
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

// From the branding alone, so an install whose variables do not validate
// still installs, under the product's name.
async function answerManifest(
  env: WorkerEnv,
  deps: BrandingDeps,
): Promise<Response> {
  const manifest = manifestFor(await brandingFor(env, deps));
  const type = { "Content-Type": "application/manifest+json" };
  return revalidatedAnswer(JSON.stringify(manifest), 200, type, env);
}

// The install's uploaded icon when branding fresh from Convex names a set and
// Convex gives it, else the bundled default, so an install always has an
// icon. A last good branding never serves the set's edge copy, which could
// outlive the set's removal.
async function answerIcon(
  request: Request,
  pathname: string,
  env: WorkerEnv,
  deps: BrandingDeps,
): Promise<Response> {
  const file = ICON_FILES.get(pathname);
  if (file === undefined) return iconNotFound(env);
  const { branding, source } = await readBranding(env, deps);
  const iconsVersion =
    source === "convex" ? branding.iconsVersion : DEFAULT_ICONS_VERSION;
  // The uploaded set's file names are the Worker's icon paths' own
  // (ICON_SET in src/domain/brandingImages.ts).
  const name = pathname.slice(pathname.lastIndexOf("/") + 1);
  const uploaded = await readUploadedIcon(name, iconsVersion, env, deps);
  if (uploaded !== null) return uploaded;
  const icon = await readIcon(request, file, env);
  if (icon === null) return iconNotFound(env);
  return revalidatedAnswer(icon.body, icon.status, keptHeadersOf(icon), env);
}

function iconNotFound(env: WorkerEnv): Response {
  return uncachedAnswer("Not found", 404, "text/plain", env);
}

// The request goes on as it came (method, If-None-Match), minus its ?v=,
// which only tells caches the icon set changed. ASSETS applies the site's
// single-page fallback, so a file missing from the build comes back as the
// app shell: a 200, or a 304 to a browser that once cached the shell at the
// icon's URL. The assets type a 304 as the file it confirms, so only a 200 or
// 304 typed as an image is an icon. Anything else is a broken build, logged.
async function readIcon(
  request: Request,
  file: string,
  env: WorkerEnv,
): Promise<Response | null> {
  const asset = new URL(DEFAULT_ICONS_DIR + file, request.url);
  const icon = await env.ASSETS.fetch(new Request(asset, request));
  const type = icon.headers.get("Content-Type");
  if ((icon.status === 200 || icon.status === 304) && isImage(type))
    return icon;
  console.error(
    `${asset.pathname}: no icon in the assets (${icon.status} ${type})`,
  );
  return null;
}

function isImage(type: string | null): boolean {
  return type !== null && type.startsWith("image/");
}

function keptHeadersOf(icon: Response): Headers {
  const kept = new Headers();
  for (const name of ICON_HEADERS_KEPT) {
    const value = icon.headers.get(name);
    if (value !== null) kept.set(name, value);
  }
  return kept;
}
