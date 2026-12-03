/**
 * Responsibility: Pins the service worker's push cards (one card per program,
 *   the fallback for a message it cannot read), where a tapped card opens,
 *   the update message, how it caches each kind of request it takes, and
 *   the install's manifest and icons it fetches when it installs.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/sw.ts (workbox modules mocked),
 *   src/domain/productIdentity.ts.
 *
 * The worker registers its handlers and routes when it loads, so the suite
 * loads it once against a fake `self`, calls the handlers it registered, and
 * finds each route by the requests it takes, not by its position.
 */
// @vitest-environment node
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ExpirationPlugin } from "workbox-expiration";
import {
  CacheFirst,
  NetworkFirst,
  StaleWhileRevalidate,
} from "workbox-strategies";
import { PRODUCT_NAME } from "./domain/productIdentity";

const ORIGIN = "https://app.example";
const PROGRAM_TAG = "urgent:11111111-1111-4111-8111-111111111111";
const BRANDING = "install-branding";
const BRANDING_PATHS = [
  "/manifest.webmanifest",
  "/icons/192.png",
  "/icons/512.png",
  "/icons/maskable-512.png",
  "/icons/apple-touch.png",
  "/brand/logo",
  "/brand/aircraft",
];
const LOGO = "0123456789abcdef";
const OLD_LOGO = "aaaaaaaaaaaaaaaa";

type Handler = (event: unknown) => void;
type Matcher = (request: { url: URL; sameOrigin: boolean }) => boolean;
/** A mocked strategy or plugin, holding the options the worker gave it. */
interface Built {
  options: Record<string, unknown>;
}
/** The Workbox plugin callbacks the worker gives its branding routes. */
interface Plugin {
  cacheKeyWillBeUsed?: (param: {
    request: Request;
    mode: "read" | "write";
  }) => Promise<RequestInfo>;
  cacheWillUpdate?: (param: {
    request: Request;
    response: Response;
  }) => Promise<Response | null>;
  fetchDidSucceed?: (param: {
    request: Request;
    response: Response;
  }) => Promise<Response>;
  cachedResponseWillBeUsed?: (param: {
    request: Request;
    cachedResponse?: Response;
    event?: unknown;
  }) => Promise<Response | null>;
}

const worker = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown) => void>(),
  routes: [] as { capture: unknown; handler: unknown }[],
  navigationOptions: undefined as unknown,
}));

const workbox = vi.hoisted(() => {
  class Fake {
    options: Record<string, unknown>;
    constructor(options: Record<string, unknown>) {
      this.options = options;
    }
  }
  return {
    CacheFirst: class CacheFirst extends Fake {},
    NetworkFirst: class NetworkFirst extends Fake {},
    StaleWhileRevalidate: class StaleWhileRevalidate extends Fake {},
    ExpirationPlugin: class ExpirationPlugin extends Fake {},
  };
});

vi.mock("workbox-precaching", () => ({
  cleanupOutdatedCaches: vi.fn(),
  createHandlerBoundToURL: vi.fn(),
  precacheAndRoute: vi.fn(),
}));
vi.mock("workbox-routing", () => ({
  NavigationRoute: class {
    constructor(_handler: unknown, options: unknown) {
      worker.navigationOptions = options;
    }
  },
  registerRoute: (capture: unknown, handler: unknown) =>
    worker.routes.push({ capture, handler }),
}));
vi.mock("workbox-strategies", () => ({
  CacheFirst: workbox.CacheFirst,
  NetworkFirst: workbox.NetworkFirst,
  StaleWhileRevalidate: workbox.StaleWhileRevalidate,
}));
vi.mock("workbox-expiration", () => ({
  ExpirationPlugin: workbox.ExpirationPlugin,
}));

const showNotification = vi.fn(async () => {});
const skipWaiting = vi.fn(async () => {});
const matchAll = vi.fn(async (): Promise<FakeWindow[]> => []);
const openWindow = vi.fn(async () => null);
const HTML = { "Content-Type": "text/html; charset=utf-8" };
const PNG = { "Content-Type": "image/png" };
const network = vi.fn(brandingAnswer);
// The logo version the fake Worker serves, whatever version a request names.
let workerVersion = LOGO;

