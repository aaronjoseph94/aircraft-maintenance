/**
 * Responsibility: The service worker: the offline app shell (precache, the
 *   on-demand document cache, the navigation fallback), the install's
 *   manifest, icons, logo and default aircraft photo, and urgent alerts
 *   pushed to the device.
 * Layer: UI (entry). Built by vite-plugin-pwa's injectManifest from
 *   vite.config.ts; it runs outside the page, with no access to the
 *   workspace or the Backend.
 * Dependencies: workbox-precaching, workbox-routing, workbox-strategies,
 *   workbox-expiration, src/domain/productIdentity.ts.
 *
 * The caching here is the same as the generateSW worker it replaced
 * (vite.config.ts "workbox" options before ADR-0012); keep it so, since the
 * offline and PWA browser specs pin it. Only the push handlers, caching
 * error reporting on first use, and the install's manifest, icons and
 * images, which the Worker answers (ADR-0016), are new.
 */
/// <reference lib="webworker" />
import {
  cleanupOutdatedCaches,
  createHandlerBoundToURL,
  precacheAndRoute,
} from "workbox-precaching";
import { NavigationRoute, registerRoute } from "workbox-routing";
import {
  CacheFirst,
  NetworkFirst,
  StaleWhileRevalidate,
} from "workbox-strategies";
import { ExpirationPlugin } from "workbox-expiration";
import { PRODUCT_NAME } from "./domain/productIdentity";

declare const self: ServiceWorkerGlobalScope & typeof globalThis;

/** What an urgent push message carries (src/domain/alertDigest.ts). */
interface PushPayload {
  title: string;
  body: string;
  url: string;
  tag: string;
}

// TypeScript's DOM types omit `renotify`; Chromium honours it and other
// browsers ignore it.
interface AlertCardOptions extends NotificationOptions {
  renotify?: boolean;
}

const APP_SHELL = "/index.html";
const ON_DEMAND_CACHE = "on-demand-documents";
const ON_DEMAND_MAX_ENTRIES = 40;
const ALERTS_URL = "/alerts";
// The Worker's paths (worker/paths.ts), which this build cannot import.
const ICON = "/icons/192.png";
const ICONS_DIR = "/icons/";
const MANIFEST_PATH = "/manifest.webmanifest";
const BRAND_IMAGE_PATHS = ["/brand/logo", "/brand/aircraft"];
const INSTALL_BRANDING_PATHS = [
  MANIFEST_PATH,
  ICON,
  "/icons/512.png",
  "/icons/maskable-512.png",
  "/icons/apple-touch.png",
  ...BRAND_IMAGE_PATHS,
];
const INSTALL_BRANDING_CACHE = "install-branding";
const NOT_FOUND = 404;
// The Worker's type, and JSON, which some servers give a manifest.
const MANIFEST_TYPES = ["application/manifest+json", "application/json"];
// Each path keeps one entry: the manifest, four icons, the logo and the
// photo make seven today, with room for more, and a cap whatever the Worker
// answers under /icons/.
const INSTALL_BRANDING_MAX_ENTRIES = 10;
// A weak signal must not hold up the manifest when a copy is cached.
const MANIFEST_TIMEOUT_SECONDS = 3;

// The first visit runs before this worker controls the page, so the routes
// below cache nothing then; without this, the first offline start would have
// no icon or manifest, which the precache used to give it.
self.addEventListener("install", (event) => {
  event.waitUntil(cacheInstallBranding());
});

// The page's registerSW posts this to apply an update (prompt strategy).
self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") void self.skipWaiting();
});

precacheAndRoute(self.__WB_MANIFEST);
cleanupOutdatedCaches();

