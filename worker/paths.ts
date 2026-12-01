/**
 * Responsibility: Names the paths the Worker answers itself.
 * Layer: Config. Worker code, never wrangler's main module.
 * Dependencies: none.
 *
 * Cloudflare runs the Worker only when no file in dist/ matches, so a file
 * at one of these paths would be served in the Worker's place.
 */

/** Where browsers read the install's config (src/domain/installConfig.ts). */
export const CONFIG_PATH = "/config.json";

const WORKER_PATHS: readonly string[] = [CONFIG_PATH];

/**
 * Whether the Worker answers this path itself.
 *
 * @param pathname - A URL's pathname, such as `/work-orders/12`.
 * @returns True only for an exact match of a Worker path.
 */
export function isWorkerPath(pathname: string): boolean {
  return WORKER_PATHS.includes(pathname);
}
