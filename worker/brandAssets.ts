/**
 * Responsibility: Answers the install's own images: the logo and default
 *   aircraft photo at /brand/*, and an uploaded icon set under /icons/.
 * Layer: Config. Worker code, never wrangler's main module; reads images
 *   from the install's Convex site by the version its branding names.
 * Dependencies: src/domain/branding.ts, src/domain/brandingImageSizes.ts,
 *   src/domain/installConfig.ts, worker/brandingSource.ts,
 *   worker/installConfig.ts (types), worker/responses.ts, worker/upstream.ts.
 *
 * Only the current version is ever served: the version comes from branding
 * fresh from Convex, never from the request or a last good copy, so a
 * removed or replaced image cannot be asked for by name or outlive its
 * removal in an outage. A 404 means only "Convex's branding names no such
 * image": the service worker deletes its copy on one, so an outage answers
 * 502 instead. Each version's checked bytes are kept at the edge, by site
 * and version. Convex lets caches keep an image for five minutes, so a
 * removal can take that long to reach every edge.
 */
import { PUBLIC_BRANDING_PATH } from "../src/domain/branding";
import {
  AIRCRAFT_PHOTO_MAX_BYTES,
  ICON_MAX_BYTES,
  LOGO_MAX_BYTES,
} from "../src/domain/brandingImageSizes";
import { DEFAULT_ICONS_VERSION } from "../src/domain/installConfig";
import {
  convexSiteOf,
  defaultBrandingDeps,
  edgeCacheKey,
  readBranding,
  type BrandingDeps,
} from "./brandingSource";
import type { WorkerVars } from "./installConfig";
import { revalidatedAnswer, uncachedAnswer } from "./responses";
import {
  UpstreamError,
  readUpstream,
  reasonOf,
  type UpstreamBody,
  type UpstreamLimits,
} from "./upstream";

/** An image the Worker answers at its own path under /brand/. */
export type BrandImagePath = "logo" | "aircraftPhoto";

const PNG = "image/png";
const WEBP = "image/webp";
// An image never holds up the first paint (the page shows the name until it
// loads), so it may take longer than the branding's 1.5 s, but never hang.
const IMAGE_FETCH_TIMEOUT_MS = 5_000;
// A version's bytes never change, so its copy could last for ever; a day
// bounds how long a removed image sits at an edge. It is served only while
// the branding names its version.
const IMAGE_KEPT_SECONDS = 86_400;
const NOT_FOUND = 404;
const BAD_GATEWAY = 502;
const LOG_PREFIX = "Branding image";

// Each kind's Convex route segment, and what its answer may be: the types
// and sizes its upload accepts.
const IMAGE_ROUTES = {
  logo: { segment: "logo", types: [PNG], maxBytes: LOGO_MAX_BYTES },
  aircraftPhoto: {
    segment: "aircraft-photo",
    types: [PNG, WEBP],
    maxBytes: AIRCRAFT_PHOTO_MAX_BYTES,
  },
  icons: { segment: "icons", types: [PNG], maxBytes: ICON_MAX_BYTES },
} as const;

/**
 * Answers `/brand/logo` or `/brand/aircraft`.
 *
 * @param kind - The image the path names.
 * @param request - The browser's request; only `If-None-Match` is read, so
 *   a query such as `?v=` never chooses the version.
 * @param env - The Worker's variables; `CONVEX_SITE_URL` names the site.
 * @param deps - Fetch, cache and clock; the runtime's by default.
 * @returns The current version's bytes, typed as checked (PNG, or PNG or
 *   WebP for the photo), revalidated, with `ETag: "<version>"`; 304 when
 *   `If-None-Match` names that version; 404 only when the install has no
 *   Convex site, or branding fresh from Convex names no such image or names
 *   one Convex no longer has; 502 when the branding is not fresh from Convex
 *   (a last good copy or the variables, in an outage) or Convex's image
 *   answer is refused (a redirect, an error, another type, over the
 *   upload's size cap, or nothing within 5 s). Every header is the
 *   Worker's own. Checked bytes are kept at the edge for a day, through
 *   `deps.waitUntil`, and read only under fresh branding; no error, 404 or
 *   502 is kept. A Convex 404 logs the kind and version.
 */
export async function answerBrandImage(
  kind: BrandImagePath,
  request: Request,
  env: WorkerVars,
  deps: BrandingDeps = defaultBrandingDeps(),
): Promise<Response> {
  // With no Convex site the variables are the whole branding: no image.
  const site = convexSiteOf(env);
  if (site === null) return notFound(env);
  const { branding, source } = await readBranding(env, deps);
  if (source !== "convex") {
    console.warn(`${LOG_PREFIX}: ${kind} unavailable (branding not fresh).`);
    return badGateway(env);
  }
  const version =
    kind === "logo" ? branding.logoVersion : branding.aircraftPhotoVersion;
  if (version === undefined) return notFound(env);
  const etag = etagOf(version);
  if (namesEtag(request.headers.get("If-None-Match"), etag))
    return revalidatedAnswer(null, 304, { ETag: etag }, env);
  try {
    const image = await readImage(site, kind, version, deps);
    return imageAnswer(image.type, image.bytes, etag, env);
  } catch (error) {
    if (error instanceof UpstreamError && error.status === NOT_FOUND) {
      console.warn(`${LOG_PREFIX}: ${kind} ${version} not found in Convex.`);
      return notFound(env);
    }
    console.warn(`${LOG_PREFIX}: ${kind} unavailable (${reasonOf(error)}).`);
    return badGateway(env);
  }
}

