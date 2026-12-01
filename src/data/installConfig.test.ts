/**
 * Responsibility: Pins the install config's start-up: the stored copy first,
 *   the first-load fetch, and which failures read as offline or invalid.
 * Layer: Test. Vitest suite over memory storage and a stubbed fetch; never
 *   shipped in the build.
 * Dependencies: src/data/installConfig.ts, src/domain/installConfig.ts.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  INSTALL_CONFIG_KEY,
  defaultInstallConfigDeps,
  outboxNamespaceOf,
  startInstallConfig,
  type InstallConfigDeps,
} from "./installConfig";
import {
  CONVEX_URL_REQUIRED,
  type InstallConfig,
} from "../domain/installConfig";
import { PRODUCT_NAME } from "../domain/productIdentity";

const STORED_CONFIG: InstallConfig = {
  schemaVersion: 1,
  convexUrl: "https://stored-otter-123.convex.cloud",
  demo: "off",
  environment: "production",
  appName: "Hangar Records",
  iconsVersion: "default",
};
const STORED_TEXT = JSON.stringify(STORED_CONFIG);
// What a newer Worker might serve: a field this release does not know, which
// the stored copy keeps so a newer release sharing the storage still sees it.
const SERVER_TEXT = '{"schemaVersion":1,"demo":"offered","mapTiles":true}';
const SERVER_CONFIG: InstallConfig = {
  schemaVersion: 1,
  demo: "offered",
  environment: "production",
  appName: PRODUCT_NAME,
  iconsVersion: "default",
};
const OTHER_BACKEND_TEXT =
  '{"schemaVersion":1,"convexUrl":"https://other-heron-456.convex.cloud"}';
const OTHER_BACKEND_CONFIG: InstallConfig = {
  schemaVersion: 1,
  convexUrl: "https://other-heron-456.convex.cloud",
  demo: "off",
  environment: "production",
  appName: PRODUCT_NAME,
  iconsVersion: "default",
};
// Cloudflare's own 500 when a Worker throws: not the Worker's settings error.
const WORKER_THREW_PAGE =
  "<!DOCTYPE html><title>Worker threw exception | Cloudflare</title>" +
  "<h1>Error 1101</h1>";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("startInstallConfig", () => {
  it("boots from the stored copy without fetching or waiting", async () => {
    const storage = memoryStorage({ [INSTALL_CONFIG_KEY]: STORED_TEXT });
    const deps = depsFor(storage, () => answer(200, SERVER_TEXT));
    const onWaiting = vi.fn();

    const result = await startInstallConfig(deps, onWaiting);

    expect(result).toEqual({
      status: "ready",
      held: { config: STORED_CONFIG, stored: STORED_TEXT },
    });
    expect(deps.fetchConfig).not.toHaveBeenCalled();
    expect(onWaiting).not.toHaveBeenCalled();
  });

  it.each(["{", '{"schemaVersion":2}'])(
    "treats the stored copy %s as none and fetches",
    async (copy) => {
      const storage = memoryStorage({ [INSTALL_CONFIG_KEY]: copy });
      const deps = depsFor(storage, () => answer(200, SERVER_TEXT));

      const result = await startInstallConfig(deps);

      expect(result).toEqual({
        status: "ready",
        held: { config: SERVER_CONFIG, stored: SERVER_TEXT },
      });
      expect(deps.fetchConfig).toHaveBeenCalledTimes(1);
      expect(storage.items.get(INSTALL_CONFIG_KEY)).toBe(SERVER_TEXT);
    },
  );

  it("on a first load, calls onWaiting once while it fetches and stores the server's exact text before it resolves", async () => {
    const storage = memoryStorage();
    let respond = (_response: Response) => {};
    const deps = depsFor(
      storage,
      () => new Promise<Response>((resolve) => (respond = resolve)),
    );
    const onWaiting = vi.fn();

    const start = startInstallConfig(deps, onWaiting);
    await Promise.resolve();
    expect(onWaiting).toHaveBeenCalledTimes(1);
    respond(new Response(SERVER_TEXT));
    const result = await start;

    expect(result).toEqual({
      status: "ready",
      held: { config: SERVER_CONFIG, stored: SERVER_TEXT },
    });
    expect(storage.items.get(INSTALL_CONFIG_KEY)).toBe(SERVER_TEXT);
    expect(onWaiting).toHaveBeenCalledTimes(1);
  });

  it("is offline when the fetch fails, and stores nothing", async () => {
    const storage = memoryStorage();
    const deps = depsFor(storage, () =>
      Promise.reject(new TypeError("Failed to fetch")),
    );

    expect(await startInstallConfig(deps)).toEqual({ status: "offline" });
    expect(storage.items.size).toBe(0);
  });

  it("is offline once 10 000 ms pass without an answer, and aborts the fetch", async () => {
    vi.useFakeTimers();
    let signal: AbortSignal | undefined;
    const deps = depsFor(memoryStorage(), (given) => {
      signal = given;
      return new Promise<Response>(() => {});
    });
    let settled = false;

    const start = startInstallConfig(deps).finally(() => (settled = true));
    await vi.advanceTimersByTimeAsync(9_999);
    expect(settled).toBe(false);
    expect(signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);

    expect(await start).toEqual({ status: "offline" });
    expect(signal?.aborted).toBe(true);
  });

  // Review Focus 5: a missing Worker route, the free plan's rate limit, a
  // gateway failure or Cloudflare's page for a Worker that threw must offer
  // Try again, never "needs attention".
  it.each([
    [404, "Not found"],
    [429, "Error 1015: You are being rate limited"],
    [502, "Bad gateway"],
    [500, WORKER_THREW_PAGE],
    [503, "This install's settings are not valid."],
  ])(
    "is offline when /config.json answers %i with %s",
    async (status, body) => {
      const storage = memoryStorage();
      const deps = depsFor(storage, () => answer(status, body));

      expect(await startInstallConfig(deps)).toEqual({ status: "offline" });
      expect(storage.items.size).toBe(0);
    },
  );

  it.each([
    [
      500,
      "This install's settings are not valid.",
      "/config.json answered 500.",
    ],
    [200, '{"schemaVersion":1}', `convexUrl: ${CONVEX_URL_REQUIRED}`],
    [200, "<!doctype html><title>Sign in</title>", "/config.json is not JSON."],
  ])(
    "is invalid when /config.json answers %i with %s, and stores nothing",
    async (status, body, problem) => {
      const storage = memoryStorage();
      const deps = depsFor(storage, () => answer(status, body));

      expect(await startInstallConfig(deps)).toEqual({
        status: "invalid",
        problem,
      });
      expect(storage.items.size).toBe(0);
    },
  );

  // Review Focus 5: blocked storage must never block the start.
  it.each([
    ["no storage", null],
    ["a storage that refuses writes", refusingStorage("setItem")],
    ["a storage that refuses reads", refusingStorage("getItem")],
  ])(
    "with %s, boots and fetches again at every start, storing nothing",
    async (_, storage) => {
      const fetchConfig = vi.fn(() => answer(200, SERVER_TEXT));
      const deps: InstallConfigDeps = { storage: () => storage, fetchConfig };
      const ready = {
        status: "ready",
        held: { config: SERVER_CONFIG, stored: null },
      };

      expect(await startInstallConfig(deps)).toEqual(ready);
      expect(await startInstallConfig(deps)).toEqual(ready);
      expect(fetchConfig).toHaveBeenCalledTimes(2);
      expect(storage?.items.size ?? 0).toBe(0);
    },
  );

  // Writing after a read that threw would switch the device's backend with
  // entries still waiting under the stored one.
  it("never writes over a stored copy it could not read", async () => {
    const storage = memoryStorage({ [INSTALL_CONFIG_KEY]: STORED_TEXT });
    const read = storage.getItem;
    storage.getItem = vi
      .fn(read)
      .mockImplementationOnce(() => refuse("getItem"));
    const deps = depsFor(storage, () => answer(200, OTHER_BACKEND_TEXT));

    expect(await startInstallConfig(deps)).toEqual({
      status: "ready",
      held: { config: OTHER_BACKEND_CONFIG, stored: null },
    });
    expect(storage.items.get(INSTALL_CONFIG_KEY)).toBe(STORED_TEXT);
    expect(await startInstallConfig(deps)).toEqual({
      status: "ready",
      held: { config: STORED_CONFIG, stored: STORED_TEXT },
    });
    expect(deps.fetchConfig).toHaveBeenCalledTimes(1);
  });

  it("boots when storage cannot be reached to store the copy", async () => {
    const storage = memoryStorage();
    const reach = vi
      .fn<InstallConfigDeps["storage"]>()
      .mockReturnValueOnce(storage)
      .mockImplementation(() => refuse("localStorage"));
    const deps = {
      storage: reach,
      fetchConfig: () => answer(200, SERVER_TEXT),
    };

    expect(await startInstallConfig(deps)).toEqual({
      status: "ready",
      held: { config: SERVER_CONFIG, stored: null },
    });
    expect(reach).toHaveBeenCalledTimes(2);
  });
});

describe("outboxNamespaceOf", () => {
  it("names the live backend's namespace, or the demo's when there is none", () => {
    expect(outboxNamespaceOf(STORED_CONFIG)).toBe(
      "live:https://stored-otter-123.convex.cloud",
    );
    expect(outboxNamespaceOf({ ...SERVER_CONFIG, demo: "offered" })).toBe(
      "demo",
    );
    expect(outboxNamespaceOf({ ...SERVER_CONFIG, demo: "only" })).toBe("demo");
  });
});

describe("defaultInstallConfigDeps", () => {
  it("fetches /config.json past the HTTP cache", async () => {
    const fetch = vi.fn(() => answer(200, SERVER_TEXT));
    vi.stubGlobal("fetch", fetch);
    const { signal } = new AbortController();

    await defaultInstallConfigDeps.fetchConfig(signal);

    expect(fetch).toHaveBeenCalledWith("/config.json", {
      cache: "no-store",
      signal,
    });
  });

  it("gives the browser's localStorage", () => {
    const storage = memoryStorage();
    vi.stubGlobal("localStorage", storage);

    expect(defaultInstallConfigDeps.storage()).toBe(storage);
  });

  it("gives no storage when the browser blocks it", () => {
    const original = Object.getOwnPropertyDescriptor(
      globalThis,
      "localStorage",
    );
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      get() {
        throw new DOMException("Access is denied", "SecurityError");
      },
    });
    try {
      expect(defaultInstallConfigDeps.storage()).toBeNull();
    } finally {
      if (original) Object.defineProperty(globalThis, "localStorage", original);
      else Reflect.deleteProperty(globalThis, "localStorage");
    }
  });
});

function answer(status: number, body: string): Promise<Response> {
  return Promise.resolve(new Response(body, { status }));
}

function depsFor(
  storage: ReturnType<typeof memoryStorage>,
  fetchConfig: (signal: AbortSignal) => Promise<Response>,
) {
  return { storage: () => storage, fetchConfig: vi.fn(fetchConfig) };
}

function memoryStorage(entries: Record<string, string> = {}) {
  const items = new Map(Object.entries(entries));
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, text: string) => void items.set(key, text),
    removeItem: (key: string) => void items.delete(key),
  };
}

function refusingStorage(refused: "getItem" | "setItem") {
  const storage = memoryStorage();
  storage[refused] = () => refuse(refused);
  return storage;
}

function refuse(access: string): never {
  throw new DOMException(`${access} is not allowed.`, "SecurityError");
}
