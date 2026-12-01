/**
 * Responsibility: Pins Reload now for an install change: a backend change is
 *   requested first, a waiting app update is applied instead of a plain
 *   reload, and a check that hangs or fails never stops the reload.
 * Layer: Test. Vitest suite over memory session storage, a fake update check
 *   and fake timers; never shipped in the build.
 * Dependencies: src/components/installReload.ts, src/components/appUpdate.tsx,
 *   src/data/installConfig.ts, src/domain/installConfig.ts, vitest.
 */
// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installConfigSchema } from "../domain/installConfig";

const NEXT = installConfigSchema.parse({
  schemaVersion: 1,
  convexUrl: "https://next.convex.cloud",
});

interface MemoryStorage {
  items: Map<string, string>;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

let session: MemoryStorage;
const pageReload = vi.fn();

// Each test starts from a fresh module, as a page load does: an update offered
// in one test must not wait in the next.
beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  session = memoryStorage();
  vi.stubGlobal("sessionStorage", session);
  vi.stubGlobal("location", { reload: pageReload });
  pageReload.mockClear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("reloadForInstallChange", () => {
  // Review M2: a plain reload goes through the old worker, whose shell pins
  // the old CSP, so the new backend would stay blocked.
  it("applies a waiting service-worker update instead of a plain reload", async () => {
    const { reloadForInstallChange } = await import("./installReload");
    const { offerAppUpdate } = await import("./appUpdate");
    const apply = vi.fn(async () => {});
    const reload = vi.fn();

    await reloadForInstallChange(
      NEXT,
      { namespaceChange: true, override: false },
      { checkForUpdate: async () => offerAppUpdate(apply), reload },
    );

    expect(apply).toHaveBeenCalledOnce();
    expect(reload).not.toHaveBeenCalled();
  });

  it("reloads when no update is waiting", async () => {
    const { reloadForInstallChange } = await import("./installReload");
    const reload = vi.fn();

    await reloadForInstallChange(
      NEXT,
      { namespaceChange: false, override: false },
      { checkForUpdate: async () => {}, reload },
    );

    expect(reload).toHaveBeenCalledOnce();
  });

  it("requests adoption before either, only for a namespace change", async () => {
    const { reloadForInstallChange } = await import("./installReload");
    const { offerAppUpdate } = await import("./appUpdate");
    const { ADOPT_REQUEST_KEY } = await import("../data/installConfig");
    const requested = () => session.getItem(ADOPT_REQUEST_KEY);
    const seen: (string | null)[] = [];
    const record = () => void seen.push(requested());

    await reloadForInstallChange(
      NEXT,
      { namespaceChange: true, override: true },
      { checkForUpdate: async () => {}, reload: record },
    );
    session.items.clear();
    await reloadForInstallChange(
      NEXT,
      { namespaceChange: false, override: true },
      { checkForUpdate: async () => {}, reload: record },
    );
    offerAppUpdate(async () => record());
    await reloadForInstallChange(
      NEXT,
      { namespaceChange: true, override: false },
      { checkForUpdate: async () => {}, reload: () => {} },
    );

    expect(seen).toEqual([
      await requestFor({ override: true }),
      null,
      await requestFor({ override: false }),
    ]);
  });

  it("a hung update check still reloads after 5 000 ms", async () => {
    const { reloadForInstallChange } = await import("./installReload");
    const reload = vi.fn();

    const done = reloadForInstallChange(
      NEXT,
      { namespaceChange: true, override: false },
      { checkForUpdate: () => new Promise(() => {}), reload },
    );
    await vi.advanceTimersByTimeAsync(4_999);
    expect(reload).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await done;

    expect(reload).toHaveBeenCalledOnce();
  });

  it("a failed update check, such as one offline, still reloads", async () => {
    const { reloadForInstallChange } = await import("./installReload");
    const reload = vi.fn();

    await reloadForInstallChange(
      NEXT,
      { namespaceChange: false, override: false },
      {
        checkForUpdate: () => Promise.reject(new TypeError("offline")),
        reload,
      },
    );

    expect(reload).toHaveBeenCalledOnce();
  });

  it("reloads the page by default when the browser has no service worker", async () => {
    vi.stubGlobal("navigator", {});
    const { reloadForInstallChange } = await import("./installReload");

    await reloadForInstallChange(NEXT, {
      namespaceChange: false,
      override: false,
    });

    expect(pageReload).toHaveBeenCalledOnce();
  });
});

// The loader's own request, written to a separate store: what the next start
// in this tab reads back.
async function requestFor(options: { override: boolean }) {
  const { ADOPT_REQUEST_KEY, requestAdoption } =
    await import("../data/installConfig");
  const expected = memoryStorage();
  requestAdoption(NEXT, options, { session: () => expected });
  return expected.getItem(ADOPT_REQUEST_KEY);
}

function memoryStorage(): MemoryStorage {
  const items = new Map<string, string>();
  return {
    items,
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
    removeItem: (key) => void items.delete(key),
  };
}