// A Cache keyed by URL: a put reads the whole answer first, and fails with
// it, as the Cache API's does, then replaces the entry for the same URL.
class FakeCache {
  entries: { url: string; response: Response }[] = [];
  full = false;
  async put(request: RequestInfo, response: Response): Promise<void> {
    const body = await response.arrayBuffer();
    if (this.full)
      throw new DOMException(
        "The quota has been exceeded.",
        "QuotaExceededError",
      );
    const url = urlOf(request);
    this.entries = this.entries.filter((entry) => entry.url !== url);
    const { status, headers } = response;
    this.entries.push({
      url,
      response: new Response(body, { status, headers }),
    });
  }
  // A new copy each time, as the Cache API gives.
  async match(request: RequestInfo) {
    const found = this.entries.find((entry) => entry.url === urlOf(request));
    return found?.response.clone();
  }
  async delete(request: RequestInfo): Promise<boolean> {
    const url = urlOf(request);
    const before = this.entries.length;
    this.entries = this.entries.filter((entry) => entry.url !== url);
    return this.entries.length < before;
  }
}
const cacheStorage = new Map<string, FakeCache>();
const caches = {
  open: async (name: string) => {
    if (!cacheStorage.has(name)) cacheStorage.set(name, new FakeCache());
    return cacheStorage.get(name) as FakeCache;
  },
};

interface FakeWindow {
  url: string;
  focus: ReturnType<typeof vi.fn>;
  navigate: ReturnType<typeof vi.fn>;
}

beforeAll(async () => {
  vi.stubGlobal("self", {
    __WB_MANIFEST: [],
    location: new URL(ORIGIN),
    registration: { showNotification },
    clients: { matchAll, openWindow },
    skipWaiting,
    caches,
    fetch: network,
    addEventListener: (type: string, handler: Handler) =>
      worker.handlers.set(type, handler),
  });
  await import("./sw");
});

beforeEach(() => {
  vi.clearAllMocks();
  network.mockImplementation(brandingAnswer);
  workerVersion = LOGO;
  cacheStorage.clear();
});

describe("an urgent push message", () => {
  it("shows one card per program that replaces the last and still sounds", async () => {
    await push({
      json: () => ({
        title: "N206DF grounded",
        body: "Annual inspection overdue",
        url: "/alerts?aircraft=a1",
        tag: PROGRAM_TAG,
      }),
    });
    expect(showNotification).toHaveBeenCalledWith("N206DF grounded", {
      body: "Annual inspection overdue",
      icon: "/icons/192.png",
      badge: "/icons/192.png",
      data: { url: "/alerts?aircraft=a1" },
      tag: PROGRAM_TAG,
      renotify: true,
    });
  });

  it("puts a message sent before tags existed on one shared card", async () => {
    await push({ json: () => ({ title: "Alert", body: "b", url: "/x" }) });
    expect(cardOptions().tag).toBe("urgent");
  });

  it("still shows a card that opens the alerts screen for an unreadable message", async () => {
    await push({
      json: () => {
        throw new SyntaxError("Unexpected token");
      },
    });
    expect(showNotification).toHaveBeenCalledWith(
      `${PRODUCT_NAME} alerts`,
      expect.objectContaining({ body: "", data: { url: "/alerts" } }),
    );
  });

  it("falls back field by field when a message has the wrong types", async () => {
    await push({ json: () => ({ title: 7, body: "kept", url: null, tag: 1 }) });
    expect(showNotification).toHaveBeenCalledWith(
      `${PRODUCT_NAME} alerts`,
      expect.objectContaining({
        body: "kept",
        data: { url: "/alerts" },
        tag: "urgent",
      }),
    );
  });

  it("shows the fallback card for a message with no data", async () => {
    await push(null);
    expect(showNotification).toHaveBeenCalledWith(
      `${PRODUCT_NAME} alerts`,
      expect.objectContaining({ tag: "urgent" }),
    );
  });
});

