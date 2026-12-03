/**
 * Responsibility: Pins where the Worker takes the install's branding from,
 *   and the source it reports: the install's Convex, its fresh and last good
 *   copies, then its variables.
 * Layer: Test. Vitest suite; fake fetch, cache and clock, no network.
 * Dependencies: vitest, worker/brandingSource.ts, src/domain/branding.ts,
 *   src/domain/productIdentity.ts.
 *
 * `/config.json` must answer even while Convex is down or hanging, so every
 * failure here ends in a branding, never a throw.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  PUBLIC_BRANDING_PATH,
  type PublicBranding,
} from "../src/domain/branding";
import { PRODUCT_NAME } from "../src/domain/productIdentity";
import {
  brandingFor,
  readBranding,
  readPublicBranding,
  type BrandingDeps,
} from "../worker/brandingSource";

const SITE = "https://happy-otter-123.convex.site";
const START = Date.UTC(2026, 11, 3, 12);
const SECOND = 1_000;
const FRESH_MS = 60 * SECOND;
const LAST_GOOD_MS = 7 * 24 * 60 * 60 * SECOND;
const LOGO = "0123456789abcdef";
const ICONS = "fedcba9876543210";
const PHOTO = "00112233445566ff";
const SHOWN: PublicBranding = {
  schemaVersion: 1,
  name: "Skyline Air Ops",
  shortName: "Skyline",
  accent: "plum",
  logo: { version: LOGO },
  icons: { version: ICONS },
  aircraftPhoto: { version: PHOTO },
};
const BRANDED = {
  appName: "Skyline Air Ops",
  shortName: "Skyline",
  accent: "plum",
  iconsVersion: ICONS,
  logoVersion: LOGO,
  aircraftPhotoVersion: PHOTO,
};
const ENV = { CONVEX_SITE_URL: SITE, APP_NAME: "Acme Records" };
const FROM_VARIABLES = {
  appName: "Acme Records",
  accent: "cobalt",
  iconsVersion: "default",
};
const JSON_TYPE = { "Content-Type": "application/json" };
const OVER_CAP = 8_193;
const FAILURES = {
  reject: () => Promise.reject(new TypeError("fetch failed")),
  status500: () => Promise.resolve(json({ error: "down" }, 500)),
  redirect: () =>
    Promise.resolve(
      new Response(null, {
        status: 302,
        headers: { Location: "https://evil.example/" },
      }),
    ),
  htmlType: () =>
    Promise.resolve(
      new Response(JSON.stringify(SHOWN), {
        headers: { "Content-Type": "text/html" },
      }),
    ),
  declaredTooLarge: () =>
    Promise.resolve(
      new Response(JSON.stringify(SHOWN), {
        headers: { ...JSON_TYPE, "Content-Length": String(OVER_CAP) },
      }),
    ),
  // Valid JSON on the schema but for its size: trailing whitespace.
  streamedTooLarge: () =>
    Promise.resolve(
      new Response(JSON.stringify(SHOWN) + " ".repeat(OVER_CAP), {
        headers: JSON_TYPE,
      }),
    ),
  invalidJson: () =>
    Promise.resolve(new Response("{not json", { headers: JSON_TYPE })),
  nameTooLong: () => Promise.resolve(json({ ...SHOWN, name: "A".repeat(61) })),
  extraFieldOnly: () =>
    Promise.resolve(json({ ...SHOWN, certificateNumber: "SKY123" })),
};

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("brandingFor", () => {
  it("uses Convex's branding and stores it fresh for 60 s and as the last good copy", async () => {
    const deps = fakeDeps(() => Promise.resolve(json(SHOWN)));

    expect(await brandingFor(ENV, deps)).toStrictEqual(BRANDED);
    await Promise.all(deps.pending);

    expect(deps.fetch).toHaveBeenCalledWith(
      SITE + PUBLIC_BRANDING_PATH,
      expect.objectContaining({
        signal: expect.any(AbortSignal),
        redirect: "manual",
      }),
    );
    expect(deps.stored.size).toBe(2);
  });

  it("answers before the edge cache is written, through waitUntil", async () => {
    const deps = fakeDeps(() => Promise.resolve(json(SHOWN)));
    deps.cache = {
      match: () => Promise.resolve(undefined),
      put: () => new Promise<void>(() => {}),
    };

    expect(await brandingFor(ENV, deps)).toStrictEqual(BRANDED);
    expect(deps.pending).toHaveLength(1);
  });

  it("keeps the variables' name when the organization has none yet", async () => {
    const deps = fakeDeps(() =>
      Promise.resolve(json({ schemaVersion: 1, accent: "cobalt" })),
    );

    expect(await brandingFor(ENV, deps)).toStrictEqual(FROM_VARIABLES);
  });

  it("reads the fresh copy without fetching within 60 s", async () => {
    const deps = fakeDeps(() => Promise.resolve(json(SHOWN)));
    await prime(deps);

    deps.clock = START + FRESH_MS - 1;
    expect(await brandingFor(ENV, deps)).toStrictEqual(BRANDED);
    expect(deps.fetch).toHaveBeenCalledTimes(1);

    deps.clock = START + FRESH_MS;
    await prime(deps);
    expect(deps.fetch).toHaveBeenCalledTimes(2);
  });

  it.each(Object.keys(FAILURES) as (keyof typeof FAILURES)[])(
    "uses the last good copy for up to 7 days when Convex fails (%s)",
    async (failure) => {
      const log = vi.spyOn(console, "warn").mockImplementation(() => {});
      const deps = fakeDeps(() => Promise.resolve(json(SHOWN)));
      await prime(deps);
      deps.answer = FAILURES[failure];

      deps.clock = START + LAST_GOOD_MS - 1;
      expect(await brandingFor(ENV, deps)).toStrictEqual(BRANDED);

      expect(log).toHaveBeenCalledTimes(1);
      const line = String(log.mock.calls[0][0]);
      for (const value of ["AAAA", "SKY123", "down", "not json", "evil", SITE])
        expect(line).not.toContain(value);
    },
  );

  it("never brands one Convex site with another site's copy", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const deps = fakeDeps(() => Promise.resolve(json(SHOWN)));
    await prime(deps);
    deps.answer = FAILURES.status500;

    const other = {
      ...ENV,
      CONVEX_SITE_URL: "https://calm-heron-456.convex.site",
    };
    expect(await brandingFor(other, deps)).toStrictEqual(FROM_VARIABLES);
  });

  it("falls back to the variables after 7 days", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const deps = fakeDeps(() => Promise.resolve(json(SHOWN)));
    await prime(deps);
    deps.answer = FAILURES.status500;

    deps.clock = START + LAST_GOOD_MS;
    expect(await brandingFor(ENV, deps)).toStrictEqual(FROM_VARIABLES);
  });

  it("falls back to the variables, or the product name, with no CONVEX_SITE_URL", async () => {
    const deps = fakeDeps(() => Promise.resolve(json(SHOWN)));

    expect(await brandingFor({ APP_NAME: "Acme Records" }, deps)).toEqual(
      FROM_VARIABLES,
    );
    expect(await brandingFor({ CONVEX_SITE_URL: "" }, deps)).toEqual({
      ...FROM_VARIABLES,
      appName: PRODUCT_NAME,
    });
    expect(deps.fetch).not.toHaveBeenCalled();
  });

  it.each([
    "http://happy-otter-123.convex.site",
    "https://happy-otter-123.convex.site/path",
    "https://user:secret@happy-otter-123.convex.site",
    "https://203.0.113.7",
    "not a url",
  ])("never fetches with the invalid CONVEX_SITE_URL %j", async (site) => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const deps = fakeDeps(() => Promise.resolve(json(SHOWN)));

    expect(
      await brandingFor({ ...ENV, CONVEX_SITE_URL: site }, deps),
    ).toStrictEqual(FROM_VARIABLES);
    expect(deps.fetch).not.toHaveBeenCalled();
  });

  it("reads Convex on every request when there is no edge cache", async () => {
    const deps = {
      ...fakeDeps(() => Promise.resolve(json(SHOWN))),
      cache: null,
    };

    expect(await brandingFor(ENV, deps)).toStrictEqual(BRANDED);
    expect(await brandingFor(ENV, deps)).toStrictEqual(BRANDED);
    expect(deps.fetch).toHaveBeenCalledTimes(2);
  });

  it("answers from Convex when the edge cache fails", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const deps = fakeDeps(() => Promise.resolve(json(SHOWN)));
    deps.cache = {
      match: () => Promise.reject(new Error("cache down")),
      put: () => Promise.reject(new Error("cache down")),
    };

    expect(await brandingFor(ENV, deps)).toStrictEqual(BRANDED);
  });

  it("ignores a cached copy that no longer fits the public schema", async () => {
    const deps = fakeDeps(() => Promise.resolve(json(SHOWN)));
    await prime(deps);
    for (const [key] of deps.stored)
      deps.stored.set(
        key,
        JSON.stringify({ savedAt: START, branding: { x: 1 } }),
      );
    deps.answer = () =>
      Promise.resolve(json({ schemaVersion: 1, accent: "navy" }));

    expect((await brandingFor(ENV, deps)).accent).toBe("navy");
  });
});

describe("readBranding", () => {
  it("names Convex for a new read and for its 60 s fresh copy", async () => {
    const deps = fakeDeps(() => Promise.resolve(json(SHOWN)));

    expect(await readBranding(ENV, deps)).toStrictEqual({
      branding: BRANDED,
      source: "convex",
    });
    await Promise.all(deps.pending);
    deps.answer = FAILURES.status500;
    vi.spyOn(console, "warn").mockImplementation(() => {});

    expect((await readBranding(ENV, deps)).source).toBe("convex");
  });

  it("names the last good copy once the fresh one has run out and Convex fails", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const deps = fakeDeps(() => Promise.resolve(json(SHOWN)));
    await prime(deps);
    deps.clock = START + FRESH_MS;
    deps.answer = FAILURES.status500;

    expect(await readBranding(ENV, deps)).toStrictEqual({
      branding: BRANDED,
      source: "last-good",
    });
  });

  it("names the variables when Convex fails with no copy, or no site is set", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const deps = fakeDeps(FAILURES.status500);

    expect(await readBranding(ENV, deps)).toStrictEqual({
      branding: FROM_VARIABLES,
      source: "variables",
    });
    expect((await readBranding({ APP_NAME: "A" }, deps)).source).toBe(
      "variables",
    );
  });
});

describe("readPublicBranding", () => {
  it("gives up on a hanging Convex after 1.5 s and aborts the request", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    let signal: AbortSignal | undefined;
    const deps = fakeDeps((init) => {
      signal = init.signal ?? undefined;
      return new Promise<Response>(() => {});
    });
    let settled = false;
    const read = readPublicBranding(SITE, deps).then((branding) => {
      settled = true;
      return branding;
    });

    await vi.advanceTimersByTimeAsync(1_499);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await read).toBeNull();
    expect(signal?.aborted).toBe(true);
  });

  it("gives up on a body that never ends after 1.5 s", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const endless = new ReadableStream({ start() {} });
    const deps = fakeDeps(() =>
      Promise.resolve(new Response(endless, { headers: JSON_TYPE })),
    );
    const read = readPublicBranding(SITE, deps);

    await vi.advanceTimersByTimeAsync(1_500);
    expect(await read).toBeNull();
  });
});

interface FakeDeps extends BrandingDeps {
  fetch: ReturnType<typeof vi.fn<BrandingDeps["fetch"]>>;
  answer: (init: RequestInit) => Promise<Response>;
  clock: number;
  stored: Map<string, string>;
  pending: Promise<unknown>[];
}

function fakeDeps(answer: FakeDeps["answer"]): FakeDeps {
  const stored = new Map<string, string>();
  const deps: FakeDeps = {
    answer,
    clock: START,
    stored,
    fetch: vi.fn((_url: string, init: RequestInit) => deps.answer(init)),
    cache: {
      match: async (key: RequestInfo | URL) => {
        const body = stored.get(String(key));
        return body === undefined ? undefined : new Response(body);
      },
      put: async (key: RequestInfo | URL, response: Response) => {
        stored.set(String(key), await response.text());
      },
    },
    now: () => deps.clock,
    pending: [],
    waitUntil: (work) => deps.pending.push(work),
  };
  return deps;
}

// A read whose cache writes have finished, as waitUntil guarantees.
async function prime(deps: FakeDeps): Promise<void> {
  await brandingFor(ENV, deps);
  await Promise.all(deps.pending);
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: JSON_TYPE });
}