/**
 * The install's uploaded icon, when it has its own set.
 *
 * @param file - The icon's file name, such as `192.png`.
 * @param iconsVersion - The branding's icons version; `default` means the
 *   bundled set.
 * @param env - The Worker's variables; `CONVEX_SITE_URL` names the site.
 * @param deps - Fetch, cache and clock.
 * @returns The icon as checked, revalidated, with `ETag: "<version>"`; null
 *   for the bundled set, or when Convex's answer is refused (logged as for
 *   {@link answerBrandImage}), so the caller serves the bundled icon.
 */
export async function readUploadedIcon(
  file: string,
  iconsVersion: string,
  env: WorkerVars,
  deps: BrandingDeps,
): Promise<Response | null> {
  if (iconsVersion === DEFAULT_ICONS_VERSION) return null;
  const site = convexSiteOf(env);
  if (site === null) return null;
  try {
    const path = `${iconsVersion}/${file}`;
    const image = await readImage(site, "icons", path, deps);
    return imageAnswer(image.type, image.bytes, etagOf(iconsVersion), env);
  } catch (error) {
    console.warn(`${LOG_PREFIX}: icon unavailable (${reasonOf(error)}).`);
    return null;
  }
}

async function readImage(
  site: string,
  kind: keyof typeof IMAGE_ROUTES,
  path: string,
  deps: BrandingDeps,
): Promise<UpstreamBody> {
  const { segment, types, maxBytes } = IMAGE_ROUTES[kind];
  const limits: UpstreamLimits = {
    types,
    maxBytes,
    timeoutMs: IMAGE_FETCH_TIMEOUT_MS,
  };
  const key = edgeCacheKey(`image/${segment}/${path}`, site);
  const kept = await readKeptImage(deps, key, limits);
  if (kept !== null) return kept;
  const url = `${site}${PUBLIC_BRANDING_PATH}/${segment}/${path}`;
  const image = await readUpstream(url, limits, deps.fetch);
  deps.waitUntil(keepImage(deps, key, image));
  return image;
}

// Only bytes that passed readUpstream are kept, and a copy is checked again
// as a fresh answer is. Any cache failure reads as no copy.
async function readKeptImage(
  deps: BrandingDeps,
  key: string,
  limits: UpstreamLimits,
): Promise<UpstreamBody | null> {
  try {
    const copy = await deps.cache?.match(key);
    if (copy === undefined) return null;
    const type = copy.headers.get("Content-Type") ?? "";
    const bytes = new Uint8Array(await copy.arrayBuffer());
    const fits = bytes.byteLength <= limits.maxBytes;
    return limits.types.includes(type) && fits ? { type, bytes } : null;
  } catch (error) {
    console.warn(`${LOG_PREFIX}: cache unreadable (${reasonOf(error)}).`);
    return null;
  }
}

// Never rejects, so it can run after the response.
async function keepImage(
  deps: BrandingDeps,
  key: string,
  image: UpstreamBody,
): Promise<void> {
  const headers = {
    "Content-Type": image.type,
    "Cache-Control": `max-age=${IMAGE_KEPT_SECONDS}`,
  };
  try {
    await deps.cache?.put(key, new Response(image.bytes, { headers }));
  } catch (error) {
    console.warn(`${LOG_PREFIX}: cache not written (${reasonOf(error)}).`);
  }
}

function imageAnswer(
  type: string,
  bytes: Uint8Array<ArrayBuffer>,
  etag: string,
  env: WorkerVars,
): Response {
  const headers = { "Content-Type": type, ETag: etag };
  return revalidatedAnswer(bytes, 200, headers, env);
}

function notFound(env: WorkerVars): Response {
  return uncachedAnswer("Not found", NOT_FOUND, "text/plain", env);
}

function badGateway(env: WorkerVars): Response {
  return uncachedAnswer("Bad gateway", BAD_GATEWAY, "text/plain", env);
}

// A version is 16 hex digits (ASSET_VERSION_PATTERN), so it needs no
// escaping inside the quotes.
function etagOf(version: string): string {
  return `"${version}"`;
}

// If-None-Match lists tags, each perhaps weak (W/); any one naming this
// version means the browser's copy is current.
function namesEtag(header: string | null, etag: string): boolean {
  if (header === null) return false;
  return header
    .split(",")
    .map((tag) => tag.trim().replace(/^W\//, ""))
    .includes(etag);
}
