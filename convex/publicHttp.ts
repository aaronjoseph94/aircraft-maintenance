/**
 * Responsibility: The install's public HTTP routes, answered to anyone
 *   before sign-in: today the branding's allow-list.
 * Layer: Server. Convex HTTP routes; what they may show is decided in
 *   src/domain/branding.ts (publicBrandingSchema).
 * Dependencies: convex/server, ./_generated (api, server),
 *   src/domain/branding.ts (the path).
 *
 * The Worker reads these to brand the page before sign-in and caches them at
 * the edge, so Convex sends no-store and stays the only source of truth.
 */
import type { HttpRouter } from "convex/server";
import { internal } from "./_generated/api";
import { httpAction } from "./_generated/server";
import { PUBLIC_BRANDING_PATH } from "../src/domain/branding";

export { PUBLIC_BRANDING_PATH };

// The body is data, never a page: nothing may sniff it into HTML or load
// anything from it.
const JSON_HEADERS = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "default-src 'none'",
};
const UNAVAILABLE = JSON.stringify({ error: "Branding is unavailable." });

// Reads nothing from the request: every caller, signed in or not, gets the
// same allow-listed answer.
const serveBranding = httpAction(async (ctx) => {
  try {
    const branding = await ctx.runQuery(internal.branding.publicBranding, {});
    return new Response(JSON.stringify(branding), { headers: JSON_HEADERS });
  } catch {
    // The query's own failure, with its detail, is already in Convex's
    // function log. The public answer and this line carry none of it, since
    // the detail may quote stored values; the Worker treats any non-200 as a
    // failure and keeps its last good copy.
    console.error("Public branding could not be built.");
    return new Response(UNAVAILABLE, { status: 500, headers: JSON_HEADERS });
  }
});

/**
 * Registers the public routes: `GET` {@link PUBLIC_BRANDING_PATH} answers the
 * install's `PublicBranding` as JSON, never cached by Convex, or 500 with
 * `{ "error": "Branding is unavailable." }` and the same headers when it
 * cannot be built. Any other path or method under `/public/` is not routed,
 * so Convex answers it as unknown.
 *
 * @param http - The deployment's router, from convex/http.ts.
 */
export function addPublicRoutes(http: HttpRouter): void {
  http.route({
    path: PUBLIC_BRANDING_PATH,
    method: "GET",
    handler: serveBranding,
  });
}
