/**
 * Responsibility: Pins Reload now for an install change: a waiting app update
 *   is applied instead of a plain reload, a backend change is requested only
 *   after a check that finished, a check that hangs or fails never stops the
 *   reload, and a reload that does not happen takes its request back.
 * Layer: Test. Vitest suite over memory storage, a fake update check or
 *   service-worker registration, the real loader and fake timers; never
 *   shipped in the build.
 * Dependencies: src/components/installReload.ts, src/components/appUpdate.tsx,
 *   src/data/installConfig.ts, src/domain/installConfig.ts, vitest.
 */
// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ADOPT_REQUEST_KEY,
  INSTALL_CONFIG_KEY,
  NEXT_INSTALL_CONFIG_KEY,
  requestAdoption,
  startInstallConfig,
} from "../data/installConfig";
import { installConfigSchema } from "../domain/installConfig";

const ACTIVE = installConfigSchema.parse({
  schemaVersion: 1,
  convexUrl: "https://active.convex.cloud",
});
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

  it("requests adoption once the check is done, right before reloading or once the new version controls the page, only for a namespace change", async () => {
    const page = controlledPage({ newerVersion: false });
    vi.stubGlobal("navigator", page);
    const { reloadForInstallChange } = await import("./installReload");
    const { offerAppUpdate } = await import("./appUpdate");
    const seen: (string | null)[] = [];
    const record = () => void seen.push(requested());
    const deps = { checkForUpdate: async () => record(), reload: record };

    await reloadForInstallChange(
      NEXT,
      { namespaceChange: true, override: false },
      deps,
    );
    session.items.clear();
    await reloadForInstallChange(
      NEXT,
      { namespaceChange: false, override: true },
      deps,
    );
    offerAppUpdate(async () => {
      record();
      takeControl(page);
      record();
    });
    await reloadForInstallChange(
      NEXT,
      { namespaceChange: true, override: false },
      deps,
    );

    const request = requestFor({ override: false });
    expect(seen).toEqual([null, request, null, null, null, null, request]);
  });

  // An override adopts over whatever waits, so it exists only once the check
  // has finished, and for as short a time as possible before the reload.
  it("writes an administrator's override only after the check, right before the reload", async () => {
    const { reloadForInstallChange } = await import("./installReload");
    const seen: (string | null)[] = [];
    const record = () => void seen.push(requested());
    const slowCheck = async () => {
      record();
      await new Promise((resolve) => setTimeout(resolve, 3_000));
      record();
    };

    const done = reloadForInstallChange(
      NEXT,
      { namespaceChange: true, override: true },
      { checkForUpdate: slowCheck, reload: record },
    );
    await vi.advanceTimersByTimeAsync(3_000);
    await done;

    expect(seen).toEqual([null, null, requestFor({ override: true })]);
  });

  // Review I1: the reload goes through the old service worker while the new
  // one installs, so the next start would adopt on a shell whose CSP may
  // block the new backend. It keeps the change waiting for one more press.
  it("reloads without an adoption request while the newest version still installs at 5 000 ms, so the next start keeps the active copy", async () => {
    vi.stubGlobal("navigator", controlledPage({ newerVersion: true }));
    const { reloadForInstallChange, takeUnfinishedReload } =
      await import("./installReload");
    const { offerAppUpdate } = await import("./appUpdate");
    const apply = vi.fn(async () => {});
    setTimeout(() => offerAppUpdate(apply), 6_500);

    const done = reloadForInstallChange(NEXT, {
      namespaceChange: true,
      override: false,
    });
    await vi.advanceTimersByTimeAsync(5_000);
    await done;

    expect(pageReload).toHaveBeenCalledOnce();
    expect(apply).not.toHaveBeenCalled();
    expect(requested()).toBeNull();
    expect(takeUnfinishedReload()).toBe(true);
    expect(takeUnfinishedReload()).toBe(false);
    expect(await nextStart()).toMatchObject({
      held: { config: ACTIVE },
      waiting: { next: NEXT, reason: "not-requested" },
    });
  });

  it("applies an update offered at 4 900 ms, and the next start adopts", async () => {
    const page = controlledPage({ newerVersion: true });
    vi.stubGlobal("navigator", page);
    const { reloadForInstallChange, takeUnfinishedReload } =
      await import("./installReload");
    const { offerAppUpdate } = await import("./appUpdate");
    const apply = vi.fn(
      async () => void setTimeout(() => takeControl(page), 100),
    );
    setTimeout(() => {
      finishInstall(page);
      offerAppUpdate(apply);
    }, 4_900);

    const done = reloadForInstallChange(NEXT, {
      namespaceChange: true,
      override: false,
    });
    await vi.advanceTimersByTimeAsync(4_900);
    await done;
    await vi.advanceTimersByTimeAsync(100);

    expect(apply).toHaveBeenCalledOnce();
    expect(pageReload).not.toHaveBeenCalled();
    expect(requested()).toBe(requestFor({ override: false }));
    expect(takeUnfinishedReload()).toBe(false);
    expect(await nextStart()).toMatchObject({ held: { config: NEXT } });
  });

  // The backstop's reload goes through the old worker, so the next start
  // would adopt on the old shell: whatever happens later, nothing is asked.
  for (const { name, apply } of [
    { name: "ignores SKIP_WAITING", apply: (_page: Page) => {} },
    // A slow "activate" handler still changes the controller at once; what
    // holds control back past the backstop is the old worker, busy with work
    // in flight.
    {
      name: "takes control only after the backstop, held back by the old one",
      apply: (page: Page) => void setTimeout(() => takeControl(page), 5_000),
    },
  ])
    it(`never requests adoption when the waiting worker ${name}, so the next start keeps the active copy`, async () => {
      const page = controlledPage({ newerVersion: true });
      vi.stubGlobal("navigator", page);
      const { reloadForInstallChange, takeUnfinishedReload } =
        await import("./installReload");
      const { offerAppUpdate } = await import("./appUpdate");
      setTimeout(() => {
        finishInstall(page);
        offerAppUpdate(async () => apply(page));
      }, 1_000);

      void reloadForInstallChange(NEXT, {
        namespaceChange: true,
        override: false,
      });
      await vi.advanceTimersByTimeAsync(5_000);
      expect(pageReload).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(2_000);

      expect(requested()).toBeNull();
      expect(takeUnfinishedReload()).toBe(true);
      expect(await nextStart()).toMatchObject({
        held: { config: ACTIVE },
        waiting: { next: NEXT, reason: "not-requested" },
      });
    });

  // Review m4: an update offered and dismissed after an earlier deploy may
  // predate the CSP that lists the new backend; only the newest counts.
  it("applies the newest version, not one offered before, on a page left open across two deploys", async () => {
    const page = controlledPage({ newerVersion: true });
    const older = fakeWorker("installed");
    page.registration.waiting = older;
    vi.stubGlobal("navigator", page);
    const { reloadForInstallChange } = await import("./installReload");
    const { offerAppUpdate } = await import("./appUpdate");
    const activated: FakeWorker[] = [];
    offerAppUpdate(updateSW(page, activated));
    setTimeout(() => {
      finishInstall(page);
      offerAppUpdate(updateSW(page, activated));
    }, 2_000);

    const done = reloadForInstallChange(NEXT, {
      namespaceChange: true,
      override: false,
    });
    await vi.advanceTimersByTimeAsync(2_000);
    await done;

    expect(activated).toHaveLength(1);
    expect(activated[0]).not.toBe(older);
    expect(activated[0]).toBe(page.registration.waiting);
    expect(requested()).toBe(requestFor({ override: false }));
  });

  // Review Q10: Workbox offers an older version again 200 ms after it
  // installs. A press in that window, while a newer version installs, must
  // apply the newer one, even when the page is never offered it.
  it("never applies an older version offered again while the newest installs, and the next start adopts on the newest", async () => {
    const page = controlledPage({ newerVersion: true });
    const older = fakeWorker("installed");
    page.registration.waiting = older;
    vi.stubGlobal("navigator", page);
    const { reloadForInstallChange } = await import("./installReload");
    const { offerAppUpdate } = await import("./appUpdate");
    const activated: FakeWorker[] = [];
    offerAppUpdate(updateSW(page, activated));
    setTimeout(() => offerAppUpdate(updateSW(page, activated)), 200);
    setTimeout(() => finishInstall(page), 2_000);

    const done = reloadForInstallChange(NEXT, {
      namespaceChange: true,
      override: false,
    });
    await vi.advanceTimersByTimeAsync(2_000);
    await done;

    expect(activated).toHaveLength(1);
    expect(activated[0]).not.toBe(older);
    expect(activated[0]).toBe(page.registration.waiting);
    expect(pageReload).not.toHaveBeenCalled();
    expect(await nextStart()).toMatchObject({ held: { config: NEXT } });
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

  it("a failed update check, such as one offline, still reloads, without an adoption request", async () => {
    const { reloadForInstallChange, takeUnfinishedReload } =
      await import("./installReload");
    const reload = vi.fn();
    const writes = vi.spyOn(session, "setItem");

    await reloadForInstallChange(
      NEXT,
      { namespaceChange: true, override: false },
      {
        checkForUpdate: () => Promise.reject(new TypeError("offline")),
        reload,
      },
    );

    expect(reload).toHaveBeenCalledOnce();
    expect(requested()).toBeNull();
    expect(writes).toHaveBeenCalledOnce();
    expect(takeUnfinishedReload()).toBe(true);
  });

  it("forgets an unfinished press once a later press finishes its check", async () => {
    const { reloadForInstallChange, takeUnfinishedReload } =
      await import("./installReload");
    const change = { namespaceChange: true, override: false };
    const offline = () => Promise.reject(new TypeError("offline"));

    await reloadForInstallChange(NEXT, change, {
      checkForUpdate: offline,
      reload: () => {},
    });
    await reloadForInstallChange(NEXT, change, {
      checkForUpdate: async () => {},
      reload: () => {},
    });

    expect(takeUnfinishedReload()).toBe(false);
    expect(requested()).toBe(requestFor({ override: false }));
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

describe("a reload that does not happen", () => {
  // Review m2: an unsaved-changes prompt answered "Stay" cancels the reload
  // and leaves this page as it was. A request left behind, an override above
  // all, would adopt at some later reload over whatever was queued since.
  it("takes back an administrator's override once the page is still here after the reload", async () => {
    const { reloadForInstallChange, RELOAD_CANCELLED_AFTER_MS } =
      await import("./installReload");

    await reloadForInstallChange(
      NEXT,
      { namespaceChange: true, override: true },
      { checkForUpdate: async () => {}, reload: () => {} },
    );
    expect(requested()).toBe(requestFor({ override: true }));
    await vi.advanceTimersByTimeAsync(RELOAD_CANCELLED_AFTER_MS - 1);
    expect(requested()).toBe(requestFor({ override: true }));
    await vi.advanceTimersByTimeAsync(1);

    expect(requested()).toBeNull();
    expect(await nextStart()).toMatchObject({
      held: { config: ACTIVE },
      waiting: { next: NEXT, reason: "not-requested" },
    });
  });

  it("takes back a request written once the new version took control, when the reload that follows is cancelled", async () => {
    const page = controlledPage({ newerVersion: false });
    vi.stubGlobal("navigator", page);
    const { reloadForInstallChange, RELOAD_CANCELLED_AFTER_MS } =
      await import("./installReload");
    const { offerAppUpdate } = await import("./appUpdate");
    offerAppUpdate(async () => void setTimeout(() => takeControl(page), 100));

    await reloadForInstallChange(
      NEXT,
      { namespaceChange: true, override: true },
      { checkForUpdate: async () => {}, reload: () => {} },
    );
    await vi.advanceTimersByTimeAsync(100);
    expect(requested()).toBe(requestFor({ override: true }));
    await vi.advanceTimersByTimeAsync(RELOAD_CANCELLED_AFTER_MS);

    expect(requested()).toBeNull();
  });

  it("keeps a request written when the new version took control at 3 900 ms through a 5 s reload", async () => {
    const controlTakenAt = 3_900;
    const slowReload = 5_000;
    const page = controlledPage({ newerVersion: false });
    vi.stubGlobal("navigator", page);
    const { reloadForInstallChange } = await import("./installReload");
    const { offerAppUpdate } = await import("./appUpdate");
    offerAppUpdate(
      async () => void setTimeout(() => takeControl(page), controlTakenAt),
    );

    await reloadForInstallChange(
      NEXT,
      { namespaceChange: true, override: false },
      { checkForUpdate: async () => {}, reload: () => {} },
    );
    await vi.advanceTimersByTimeAsync(controlTakenAt + slowReload);

    expect(requested()).toBe(requestFor({ override: false }));
  });

  it("never takes back the request of a later press", async () => {
    const { reloadForInstallChange, RELOAD_CANCELLED_AFTER_MS } =
      await import("./installReload");
    const press = () =>
      reloadForInstallChange(
        NEXT,
        { namespaceChange: true, override: false },
        { checkForUpdate: async () => {}, reload: () => {} },
      );
    const half = RELOAD_CANCELLED_AFTER_MS / 2;

    await press();
    await vi.advanceTimersByTimeAsync(half);
    await press();
    await vi.advanceTimersByTimeAsync(half);
    expect(requested()).toBe(requestFor({ override: false }));
    await vi.advanceTimersByTimeAsync(half);
    expect(requested()).toBeNull();
  });
});

function requested(): string | null {
  return session.getItem(ADOPT_REQUEST_KEY);
}

// The loader's own request, written to a separate store: what the next start
// in this tab reads back.
function requestFor(options: { override: boolean }) {
  const expected = memoryStorage();
  requestAdoption(NEXT, options, { session: () => expected });
  return expected.getItem(ADOPT_REQUEST_KEY);
}

// The next start in this tab, online, with nothing waiting to sync and the
// server serving the waiting copy: only the adoption request decides.
async function nextStart() {
  vi.useRealTimers();
  const storage = memoryStorage();
  storage.setItem(INSTALL_CONFIG_KEY, JSON.stringify(ACTIVE));
  storage.setItem(NEXT_INSTALL_CONFIG_KEY, JSON.stringify(NEXT));
  return startInstallConfig({
    storage: () => storage,
    session: () => session,
    isOnline: () => true,
    fetchConfig: async () => new Response(JSON.stringify(NEXT)),
    unsyncedCounts: async () => new Map(),
    openFlightSessions: () => new Map(),
  });
}

type Page = ReturnType<typeof controlledPage>;
type FakeWorker = EventTarget & { state: string };

// A page a service worker controls. The browser's update() resolves once a
// newer version starts installing; the container announces a new controller.
function controlledPage(options: { newerVersion: boolean }) {
  const registration = {
    installing: null as FakeWorker | null,
    waiting: null as FakeWorker | null,
    update: async () => {
      if (options.newerVersion) registration.installing = fakeWorker();
    },
  };
  const serviceWorker = Object.assign(new EventTarget(), {
    getRegistration: async () => registration,
  });
  return { registration, serviceWorker };
}

function takeControl(page: Page): void {
  page.serviceWorker.dispatchEvent(new Event("controllerchange"));
}

function fakeWorker(state = "installing"): FakeWorker {
  return Object.assign(new EventTarget(), { state });
}

// The browser moves the installed version to `waiting`, then tells it.
function finishInstall(page: Page): void {
  const found = page.registration.installing!;
  page.registration.installing = null;
  page.registration.waiting = found;
  found.state = "installed";
  found.dispatchEvent(new Event("statechange"));
}

// vite-plugin-pwa's updateSW: SKIP_WAITING goes to whichever version waits,
// which then takes control of the page.
function updateSW(page: Page, activated: FakeWorker[]) {
  return async () => {
    activated.push(page.registration.waiting!);
    takeControl(page);
  };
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