// security.txt and the disclosure policy (SECURITY.md) must open as
// themselves even in an installed app, not as the app shell.
registerRoute(
  new NavigationRoute(createHandlerBoundToURL(APP_SHELL), {
    denylist: [/^\/\.well-known\//],
  }),
);

// The PDF viewer, PDF export, the print font and error reporting are cached
// the first time they are used online instead of at install (see
// globIgnores).
registerRoute(
  ({ url }) =>
    url.pathname.startsWith("/pdfjs/") ||
    url.pathname.startsWith("/fonts/") ||
    /^\/assets\/(pdfRuntime-|jspdf|html2canvas-|sentry-)/.test(url.pathname),
  new CacheFirst({
    cacheName: ON_DEMAND_CACHE,
    plugins: [new ExpirationPlugin({ maxEntries: ON_DEMAND_MAX_ENTRIES })],
  }),
);

// The install's Worker answers its manifest and icons, so they are cached as
// they are used. /config.json is left to the network: the page keeps its own
// copy (src/data/installConfig.ts).
registerRoute(
  ({ url, sameOrigin }) => sameOrigin && url.pathname === MANIFEST_PATH,
  new NetworkFirst({
    cacheName: INSTALL_BRANDING_CACHE,
    networkTimeoutSeconds: MANIFEST_TIMEOUT_SECONDS,
    // Anything but the manifest (a Worker error, a page) counts as a failed
    // fetch: the cached copy answers, and only the manifest is ever stored.
    plugins: [
      {
        fetchDidSucceed: async ({ request, response }) =>
          assertBrandingFile(request.url, response),
      },
    ],
  }),
);
// One cap over the whole cache, which both image routes write to.
const brandingExpiration = new ExpirationPlugin({
  maxEntries: INSTALL_BRANDING_MAX_ENTRIES,
});
// Each icon is kept under its path alone, so any version (the page links it
// without one until it applies the install's) reads the one copy, and a new
// version replaces it in place. The first load after a change may still show
// the earlier icon while the new one is fetched behind it.
registerRoute(
  ({ url, sameOrigin }) => sameOrigin && url.pathname.startsWith(ICONS_DIR),
  new StaleWhileRevalidate({
    cacheName: INSTALL_BRANDING_CACHE,
    plugins: [
      {
        cacheKeyWillBeUsed: async ({ request }) => withoutQuery(request.url),
        // In place of Workbox's default, which also stores opaque answers.
        cacheWillUpdate: async ({ request, response }) =>
          isBrandingFile(request.url, response) ? response : null,
      },
      brandingExpiration,
    ],
  }),
);
// The logo and the photo, one copy per path as the icons. Unlike an icon, a
// replaced or removed image must not show again: a copy answers only a
// request for its own version (the Worker's ETag), or one that names none;
// any other goes to the network, and fails offline. The Worker serves its
// current version whatever ?v= says, so a refresh stores only the version
// asked for, and a 404 (the image was removed) drops the copy.
registerRoute(
  ({ url, sameOrigin }) =>
    sameOrigin && BRAND_IMAGE_PATHS.includes(url.pathname),
  new StaleWhileRevalidate({
    cacheName: INSTALL_BRANDING_CACHE,
    plugins: [
      {
        cacheKeyWillBeUsed: async ({ request }) => withoutQuery(request.url),
        fetchDidSucceed: async ({ request, response }) => {
          const cache = await self.caches.open(INSTALL_BRANDING_CACHE);
          await forgetRemovedImage(cache, request.url, response);
          return response;
        },
        cacheWillUpdate: async ({ request, response }) =>
          isBrandingFile(request.url, response) &&
          isAskedVersion(request.url, response)
            ? response
            : null,
        cachedResponseWillBeUsed: async ({ cachedResponse, event }) =>
          cachedResponse && isEventVersion(event, cachedResponse)
            ? cachedResponse
            : null,
      },
      brandingExpiration,
    ],
  }),
);

self.addEventListener("push", (event) => {
  const payload = readPayload(event);
  const options: AlertCardOptions = {
    body: payload.body,
    icon: ICON,
    badge: ICON,
    data: { url: payload.url },
    // One alert card per program: a newer message replaces the older, and
    // still sounds, since it carries a new alert.
    tag: payload.tag,
    renotify: true,
  };
  event.waitUntil(self.registration.showNotification(payload.title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL(readUrl(event.notification.data), self.location.origin);
  event.waitUntil(openApp(url.href));
});

// A message the server did not send (or an empty one) still shows a card
// that opens the alerts screen, so nothing arrives silently.
function readPayload(event: PushEvent): PushPayload {
  const fallback = {
    title: `${PRODUCT_NAME} alerts`,
    body: "",
    url: ALERTS_URL,
    tag: "urgent",
  };
  try {
    const data = event.data?.json() as Partial<PushPayload> | null;
    return {
      title: typeof data?.title === "string" ? data.title : fallback.title,
      body: typeof data?.body === "string" ? data.body : fallback.body,
      url: typeof data?.url === "string" ? data.url : fallback.url,
      // A message from before tags were sent shares one card.
      tag: typeof data?.tag === "string" ? data.tag : fallback.tag,
    };
  } catch {
    return fallback;
  }
}

function readUrl(data: unknown): string {
  return data && typeof data === "object" && "url" in data
    ? String((data as { url: unknown }).url)
    : ALERTS_URL;
}

// Focus an open app window and navigate it; open one otherwise.
async function openApp(href: string): Promise<void> {
  const windows = await self.clients.matchAll({
    type: "window",
    includeUncontrolled: true,
  });
  const client = windows.find((w) => w.url.startsWith(self.location.origin));
  if (client) {
    await client.focus();
    await client.navigate(href);
    return;
  }
  await self.clients.openWindow(href);
}

async function cacheInstallBranding(): Promise<void> {
  const cache = await self.caches.open(INSTALL_BRANDING_CACHE);
  await Promise.all(
    INSTALL_BRANDING_PATHS.map((path) => cacheBrandingFile(cache, path)),
  );
}

// A failed download leaves the install alone; a storage failure fails it, as
// it does the precache's.
async function cacheBrandingFile(cache: Cache, path: string): Promise<void> {
  const url = new URL(path, self.location.href).href;
  let answer: Response;
  try {
    answer = await self.fetch(url);
    // The whole body, so a download cut short fails here and not in the put,
    // which then reads this buffered copy.
    await answer.clone().arrayBuffer();
  } catch {
    // The network failed during the install (a dropped signal): the shell
    // still installs, and the routes above cache this file at the first
    // online start the worker controls.
    return;
  }
  await forgetRemovedImage(cache, url, answer);
  // The Worker is down or refused, or something else answered: keep nothing.
  if (!isBrandingFile(url, answer)) return;
  await cache.put(url, answer);
}

// Only a 200 of the file's own type: an error, a page a server fell back to
// or an opaque answer (status 0) would be served offline in its place.
function isBrandingFile(href: string, response: Response): boolean {
  if (response.status !== 200) return false;
  const type = mediaTypeOf(response);
  if (new URL(href).pathname === MANIFEST_PATH)
    return MANIFEST_TYPES.includes(type);
  return type.startsWith("image/");
}

function assertBrandingFile(href: string, response: Response): Response {
  if (isBrandingFile(href, response)) return response;
  const { pathname } = new URL(href);
  throw new Error(
    `${pathname}: not the install's file (${response.status} ${mediaTypeOf(response)})`,
  );
}

function mediaTypeOf(response: Response): string {
  const type = response.headers.get("Content-Type") ?? "";
  return type.split(";")[0].trim().toLowerCase();
}

// Workbox hands cachedResponseWillBeUsed the query-less key, so the version
// asked for is read from the fetch event's own request.
function isEventVersion(
  event: ExtendableEvent | undefined,
  cached: Response,
): boolean {
  if (event === undefined || !("request" in event)) return false;
  const { request } = event;
  if (!(request instanceof Request)) return false;
  return isAskedVersion(request.url, cached);
}

// A request that names no version takes any copy. A weak ETag (W/) is
// accepted, since a proxy may weaken the Worker's strong one.
function isAskedVersion(href: string, response: Response): boolean {
  const asked = new URL(href).searchParams.get("v");
  if (asked === null) return true;
  const tag = response.headers.get("ETag")?.replace(/^W\//, "");
  return tag === `"${asked}"`;
}

// The Worker answers 404 once a logo or photo is removed; its copy must not
// keep showing, offline or behind a later failure.
async function forgetRemovedImage(
  cache: Cache,
  href: string,
  response: Response,
): Promise<void> {
  const { pathname } = new URL(href);
  if (response.status !== NOT_FOUND || !BRAND_IMAGE_PATHS.includes(pathname))
    return;
  await cache.delete(withoutQuery(href));
}

function withoutQuery(href: string): string {
  const url = new URL(href);
  url.search = "";
  return url.href;
}