describe("a tapped alert card", () => {
  it("focuses an open app window and takes it to the card's page", async () => {
    const elsewhere = fakeWindow("https://other.example/");
    const app = fakeWindow(`${ORIGIN}/fleet`);
    matchAll.mockResolvedValueOnce([elsewhere, app]);
    const close = await click({ url: "/alerts?aircraft=a1" });
    expect(close).toHaveBeenCalled();
    expect(app.focus).toHaveBeenCalled();
    expect(app.navigate).toHaveBeenCalledWith(`${ORIGIN}/alerts?aircraft=a1`);
    expect(elsewhere.navigate).not.toHaveBeenCalled();
    expect(openWindow).not.toHaveBeenCalled();
  });

  it("opens a new window on the alerts screen when the card has no page", async () => {
    await click(undefined);
    expect(openWindow).toHaveBeenCalledWith(`${ORIGIN}/alerts`);
  });
});

it("applies a waiting update only when the page asks for it", () => {
  handler("message")({ data: { type: "OTHER" } });
  expect(skipWaiting).not.toHaveBeenCalled();
  handler("message")({ data: { type: "SKIP_WAITING" } });
  expect(skipWaiting).toHaveBeenCalledOnce();
});

it("keeps the disclosure files out of the app shell's navigation route", () => {
  const { denylist } = worker.navigationOptions as { denylist: RegExp[] };
  expect(denylist.some((re) => re.test("/.well-known/security.txt"))).toBe(
    true,
  );
  expect(denylist.some((re) => re.test("/fleet"))).toBe(false);
});

it("caches only the PDF viewer, PDF export, print font and error reporting on first use", () => {
  const cached = (path: string) => {
    const handler = handlerFor(path);
    return (
      handler instanceof CacheFirst &&
      handler.options.cacheName === "on-demand-documents"
    );
  };
  expect(cached("/pdfjs/pdf.worker.mjs")).toBe(true);
  // Every PDF that prints user text embeds it; one online export keeps it
  // for offline ones.
  expect(cached("/fonts/DejaVuSans.ttf")).toBe(true);
  expect(cached("/assets/pdfRuntime-abc.js")).toBe(true);
  expect(cached("/assets/jspdf.es.min-abc.js")).toBe(true);
  expect(cached("/assets/html2canvas-abc.js")).toBe(true);
  expect(cached("/assets/sentry-abc.js")).toBe(true);
  expect(cached("/assets/index-abc.js")).toBe(false);
  expect(cached("/fleet")).toBe(false);
  expect(cached("/icons/192.png")).toBe(false);
});

