/**
 * Responsibility: Finds the install's branding for the Worker: from its
 *   Convex, through a fresh and a last good copy at the edge, else from the
 *   Worker's variables.
 * Layer: Config. Worker code, never wrangler's main module; reads the
 *   install's own Convex site over HTTPS, and the edge cache.
 * Dependencies: src/domain/branding.ts, src/domain/installConfig.ts,
 *   src/domain/productIdentity.ts, worker/installConfig.ts (types).
 *
 * `/config.json` and the manifest wait on this, so it never throws and never
 * waits more than BRANDING_FETCH_TIMEOUT_MS. Cloudflare's cache is best
 * effort and per data centre, so during a Convex outage a device may get the
 * variables' branding (APP_NAME, the default accent, no logo).
 */
import {
  PUBLIC_BRANDING_PATH,
  publicBrandingSchema,
  type PublicBranding,
} from "../src/domain/branding";
import {
  DEFAULT_ACCENT,
  DEFAULT_ICONS_VERSION,
  installConfigSchema,
} from "../src/domain/installConfig";
import { PRODUCT_NAME } from "../src/domain/productIdentity";
import type { Branding, WorkerVars } from "./installConfig";

// Within the time a person waits for the sign-in screen, so a slow Convex
// never delays the first paint for long.
const BRANDING_FETCH_TIMEOUT_MS = 1_500;
// A change made in Settings reaches the page before sign-in within a minute.
const BRANDING_FRESH_SECONDS = 60;
// A ceiling, not a promise: the edge may evict the copy sooner.
const BRANDING_LAST_GOOD_SECONDS = 604_800;
// Not a real host: the Cache API needs a URL key, and the site in the query
// keeps a copy from one Convex deployment from branding another.
const CACHE_ORIGIN = "https://branding.worker.invalid";
// The allow-listed body is well under 1 KB; anything near this is not
// Convex's answer, and reading it would only spend the Worker's memory.
const BRANDING_BODY_MAX_BYTES = 8_192;
const JSON_MEDIA_TYPE = "application/json";
const LOG_PREFIX = "Branding";

/** What the branding is read through; tests pass fakes. */
export interface BrandingDeps {
  /** Requests the install's Convex. */
  fetch(url: string, init: RequestInit): Promise<Response>;
  /** The edge cache, or null where there is none. */
  cache: Pick<Cache, "match" | "put"> | null;
  /** The time now, in milliseconds since the epoch. */
  now(): number;
  /** Lets work, which never rejects, finish after the response is sent. */
  waitUntil(work: Promise<unknown>): void;
}

/** A copy of the public branding as the edge cache holds it. */
interface StoredCopy {
  savedAt: number;
  branding: PublicBranding;
}

/** A read of the public branding that failed, by a reason safe to log. */
class BrandingReadError extends Error {}

/**
 * The runtime's own fetch, its edge cache (`caches.default` in Cloudflare's
 * runtime, absent in Node) and clock.
 *
 * @param ctx - The request's context; its `waitUntil` keeps cache writes
 *   alive after the response. Without one, writes run unawaited.
 * @returns Dependencies for {@link brandingFor}.
 */
export function defaultBrandingDeps(
  ctx?: Pick<BrandingDeps, "waitUntil">,
): BrandingDeps {
  const storage = (globalThis as { caches?: { default?: Cache } }).caches;
  return {
    fetch: (url, init) => fetch(url, init),
    cache: storage?.default ?? null,
    now: () => Date.now(),
    waitUntil: (work) => ctx?.waitUntil(work),
  };
}

/**
 * The install's branding, for `/config.json` and the manifest.
 *
 * @param env - The Worker's variables; `CONVEX_SITE_URL` names the site.
 * @param deps - Fetch, cache and clock; the runtime's by default. A new
 *   read is stored through `deps.waitUntil`, so the answer does not wait.
 * @returns Convex's branding while a fresh copy (60 s) or a new read
 *   stands, else a last good copy the edge still holds (never older than 7
 *   days), else the variables: `APP_NAME` (or the product name), the default
 *   accent and icons. Without a valid `CONVEX_SITE_URL` nothing is fetched.
 *   An organization with no name keeps the variables' name.
 */
