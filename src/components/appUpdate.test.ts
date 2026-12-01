/**
 * Responsibility: Pins the app update's check and apply: a check waits until
 *   the version it finds is offered, and stops listening for one that fails
 *   to install; applying tells the caller once the new version controls the
 *   page, and the page reloads even when it never does or the apply hangs.
 * Layer: Test. Vitest suite over a fake service-worker registration; never
 *   shipped in the build.
 * Dependencies: src/components/appUpdate.tsx, vitest.
 */
// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type FakeWorker = EventTarget & {
  state: string;
  /** The listeners added to it and not removed. */
  listeners: Set<unknown>;
};

interface FakeRegistration {
  installing: FakeWorker | null;
  waiting: FakeWorker | null;
  update: () => Promise<void>;
}

// Each test starts from a fresh module, as a page load does.
beforeEach(() => vi.resetModules());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("checkForAppUpdate", () => {
  it("waits until the version the check finds has installed and is offered", async () => {
    const registration = registrationFinding({ newerVersion: true });
    vi.stubGlobal("navigator", serviceWorkerWith(registration));
    const { checkForAppUpdate, offerAppUpdate } = await import("./appUpdate");

    const check = checkForAppUpdate();
    expect(await stateOf(check)).toBe("pending");
    finishInstall(registration);
    expect(await stateOf(check)).toBe("pending");
    offerAppUpdate(async () => {});
    expect(await stateOf(check)).toBe("resolved");
  });

  it("waits until a version that already waits is offered", async () => {
    const registration = registrationFinding({ newerVersion: false });
    registration.waiting = fakeWorker("installed");
    vi.stubGlobal("navigator", serviceWorkerWith(registration));
    const { checkForAppUpdate, offerAppUpdate } = await import("./appUpdate");

    const check = checkForAppUpdate();
    expect(await stateOf(check)).toBe("pending");
    offerAppUpdate(async () => {});
    expect(await stateOf(check)).toBe("resolved");
  });

  it("settles at once when the server has no newer version", async () => {
    const registration = registrationFinding({ newerVersion: false });
    vi.stubGlobal("navigator", serviceWorkerWith(registration));
    const { checkForAppUpdate } = await import("./appUpdate");

    expect(await stateOf(checkForAppUpdate())).toBe("resolved");
  });

  it("settles at once when an update was offered before the check", async () => {
    const registration = registrationFinding({ newerVersion: false });
    registration.waiting = fakeWorker("installed");
    vi.stubGlobal("navigator", serviceWorkerWith(registration));
    const { checkForAppUpdate, offerAppUpdate } = await import("./appUpdate");
    offerAppUpdate(async () => {});

    expect(await stateOf(checkForAppUpdate())).toBe("resolved");
  });

  // Workbox offers an older version again 200 ms after it installs, so a press
  // in that window, while a newer version installs, must not apply the older
  // one.
  it("keeps waiting when an older version is offered again while the version it found installs", async () => {
    const registration = registrationFinding({ newerVersion: true });
    registration.waiting = fakeWorker("installed");
    vi.stubGlobal("navigator", serviceWorkerWith(registration));
    const { checkForAppUpdate, offerAppUpdate } = await import("./appUpdate");
    offerAppUpdate(async () => {});

    const check = checkForAppUpdate();
    expect(await stateOf(check)).toBe("pending");
    offerAppUpdate(async () => {});
    expect(await stateOf(check)).toBe("pending");
  });

  // vite-plugin-pwa's apply activates whichever version waits, so an offer
  // made for an older one applies the version found, on a page that is never
  // offered it (one left open across two deploys).
  it("settles once the version it found waits, on an offer made for an older one", async () => {
    const registration = registrationFinding({ newerVersion: true });
    registration.waiting = fakeWorker("installed");
    vi.stubGlobal("navigator", serviceWorkerWith(registration));
    const { checkForAppUpdate, offerAppUpdate } = await import("./appUpdate");
    offerAppUpdate(async () => {});

    const check = checkForAppUpdate();
    expect(await stateOf(check)).toBe("pending");
    finishInstall(registration);
    expect(await stateOf(check)).toBe("resolved");
  });

  // Reload now bounds the wait for a version that never waits; once it has
  // failed to install, nothing is left listening for it, press after press.
  it("stops listening once the version it found fails to install, and still never settles", async () => {
    const registration = registrationFinding({ newerVersion: true });
    vi.stubGlobal("navigator", serviceWorkerWith(registration));
    const { checkForAppUpdate, offerAppUpdate } = await import("./appUpdate");

    const check = checkForAppUpdate();
    expect(await stateOf(check)).toBe("pending");
    const found = registration.installing!;
    expect(found.listeners.size).toBe(1);
    failInstall(registration);
    expect(found.listeners.size).toBe(0);
    const reads = countStateReads(found);
    offerAppUpdate(async () => {});
    expect(reads()).toBe(0);
    expect(await stateOf(check)).toBe("pending");
  });

  it("fails when the server cannot be reached", async () => {
    const registration = registrationFinding({ newerVersion: false });
    registration.update = () => Promise.reject(new TypeError("offline"));
    vi.stubGlobal("navigator", serviceWorkerWith(registration));
    const { checkForAppUpdate } = await import("./appUpdate");

    expect(await stateOf(checkForAppUpdate())).toBe("rejected");
  });

  it("settles at once without a service worker", async () => {
    vi.stubGlobal("navigator", {});
    const { checkForAppUpdate } = await import("./appUpdate");
    expect(await stateOf(checkForAppUpdate())).toBe("resolved");

    vi.stubGlobal("navigator", serviceWorkerWith(undefined));
    expect(await stateOf(checkForAppUpdate())).toBe("resolved");
  });
});

