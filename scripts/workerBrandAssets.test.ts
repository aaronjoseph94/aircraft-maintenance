/**
 * Responsibility: Pins the install's own images as the Worker answers them:
 *   /brand/logo, /brand/aircraft and an uploaded icon set under /icons/.
 * Layer: Test. Calls the Worker's fetch with a fake ASSETS binding and a
 *   fake Convex site in place of the global fetch; no network.
 * Dependencies: vitest, worker/index.ts, worker/paths.ts,
 *   src/domain/branding.ts, tests/fixtures/brandImages.ts.
 *
 * These images are served under the app's own origin, so the Worker trusts
 * nothing of Convex's answer but checked bytes of an image type. A 404 means
 * only that fresh branding names no such image: an outage answers 502.
 *
 * @vitest-environment node
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  PUBLIC_BRANDING_PATH,
  type PublicBranding,
} from "../src/domain/branding";
import { pngOf, webpFileOf } from "../tests/fixtures/brandImages";
import worker from "../worker/index";
import { BRAND_AIRCRAFT_PATH, BRAND_LOGO_PATH } from "../worker/paths";

const ORIGIN = "https://ops.example.test";
const SITE = "https://happy-otter-123.convex.site";
const ENV = { CONVEX_SITE_URL: SITE };
const LOGO = "0123456789abcdef";
const OLD_LOGO = "aaaaaaaaaaaaaaaa";
const ICONS = "fedcba9876543210";
const PHOTO = "00112233445566ff";
const LOGO_BYTES = new Uint8Array(pngOf(300, 100));
const ICON_BYTES = new Uint8Array(pngOf(192, 192));
const BUNDLED_ICON = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1]);
const PNG = "image/png";
const LOGO_CAP = 1_048_576;
const WORKER_HEADERS = {
  "x-content-type-options": "nosniff",
  "content-security-policy": "default-src 'none'; frame-ancestors 'none'",
};

// Every header of an image the Worker serves: its own, none of Convex's.
const SERVED_HEADERS = [
  "cache-control",
  "content-security-policy",
  "content-type",
  "etag",
  "referrer-policy",
  "strict-transport-security",
  "x-content-type-options",
];

type Answer = (url: string, init: RequestInit) => Promise<Response>;

let branding: PublicBranding;
// Convex's branding read fails, as in an outage; its images still answer.
let brandingDown: boolean;
let images: Map<string, Answer>;
const site = vi.fn<Answer>(async (url, init) => {
  // Any site answers the branding; only SITE holds the images.
  if (url.endsWith(PUBLIC_BRANDING_PATH))
    return brandingDown
      ? new Response("down", { status: 500 })
      : json(branding);
  const image = images.get(url);
  return image ? image(url, init) : json({ error: "Not found." }, 404);
});

beforeEach(() => {
  brandingDown = false;
  branding = {
    schemaVersion: 1,
    accent: "plum",
    logo: { version: LOGO },
    icons: { version: ICONS },
    aircraftPhoto: { version: PHOTO },
  };
  images = new Map([
    [imageUrl(`logo/${LOGO}`), async () => image(LOGO_BYTES)],
    [imageUrl(`icons/${ICONS}/192.png`), async () => image(ICON_BYTES)],
    [imageUrl(`aircraft-photo/${PHOTO}`), async () => image(LOGO_BYTES)],
  ]);
  vi.stubGlobal("fetch", site);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  site.mockClear();
});

describe("/brand/logo", () => {
  it("answers 404 with no logo set, asking Convex for no image", async () => {
    delete branding.logo;

    const response = await get(BRAND_LOGO_PATH);

    expect(response.status).toBe(404);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(workerHeadersOf(response)).toEqual(WORKER_HEADERS);
    expect(imageRequests()).toEqual([]);
  });

  it("answers 404 with no Convex site, from the variables' branding", async () => {
    const response = await get(BRAND_LOGO_PATH, {});

    expect(response.status).toBe(404);
    expect(site).not.toHaveBeenCalled();
  });

  it("answers the current version's bytes as image/png, revalidated, with ETag = the version", async () => {
    images.set(imageUrl(`logo/${LOGO}`), async () => {
      const answer = image(LOGO_BYTES);
      answer.headers.set("Access-Control-Allow-Origin", "*");
      answer.headers.set("Cache-Control", "public, max-age=300");
      return answer;
    });

    const response = await get(BRAND_LOGO_PATH);

    expect(response.status).toBe(200);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(LOGO_BYTES);
    expect(response.headers.get("content-type")).toBe(PNG);
    expect(response.headers.get("etag")).toBe(`"${LOGO}"`);
    expect(response.headers.get("cache-control")).toBe("no-cache");
    expect([...response.headers.keys()].sort()).toEqual(SERVED_HEADERS);
    expect(imageRequests()).toEqual([imageUrl(`logo/${LOGO}`)]);
    const [, init] = site.mock.calls.at(-1) ?? [];
    expect(init).toMatchObject({ redirect: "manual" });
  });

  it.each([`"${LOGO}"`, `W/"${LOGO}"`, `"x", "${LOGO}"`])(
    "answers 304 to If-None-Match %s without fetching the image",
    async (etag) => {
      const response = await get(BRAND_LOGO_PATH, ENV, {
        "If-None-Match": etag,
      });

      expect(response.status).toBe(304);
      expect(response.headers.get("etag")).toBe(`"${LOGO}"`);
      expect(response.headers.get("cache-control")).toBe("no-cache");
      expect(imageRequests()).toEqual([]);
    },
  );

  it("answers the image when If-None-Match names an older version", async () => {
    const response = await get(BRAND_LOGO_PATH, ENV, {
      "If-None-Match": `"${OLD_LOGO}"`,
    });

    expect(response.status).toBe(200);
    expect(response.headers.get("etag")).toBe(`"${LOGO}"`);
  });

  it.each([`?v=${OLD_LOGO}`, `?v=${LOGO}`, "?v=../../x", "?anything"])(
    "never serves a version other than the current one, whatever %s says",
    async (query) => {
      const response = await get(BRAND_LOGO_PATH + query);

      expect(response.headers.get("etag")).toBe(`"${LOGO}"`);
      expect(imageRequests()).toEqual([imageUrl(`logo/${LOGO}`)]);
    },
  );

  it("answers 404 when Convex no longer has the image, logging its kind and version only", async () => {
    const log = vi.spyOn(console, "warn").mockImplementation(() => {});
    images.delete(imageUrl(`logo/${LOGO}`));

    const response = await get(BRAND_LOGO_PATH);

    expect(response.status).toBe(404);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(log).toHaveBeenCalledOnce();
    const line = String(log.mock.calls[0][0]);
    expect(line).toContain("logo");
    expect(line).toContain(LOGO);
    expect(line).not.toContain(SITE);
  });

  const REFUSED: Record<string, Answer> = {
    "an HTML page": async () =>
      new Response("<script>alert(1)</script>", {
        headers: { "Content-Type": "text/html" },
      }),
    "an SVG": async () =>
      new Response("<svg/>", { headers: { "Content-Type": "image/svg+xml" } }),
    "a WebP logo": async () => image(LOGO_BYTES, "image/webp"),
    "a body with no type": async () => new Response(LOGO_BYTES),
    "a declared size over the cap": async () =>
      new Response(LOGO_BYTES, {
        headers: {
          "Content-Type": PNG,
          "Content-Length": String(LOGO_CAP + 1),
        },
      }),
    "a streamed size over the cap": async () =>
      image(new Uint8Array(LOGO_CAP + 1)),
    "a redirect": async () =>
      new Response(null, {
        status: 302,
        headers: { Location: "https://evil.example/logo.png" },
      }),
    "a server error": async () => new Response("down", { status: 500 }),
    "a network failure": () => Promise.reject(new TypeError("fetch failed")),
  };

  it.each(Object.keys(REFUSED))(
    "refuses %s with a 502 that passes none of its headers through",
    async (refused) => {
      const log = vi.spyOn(console, "warn").mockImplementation(() => {});
      images.set(imageUrl(`logo/${LOGO}`), async (url, init) => {
        const answer = await REFUSED[refused](url, init);
        answer.headers.set("Set-Cookie", "upstream=1");
        answer.headers.set("Access-Control-Allow-Origin", "*");
        return answer;
      });

      const response = await get(BRAND_LOGO_PATH);

      expect(response.status).toBe(502);
      expect(response.headers.get("content-type")).toBe(
        "text/plain; charset=utf-8",
      );
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.get("set-cookie")).toBeNull();
      expect(response.headers.get("access-control-allow-origin")).toBeNull();
      expect(response.headers.get("location")).toBeNull();
      expect(workerHeadersOf(response)).toEqual(WORKER_HEADERS);
      expect(log).toHaveBeenCalledTimes(1);
      const line = String(log.mock.calls[0][0]);
      for (const value of [SITE, LOGO, "evil", "alert"])
        expect(line).not.toContain(value);
    },
  );

  it("gives up on an image that never arrives after 5 s", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    let signal: AbortSignal | undefined;
    images.set(imageUrl(`logo/${LOGO}`), (_url, init) => {
      signal = init.signal ?? undefined;
      return new Promise<Response>(() => {});
    });
    try {
      const answer = get(BRAND_LOGO_PATH);
      await vi.advanceTimersByTimeAsync(4_999);
      expect(signal?.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(1);

      expect((await answer).status).toBe(502);
      expect(signal?.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("/brand/aircraft", () => {
  it("answers the current photo by its version", async () => {
    const response = await get(BRAND_AIRCRAFT_PATH);

    expect(response.status).toBe(200);
    expect(response.headers.get("etag")).toBe(`"${PHOTO}"`);
    expect(imageRequests()).toEqual([imageUrl(`aircraft-photo/${PHOTO}`)]);
  });

  it("answers a WebP photo as image/webp, its bytes unchanged", async () => {
    const webp = new Uint8Array(webpFileOf("VP8 ", 1280, 500));
    images.set(imageUrl(`aircraft-photo/${PHOTO}`), async () =>
      image(webp, "image/webp"),
    );

    const response = await get(BRAND_AIRCRAFT_PATH);

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/webp");
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(webp);
  });

  it("answers 404 with no photo set", async () => {
    delete branding.aircraftPhoto;

    expect((await get(BRAND_AIRCRAFT_PATH)).status).toBe(404);
    expect(imageRequests()).toEqual([]);
  });
});

describe("/brand/*", () => {
  it.each(["/brand/", "/brand/logo/x", "/brand/other"])(
    "answers 404 at %s, never the app shell",
    async (pathname) => {
      const { response, assets } = await getWithAssets(pathname);

      expect(response.status).toBe(404);
      expect(assets.fetch).not.toHaveBeenCalled();
    },
  );

  it("refuses POST with a 405", async () => {
    const response = await worker.fetch(
      new Request(ORIGIN + BRAND_LOGO_PATH, { method: "POST" }),
      { ASSETS: bundledAssets(), ...ENV },
    );

    expect(response.status).toBe(405);
    expect(site).not.toHaveBeenCalled();
  });
});

describe("/icons/* with an uploaded set", () => {
  it("serves the uploaded icon when iconsVersion is not default", async () => {
    const { response, assets } = await getWithAssets("/icons/192.png?v=x");

    expect(response.status).toBe(200);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(ICON_BYTES);
    expect(response.headers.get("content-type")).toBe(PNG);
    expect(response.headers.get("etag")).toBe(`"${ICONS}"`);
    expect(response.headers.get("cache-control")).toBe("no-cache");
    expect(workerHeadersOf(response)).toEqual(WORKER_HEADERS);
    expect(imageRequests()).toEqual([imageUrl(`icons/${ICONS}/192.png`)]);
    expect(assets.fetch).not.toHaveBeenCalled();
  });

  it("serves the bundled icon when the install uses the default set", async () => {
    delete branding.icons;

    const { response } = await getWithAssets("/icons/192.png");

    expect(new Uint8Array(await response.arrayBuffer())).toEqual(BUNDLED_ICON);
    expect(imageRequests()).toEqual([]);
  });

  it("serves the bundled icon when Convex fails to give the uploaded one", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    images.set(imageUrl(`icons/${ICONS}/192.png`), async () => {
      return new Response("<!doctype html>", {
        headers: { "Content-Type": "text/html" },
      });
    });

    const { response, assets } = await getWithAssets("/icons/192.png");

    expect(response.status).toBe(200);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(BUNDLED_ICON);
    expect(assets.fetch).toHaveBeenCalledOnce();
  });

  it("answers an unknown icon 404 without reading the branding", async () => {
    const { response } = await getWithAssets("/icons/unknown.png");

    expect(response.status).toBe(404);
    expect(site).not.toHaveBeenCalled();
  });
});

describe("the edge copy of an image", () => {
  let edge: FakeEdgeCache;

  beforeEach(() => {
    edge = new FakeEdgeCache();
    vi.stubGlobal("caches", { default: edge });
  });

  it("keeps the checked bytes by site and version, so a second request reads no image from Convex", async () => {
    const first = await getAtEdge(BRAND_LOGO_PATH);
    const second = await getAtEdge(BRAND_LOGO_PATH);

    expect(imageRequests()).toEqual([imageUrl(`logo/${LOGO}`)]);
    expect(new Uint8Array(await second.arrayBuffer())).toEqual(LOGO_BYTES);
    expect(second.headers.get("content-type")).toBe(PNG);
    expect(second.headers.get("etag")).toBe(`"${LOGO}"`);
    expect(first.status).toBe(200);
    expect(edge.imageKeys()).toEqual([
      `https://branding.worker.invalid/image/logo/${LOGO}?site=${encodeURIComponent(SITE)}`,
    ]);
  });

  it("keeps an uploaded icon the same way", async () => {
    await getAtEdge("/icons/192.png");
    const again = await getAtEdge("/icons/192.png");

    expect(new Uint8Array(await again.arrayBuffer())).toEqual(ICON_BYTES);
    expect(imageRequests()).toEqual([imageUrl(`icons/${ICONS}/192.png`)]);
  });

  it("reads a new version from Convex, never the old version's copy", async () => {
    await getAtEdge(BRAND_LOGO_PATH);
    const next = "1111111111111111";
    branding.logo = { version: next };
    images.set(imageUrl(`logo/${next}`), async () => image(ICON_BYTES));
    edge.dropBranding();

    const response = await getAtEdge(BRAND_LOGO_PATH);

    expect(response.headers.get("etag")).toBe(`"${next}"`);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(ICON_BYTES);
  });

  it("never answers one site's request with another site's copy", async () => {
    await getAtEdge(BRAND_LOGO_PATH);
    const other = "https://calm-heron-456.convex.site";
    vi.spyOn(console, "warn").mockImplementation(() => {});

    const response = await getAtEdge(BRAND_LOGO_PATH, other);

    expect(response.status).toBe(404);
    expect(imageRequests()).toContain(
      `${other}${PUBLIC_BRANDING_PATH}/logo/${LOGO}`,
    );
  });

  it.each([
    ["a 404", async () => json({ error: "Not found." }, 404)],
    ["a refused type", async () => image(LOGO_BYTES, "text/html")],
    ["a server error", async () => new Response("down", { status: 500 })],
  ])("never keeps %s", async (_, answer: Answer) => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    images.set(imageUrl(`logo/${LOGO}`), answer);

    await getAtEdge(BRAND_LOGO_PATH);
    await getAtEdge(BRAND_LOGO_PATH);

    expect(edge.imageKeys()).toEqual([]);
    expect(imageRequests()).toHaveLength(2);
  });

  it("reads Convex when the edge cache fails", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    edge.broken = true;

    const response = await getAtEdge(BRAND_LOGO_PATH);

    expect(response.status).toBe(200);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(LOGO_BYTES);
  });
});

describe("a Convex outage, when the branding is not fresh", () => {
  let edge: FakeEdgeCache;

  beforeEach(() => {
    edge = new FakeEdgeCache();
    vi.stubGlobal("caches", { default: edge });
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  it("answers 502, never 404, when only the variables' branding is left", async () => {
    brandingDown = true;

    const response = await getAtEdge(BRAND_LOGO_PATH);

    expect(response.status).toBe(502);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(imageRequests()).toEqual([]);
  });

  it("never serves a removed image's edge copy from the last good branding", async () => {
    await getAtEdge(BRAND_LOGO_PATH);
    images.clear();
    brandingDown = true;
    edge.dropFresh();

    const response = await getAtEdge(BRAND_LOGO_PATH);

    expect(response.status).toBe(502);
    expect(new Uint8Array(await response.arrayBuffer())).not.toEqual(
      LOGO_BYTES,
    );
    expect(imageRequests()).toEqual([imageUrl(`logo/${LOGO}`)]);
  });

  it("answers 502, not 304, to the version the last good branding names", async () => {
    await getAtEdge(BRAND_AIRCRAFT_PATH);
    brandingDown = true;
    edge.dropFresh();

    const response = await getAtEdge(BRAND_AIRCRAFT_PATH, SITE, {
      "If-None-Match": `"${PHOTO}"`,
    });

    expect(response.status).toBe(502);
  });

  it("serves the bundled icon from the last good branding, never the uploaded set's edge copy", async () => {
    await getAtEdge("/icons/192.png");
    brandingDown = true;
    edge.dropFresh();

    const response = await getAtEdge("/icons/192.png");

    expect(response.status).toBe(200);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(BUNDLED_ICON);
    expect(imageRequests()).toEqual([imageUrl(`icons/${ICONS}/192.png`)]);
  });

  it("serves the bundled icon when only the variables' branding is left", async () => {
    brandingDown = true;

    const response = await getAtEdge("/icons/192.png");

    expect(new Uint8Array(await response.arrayBuffer())).toEqual(BUNDLED_ICON);
  });

  it("serves the edge copy again once the branding is fresh", async () => {
    await getAtEdge(BRAND_LOGO_PATH);
    brandingDown = true;
    edge.dropFresh();
    await getAtEdge(BRAND_LOGO_PATH);
    brandingDown = false;

    const response = await getAtEdge(BRAND_LOGO_PATH);

    expect(response.status).toBe(200);
    expect(imageRequests()).toEqual([imageUrl(`logo/${LOGO}`)]);
  });
});

/** Cloudflare's cache as the Worker uses it: match and put by URL. */
class FakeEdgeCache {
  stored = new Map<string, { body: ArrayBuffer; headers: Headers }>();
  broken = false;
  async match(key: RequestInfo | URL): Promise<Response | undefined> {
    if (this.broken) throw new Error("cache down");
    const copy = this.stored.get(String(key));
    return copy && new Response(copy.body, { headers: copy.headers });
  }
  async put(key: RequestInfo | URL, response: Response): Promise<void> {
    if (this.broken) throw new Error("cache down");
    const body = await response.arrayBuffer();
    this.stored.set(String(key), { body, headers: response.headers });
  }
  imageKeys(): string[] {
    return [...this.stored.keys()].filter((key) => key.includes("/image/"));
  }
  // Stands in for the branding's 60 s fresh copy running out.
  dropBranding(): void {
    for (const key of [...this.stored.keys()])
      if (!key.includes("/image/")) this.stored.delete(key);
  }
  // The fresh copy runs out; the 7-day last good copy stays.
  dropFresh(): void {
    for (const key of [...this.stored.keys()])
      if (key.includes("/fresh?")) this.stored.delete(key);
  }
}