export async function brandingFor(
  env: WorkerVars,
  deps: BrandingDeps = defaultBrandingDeps(),
): Promise<Branding> {
  const fallback = variablesBranding(env);
  const site = siteUrlOf(env.CONVEX_SITE_URL);
  if (site === null) return fallback;
  const shown = await currentPublicBranding(site, deps);
  return shown === null ? fallback : brandingFrom(shown, fallback);
}

/**
 * One read of the install's public branding from its Convex.
 *
 * @param siteUrl - The Convex site origin, already validated.
 * @param deps - Fetch and the rest.
 * @returns The body, checked again against the strict public schema; null
 *   on a network error, a redirect or other status than 200, a content type
 *   other than JSON, a body over 8 KB, not JSON or off the schema, or no
 *   answer within 1.5 s (the request is aborted).
 *   A failure logs one line naming its reason, never a value.
 */
export async function readPublicBranding(
  siteUrl: string,
  deps: BrandingDeps,
): Promise<PublicBranding | null> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new BrandingReadError("no answer in time"));
    }, BRANDING_FETCH_TIMEOUT_MS);
  });
  try {
    const read = fetchPublicBranding(siteUrl, controller.signal, deps);
    return await Promise.race([read, timeout]);
  } catch (error) {
    // Every failure has the same answer: the caller falls back.
    console.warn(`${LOG_PREFIX}: Convex unavailable (${reasonOf(error)}).`);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function currentPublicBranding(
  site: string,
  deps: BrandingDeps,
): Promise<PublicBranding | null> {
  const fresh = cacheKey("fresh", site);
  const lastGood = cacheKey("last-good", site);
  const cached = await readCopy(deps, fresh, BRANDING_FRESH_SECONDS);
  if (cached !== null) return cached;
  const read = await readPublicBranding(site, deps);
  if (read === null)
    return readCopy(deps, lastGood, BRANDING_LAST_GOOD_SECONDS);
  deps.waitUntil(
    Promise.all([
      storeCopy(deps, fresh, read, BRANDING_FRESH_SECONDS),
      storeCopy(deps, lastGood, read, BRANDING_LAST_GOOD_SECONDS),
    ]),
  );
  return read;
}

async function fetchPublicBranding(
  siteUrl: string,
  signal: AbortSignal,
  deps: BrandingDeps,
): Promise<PublicBranding> {
  const response = await deps.fetch(siteUrl + PUBLIC_BRANDING_PATH, {
    signal,
    // A redirect would send the read, and trust, to another host.
    redirect: "manual",
    headers: { Accept: JSON_MEDIA_TYPE },
  });
  if (response.status !== 200)
    throw new BrandingReadError(`status ${response.status}`);
  if (mediaTypeOf(response) !== JSON_MEDIA_TYPE)
    throw new BrandingReadError("not a JSON response");
  const parsed = publicBrandingSchema.safeParse(
    parseJson(await readCappedText(response)),
  );
  if (!parsed.success)
    throw new BrandingReadError("body off the public branding schema");
  return parsed.data;
}

function mediaTypeOf(response: Response): string {
  const type = response.headers.get("Content-Type") ?? "";
  return type.split(";")[0].trim().toLowerCase();
}

// Counts bytes as they stream, so an oversized body is refused before it is
// all in memory, whatever Content-Length claims.
async function readCappedText(response: Response): Promise<string> {
  const declared = Number(response.headers.get("Content-Length") ?? 0);
  if (declared > BRANDING_BODY_MAX_BYTES) {
    await response.body?.cancel();
    throw new BrandingReadError("body too large");
  }
  if (response.body === null) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (let next = await reader.read(); !next.done; next = await reader.read()) {
    size += next.value.byteLength;
    if (size > BRANDING_BODY_MAX_BYTES) {
      await reader.cancel();
      throw new BrandingReadError("body too large");
    }
    chunks.push(next.value);
  }
  return new TextDecoder().decode(concatBytes(chunks, size));
}

function concatBytes(chunks: Uint8Array[], size: number): Uint8Array {
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

// The cache only saves a request: any failure of it reads as no copy, so it
// can never cost the page its branding.
async function readCopy(
  deps: BrandingDeps,
  key: string,
  maxSeconds: number,
): Promise<PublicBranding | null> {
  try {
    const response = await deps.cache?.match(key);
    if (response === undefined) return null;
    const copy = storedCopyOf(parseJson(await response.text()));
    const fresh =
      copy !== null && deps.now() - copy.savedAt < maxSeconds * 1000;
    return fresh ? copy.branding : null;
  } catch (error) {
    console.warn(`${LOG_PREFIX}: cache unreadable (${reasonOf(error)}).`);
    return null;
  }
}

// Never rejects, so it can run after the response. The cache's own expiry is
// a backstop: savedAt, against deps.now(), decides.
async function storeCopy(
  deps: BrandingDeps,
  key: string,
  branding: PublicBranding,
  maxSeconds: number,
): Promise<void> {
  const copy: StoredCopy = { savedAt: deps.now(), branding };
  const headers = { "Cache-Control": `max-age=${maxSeconds}` };
  try {
    await deps.cache?.put(key, new Response(JSON.stringify(copy), { headers }));
  } catch (error) {
    console.warn(`${LOG_PREFIX}: cache not written (${reasonOf(error)}).`);
  }
}

// A copy an earlier release stored, or one damaged, is checked as strictly as
// a fresh read.
function storedCopyOf(value: unknown): StoredCopy | null {
  if (typeof value !== "object" || value === null) return null;
  const { savedAt, branding } = value as Partial<Record<string, unknown>>;
  const parsed = publicBrandingSchema.safeParse(branding);
  if (typeof savedAt !== "number" || !parsed.success) return null;
  return { savedAt, branding: parsed.data };
}

function brandingFrom(shown: PublicBranding, fallback: Branding): Branding {
  const branding: Branding = {
    appName: shown.name ?? fallback.appName,
    accent: shown.accent,
    iconsVersion: shown.icons?.version ?? DEFAULT_ICONS_VERSION,
  };
  if (shown.shortName) branding.shortName = shown.shortName;
  if (shown.logo) branding.logoVersion = shown.logo.version;
  if (shown.aircraftPhoto)
    branding.aircraftPhotoVersion = shown.aircraftPhoto.version;
  return branding;
}

function variablesBranding(env: WorkerVars): Branding {
  const name = installConfigSchema.shape.appName.safeParse(env.APP_NAME);
  return {
    appName: name.success ? name.data : PRODUCT_NAME,
    accent: DEFAULT_ACCENT,
    iconsVersion: DEFAULT_ICONS_VERSION,
  };
}

// The browser config's backend rule: an https origin on a DNS name, or http
// on loopback for the browser tests' fake site.
function siteUrlOf(value: string | undefined): string | null {
  if (value === undefined || value === "") return null;
  const parsed = installConfigSchema.shape.convexUrl.safeParse(value);
  if (parsed.success && parsed.data !== undefined) return parsed.data;
  console.warn(`${LOG_PREFIX}: CONVEX_SITE_URL is not a valid origin.`);
  return null;
}

function cacheKey(copy: "fresh" | "last-good", site: string): string {
  return `${CACHE_ORIGIN}/${copy}?site=${encodeURIComponent(site)}`;
}

// JSON.parse throws only SyntaxError, whose text can quote the body.
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError) throw new BrandingReadError("not JSON");
    throw error;
  }
}

// A fixed reason or an error's class name: messages can quote a body or URL.
function reasonOf(error: unknown): string {
  if (error instanceof BrandingReadError) return error.message;
  return error instanceof Error ? error.name : "unknown error";
}
