/**
 * Responsibility: The install's public HTTP routes, answered to anyone
 *   before sign-in: the branding's allow-list and its images by version.
 * Layer: Server. Convex HTTP routes; what they may show is decided in
 *   src/domain (publicBrandingSchema, the image rules).
 * Dependencies: convex/server, ./_generated (api, server), src/domain
 *   (branding, brandingImages).
 *
 * The Worker reads these to brand the page before sign-in. The branding JSON
 * is sent no-store, so the Worker's edge copy is its only cache; images are
 * named by their content's version, so they may be cached five minutes.
 */
import type { HttpRouter } from "convex/server";
import { internal } from "./_generated/api";
import { httpAction } from "./_generated/server";
import {
  ASSET_VERSION_PATTERN,
  PUBLIC_BRANDING_PATH,
} from "../src/domain/branding";
import { ICON_SET } from "../src/domain/brandingImages";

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
const NOT_FOUND = JSON.stringify({ error: "Not found." });
const IMAGES_PREFIX = `${PUBLIC_BRANDING_PATH}/`;
const ICON_FILES: readonly string[] = ICON_SET.map((icon) => icon.file);
// Five minutes, never immutable: once an image is deleted from file storage,
// this route answers 404 and caches must let go of it soon after.
const IMAGE_HEADERS = {
  "Cache-Control": "public, max-age=300",
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "default-src 'none'",
};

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

// Reads only the path, and only in the exact forms below; anything else is
// 404 before the database is asked.
const serveImage = httpAction(async (ctx, request) => {
  const asset = assetOfPath(new URL(request.url).pathname);
  const found =
    asset && (await ctx.runQuery(internal.branding.publicAsset, asset));
  const image = found && (await ctx.storage.get(found.storageId));
  if (!found || !image)
    return new Response(NOT_FOUND, { status: 404, headers: JSON_HEADERS });
  // The type the upload checked the bytes against, never the client's.
  return new Response(image, {
    headers: { ...IMAGE_HEADERS, "Content-Type": found.contentType },
  });
});

/**
 * Registers the public routes: `GET` {@link PUBLIC_BRANDING_PATH} answers the
 * install's `PublicBranding` as JSON, never cached by Convex, or 500 with
 * `{ "error": "Branding is unavailable." }` and the same headers when it
 * cannot be built. `GET` `<path>/logo/<version>`,
 * `<path>/aircraft-photo/<version>` and `<path>/icons/<version>/<file>`
 * answer a stored image with its checked type, cached for five minutes, or
 * 404. Any other path or method under
 * `/public/` is not routed, so Convex answers it as unknown.
 *
 * @param http - The deployment's router, from convex/http.ts.
 */
export function addPublicRoutes(http: HttpRouter): void {
  http.route({
    path: PUBLIC_BRANDING_PATH,
    method: "GET",
    handler: serveBranding,
  });
  http.route({ pathPrefix: IMAGES_PREFIX, method: "GET", handler: serveImage });
}

// "logo/<version>", "aircraft-photo/<version>" or "icons/<version>/<file>",
// the version and file exactly.
function assetOfPath(path: string) {
  const [kind, assetVersion, file, ...rest] = path
    .slice(IMAGES_PREFIX.length)
    .split("/");
  if (rest.length > 0 || !ASSET_VERSION_PATTERN.test(assetVersion ?? ""))
    return null;
  if (kind === "logo" && file === undefined)
    return { kind, assetVersion } as const;
  if (kind === "aircraft-photo" && file === undefined)
    return { kind: "aircraftPhoto", assetVersion } as const;
  if (kind === "icons" && ICON_FILES.includes(file ?? ""))
    return { kind, assetVersion, file } as const;
  return null;
}
