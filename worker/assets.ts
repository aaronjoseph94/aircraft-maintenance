/**
 * Responsibility: Answers the requests no static asset matches: a missing
 *   bundle under /assets/ gets an uncached 404; any other page, the app shell.
 * Layer: Config. Worker code, never wrangler's main module; it runs only after
 *   no file in dist/ matched. scripts/serve-dist.mjs mirrors it.
 * Dependencies: none; the Workers runtime's fetch API and ASSETS binding.
 *
 * Without it, a tab still on an old release that asked for a removed bundle
 * got index.html, which the /assets/* rule in _headers marks immutable for a
 * year, so the tab stayed broken until site data was cleared.
 */

// Where Vite writes its content-hashed bundles.
const BUNDLE_PATH_PREFIX = "/assets/";
const SHELL_PATH = "/";

/** The static assets, as Cloudflare binds them (wrangler.jsonc "binding"). */
export interface AssetsEnv {
  ASSETS: { fetch(request: Request): Promise<Response> };
}

/**
 * Answers a request that matched no static asset.
 *
 * @param request - The request as Cloudflare passed it to the Worker.
 * @param env - The Worker's bindings; only `ASSETS` is read.
 * @returns 404 "Not found", never cached, for a path under /assets/ whatever
 *   the method; 405 for a method other than GET or HEAD; else the app shell
 *   (index.html) from the static assets, untouched, as single-page-app
 *   handling serves it, so a client that does not mark its navigation still
 *   reaches every app route.
 */
export async function answerUnmatched(
  request: Request,
  env: AssetsEnv,
): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname.startsWith(BUNDLE_PATH_PREFIX))
    return new Response("Not found", {
      status: 404,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  if (request.method !== "GET" && request.method !== "HEAD")
    return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
  return env.ASSETS.fetch(new Request(new URL(SHELL_PATH, url), request));
}