describe("the install's manifest and icons, which its Worker answers", () => {
  it("fetches the manifest first, and falls back to the cached copy after 3 s", () => {
    const handler = handlerFor("/manifest.webmanifest");

    expect(handler).toBeInstanceOf(NetworkFirst);
    expect(handler?.options).toEqual({
      cacheName: "install-branding",
      networkTimeoutSeconds: 3,
      plugins: [{ fetchDidSucceed: expect.any(Function) }],
    });
  });

  it.each([["application/manifest+json"], ["application/json; charset=utf-8"]])(
    "takes a manifest the Worker answers as %s",
    async (type) => {
      const answer = new Response("{}", { headers: { "Content-Type": type } });

      await expect(fetchManifest(answer)).resolves.toBe(answer);
    },
  );

  it.each([
    ["a Worker error", new Response("down", { status: 503 })],
    ["a page", new Response("<!doctype html>", { headers: HTML })],
    ["a status-0 (opaque) answer", Response.error()],
  ])(
    "counts %s as a failed fetch, so the cached manifest answers",
    async (_, answer) => {
      await expect(fetchManifest(answer)).rejects.toThrow(
        "/manifest.webmanifest: not the install's file",
      );
    },
  );

  it.each([
    "/icons/192.png?v=a1b2c3",
    "/icons/192.png",
    "/icons/apple-touch.png",
  ])(
    "answers %s from the cache at once, whatever its version, and refreshes it",
    (path) => {
      const handler = handlerFor(path);

      expect(handler).toBeInstanceOf(StaleWhileRevalidate);
      expect(handler?.options).toEqual({
        cacheName: "install-branding",
        plugins: [
          {
            cacheKeyWillBeUsed: expect.any(Function),
            cacheWillUpdate: expect.any(Function),
          },
          expect.any(ExpirationPlugin),
        ],
      });
      expect(expirationOf(path)).toEqual([{ maxEntries: 10 }]);
    },
  );

  it("keeps each icon under its path alone, so the version fetched last answers", async () => {
    await cacheIcon("/icons/192.png?v=old");
    await cacheIcon("/icons/192.png?v=new");

    expect(await cachedUrls()).toEqual([`${ORIGIN}/icons/192.png`]);
    expect(await readIcon("/icons/192.png?v=any")).toBe("/icons/192.png?v=new");
  });

  it.each([
    ["a page", new Response("<!doctype html>", { headers: HTML })],
    ["an error", new Response("missing", { status: 404, headers: PNG })],
    ["part of an icon", new Response("part", { status: 206, headers: PNG })],
    ["a status-0 (opaque) answer", Response.error()],
  ])("never stores %s at an icon path", async (_, answer) => {
    network.mockResolvedValueOnce(answer);

    await cacheIcon("/icons/192.png?v=default");

    expect(await cachedUrls()).toEqual([]);
  });

  it("keeps one copy of an icon when two versions are cached at once", async () => {
    await Promise.all([
      cacheIcon("/icons/192.png?v=a"),
      cacheIcon("/icons/192.png?v=b"),
    ]);

    expect(await cachedUrls()).toEqual([`${ORIGIN}/icons/192.png`]);
  });

  it("leaves /config.json to the network: the page keeps its own copy", () => {
    expect(handlerFor("/config.json")).toBeNull();
    expect(handlerFor("/config.json?t=1")).toBeNull();
  });

  it("leaves another site's manifest and icons to the network", () => {
    expect(handlerFor("https://other.example/manifest.webmanifest")).toBeNull();
    expect(handlerFor("https://other.example/icons/192.png")).toBeNull();
  });
});

