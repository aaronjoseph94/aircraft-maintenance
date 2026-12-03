/**
 * Responsibility: Names the paths the Worker answers itself, and where the
 *   bundled default icons sit among the static assets.
 * Layer: Config. Worker code, never wrangler's main module.
 * Dependencies: none.
 *
 * Cloudflare runs the Worker only when no file in dist/ matches, so a file
 * at one of these paths would be served in the Worker's place.
 */

/** Where browsers read the install's config (src/domain/installConfig.ts). */
export const CONFIG_PATH = "/config.json";
/** Where browsers read the install's web app manifest. */
export const MANIFEST_PATH = "/manifest.webmanifest";
/** Where the static assets keep the bundled default icons. */
export const DEFAULT_ICONS_DIR = "/default-icons/";
/** Where browsers read each of the install's icons. */
export const ICON_PATHS = {
  icon192: "/icons/192.png",
  icon512: "/icons/512.png",
  maskable512: "/icons/maskable-512.png",
  appleTouch: "/icons/apple-touch.png",
} as const;
/**
 * Each icon path the Worker answers, with the file name of its bundled
 * default in {@link DEFAULT_ICONS_DIR}.
 */
export const ICON_FILES: ReadonlyMap<string, string> = new Map([
  [ICON_PATHS.icon192, "icon-192.png"],
  [ICON_PATHS.icon512, "icon-512.png"],
  [ICON_PATHS.maskable512, "icon-maskable.png"],
  [ICON_PATHS.appleTouch, "apple-touch-icon.png"],
]);

/** Where browsers read the install's logo; 404 while none is set. */
export const BRAND_LOGO_PATH = "/brand/logo";
/** Where browsers read the install's default aircraft photo; 404 while none. */
export const BRAND_AIRCRAFT_PATH = "/brand/aircraft";

const ICONS_DIR = "/icons/";
const BRAND_DIR = "/brand/";
const WORKER_PATHS: readonly string[] = [CONFIG_PATH, MANIFEST_PATH];
const WORKER_DIRS: readonly string[] = [ICONS_DIR, BRAND_DIR];

/**
 * Whether the Worker answers this path itself.
 *
 * @param pathname - A URL's pathname, such as `/work-orders/12`.
 * @returns True for an exact match of a Worker path, and for any path under
 *   `/icons/` or `/brand/`, so an image the Worker does not know gets its
 *   404, never the app shell.
 */
export function isWorkerPath(pathname: string): boolean {
  return (
    WORKER_PATHS.includes(pathname) ||
    WORKER_DIRS.some((dir) => pathname.startsWith(dir))
  );
}
