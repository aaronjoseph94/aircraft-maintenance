/**
 * Responsibility: Refuses a production build inside Cloudflare's Git builder
 *   (Workers Builds), so that builder can never publish the site.
 * Layer: Script. Read by vite.config.ts at build time; nothing here ships.
 * Dependencies: none.
 *
 * A site Workers Builds published would have no install settings: its Worker
 * would answer /config.json with a 500, and the app would show "This install
 * needs attention." until a deploy replaced it.
 */

/**
 * Set to "1" in every Workers Builds build ("Default variables",
 * https://developers.cloudflare.com/workers/ci-cd/builds/configuration/).
 */
export const WORKERS_BUILDS_VARIABLE = "WORKERS_CI";

/** Why a build in Cloudflare's Git builder is refused. */
export const CLOUDFLARE_BUILD_REFUSAL =
  "This site is published only by the GitHub workflow Deploy an install; Cloudflare's Git build must stay disconnected.";

/**
 * Stops a build that runs inside Cloudflare's Git builder.
 *
 * @param env - The build's environment variables.
 * @throws {Error} {@link CLOUDFLARE_BUILD_REFUSAL} when
 *   {@link WORKERS_BUILDS_VARIABLE} is set to any non-empty value.
 */
export function assertNotCloudflareGitBuild(
  env: Readonly<Record<string, string | undefined>>,
): void {
  if (env[WORKERS_BUILDS_VARIABLE]) throw new Error(CLOUDFLARE_BUILD_REFUSAL);
}