describe("the install's logo and default aircraft photo, which its Worker answers", () => {
  it.each([
    `/brand/logo?v=${LOGO}`,
    "/brand/logo",
    `/brand/aircraft?v=${LOGO}`,
  ])(
    "answers %s from the cache, refreshing it, in the branding cache",
    (path) => {
      const handler = handlerFor(path);

      expect(handler).toBeInstanceOf(StaleWhileRevalidate);
      expect(handler?.options).toEqual({
        cacheName: "install-branding",
        plugins: [
          {
            cacheKeyWillBeUsed: expect.any(Function),
            cacheWillUpdate: expect.any(Function),
            cachedResponseWillBeUsed: expect.any(Function),
            fetchDidSucceed: expect.any(Function),
          },
          expect.any(ExpirationPlugin),
        ],
      });
      expect(expirationOf(path)).toEqual([{ maxEntries: 10 }]);
    },
  );

  it("shares one cap of 10 entries with the icons", () => {
    const [logo] = expirationsOf("/brand/logo");
    const [icon] = expirationsOf("/icons/192.png");

    expect(logo).toBe(icon);
  });

  it.each([
    "/brand/",
    "/brand/logo/x",
    "/brand/other",
    "/branding/aircraft.webp",
  ])("leaves %s to the network", (path) => {
    expect(handlerFor(path)).toBeNull();
  });

  it("keeps each image under its path alone, the version fetched last", async () => {
    workerVersion = OLD_LOGO;
    await cacheIcon(`/brand/logo?v=${OLD_LOGO}`);
    workerVersion = LOGO;
    await cacheIcon(`/brand/logo?v=${LOGO}`);

    expect(await cachedUrls()).toEqual([`${ORIGIN}/brand/logo`]);
    expect(await readIcon(`/brand/logo?v=${LOGO}`)).toBe(
      `/brand/logo?v=${LOGO}`,
    );
  });

  it.each([
    ["a 404 while no logo is set", new Response("Not found", { status: 404 })],
    ["a page", new Response("<!doctype html>", { headers: HTML })],
    ["a Worker refusal", new Response("Bad gateway", { status: 502 })],
    ["a status-0 (opaque) answer", Response.error()],
  ])("never stores %s at an image path", async (_, answer) => {
    network.mockResolvedValueOnce(answer);

    await cacheIcon(`/brand/logo?v=${LOGO}`);

    expect(await cachedUrls()).toEqual([]);
  });

  it("never answers a request for one version with another version's copy", async () => {
    workerVersion = OLD_LOGO;
    await cacheIcon(`/brand/logo?v=${OLD_LOGO}`);

    expect(await readIcon(`/brand/logo?v=${LOGO}`)).toBeUndefined();
    expect(await readIcon(`/brand/logo?v=${OLD_LOGO}`)).toBe(
      `/brand/logo?v=${OLD_LOGO}`,
    );
    expect(await readIcon("/brand/logo")).toBe(`/brand/logo?v=${OLD_LOGO}`);
  });

  it("answers a versioned request from the copy cached at install, when it is that version", async () => {
    await install();

    expect(await readIcon(`/brand/logo?v=${LOGO}`)).toBe("/brand/logo");
    expect(await readIcon(`/brand/logo?v=${OLD_LOGO}`)).toBeUndefined();
  });

  it("never stores, in a refresh, a version other than the one asked for", async () => {
    workerVersion = OLD_LOGO;
    await cacheIcon(`/brand/logo?v=${OLD_LOGO}`);
    workerVersion = LOGO;

    await cacheIcon(`/brand/logo?v=${OLD_LOGO}`);

    expect(await readIcon(`/brand/logo?v=${OLD_LOGO}`)).toBe(
      `/brand/logo?v=${OLD_LOGO}`,
    );
  });

  it("stores and answers a copy the Worker tagged with a weak ETag", async () => {
    network.mockResolvedValueOnce(
      new Response("weak", { headers: { ...PNG, ETag: `W/"${LOGO}"` } }),
    );

    await cacheIcon(`/brand/logo?v=${LOGO}`);

    expect(await readIcon(`/brand/logo?v=${LOGO}`)).toBe("weak");
  });

  it("forgets the cached image when the Worker answers that it was removed", async () => {
    await cacheIcon(`/brand/aircraft?v=${LOGO}`);
    network.mockResolvedValueOnce(new Response("Not found", { status: 404 }));

    await cacheIcon(`/brand/aircraft?v=${LOGO}`);

    expect(await cachedUrls()).toEqual([]);
  });

  it("keeps the cached image when the Worker fails, as in a Convex outage", async () => {
    await cacheIcon(`/brand/logo?v=${LOGO}`);
    network.mockResolvedValueOnce(new Response("Bad gateway", { status: 502 }));

    await cacheIcon(`/brand/logo?v=${LOGO}`);

    expect(await cachedUrls()).toEqual([`${ORIGIN}/brand/logo`]);
  });

  it("keeps the cached image when the Worker fails while installing, as in a Convex outage", async () => {
    await cacheIcon(`/brand/logo?v=${LOGO}`);
    network.mockImplementation(async (url) =>
      url.endsWith("/brand/logo")
        ? new Response("Bad gateway", { status: 502 })
        : brandingAnswer(url),
    );

    await install();

    expect(await readIcon(`/brand/logo?v=${LOGO}`)).toBe(
      `/brand/logo?v=${LOGO}`,
    );
  });

  it("forgets the cached image when the Worker answers 404 while installing", async () => {
    await cacheIcon(`/brand/logo?v=${LOGO}`);
    network.mockImplementation(async (url) =>
      url.endsWith("/brand/logo")
        ? new Response("Not found", { status: 404 })
        : brandingAnswer(url),
    );

    await install();

    expect(await cachedUrls()).not.toContain(`${ORIGIN}/brand/logo`);
    expect(await cachedUrls()).toHaveLength(BRANDING_PATHS.length - 1);
  });
});

