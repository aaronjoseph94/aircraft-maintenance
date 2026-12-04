/**
 * Responsibility: Checks that the local smoke test's backend URL names this
 *   machine and nothing else, before a setup code or password goes to it.
 * Layer: Script. Local test tooling; never imported by the app or by Convex.
 * Dependencies: none.
 *
 * A pattern on the text, as scripts/loadtest/guard.mjs uses, passes
 * `http://localhost:1@evil.example`, whose host is evil.example. Reading the
 * text as a URL does not.
 */

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1"]);

/**
 * Reads the URL of the backend the local smoke test signs in to.
 *
 * @param url - VITE_CONVEX_URL from .env.local.
 * @returns Its origin, such as `http://127.0.0.1:3210`.
 * @throws Error "The local smoke test runs only against a backend on this
 *   machine: VITE_CONVEX_URL must be a plain http URL to localhost or
 *   127.0.0.1 with a port." for anything else, user details included; the
 *   value is never repeated, since it may hold a password.
 */
export function loopbackBackendOrigin(url: string): string {
  const parsed = URL.canParse(url) ? new URL(url) : null;
  if (
    parsed === null ||
    parsed.protocol !== "http:" ||
    !LOOPBACK_HOSTS.has(parsed.hostname) ||
    parsed.port === "" ||
    parsed.username !== "" ||
    parsed.password !== ""
  )
    throw new Error(
      "The local smoke test runs only against a backend on this machine: VITE_CONVEX_URL must be a plain http URL to localhost or 127.0.0.1 with a port.",
    );
  return parsed.origin;
}
