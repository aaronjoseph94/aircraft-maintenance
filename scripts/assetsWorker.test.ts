/**
 * Responsibility: Pins the Cloudflare Worker that answers what no static
 *   asset matches: an uncached 404 for a missing bundle, the app shell for
 *   any other page, nothing for other methods, the Worker's headers on what
 *   it builds; and its entry module's rules.
 * Layer: Test. Calls the Worker's fetch with a fake ASSETS binding.
 * Dependencies: vitest, zod/v4, worker/index.ts.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { config } from "zod/v4";
import worker from "../worker/index";
import entrySource from "../worker/index.ts?raw";

const SITE = "https://ops.example.test";
const SHELL = '<div id="root"></div>';

function fakeAssets() {
  return {
    fetch: vi.fn(async (_request: Request) => new Response(SHELL)),
  };
}

describe("worker/index.ts", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each(["/assets/index-0ld.js", "/assets/app.js.map", "/assets/"])(
    "answers a missing bundle %s with a 404 that is never cached",
    async (pathname) => {
      const assets = fakeAssets();
      const response = await worker.fetch(new Request(SITE + pathname), {
        ASSETS: assets,
      });

      expect(response.status).toBe(404);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.get("content-type")).toBe(
        "text/plain; charset=utf-8",
      );
      expect(assets.fetch).not.toHaveBeenCalled();
    },
  );

  it.each(["GET", "HEAD"])(
    "answers %s for any other page with the app shell",
    async (method) => {
      const assets = fakeAssets();
      const response = await worker.fetch(
        new Request(`${SITE}/work-orders/12?tab=parts`, { method }),
        { ASSETS: assets },
      );

      expect(response.status).toBe(200);
      expect(await response.text()).toBe(SHELL);
      const [shell] = assets.fetch.mock.calls[0];
      expect([shell.url, shell.method]).toEqual([`${SITE}/`, method]);
    },
  );

  it("refuses other methods", async () => {
    const assets = fakeAssets();
    const response = await worker.fetch(
      new Request(`${SITE}/work-orders`, { method: "POST", body: "x" }),
      { ASSETS: assets },
    );

    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("GET, HEAD");
    expect(assets.fetch).not.toHaveBeenCalled();
  });

  it("says Not found, with nosniff, for a missing bundle", async () => {
    const response = await worker.fetch(new Request(`${SITE}/assets/a.js`), {
      ASSETS: fakeAssets(),
    });

    expect(await response.text()).toBe("Not found");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
  });

  // Cloudflare applies public/_headers only to files, never to the Worker.
  it.each([
    ["the missing-bundle 404", "/assets/a.js", "GET"],
    ["a 405", "/work-orders", "POST"],
  ])(
    "adds the Worker's security headers to %s",
    async (_case, pathname, method) => {
      const response = await worker.fetch(
        new Request(SITE + pathname, { method }),
        { ASSETS: fakeAssets() },
      );

      expect(response.headers.get("strict-transport-security")).toBe(
        "max-age=63072000; includeSubDomains",
      );
    },
  );

  // Characterizes current behaviour: the bundle check comes before the
  // method check.
  it("answers a POST to a missing bundle with the 404, not a 405", async () => {
    const response = await worker.fetch(
      new Request(`${SITE}/assets/a.js`, { method: "POST", body: "x" }),
      { ASSETS: fakeAssets() },
    );

    expect(response.status).toBe(404);
  });

  it.each(["PUT", "DELETE", "OPTIONS", "PATCH"])(
    "refuses %s with an empty 405",
    async (method) => {
      const assets = fakeAssets();
      const response = await worker.fetch(
        new Request(`${SITE}/work-orders`, { method }),
        { ASSETS: assets },
      );

      expect(response.status).toBe(405);
      expect(response.headers.get("allow")).toBe("GET, HEAD");
      expect(await response.text()).toBe("");
      expect(assets.fetch).not.toHaveBeenCalled();
    },
  );

  it("answers /assets, with no trailing slash, with the app shell", async () => {
    const assets = fakeAssets();
    const response = await worker.fetch(new Request(`${SITE}/assets`), {
      ASSETS: assets,
    });

    expect(response.status).toBe(200);
    expect(assets.fetch).toHaveBeenCalledOnce();
  });

  it("passes the shell through untouched, sending the request's headers", async () => {
    const shell = new Response(null, { status: 304 });
    const assets = { fetch: vi.fn(async (_request: Request) => shell) };
    const response = await worker.fetch(
      new Request(`${SITE}/work-orders/12`, {
        headers: { "If-None-Match": '"v1"' },
      }),
      { ASSETS: assets },
    );

    expect(response).toBe(shell);
    const [forwarded] = assets.fetch.mock.calls[0];
    expect(forwarded.headers.get("if-none-match")).toBe('"v1"');
  });

  it("exports nothing but the default handler", async () => {
    expect(Object.keys(await import("../worker/index"))).toEqual(["default"]);
  });

  it("turns zod's jitless setting on when it loads", () => {
    expect(config().jitless).toBe(true);
  });

  // The Worker loads the install schemas. Created before src/cspSafeZod.ts
  // ran, their object parsers would be compiled with `new Function`.
  it("parses /config.json without compiling code", async () => {
    const compiles = vi.spyOn(globalThis, "Function");
    const response = await worker.fetch(new Request(`${SITE}/config.json`), {
      ASSETS: fakeAssets(),
      CONVEX_URL: "https://happy-otter-123.convex.cloud",
    });

    expect(response.status).toBe(200);
    expect(compiles).not.toHaveBeenCalled();
  });

  it("imports src/cspSafeZod.ts before any other module", () => {
    expect(entrySource.match(/^import .*$/m)?.[0]).toBe(
      'import "../src/cspSafeZod";',
    );
  });
});