describe("installing the worker", () => {
  it("caches the install's manifest, icons, logo and photo, unversioned, for the first offline start", async () => {
    await install();

    const cached = (await caches.open(BRANDING)).entries;
    expect(cached.map((entry) => entry.url).sort()).toEqual(
      BRANDING_PATHS.map((path) => ORIGIN + path).sort(),
    );
    expect(await cached[0].response.text()).toBe(
      new URL(cached[0].url).pathname,
    );
  });

  it("stores each icon where the icon route reads it at any version", async () => {
    await install();

    expect(await readIcon("/icons/192.png?v=default")).toBe("/icons/192.png");
  });

  it("never stores a page answered at an icon path while installing", async () => {
    network.mockImplementation(async (url) =>
      url.endsWith("/apple-touch.png")
        ? new Response("<!doctype html>", { headers: HTML })
        : brandingAnswer(url),
    );

    await install();

    expect(await cachedUrls()).not.toContain(`${ORIGIN}/icons/apple-touch.png`);
    expect(await cachedUrls()).toHaveLength(BRANDING_PATHS.length - 1);
  });

  it("still installs, caching what it could, when the Worker or the network is down", async () => {
    network.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    network.mockResolvedValueOnce(new Response("down", { status: 503 }));

    await install();

    expect((await caches.open(BRANDING)).entries).toHaveLength(
      BRANDING_PATHS.length - 2,
    );
  });

  it("still installs when a download is cut short", async () => {
    network.mockImplementation(async (url) =>
      url.endsWith("/icons/512.png") ? cutShort() : brandingAnswer(url),
    );

    await install();

    expect(await cachedUrls()).toHaveLength(BRANDING_PATHS.length - 1);
  });

  it("fails the install when the device cannot store the files", async () => {
    (await caches.open(BRANDING)).full = true;

    await expect(install()).rejects.toThrow("The quota has been exceeded.");
  });
});

// The handler of the one route that takes a request for href, or null when
// none does (the precache and the navigation route aside).
function handlerFor(href: string): Built | null {
  const url = new URL(href, ORIGIN);
  const sameOrigin = url.origin === ORIGIN;
  const taking = worker.routes.filter(
    ({ capture }) =>
      typeof capture === "function" &&
      (capture as Matcher)({ url, sameOrigin }),
  );
  if (taking.length > 1)
    throw new Error(`${href}: ${taking.length} routes take it.`);
  return (taking[0]?.handler as Built | undefined) ?? null;
}

// The icon route's write, as Workbox runs it: each plugin's fetchDidSucceed
// sees the network's answer, cacheWillUpdate may refuse it, and
// cacheKeyWillBeUsed names its entry.
async function cacheIcon(path: string): Promise<void> {
  const request = new Request(ORIGIN + path);
  let answer: Response | null = await network(request.url);
  for (const plugin of pluginsOf(path))
    if (plugin.fetchDidSucceed)
      answer = await plugin.fetchDidSucceed({ request, response: answer });
  for (const plugin of pluginsOf(path))
    if (answer && plugin.cacheWillUpdate)
      answer = await plugin.cacheWillUpdate({ request, response: answer });
  if (!answer) return;
  const key = await keyFor(request, "write");
  await (await caches.open(BRANDING)).put(key, answer);
}

