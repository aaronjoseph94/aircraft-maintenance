/**
 * Responsibility: What the answers the Worker builds share: its security
 *   headers, uncached and revalidated answers, and its refusal of methods
 *   other than GET and HEAD.
 * Layer: Config. Worker code, never wrangler's main module.
 * Dependencies: src/domain/installConfig.ts and worker/installConfig.ts
 *   (types only).
 *
 * Cloudflare applies public/_headers to the files in dist/, never to a
 * response the Worker returns, so the Worker sets its own. The app shell it
 * passes through from ASSETS keeps the _headers policy and gets none of these.
 */
import type { InstallEnvironment } from "../src/domain/installConfig";
import type { WorkerVars } from "./installConfig";

// Nothing the Worker answers is a page: it loads nothing and is never framed.
const WORKER_SECURITY_HEADERS = {
  "Strict-Transport-Security": "max-age=63072000; includeSubDomains",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
};
// Staging holds fictional data only (ADR-0016): keep it out of search results.
const STAGING: InstallEnvironment = "staging";
const READ_METHODS: readonly string[] = ["GET", "HEAD"];

/**
 * The headers of a response the Worker builds itself.
 *
 * @param headers - The response's own headers, such as its type and caching.
 * @param env - The Worker's variables; only `INSTALL_ENVIRONMENT` is read.
 * @returns A copy of `headers` plus HSTS, `nosniff`, Referrer-Policy and a
 *   CSP that allows nothing, each replacing a header of the same name; and
 *   `X-Robots-Tag: noindex` when `INSTALL_ENVIRONMENT` is `staging`.
 */
export function withWorkerHeaders(
  headers: HeadersInit,
  env: Pick<WorkerVars, "INSTALL_ENVIRONMENT">,
): Headers {
  const result = new Headers(headers);
  for (const [name, value] of Object.entries(WORKER_SECURITY_HEADERS))
    result.set(name, value);
  if (env.INSTALL_ENVIRONMENT === STAGING)
    result.set("X-Robots-Tag", "noindex");
  return result;
}

/**
 * An answer the Worker builds that no cache keeps.
 *
 * @param body - The answer's text.
 * @param status - Its HTTP status.
 * @param type - Its media type, such as `text/plain`; sent as UTF-8.
 * @param env - The Worker's variables, for {@link withWorkerHeaders}.
 * @returns The answer with `Cache-Control: no-store` and the Worker's
 *   headers.
 */
export function uncachedAnswer(
  body: string,
  status: number,
  type: string,
  env: Pick<WorkerVars, "INSTALL_ENVIRONMENT">,
): Response {
  const headers = {
    "Content-Type": `${type}; charset=utf-8`,
    "Cache-Control": "no-store",
  };
  return new Response(body, {
    status,
    headers: withWorkerHeaders(headers, env),
  });
}

/**
 * An answer the Worker builds that caches may keep but must revalidate
 * before each use.
 *
 * @param body - The answer's body, or null for none.
 * @param status - Its HTTP status.
 * @param headers - Its own headers, such as its type and ETag.
 * @param env - The Worker's variables, for {@link withWorkerHeaders}.
 * @returns The answer with `Cache-Control: no-cache`, in place of any in
 *   `headers`, and the Worker's headers.
 */
export function revalidatedAnswer(
  body: BodyInit | null,
  status: number,
  headers: HeadersInit,
  env: Pick<WorkerVars, "INSTALL_ENVIRONMENT">,
): Response {
  const own = new Headers(headers);
  own.set("Cache-Control", "no-cache");
  return new Response(body, { status, headers: withWorkerHeaders(own, env) });
}

/**
 * Whether the Worker serves a request method.
 *
 * @param method - The request's method, upper case as `Request` gives it.
 * @returns True for GET and HEAD only.
 */
export function isReadMethod(method: string): boolean {
  return READ_METHODS.includes(method);
}

/**
 * The Worker's answer to a method it does not serve.
 *
 * @param env - The Worker's variables, for {@link withWorkerHeaders}.
 * @returns An empty 405 with `Allow: GET, HEAD` and the Worker's headers.
 */
export function methodNotAllowed(
  env: Pick<WorkerVars, "INSTALL_ENVIRONMENT">,
): Response {
  const allow = { Allow: READ_METHODS.join(", ") };
  return new Response(null, {
    status: 405,
    headers: withWorkerHeaders(allow, env),
  });
}