// A request as Cloudflare runs it, its cache writes finished as waitUntil
// guarantees.
async function getAtEdge(
  path: string,
  siteUrl = SITE,
  headers: Record<string, string> = {},
): Promise<Response> {
  const pending: Promise<unknown>[] = [];
  const response = await worker.fetch(
    new Request(ORIGIN + path, { headers }),
    { ASSETS: bundledAssets(), CONVEX_SITE_URL: siteUrl },
    { waitUntil: (work) => void pending.push(work) },
  );
  await Promise.all(pending);
  return response;
}

function imageUrl(path: string): string {
  return `${SITE}${PUBLIC_BRANDING_PATH}/${path}`;
}

// The image requests the Worker made of the site, in order.
function imageRequests(): string[] {
  return site.mock.calls
    .map(([url]) => url)
    .filter((url) => !url.endsWith(PUBLIC_BRANDING_PATH));
}

async function get(
  path: string,
  env: { CONVEX_SITE_URL?: string } = ENV,
  headers: Record<string, string> = {},
): Promise<Response> {
  return worker.fetch(new Request(ORIGIN + path, { headers }), {
    ASSETS: bundledAssets(),
    ...env,
  });
}

async function getWithAssets(path: string) {
  const assets = bundledAssets();
  const response = await worker.fetch(new Request(ORIGIN + path), {
    ASSETS: assets,
    ...ENV,
  });
  return { response, assets };
}

function bundledAssets() {
  return {
    fetch: vi.fn(
      async (_request: Request) =>
        new Response(BUNDLED_ICON, { headers: { "Content-Type": PNG } }),
    ),
  };
}

function image(bytes: Uint8Array<ArrayBuffer>, type = PNG): Response {
  return new Response(bytes, { headers: { "Content-Type": type } });
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function workerHeadersOf(response: Response): Record<string, string | null> {
  return Object.fromEntries(
    Object.keys(WORKER_HEADERS).map((name) => [
      name,
      response.headers.get(name),
    ]),
  );
}