// The image route's read, as Workbox runs it: the body of the entry it would
// answer with, once each plugin's cachedResponseWillBeUsed has passed it.
async function readIcon(path: string): Promise<string | undefined> {
  const request = new Request(ORIGIN + path);
  const key = await keyFor(request, "read");
  let cached = await (await caches.open(BRANDING)).match(key);
  for (const plugin of pluginsOf(path))
    if (cached && plugin.cachedResponseWillBeUsed)
      cached =
        (await plugin.cachedResponseWillBeUsed({
          request: new Request(key),
          cachedResponse: cached,
          event: { request },
        })) ?? undefined;
  return cached?.text();
}

async function keyFor(
  request: Request,
  mode: "read" | "write",
): Promise<RequestInfo> {
  let key: RequestInfo = request;
  for (const plugin of pluginsOf(request.url))
    if (plugin.cacheKeyWillBeUsed)
      key = await plugin.cacheKeyWillBeUsed({
        request: new Request(key),
        mode,
      });
  return key;
}

// An icon whose download stops partway, as a dropped signal leaves it.
function cutShort(): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array([0x89, 0x50, 0x4e, 0x47]));
      controller.error(new TypeError("network error"));
    },
  });
  return new Response(body, { headers: PNG });
}

// The manifest route's network answer, as its plugins pass it on.
async function fetchManifest(answer: Response): Promise<Response> {
  const request = new Request(`${ORIGIN}/manifest.webmanifest`);
  let response = answer;
  for (const plugin of pluginsOf(request.url))
    if (plugin.fetchDidSucceed)
      response = await plugin.fetchDidSucceed({ request, response });
  return response;
}

// The Worker's answer: each file's body is its own path and query.
async function brandingAnswer(url: string): Promise<Response> {
  const { pathname, search } = new URL(url);
  const type =
    pathname === "/manifest.webmanifest"
      ? "application/manifest+json"
      : "image/png";
  const headers = new Headers({ "Content-Type": type });
  // As the Worker tags the install's images: by the version it serves now,
  // which a request's ?v= does not choose.
  if (type === "image/png") headers.set("ETag", `"${workerVersion}"`);
  return new Response(pathname + search, { headers });
}

function expirationsOf(href: string): Built[] {
  const plugins = (handlerFor(href)?.options.plugins ?? []) as Built[];
  return plugins.filter((plugin) => plugin instanceof ExpirationPlugin);
}

function expirationOf(href: string): Record<string, unknown>[] {
  return expirationsOf(href).map((plugin) => plugin.options);
}

function pluginsOf(href: string): Plugin[] {
  return (handlerFor(href)?.options.plugins ?? []) as Plugin[];
}

async function cachedUrls(): Promise<string[]> {
  return (await caches.open(BRANDING)).entries.map((entry) => entry.url);
}

async function install(): Promise<void> {
  const waited: Promise<unknown>[] = [];
  handler("install")({ waitUntil: (p: Promise<unknown>) => waited.push(p) });
  await Promise.all(waited);
}

function urlOf(request: RequestInfo): string {
  return typeof request === "string"
    ? new URL(request, ORIGIN).href
    : request.url;
}

function handler(type: string): Handler {
  const registered = worker.handlers.get(type);
  if (!registered) throw new Error(`The worker registered no ${type} handler.`);
  return registered;
}

async function push(data: { json: () => unknown } | null): Promise<void> {
  const waited: Promise<unknown>[] = [];
  handler("push")({ data, waitUntil: (p: Promise<unknown>) => waited.push(p) });
  await Promise.all(waited);
}

async function click(data: unknown): Promise<ReturnType<typeof vi.fn>> {
  const close = vi.fn();
  const waited: Promise<unknown>[] = [];
  handler("notificationclick")({
    notification: { close, data },
    waitUntil: (p: Promise<unknown>) => waited.push(p),
  });
  await Promise.all(waited);
  return close;
}

function cardOptions(): { tag?: string } {
  const [, options] = showNotification.mock.calls[0] as unknown as [
    string,
    { tag?: string },
  ];
  return options;
}

function fakeWindow(url: string): FakeWindow {
  return { url, focus: vi.fn(async () => {}), navigate: vi.fn(async () => {}) };
}
