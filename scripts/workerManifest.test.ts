/**
 * Responsibility: Pins the install's web app manifest and icons as the Worker
 *   answers them, and the headers on each.
 * Layer: Test. Calls the Worker's fetch with a fake ASSETS binding and fake
 *   variables.
 * Dependencies: vitest, worker/index.ts, worker/installConfig.ts (types),
 *   worker/manifest.ts, src/domain/productIdentity.ts.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { PRODUCT_NAME } from "../src/domain/productIdentity";
import worker from "../worker/index";
import type { WorkerVars } from "../worker/installConfig";
import { manifestFor } from "../worker/manifest";

afterEach(() => {
  vi.restoreAllMocks();
});

const SITE = "https://ops.example.test";
const MANIFEST_PATH = "/manifest.webmanifest";
const ICON_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
const ETAG = '"icon-v1"';
const WORKER_HEADERS = {
  "strict-transport-security": "max-age=63072000; includeSubDomains",
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "content-security-policy": "default-src 'none'; frame-ancestors 'none'",
};

describe("/manifest.webmanifest", () => {
  it("names the install and versions its icons, revalidated, with the Worker's headers", async () => {
    const { response, assets } = await request(MANIFEST_PATH, {
      APP_NAME: "Skyline Air Ops",
    });

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe(
      "application/manifest+json",
    );
    expect(response.headers.get("cache-control")).toBe("no-cache");
    expect(workerHeadersOf(response)).toEqual(WORKER_HEADERS);
    expect(await response.json()).toStrictEqual(
      manifestNamed("Skyline Air Ops", "default"),
    );
    expect(assets.fetch).not.toHaveBeenCalled();
  });

  it("names the product when the variables are invalid", async () => {
    const { response } = await request(MANIFEST_PATH, {
      DEMO: "maybe",
      APP_NAME: "x".repeat(61),
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toStrictEqual(
      manifestNamed(PRODUCT_NAME, "default"),
    );
  });

  it("answers HEAD as it answers GET", async () => {
    const { response } = await request(MANIFEST_PATH, {}, { method: "HEAD" });

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-cache");
  });

  it("versions each icon with the branding's icons version", () => {
    expect(
      manifestFor({ appName: "Skyline Air Ops", iconsVersion: "2026-12-a" }),
    ).toStrictEqual(manifestNamed("Skyline Air Ops", "2026-12-a"));
  });

  it("short_name is the short name, else the name", () => {
    const branding = { appName: "Skyline Air Ops", iconsVersion: "default" };

    expect(manifestFor({ ...branding, shortName: "Skyline" })).toMatchObject({
      name: "Skyline Air Ops",
      short_name: "Skyline",
    });
    expect(manifestFor(branding).short_name).toBe("Skyline Air Ops");
  });
});

describe("/icons/*", () => {
  it.each([
    ["/icons/192.png", "/default-icons/icon-192.png"],
    ["/icons/512.png", "/default-icons/icon-512.png"],
    ["/icons/maskable-512.png", "/default-icons/icon-maskable.png"],
    ["/icons/apple-touch.png", "/default-icons/apple-touch-icon.png"],
  ])(
    "reads %s from %s, revalidated, with the Worker's headers",
    async (pathname, file) => {
      const { response, assets } = await request(`${pathname}?v=default`);

      expect(response.status).toBe(200);
      expect(new Uint8Array(await response.arrayBuffer())).toEqual(ICON_BYTES);
      expect(response.headers.get("content-type")).toBe("image/png");
      expect(response.headers.get("etag")).toBe(ETAG);
      expect(response.headers.get("cache-control")).toBe("no-cache");
      expect(workerHeadersOf(response)).toEqual(WORKER_HEADERS);
      const [asked] = assets.fetch.mock.calls[0];
      expect([asked.url, asked.method]).toEqual([SITE + file, "GET"]);
    },
  );

  // Cloudflare's assets type a 304 as the file it confirms.
  it("forwards If-None-Match and passes a 304 through", async () => {
    const assets = {
      fetch: vi.fn(
        async (_request: Request) =>
          new Response(null, {
            status: 304,
            headers: { "Content-Type": "image/png", ETag: ETAG },
          }),
      ),
    };

    const response = await worker.fetch(
      new Request(`${SITE}/icons/192.png`, {
        headers: { "If-None-Match": ETAG },
      }),
      { ASSETS: assets },
    );

    expect(response.status).toBe(304);
    expect(response.headers.get("etag")).toBe(ETAG);
    expect(response.headers.get("cache-control")).toBe("no-cache");
    expect(workerHeadersOf(response)).toEqual(WORKER_HEADERS);
    const [forwarded] = assets.fetch.mock.calls[0];
    expect(forwarded.headers.get("if-none-match")).toBe(ETAG);
  });

  it("asks for the icon with HEAD when the browser does", async () => {
    const { response, assets } = await request(
      "/icons/512.png",
      {},
      { method: "HEAD" },
    );

    expect(response.status).toBe(200);
    const [asked] = assets.fetch.mock.calls[0];
    expect([asked.url, asked.method]).toEqual([
      `${SITE}/default-icons/icon-512.png`,
      "HEAD",
    ]);
  });

  // "constructor" would find an inherited key in a plain object lookup.
  it.each([
    "/icons/unknown.png",
    "/icons/",
    "/icons/192.png/more",
    "/icons/constructor",
  ])(
    "answers an unknown icon %s with a 404 that is never cached",
    async (pathname) => {
      const { response, assets } = await request(pathname);

      expect(response.status).toBe(404);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(workerHeadersOf(response)).toEqual(WORKER_HEADERS);
      expect(assets.fetch).not.toHaveBeenCalled();
    },
  );

  // ASSETS applies the site's single-page fallback, so a default icon missing
  // from the build comes back as the app shell, with a 200; or with a 304
  // typed as HTML, to a browser that once cached the shell at the icon's URL.
  it.each([
    ["the app shell", 200, "text/html", '<div id="root"></div>'],
    ["a 304 for the app shell", 304, "text/html", null],
    ["a 404 typed as an image", 404, "image/png", "Not found"],
    ["an untyped 200", 200, null, ICON_BYTES],
  ])(
    "refuses %s from the assets with its own 404, never cached",
    async (_case, status, type, body) => {
      const logged = vi.spyOn(console, "error").mockImplementation(() => {});
      const headers = type === null ? undefined : { "Content-Type": type };

      const { response, assets } = await request(
        "/icons/192.png",
        {},
        {},
        () => new Response(body, { status, headers }),
      );

      expect(assets.fetch).toHaveBeenCalledOnce();
      expect(response.status).toBe(404);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.get("content-type")).toBe(
        "text/plain; charset=utf-8",
      );
      expect(workerHeadersOf(response)).toEqual(WORKER_HEADERS);
      expect(logged).toHaveBeenCalledWith(
        expect.stringContaining("/default-icons/icon-192.png"),
      );
    },
  );

  it("serves every icon the manifest names", async () => {
    const { response } = await request(MANIFEST_PATH);
    const { icons } = (await response.json()) as { icons: { src: string }[] };

    for (const { src } of icons) {
      const icon = await request(src);
      expect(icon.response.status, src).toBe(200);
      expect(icon.assets.fetch, src).toHaveBeenCalledOnce();
    }
  });
});

describe("the Worker's rules on the manifest and icons", () => {
  it.each([MANIFEST_PATH, "/icons/192.png", "/icons/unknown.png"])(
    "refuses a POST to %s with a 405 and the Worker's headers",
    async (pathname) => {
      const { response, assets } = await request(
        pathname,
        {},
        { method: "POST", body: "x" },
      );

      expect(response.status).toBe(405);
      expect(response.headers.get("allow")).toBe("GET, HEAD");
      expect(workerHeadersOf(response)).toEqual(WORKER_HEADERS);
      expect(assets.fetch).not.toHaveBeenCalled();
    },
  );

  it.each([MANIFEST_PATH, "/icons/192.png"])(
    "marks %s noindex on staging, and not in production",
    async (pathname) => {
      const staging = await request(pathname, {
        INSTALL_ENVIRONMENT: "staging",
      });
      const production = await request(pathname);

      expect(staging.response.headers.get("x-robots-tag")).toBe("noindex");
      expect(production.response.headers.get("x-robots-tag")).toBeNull();
    },
  );
});

// What Cloudflare's assets answer for a default icon. Its Cache-Control is
// one the Worker must replace.
function iconAnswer(): Response {
  return new Response(ICON_BYTES, {
    headers: {
      "Content-Type": "image/png",
      ETag: ETAG,
      "Cache-Control": "public, max-age=0, must-revalidate",
    },
  });
}

async function request(
  pathOrUrl: string,
  vars: WorkerVars = {},
  init: RequestInit = {},
  assetsAnswer: () => Response = iconAnswer,
): Promise<{
  response: Response;
  assets: { fetch: ReturnType<typeof vi.fn> };
}> {
  const assets = { fetch: vi.fn(async (_request: Request) => assetsAnswer()) };
  const response = await worker.fetch(
    new Request(new URL(pathOrUrl, SITE), init),
    { ASSETS: assets, ...vars },
  );
  return { response, assets };
}

function manifestNamed(name: string, iconsVersion: string): object {
  return {
    name,
    short_name: name,
    description: "Aircraft flights, discrepancies, and maintenance status",
    lang: "en",
    theme_color: "#ffffff",
    background_color: "#ffffff",
    display: "standalone",
    start_url: "/",
    scope: "/",
    icons: [
      {
        src: `/icons/192.png?v=${iconsVersion}`,
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: `/icons/512.png?v=${iconsVersion}`,
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
      {
        src: `/icons/maskable-512.png?v=${iconsVersion}`,
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}

function workerHeadersOf(response: Response): Record<string, string | null> {
  return Object.fromEntries(
    Object.keys(WORKER_HEADERS).map((name) => [
      name,
      response.headers.get(name),
    ]),
  );
}