describe("applyWaitingUpdate", () => {
  it("applies the offered update, and reloads anyway if the new version never takes control", async () => {
    vi.useFakeTimers();
    const reload = vi.fn();
    vi.stubGlobal("location", { reload });
    const { applyWaitingUpdate, offerAppUpdate } = await import("./appUpdate");
    const apply = vi.fn(async () => {});
    offerAppUpdate(apply);

    await expect(applyWaitingUpdate()).resolves.toBe(true);
    expect(apply).toHaveBeenCalledOnce();
    expect(reload).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(4_000);
    expect(reload).toHaveBeenCalledOnce();
  });

  it("reloads after 4 000 ms even when applying the update hangs", async () => {
    vi.useFakeTimers();
    const reload = vi.fn();
    vi.stubGlobal("location", { reload });
    const { applyWaitingUpdate, offerAppUpdate } = await import("./appUpdate");
    offerAppUpdate(() => new Promise(() => {}));

    void applyWaitingUpdate();
    await vi.advanceTimersByTimeAsync(3_999);
    expect(reload).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(reload).toHaveBeenCalledOnce();
  });

  it("tells the caller once, when the new version controls the page", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("location", { reload: vi.fn() });
    const page = serviceWorkerWith(
      registrationFinding({ newerVersion: false }),
    );
    vi.stubGlobal("navigator", page);
    const { applyWaitingUpdate, offerAppUpdate } = await import("./appUpdate");
    offerAppUpdate(async () => {});
    const controlled = vi.fn();

    await applyWaitingUpdate(controlled);
    expect(controlled).not.toHaveBeenCalled();
    page.serviceWorker.dispatchEvent(new Event("controllerchange"));
    page.serviceWorker.dispatchEvent(new Event("controllerchange"));
    expect(controlled).toHaveBeenCalledOnce();
  });

  it("never tells the caller once the backstop has reloaded the old version", async () => {
    vi.useFakeTimers();
    const reload = vi.fn();
    vi.stubGlobal("location", { reload });
    const page = serviceWorkerWith(
      registrationFinding({ newerVersion: false }),
    );
    vi.stubGlobal("navigator", page);
    const { applyWaitingUpdate, offerAppUpdate } = await import("./appUpdate");
    offerAppUpdate(async () => {});
    const controlled = vi.fn();

    await applyWaitingUpdate(controlled);
    await vi.advanceTimersByTimeAsync(4_000);
    expect(reload).toHaveBeenCalledOnce();
    page.serviceWorker.dispatchEvent(new Event("controllerchange"));
    expect(controlled).not.toHaveBeenCalled();
  });

  it("does nothing when no update is offered", async () => {
    vi.useFakeTimers();
    const reload = vi.fn();
    vi.stubGlobal("location", { reload });
    const { applyWaitingUpdate } = await import("./appUpdate");

    await expect(applyWaitingUpdate()).resolves.toBe(false);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(reload).not.toHaveBeenCalled();
  });
});

// The browser's update() resolves once a newer version starts installing,
// long before it waits (the install downloads the whole shell).
function registrationFinding(options: {
  newerVersion: boolean;
}): FakeRegistration {
  const registration: FakeRegistration = {
    installing: null,
    waiting: null,
    update: async () => {
      if (options.newerVersion) registration.installing = fakeWorker();
    },
  };
  return registration;
}

function fakeWorker(state = "installing"): FakeWorker {
  const worker = Object.assign(new EventTarget(), {
    state,
    listeners: new Set<unknown>(),
  });
  const add = worker.addEventListener.bind(worker);
  const remove = worker.removeEventListener.bind(worker);
  worker.addEventListener = (...args: Parameters<typeof add>) => {
    worker.listeners.add(args[1]);
    add(...args);
  };
  worker.removeEventListener = (...args: Parameters<typeof remove>) => {
    worker.listeners.delete(args[1]);
    remove(...args);
  };
  return worker;
}

// The browser moves the installed version to `waiting`, then tells it.
function finishInstall(registration: FakeRegistration): void {
  const found = registration.installing!;
  registration.installing = null;
  registration.waiting = found;
  found.state = "installed";
  found.dispatchEvent(new Event("statechange"));
}

// The browser drops a version whose install failed, then tells it.
function failInstall(registration: FakeRegistration): void {
  const found = registration.installing!;
  registration.installing = null;
  found.state = "redundant";
  found.dispatchEvent(new Event("statechange"));
}

// How often anything looks at the worker's state from now on: a check still
// listening for the version would, at every offer.
function countStateReads(worker: FakeWorker): () => number {
  let reads = 0;
  const state = worker.state;
  Object.defineProperty(worker, "state", {
    get: () => {
      reads += 1;
      return state;
    },
  });
  return () => reads;
}

// The container is where the browser announces a new controlling worker.
function serviceWorkerWith(registration: FakeRegistration | undefined) {
  const serviceWorker = Object.assign(new EventTarget(), {
    getRegistration: async () => registration,
  });
  return { serviceWorker };
}

async function stateOf(
  promise: Promise<unknown>,
): Promise<"pending" | "resolved" | "rejected"> {
  let state: "pending" | "resolved" | "rejected" = "pending";
  promise.then(
    () => (state = "resolved"),
    () => (state = "rejected"),
  );
  await new Promise((resolve) => setTimeout(resolve, 0));
  return state;
}
