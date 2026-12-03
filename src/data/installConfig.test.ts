/**
 * Responsibility: Pins the install config's loader: the stored copy first,
 *   the first-load fetch, when a waiting change is adopted, the refresh's
 *   compare-and-set, and how a window learns another one moved on.
 * Layer: Test. Vitest suite over memory storage, a stubbed fetch and
 *   fake-indexeddb; never shipped in the build.
 * Dependencies: src/data/installConfig.ts, src/data/local.ts,
 *   src/domain/installConfig.ts, fake-indexeddb.
 */
import "fake-indexeddb/auto";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import {
  ADOPT_REQUEST_KEY,
  INSTALL_CONFIG_KEY,
  NEXT_INSTALL_CONFIG_KEY,
  changesNamespace,
  classifyChange,
  defaultInstallConfigDeps,
  outboxNamespaceOf,
  refreshInstallConfig,
  requestAdoption,
  startInstallConfig,
  watchInstallConfig,
  type HeldConfig,
  type InstallConfigDeps,
} from "./installConfig";
import { flightSessionsKey } from "./flightSessionDrafts";
import {
  persistOperation,
  removeOperation,
  removePendingPhoto,
  savePendingPhoto,
  unsyncedCounts,
} from "./local";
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
  accent: "cobalt",
};
const STORED_TEXT = JSON.stringify(STORED_CONFIG);
const STORED_NAMESPACE = "live:https://stored-otter-123.convex.cloud";
// What a newer Worker might serve: a field this release does not know, which
// the stored copy keeps so a newer release sharing the storage still sees it.
const SERVER_TEXT = '{"schemaVersion":1,"demo":"offered","mapTiles":true}';
const SERVER_CONFIG: InstallConfig = {
  schemaVersion: 1,
  demo: "offered",
  environment: "production",
  appName: PRODUCT_NAME,
  iconsVersion: "default",
  accent: "cobalt",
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
  accent: "cobalt",
};
const OTHER_NAMESPACE = "live:https://other-heron-456.convex.cloud";
const THIRD_BACKEND_CONFIG: InstallConfig = {
  ...OTHER_BACKEND_CONFIG,
  convexUrl: "https://third-wren-789.convex.cloud",
};
// The stored copy as another window wrote it after a new name arrived.
const RENAMED_TEXT =
  '{"schemaVersion":1,"convexUrl":"https://stored-otter-123.convex.cloud",' +
  '"appName":"Ramp Records"}';
const EARLIER_NAMESPACE = "live:https://earlier-tern-321.convex.cloud";
// Copies another window adopts at any start, with the stored copy's backend:
// this window must stop for each, never take it as its own.
const SAME_BACKEND_RESTARTS: [string, string][] = (
  [
    ["another environment", { environment: "staging" }],
    [
      "another error-report DSN",
      { sentryDsn: "https://abc@o1.ingest.sentry.io/1" },
    ],
    ["another install id", { installId: "acme-ops" }],
    ["the demo offered beside the same backend", { demo: "offered" }],
    [
      "a new name and another environment",
      { appName: "Ramp Records", environment: "staging" },
    ],
  ] as const
).map(([name, change]) => [
  name,
  JSON.stringify({ ...STORED_CONFIG, ...change }),
]);
// Cloudflare's own 500 when a Worker throws: not the Worker's settings error.
const WORKER_THREW_PAGE =
  "<!DOCTYPE html><title>Worker threw exception | Cloudflare</title>" +
  "<h1>Error 1101</h1>";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("startInstallConfig", () => {
  it("boots from the stored copy without fetching", async () => {
    const storage = memoryStorage({ [INSTALL_CONFIG_KEY]: STORED_TEXT });
    const deps = depsFor(storage, () => answer(200, SERVER_TEXT));

    const result = await startInstallConfig(deps);

    expect(result).toEqual(readyOn(STORED_CONFIG, STORED_TEXT));
    expect(deps.fetchConfig).not.toHaveBeenCalled();
  });

  it.each(["{", '{"schemaVersion":2}'])(
    "treats the stored copy %s as none and fetches",
    async (copy) => {
      const storage = memoryStorage({ [INSTALL_CONFIG_KEY]: copy });
      const deps = depsFor(storage, () => answer(200, SERVER_TEXT));

      const result = await startInstallConfig(deps);

      expect(result).toEqual(readyOn(SERVER_CONFIG, SERVER_TEXT));
      expect(deps.fetchConfig).toHaveBeenCalledTimes(1);
      expect(storage.items.get(INSTALL_CONFIG_KEY)).toBe(SERVER_TEXT);
    },
  );

  it("on a first load, stores the server's exact text before it resolves", async () => {
    const storage = memoryStorage();
    const deps = depsFor(storage, () => answer(200, SERVER_TEXT));

    const result = await startInstallConfig(deps);

    expect(result).toEqual(readyOn(SERVER_CONFIG, SERVER_TEXT));
    expect(storage.items.get(INSTALL_CONFIG_KEY)).toBe(SERVER_TEXT);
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

  // A missing Worker route, the free plan's rate limit, a gateway failure or
  // Cloudflare's page for a Worker that threw must offer Try again, never
  // "needs attention".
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

  // Blocked storage must never block the start.
  it.each([
    ["no storage", null],
    ["a storage that refuses writes", refusingStorage("setItem")],
    ["a storage that refuses reads", refusingStorage("getItem")],
  ])(
    "with %s, boots and fetches again at every start, storing nothing",
    async (_, storage) => {
      const fetchConfig = vi.fn(() => answer(200, SERVER_TEXT));
      const deps: InstallConfigDeps = {
        ...depsFor(memoryStorage(), fetchConfig),
        storage: () => storage,
      };
      const ready = readyOn(SERVER_CONFIG, null);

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

    expect(await startInstallConfig(deps)).toEqual(
      readyOn(OTHER_BACKEND_CONFIG, null),
    );
    expect(storage.items.get(INSTALL_CONFIG_KEY)).toBe(STORED_TEXT);
    expect(await startInstallConfig(deps)).toEqual(
      readyOn(STORED_CONFIG, STORED_TEXT),
    );
    expect(deps.fetchConfig).toHaveBeenCalledTimes(1);
  });

  it("boots when storage cannot be reached to store the copy", async () => {
    const storage = memoryStorage();
    // The read and the compare-and-set reach it; the write does not.
    const reach = vi
      .fn<InstallConfigDeps["storage"]>()
      .mockReturnValueOnce(storage)
      .mockReturnValueOnce(storage)
      .mockImplementation(() => refuse("localStorage"));
    const deps = {
      ...depsFor(storage, () => answer(200, SERVER_TEXT)),
      storage: reach,
    };

    expect(await startInstallConfig(deps)).toEqual(
      readyOn(SERVER_CONFIG, null),
    );
    expect(reach).toHaveBeenCalledTimes(3);
  });

  // A copy that cannot be parsed hides the old backend, so the first load
  // moves on; the entries left behind must still show.
  it("reports the entries left under the old backend when a corrupt copy gives way to another server", async () => {
    const storage = memoryStorage({ [INSTALL_CONFIG_KEY]: "{" });
    const deps = depsFor(storage, () => answer(200, OTHER_BACKEND_TEXT), {
      [STORED_NAMESPACE]: 1,
      [OTHER_NAMESPACE]: 0,
    });

    expect(await startInstallConfig(deps)).toEqual(
      readyOn(OTHER_BACKEND_CONFIG, OTHER_BACKEND_TEXT, {
        stranded: new Map([[STORED_NAMESPACE, 1]]),
      }),
    );
  });

  // An entry under any backend but the active one and the demo's is shown at
  // every start, never hidden.
  it("reports the entries waiting in every other namespace but the demo's", async () => {
    const storage = memoryStorage({ [INSTALL_CONFIG_KEY]: STORED_TEXT });
    const deps = depsFor(storage, () => answer(200, STORED_TEXT), {
      [EARLIER_NAMESPACE]: 2,
      demo: 1,
      "demo:all": 0,
      [STORED_NAMESPACE]: 3,
      [OTHER_NAMESPACE]: 0,
      "?": 1,
    });

    expect(await startInstallConfig(deps)).toEqual(
      readyOn(STORED_CONFIG, STORED_TEXT, {
        stranded: new Map([
          [EARLIER_NAMESPACE, 2],
          ["?", 1],
        ]),
      }),
    );
  });

  it("reports the flights left open in every other namespace but the demo's", async () => {
    const storage = memoryStorage({ [INSTALL_CONFIG_KEY]: STORED_TEXT });
    const deps = depsFor(storage, () => answer(200, STORED_TEXT));
    deps.openFlightSessions.mockReturnValue(
      new Map([
        [EARLIER_NAMESPACE, 2],
        ["demo", 1],
        [STORED_NAMESPACE, 1],
        [OTHER_NAMESPACE, 0],
      ]),
    );

    expect(await startInstallConfig(deps)).toEqual(
      readyOn(STORED_CONFIG, STORED_TEXT, {
        strandedFlights: new Map([[EARLIER_NAMESPACE, 2]]),
      }),
    );
  });

  it("on a first load, never writes once the stored copy cannot be read", async () => {
    const storage = memoryStorage();
    const deps = depsFor(storage, () => {
      storage.getItem = () => refuse("getItem");
      return answer(200, SERVER_TEXT);
    });

    expect(await startInstallConfig(deps)).toEqual(
      readyOn(SERVER_CONFIG, null),
    );
    expect(storage.items.size).toBe(0);
  });

  // A first load is a compare-and-set too.
  it.each([
    ["another window stores a copy during the fetch", false],
    ["storage was out of reach at the read", true],
  ])(
    "on a first load, starts from the stored copy when %s",
    async (_, unreachableAtRead) => {
      const storage = memoryStorage();
      const reach = vi.fn<InstallConfigDeps["storage"]>(() => storage);
      if (unreachableAtRead) reach.mockReturnValueOnce(null);
      const deps = {
        ...depsFor(storage, () => {
          storage.items.set(INSTALL_CONFIG_KEY, STORED_TEXT);
          return answer(200, OTHER_BACKEND_TEXT);
        }),
        storage: reach,
      };

      expect(await startInstallConfig(deps)).toEqual(
        readyOn(STORED_CONFIG, STORED_TEXT),
      );
      expect(Object.fromEntries(storage.items)).toEqual({
        [INSTALL_CONFIG_KEY]: STORED_TEXT,
      });
    },
  );

  // A count blocked behind another tab's database upgrade must never leave a
  // blank page.
  it("boots after 3 000 ms when the count never finishes", async () => {
    vi.useFakeTimers();
    const storage = memoryStorage({ [INSTALL_CONFIG_KEY]: STORED_TEXT });
    const deps = depsFor(storage, () => answer(200, STORED_TEXT));
    deps.unsyncedCounts.mockImplementation(() => new Promise(() => {}));
    let settled = false;

    const start = startInstallConfig(deps).finally(() => (settled = true));
    await vi.advanceTimersByTimeAsync(2_999);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);

    expect(await start).toEqual(readyOn(STORED_CONFIG, STORED_TEXT));
  });

  it("boots when the count fails", async () => {
    const storage = memoryStorage({ [INSTALL_CONFIG_KEY]: STORED_TEXT });
    const deps = depsFor(storage, () => answer(200, STORED_TEXT));
    deps.unsyncedCounts.mockRejectedValue(versionError());

    expect(await startInstallConfig(deps)).toEqual(
      readyOn(STORED_CONFIG, STORED_TEXT),
    );
  });

  // The server's fresh copy supersedes any waiting copy an earlier start or
  // release left behind.
  it.each([
    ["no stored copy", undefined, OTHER_BACKEND_TEXT],
    ["a corrupt copy", "{", OTHER_BACKEND_TEXT],
    ["no stored copy and a newer server", undefined, SERVER_TEXT],
  ])(
    "on a first load with %s, removes a waiting copy left from before",
    async (_, active, served) => {
      const storage = memoryStorage({
        [NEXT_INSTALL_CONFIG_KEY]: OTHER_BACKEND_TEXT,
        ...(active === undefined ? {} : { [INSTALL_CONFIG_KEY]: active }),
      });
      const deps = depsFor(storage, () => answer(200, served));

      await startInstallConfig(deps);

      expect(storage.items.get(INSTALL_CONFIG_KEY)).toBe(served);
      expect(storage.items.has(NEXT_INSTALL_CONFIG_KEY)).toBe(false);
    },
  );

  it("on a first load after a read that threw, leaves a waiting copy alone", async () => {
    const storage = memoryStorage({
      [INSTALL_CONFIG_KEY]: STORED_TEXT,
      [NEXT_INSTALL_CONFIG_KEY]: OTHER_BACKEND_TEXT,
    });
    storage.getItem = vi
      .fn(storage.getItem)
      .mockImplementationOnce(() => refuse("getItem"));
    const deps = depsFor(storage, () => answer(200, STORED_TEXT));

    await startInstallConfig(deps);

    expect(Object.fromEntries(storage.items)).toEqual({
      [INSTALL_CONFIG_KEY]: STORED_TEXT,
      [NEXT_INSTALL_CONFIG_KEY]: OTHER_BACKEND_TEXT,
    });
  });
});

describe("startInstallConfig with a waiting backend change", () => {
  const KEPT = readyOn(STORED_CONFIG, STORED_TEXT);
  const ADOPTED = readyOn(OTHER_BACKEND_CONFIG, OTHER_BACKEND_TEXT, {
    left: STORED_NAMESPACE,
  });

  // The new namespace has no snapshot and no sign-in yet, so adopting it in a
  // hangar with no signal would lock the pilot out.
  it("keeps the active copy at an offline start, even with an empty outbox and an adopt request", async () => {
    const { storage, deps } = waitingDevice();
    deps.isOnline.mockReturnValue(false);
    requestAdoption(OTHER_BACKEND_CONFIG, { override: false }, deps);

    expect(await startInstallConfig(deps)).toEqual({
      ...KEPT,
      waiting: waitingFor("offline"),
    });
    expect(Object.fromEntries(storage.items)).toEqual(WAITING_STORAGE);
    expect(deps.session().items.has(ADOPT_REQUEST_KEY)).toBe(true);
    expect(deps.fetchConfig).not.toHaveBeenCalled();
  });

  it("keeps the active copy at an online start without Reload now", async () => {
    const { storage, deps } = waitingDevice();

    expect(await startInstallConfig(deps)).toEqual({
      ...KEPT,
      waiting: waitingFor("not-requested"),
    });
    expect(Object.fromEntries(storage.items)).toEqual(WAITING_STORAGE);
  });

  it("never adopts a waiting copy on a request made for another one", async () => {
    const { storage, deps } = waitingDevice();
    requestAdoption(THIRD_BACKEND_CONFIG, { override: false }, deps);

    expect(await startInstallConfig(deps)).toEqual({
      ...KEPT,
      waiting: waitingFor("not-requested"),
    });
    expect(Object.fromEntries(storage.items)).toEqual(WAITING_STORAGE);
  });

  it("adopts online after Reload now with an empty outbox, and only once", async () => {
    const { storage, deps } = waitingDevice();
    requestAdoption(OTHER_BACKEND_CONFIG, { override: false }, deps);

    expect(await startInstallConfig(deps)).toEqual(ADOPTED);
    expect(Object.fromEntries(storage.items)).toEqual({
      [INSTALL_CONFIG_KEY]: OTHER_BACKEND_TEXT,
    });
    expect(deps.session().items.has(ADOPT_REQUEST_KEY)).toBe(false);
    expect(deps.fetchConfig).toHaveBeenCalledTimes(1);
  });

  // navigator.onLine is true on Wi-Fi with no uplink or behind a captive
  // portal, so only the server's own answer confirms a connection.
  it.each([
    ["no answer", () => Promise.reject(new TypeError("Failed to fetch"))],
    ["an invalid config", () => answer(200, '{"schemaVersion":1}')],
  ])(
    "never adopts when the server gives %s, and keeps the request for a start that can reach it",
    async (_, server) => {
      const { storage, deps } = waitingDevice();
      deps.fetchConfig.mockImplementation(server);
      requestAdoption(OTHER_BACKEND_CONFIG, { override: false }, deps);

      expect(await startInstallConfig(deps)).toEqual({
        ...KEPT,
        waiting: waitingFor("offline"),
      });
      expect(Object.fromEntries(storage.items)).toEqual(WAITING_STORAGE);
      deps.fetchConfig.mockImplementation(() =>
        answer(200, OTHER_BACKEND_TEXT),
      );
      expect(await startInstallConfig(deps)).toEqual(ADOPTED);
    },
  );

  it("never adopts when the server does not answer within 5 000 ms", async () => {
    vi.useFakeTimers();
    const { deps } = waitingDevice();
    deps.fetchConfig.mockImplementation(() => new Promise(() => {}));
    requestAdoption(OTHER_BACKEND_CONFIG, { override: false }, deps);
    let settled = false;

    const start = startInstallConfig(deps).finally(() => (settled = true));
    await vi.advanceTimersByTimeAsync(4_999);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);

    expect(await start).toEqual({ ...KEPT, waiting: waitingFor("offline") });
  });

  // A device offline since the press may hold a copy the server withdrew long
  // ago.
  it("never adopts a waiting copy the server withdrew, and drops it", async () => {
    const { storage, deps } = waitingDevice();
    deps.fetchConfig.mockImplementation(() => answer(200, STORED_TEXT));
    requestAdoption(OTHER_BACKEND_CONFIG, { override: false }, deps);

    expect(await startInstallConfig(deps)).toEqual(KEPT);
    expect(Object.fromEntries(storage.items)).toEqual({
      [INSTALL_CONFIG_KEY]: STORED_TEXT,
    });
    expect(deps.session().items.has(ADOPT_REQUEST_KEY)).toBe(false);
  });

  it("keeps what the server now serves as the waiting copy, for a fresh Reload now", async () => {
    const thirdText = JSON.stringify(THIRD_BACKEND_CONFIG);
    const { storage, deps } = waitingDevice();
    deps.fetchConfig.mockImplementation(() => answer(200, thirdText));
    requestAdoption(OTHER_BACKEND_CONFIG, { override: false }, deps);

    expect(await startInstallConfig(deps)).toEqual({
      ...KEPT,
      waiting: {
        next: THIRD_BACKEND_CONFIG,
        namespaceChange: true,
        reason: "not-requested",
      },
    });
    expect(Object.fromEntries(storage.items)).toEqual({
      [INSTALL_CONFIG_KEY]: STORED_TEXT,
      [NEXT_INSTALL_CONFIG_KEY]: thirdText,
    });
  });

  it("never replaces the waiting copy once another window changed the active one", async () => {
    const thirdText = JSON.stringify(THIRD_BACKEND_CONFIG);
    const { storage, deps } = waitingDevice();
    deps.fetchConfig.mockImplementation(() => {
      storage.items.set(INSTALL_CONFIG_KEY, RENAMED_TEXT);
      return answer(200, thirdText);
    });
    requestAdoption(OTHER_BACKEND_CONFIG, { override: false }, deps);

    expect(await startInstallConfig(deps)).toEqual({
      ...KEPT,
      waiting: waitingFor("not-requested"),
    });
    expect(Object.fromEntries(storage.items)).toEqual({
      [INSTALL_CONFIG_KEY]: RENAMED_TEXT,
      [NEXT_INSTALL_CONFIG_KEY]: OTHER_BACKEND_TEXT,
    });
  });

  // Another window's refresh may withdraw the copy meanwhile.
  it("never adopts a waiting copy another window withdrew during the count", async () => {
    const { storage, deps } = waitingDevice();
    deps.unsyncedCounts.mockImplementationOnce(async () => {
      storage.items.delete(NEXT_INSTALL_CONFIG_KEY);
      return new Map([[STORED_NAMESPACE, 0]]);
    });
    requestAdoption(OTHER_BACKEND_CONFIG, { override: false }, deps);

    expect(await startInstallConfig(deps)).toEqual({
      ...KEPT,
      waiting: waitingFor("not-requested"),
    });
    expect(Object.fromEntries(storage.items)).toEqual({
      [INSTALL_CONFIG_KEY]: STORED_TEXT,
    });
  });

  // The override follows an export made for one copy.
  it("never adopts a newer waiting copy on an override made for an older one", async () => {
    const { storage, deps } = waitingDevice({ [STORED_NAMESPACE]: 2 });
    requestAdoption(THIRD_BACKEND_CONFIG, { override: true }, deps);

    expect(await startInstallConfig(deps)).toEqual({
      ...KEPT,
      waiting: waitingFor("not-requested"),
    });
    expect(Object.fromEntries(storage.items)).toEqual(WAITING_STORAGE);
  });

  // Holding the change for entries in another namespace syncs nothing.
  it("adopts with entries waiting in another namespace, and reports them stranded", async () => {
    const { storage, deps } = waitingDevice({ [EARLIER_NAMESPACE]: 3 });
    requestAdoption(OTHER_BACKEND_CONFIG, { override: false }, deps);

    expect(await startInstallConfig(deps)).toEqual({
      ...ADOPTED,
      stranded: new Map([[EARLIER_NAMESPACE, 3]]),
    });
    expect(storage.items.get(INSTALL_CONFIG_KEY)).toBe(OTHER_BACKEND_TEXT);
  });

  it("names the demo's namespace when an install without a backend adopts one", async () => {
    const storage = memoryStorage({
      [INSTALL_CONFIG_KEY]: SERVER_TEXT,
      [NEXT_INSTALL_CONFIG_KEY]: OTHER_BACKEND_TEXT,
    });
    const deps = depsFor(storage, () => answer(200, OTHER_BACKEND_TEXT));
    requestAdoption(OTHER_BACKEND_CONFIG, { override: false }, deps);

    expect(await startInstallConfig(deps)).toEqual(
      readyOn(OTHER_BACKEND_CONFIG, OTHER_BACKEND_TEXT, { left: "demo" }),
    );
  });

  // Another window may queue an entry after the count.
  it("reports at once an entry queued under the old namespace while the start adopted", async () => {
    const { deps } = waitingDevice();
    const empty = new Map([[STORED_NAMESPACE, 0]]);
    deps.unsyncedCounts
      .mockResolvedValueOnce(empty)
      .mockResolvedValueOnce(empty)
      .mockResolvedValueOnce(new Map([[STORED_NAMESPACE, 1]]));
    requestAdoption(OTHER_BACKEND_CONFIG, { override: false }, deps);

    expect(await startInstallConfig(deps)).toEqual({
      ...ADOPTED,
      stranded: new Map([[STORED_NAMESPACE, 1]]),
    });
  });

  // The server may take up to 5 s to answer, and the outbox is counted again
  // once it has, right before the adoption.
  it.each([
    ["an entry", "unsynced"],
    ["a flight", "open-flight"],
  ] as const)(
    "keeps the active copy for %s queued while the server confirmed the copy",
    async (_, reason) => {
      const { storage, deps } = waitingDevice();
      deps.fetchConfig.mockImplementation(() => {
        deps.unsyncedCounts.mockResolvedValue(
          new Map([[STORED_NAMESPACE, reason === "unsynced" ? 1 : 0]]),
        );
        deps.openFlightSessions.mockReturnValue(
          new Map([[STORED_NAMESPACE, reason === "open-flight" ? 1 : 0]]),
        );
        return answer(200, OTHER_BACKEND_TEXT);
      });
      requestAdoption(OTHER_BACKEND_CONFIG, { override: false }, deps);

      expect(await startInstallConfig(deps)).toEqual({
        ...KEPT,
        waiting: waitingFor(reason),
      });
      expect(Object.fromEntries(storage.items)).toEqual(WAITING_STORAGE);
    },
  );

  // A preflight saved with Start flight is work in progress under the active
  // namespace, like an unsynced entry.
  it("keeps the active copy while a flight is open in the active namespace", async () => {
    const { storage, deps } = waitingDevice();
    deps.openFlightSessions.mockReturnValue(new Map([[STORED_NAMESPACE, 1]]));
    requestAdoption(OTHER_BACKEND_CONFIG, { override: false }, deps);

    expect(await startInstallConfig(deps)).toEqual({
      ...KEPT,
      waiting: waitingFor("open-flight"),
    });
    expect(Object.fromEntries(storage.items)).toEqual(WAITING_STORAGE);
  });

  it("adopts on an override with a flight open, and reports the flight as left open", async () => {
    const { deps } = waitingDevice();
    deps.openFlightSessions.mockReturnValue(new Map([[STORED_NAMESPACE, 1]]));
    requestAdoption(OTHER_BACKEND_CONFIG, { override: true }, deps);

    expect(await startInstallConfig(deps)).toEqual({
      ...ADOPTED,
      strandedFlights: new Map([[STORED_NAMESPACE, 1]]),
    });
  });

  it("keeps the active copy when the open flights cannot be counted", async () => {
    const { deps } = waitingDevice();
    deps.openFlightSessions.mockImplementation(() => refuse("localStorage"));
    requestAdoption(OTHER_BACKEND_CONFIG, { override: false }, deps);

    expect(await startInstallConfig(deps)).toEqual({
      ...KEPT,
      waiting: waitingFor("count-timeout"),
    });
  });

  it("keeps the active copy while entries wait in the active namespace", async () => {
    const { storage, deps } = waitingDevice({ [STORED_NAMESPACE]: 2 });
    requestAdoption(OTHER_BACKEND_CONFIG, { override: false }, deps);

    expect(await startInstallConfig(deps)).toEqual({
      ...KEPT,
      waiting: waitingFor("unsynced"),
    });
    expect(Object.fromEntries(storage.items)).toEqual(WAITING_STORAGE);
  });

  // A photo whose namespace could not be read may belong to the active one.
  it('keeps the active copy while a photo counts under "?"', async () => {
    const { deps } = waitingDevice({ [STORED_NAMESPACE]: 0, "?": 1 });
    requestAdoption(OTHER_BACKEND_CONFIG, { override: false }, deps);

    expect(await startInstallConfig(deps)).toEqual({
      ...KEPT,
      waiting: waitingFor("unsynced"),
      stranded: new Map([["?", 1]]),
    });
  });

  // Every author's entries and photos count, not only the signed-in user's, as
  // the sign-out warning counts them.
  it.each([
    [
      "an entry by another author",
      async (namespace: string) => {
        await persistOperation(namespace, otherAuthorsEntry());
        onTestFinished(() => removeOperation(namespace, "entry-1"));
      },
    ],
    [
      "a queued photo",
      async (namespace: string) => {
        await savePendingPhoto(namespace, queuedPhoto());
        onTestFinished(() => removePendingPhoto(namespace, "page-1.jpg"));
      },
    ],
  ])("keeps the active copy while the device holds %s", async (_, queue) => {
    const { deps } = waitingDevice();
    deps.unsyncedCounts.mockImplementation(unsyncedCounts);
    await queue(STORED_NAMESPACE);
    requestAdoption(OTHER_BACKEND_CONFIG, { override: false }, deps);

    expect(await startInstallConfig(deps)).toMatchObject({
      held: { stored: STORED_TEXT },
      waiting: waitingFor("unsynced"),
    });
  });

  // An IndexedDB open can block behind another tab's upgrade.
  it("keeps the active copy and still boots when the count never finishes", async () => {
    vi.useFakeTimers();
    const { deps } = waitingDevice();
    deps.unsyncedCounts.mockImplementation(() => new Promise(() => {}));
    requestAdoption(OTHER_BACKEND_CONFIG, { override: false }, deps);
    let settled = false;

    const start = startInstallConfig(deps).finally(() => (settled = true));
    await vi.advanceTimersByTimeAsync(2_999);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);

    expect(await start).toEqual({
      ...KEPT,
      waiting: waitingFor("count-timeout"),
    });
  });

  it("keeps the active copy when the count fails", async () => {
    const { storage, deps } = waitingDevice();
    deps.unsyncedCounts.mockRejectedValue(versionError());
    requestAdoption(OTHER_BACKEND_CONFIG, { override: false }, deps);

    expect(await startInstallConfig(deps)).toEqual({
      ...KEPT,
      waiting: waitingFor("count-timeout"),
    });
    expect(Object.fromEntries(storage.items)).toEqual(WAITING_STORAGE);
  });

  // Entries that can never sync must not hold a device for good.
  // Only the adopting start names the namespace it left, so what the caller
  // removes for it is removed once, never at a later start.
  it("adopts on an administrator's override with entries still queued, and lists them as stranded then and at the next start", async () => {
    const counts = { [STORED_NAMESPACE]: 2, [OTHER_NAMESPACE]: 0 };
    const { storage, deps } = waitingDevice(counts);
    requestAdoption(OTHER_BACKEND_CONFIG, { override: true }, deps);
    const stranded = new Map([[STORED_NAMESPACE, 2]]);

    expect(await startInstallConfig(deps)).toEqual({ ...ADOPTED, stranded });
    expect(storage.items.get(INSTALL_CONFIG_KEY)).toBe(OTHER_BACKEND_TEXT);
    expect(await startInstallConfig(deps)).toEqual(
      readyOn(OTHER_BACKEND_CONFIG, OTHER_BACKEND_TEXT, { stranded }),
    );
  });

  it("adopts on an administrator's override when the count fails", async () => {
    const { storage, deps } = waitingDevice();
    deps.unsyncedCounts.mockRejectedValue(versionError());
    requestAdoption(OTHER_BACKEND_CONFIG, { override: true }, deps);

    expect(await startInstallConfig(deps)).toEqual(ADOPTED);
    expect(storage.items.get(INSTALL_CONFIG_KEY)).toBe(OTHER_BACKEND_TEXT);
  });

  // An override follows an export made in the same page load; kept for a later
  // start it would move over entries logged since.
  it.each([
    ["offline", () => false, () => answer(200, OTHER_BACKEND_TEXT)],
    [
      "when the server does not answer",
      () => true,
      () => Promise.reject(new TypeError("Failed to fetch")),
    ],
  ])(
    "never adopts on an override %s, and never keeps the override",
    async (_, online, server) => {
      const { storage, deps } = waitingDevice();
      deps.isOnline.mockImplementation(online);
      deps.fetchConfig.mockImplementation(server);
      requestAdoption(OTHER_BACKEND_CONFIG, { override: true }, deps);

      expect(await startInstallConfig(deps)).toEqual({
        ...KEPT,
        waiting: waitingFor("offline"),
      });
      expect(Object.fromEntries(storage.items)).toEqual(WAITING_STORAGE);
      expect(deps.session().items.has(ADOPT_REQUEST_KEY)).toBe(false);
    },
  );

  // Another window may adopt, or take a new name, while this start counts.
  it("never writes over a copy another window stored during the count", async () => {
    const { storage, deps } = waitingDevice();
    deps.unsyncedCounts.mockImplementationOnce(async () => {
      storage.items.set(INSTALL_CONFIG_KEY, RENAMED_TEXT);
      return new Map([[STORED_NAMESPACE, 0]]);
    });
    requestAdoption(OTHER_BACKEND_CONFIG, { override: false }, deps);

    expect(await startInstallConfig(deps)).toEqual({
      ...KEPT,
      waiting: waitingFor("not-requested"),
    });
    expect(Object.fromEntries(storage.items)).toEqual({
      ...WAITING_STORAGE,
      [INSTALL_CONFIG_KEY]: RENAMED_TEXT,
    });
  });

  it("never writes once the stored copy cannot be read", async () => {
    const { storage, deps } = waitingDevice();
    deps.unsyncedCounts.mockImplementationOnce(async () => {
      storage.getItem = () => refuse("getItem");
      return new Map([[STORED_NAMESPACE, 0]]);
    });
    requestAdoption(OTHER_BACKEND_CONFIG, { override: false }, deps);

    expect(await startInstallConfig(deps)).toEqual({
      ...KEPT,
      waiting: waitingFor("not-requested"),
    });
    expect(Object.fromEntries(storage.items)).toEqual(WAITING_STORAGE);
  });

  // Offering Reload now again would loop.
  it("keeps the active and waiting copies, and says so, when storage refuses the write", async () => {
    const { storage, deps } = waitingDevice();
    storage.setItem = () => refuse("setItem");
    requestAdoption(OTHER_BACKEND_CONFIG, { override: false }, deps);

    expect(await startInstallConfig(deps)).toEqual({
      ...KEPT,
      waiting: waitingFor("cannot-store"),
    });
    expect(Object.fromEntries(storage.items)).toEqual(WAITING_STORAGE);
  });

  it("ignores, and keeps, a waiting copy it cannot read", async () => {
    const { storage, deps } = waitingDevice();
    const read = storage.getItem;
    storage.getItem = (key) =>
      key === NEXT_INSTALL_CONFIG_KEY ? refuse("getItem") : read(key);
    requestAdoption(OTHER_BACKEND_CONFIG, { override: false }, deps);

    expect(await startInstallConfig(deps)).toEqual(KEPT);
    expect(Object.fromEntries(storage.items)).toEqual(WAITING_STORAGE);
  });
});

describe("startInstallConfig with a waiting change that keeps the namespace", () => {
  // Only a change of namespace can strand entries, so the rest apply at the
  // next start, offline and unrequested included.
  it.each([
    ["offered→off with the same backend", { demo: "offered" }, {}],
    ["a new sentryDsn", {}, { sentryDsn: "https://key@o1.ingest.sentry.io/2" }],
    ["a new environment", {}, { environment: "staging" }],
    ["a new installId", {}, { installId: "hangar-ops" }],
    ["a new name", {}, { appName: "Ramp Records" }],
  ] as const)(
    "adopts %s at an offline start",
    async (_, activeFields, nextFields) => {
      const active = { ...STORED_CONFIG, ...activeFields };
      const next = { ...STORED_CONFIG, ...nextFields };
      const storage = memoryStorage({
        [INSTALL_CONFIG_KEY]: JSON.stringify(active),
        [NEXT_INSTALL_CONFIG_KEY]: JSON.stringify(next),
      });
      const deps = depsFor(storage, () => answer(200, STORED_TEXT));
      deps.isOnline.mockReturnValue(false);

      expect(await startInstallConfig(deps)).toEqual(
        readyOn(next, JSON.stringify(next)),
      );
      expect(Object.fromEntries(storage.items)).toEqual({
        [INSTALL_CONFIG_KEY]: JSON.stringify(next),
      });
    },
  );

  it("removes a waiting copy that matches the active one", async () => {
    const storage = memoryStorage({
      [INSTALL_CONFIG_KEY]: STORED_TEXT,
      [NEXT_INSTALL_CONFIG_KEY]:
        '{"schemaVersion":1,"convexUrl":"https://stored-otter-123.convex.cloud","appName":"Hangar Records"}',
    });
    const deps = depsFor(storage, () => answer(200, STORED_TEXT));

    expect(await startInstallConfig(deps)).toEqual(
      readyOn(STORED_CONFIG, STORED_TEXT),
    );
    expect(Object.fromEntries(storage.items)).toEqual({
      [INSTALL_CONFIG_KEY]: STORED_TEXT,
    });
  });
});

describe("requestAdoption", () => {
  it("stores the waiting config's key-sorted JSON and the override for this tab", () => {
    const deps = depsFor(memoryStorage(), () => answer(200, STORED_TEXT));

    requestAdoption(OTHER_BACKEND_CONFIG, { override: true }, deps);

    expect(
      JSON.parse(deps.session().items.get(ADOPT_REQUEST_KEY) ?? "null"),
    ).toEqual({
      fingerprint:
        `{"accent":"cobalt","appName":"${PRODUCT_NAME}",` +
        '"convexUrl":"https://other-heron-456.convex.cloud","demo":"off",' +
        '"environment":"production","iconsVersion":"default",' +
        '"schemaVersion":1}',
      override: true,
    });
  });

  it.each([
    ["no session storage", null],
    ["a session storage that refuses writes", refusingStorage("setItem")],
  ])("stores nothing, and does not throw, with %s", (_, session) => {
    expect(() =>
      requestAdoption(
        OTHER_BACKEND_CONFIG,
        { override: false },
        { session: () => session },
      ),
    ).not.toThrow();
    expect(session?.items.size ?? 0).toBe(0);
  });
});

describe("classifyChange", () => {
  it("finds no change between equal configs", () => {
    expect(classifyChange(STORED_CONFIG, { ...STORED_CONFIG })).toBe("same");
  });

  it.each([
    { appName: "Ramp Records" },
    { iconsVersion: "a1b2" },
    { accent: "plum" },
    { logoVersion: "0123456789abcdef" },
  ])("applies %j live", (fields) => {
    expect(classifyChange(STORED_CONFIG, { ...STORED_CONFIG, ...fields })).toBe(
      "live",
    );
  });

  it.each([
    { convexUrl: "https://other-heron-456.convex.cloud" },
    { demo: "offered" },
    { environment: "staging" },
    { sentryDsn: "https://key@o1.ingest.sentry.io/2" },
    { installId: "hangar-ops" },
    { appName: "Ramp Records", environment: "staging" },
  ] as const)("needs a restart for %j", (fields) => {
    expect(classifyChange(STORED_CONFIG, { ...STORED_CONFIG, ...fields })).toBe(
      "restart",
    );
  });
});

describe("changesNamespace", () => {
  it.each([
    ["a new backend", true, STORED_CONFIG, OTHER_BACKEND_CONFIG],
    ["the demo to a backend", true, SERVER_CONFIG, STORED_CONFIG],
    [
      "offered→off with the same backend",
      false,
      { ...STORED_CONFIG, demo: "offered" },
      STORED_CONFIG,
    ],
    [
      "offered→only without a backend",
      false,
      SERVER_CONFIG,
      { ...SERVER_CONFIG, demo: "only" },
    ],
  ] as const)("for %s is %s", (_, expected, active, next) => {
    expect(changesNamespace(active, next)).toBe(expected);
  });
});

describe("refreshInstallConfig", () => {
  const HELD: HeldConfig = { config: STORED_CONFIG, stored: STORED_TEXT };

  it("is unchanged when the server agrees, and removes a waiting copy the server reverted", async () => {
    const storage = memoryStorage({
      [INSTALL_CONFIG_KEY]: STORED_TEXT,
      [NEXT_INSTALL_CONFIG_KEY]: OTHER_BACKEND_TEXT,
    });
    const deps = depsFor(storage, () => answer(200, STORED_TEXT));

    expect(await refreshInstallConfig(HELD, deps)).toEqual({
      status: "unchanged",
    });
    expect(Object.fromEntries(storage.items)).toEqual({
      [INSTALL_CONFIG_KEY]: STORED_TEXT,
    });
  });

  it("stores a new name at once, and removes a waiting copy", async () => {
    const storage = memoryStorage({
      [INSTALL_CONFIG_KEY]: STORED_TEXT,
      [NEXT_INSTALL_CONFIG_KEY]: OTHER_BACKEND_TEXT,
    });
    const deps = depsFor(storage, () => answer(200, RENAMED_TEXT));

    expect(await refreshInstallConfig(HELD, deps)).toEqual({
      status: "live",
      held: {
        config: { ...STORED_CONFIG, appName: "Ramp Records" },
        stored: RENAMED_TEXT,
      },
    });
    expect(Object.fromEntries(storage.items)).toEqual({
      [INSTALL_CONFIG_KEY]: RENAMED_TEXT,
    });
  });

  it("stores a restart change as waiting and merges its live fields into the active copy, keeping fields this release does not know", async () => {
    const stored =
      '{"schemaVersion":1,"convexUrl":"https://stored-otter-123.convex.cloud",' +
      '"mapTiles":true}';
    const served =
      '{"schemaVersion":1,"convexUrl":"https://other-heron-456.convex.cloud",' +
      '"appName":"Ramp Records"}';
    const merged =
      '{"schemaVersion":1,"convexUrl":"https://stored-otter-123.convex.cloud",' +
      `"mapTiles":true,"appName":"Ramp Records","iconsVersion":"default"}`;
    const held = {
      config: { ...STORED_CONFIG, appName: PRODUCT_NAME },
      stored,
    };
    const storage = memoryStorage({ [INSTALL_CONFIG_KEY]: stored });
    const deps = depsFor(storage, () => answer(200, served));

    expect(await refreshInstallConfig(held, deps)).toEqual({
      status: "restart",
      held: {
        config: { ...STORED_CONFIG, appName: "Ramp Records" },
        stored: merged,
      },
      next: { ...OTHER_BACKEND_CONFIG, appName: "Ramp Records" },
      namespaceChange: true,
    });
    expect(Object.fromEntries(storage.items)).toEqual({
      [INSTALL_CONFIG_KEY]: merged,
      [NEXT_INSTALL_CONFIG_KEY]: served,
    });
  });

  // A needless write would stop every other window (watchInstallConfig).
  it("leaves the active copy untouched when a restart change keeps the name and icons", async () => {
    const served = JSON.stringify({ ...STORED_CONFIG, environment: "staging" });
    const storage = memoryStorage({ [INSTALL_CONFIG_KEY]: STORED_TEXT });
    const writes = vi.spyOn(storage, "setItem");
    const deps = depsFor(storage, () => answer(200, served));

    expect(await refreshInstallConfig(HELD, deps)).toEqual({
      status: "restart",
      held: HELD,
      next: { ...STORED_CONFIG, environment: "staging" },
      namespaceChange: false,
    });
    expect(writes.mock.calls).toEqual([[NEXT_INSTALL_CONFIG_KEY, served]]);
  });

  // A restart offered on a copy that was never stored loops.
  it("says the device cannot store a restart change rather than offer it", async () => {
    const storage = memoryStorage({ [INSTALL_CONFIG_KEY]: STORED_TEXT });
    storage.setItem = () => refuse("setItem");
    const deps = depsFor(storage, () => answer(200, OTHER_BACKEND_TEXT));

    expect(await refreshInstallConfig(HELD, deps)).toEqual({
      status: "cannot-store",
    });
    expect(Object.fromEntries(storage.items)).toEqual({
      [INSTALL_CONFIG_KEY]: STORED_TEXT,
    });
  });

  it("keeps both copies and returns the issues of an invalid config", async () => {
    const storage = memoryStorage({
      [INSTALL_CONFIG_KEY]: STORED_TEXT,
      [NEXT_INSTALL_CONFIG_KEY]: OTHER_BACKEND_TEXT,
    });
    const deps = depsFor(storage, () => answer(200, '{"schemaVersion":1}'));

    expect(await refreshInstallConfig(HELD, deps)).toEqual({
      status: "invalid",
      problem: `convexUrl: ${CONVEX_URL_REQUIRED}`,
    });
    expect(Object.fromEntries(storage.items)).toEqual({
      [INSTALL_CONFIG_KEY]: STORED_TEXT,
      [NEXT_INSTALL_CONFIG_KEY]: OTHER_BACKEND_TEXT,
    });
  });

  it("is unreachable when the fetch fails", async () => {
    const storage = memoryStorage({ [INSTALL_CONFIG_KEY]: STORED_TEXT });
    const deps = depsFor(storage, () =>
      Promise.reject(new TypeError("Failed to fetch")),
    );

    expect(await refreshInstallConfig(HELD, deps)).toEqual({
      status: "unreachable",
    });
    expect(Object.fromEntries(storage.items)).toEqual({
      [INSTALL_CONFIG_KEY]: STORED_TEXT,
    });
  });

  it("is unreachable once 8 000 ms pass without an answer", async () => {
    vi.useFakeTimers();
    const storage = memoryStorage({ [INSTALL_CONFIG_KEY]: STORED_TEXT });
    const deps = depsFor(storage, () => new Promise<Response>(() => {}));
    let settled = false;

    const refresh = refreshInstallConfig(HELD, deps).finally(
      () => (settled = true),
    );
    await vi.advanceTimersByTimeAsync(7_999);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);

    expect(await refresh).toEqual({ status: "unreachable" });
  });

  // A window still on the old copy must never write it back over another
  // window's adoption.
  it.each([
    ["a new name", () => answer(200, RENAMED_TEXT)],
    ["no answer", () => Promise.reject(new TypeError("Failed to fetch"))],
  ])(
    "never writes over a copy another window adopted, and says so, with %s from the server",
    async (_, server) => {
      const storage = memoryStorage({
        [INSTALL_CONFIG_KEY]: OTHER_BACKEND_TEXT,
      });
      const deps = depsFor(storage, server);

      expect(await refreshInstallConfig(HELD, deps)).toEqual({
        status: "changed-elsewhere",
      });
      expect(Object.fromEntries(storage.items)).toEqual({
        [INSTALL_CONFIG_KEY]: OTHER_BACKEND_TEXT,
      });
    },
  );

  // A new name or icons version another window stored leaves this window's
  // backend, environment and reporting as they are.
  it("takes as its own a copy another window stored with only a new name", async () => {
    const storage = memoryStorage({ [INSTALL_CONFIG_KEY]: RENAMED_TEXT });
    const deps = depsFor(storage, () => answer(200, RENAMED_TEXT));

    expect(await refreshInstallConfig(HELD, deps)).toEqual({
      status: "live",
      held: {
        config: { ...STORED_CONFIG, appName: "Ramp Records" },
        stored: RENAMED_TEXT,
      },
    });
    expect(Object.fromEntries(storage.items)).toEqual({
      [INSTALL_CONFIG_KEY]: RENAMED_TEXT,
    });
  });

  it("refreshes from that copy, storing over it what the server serves", async () => {
    const storage = memoryStorage({ [INSTALL_CONFIG_KEY]: RENAMED_TEXT });
    const deps = depsFor(storage, () => answer(200, STORED_TEXT));

    expect(await refreshInstallConfig(HELD, deps)).toEqual({
      status: "live",
      held: HELD,
    });
    expect(Object.fromEntries(storage.items)).toEqual({
      [INSTALL_CONFIG_KEY]: STORED_TEXT,
    });
  });

  it.each<[string, Record<string, string>]>([
    ["a removed copy", {}],
    ["a copy that is not a config", { [INSTALL_CONFIG_KEY]: "{" }],
    ...SAME_BACKEND_RESTARTS.map(
      ([name, text]): [string, Record<string, string>] => [
        name,
        { [INSTALL_CONFIG_KEY]: text },
      ],
    ),
  ])(
    "still says another window changed it, without fetching, for %s",
    async (_, entries: Record<string, string>) => {
      const storage = memoryStorage(entries);
      const deps = depsFor(storage, () => answer(200, STORED_TEXT));

      expect(await refreshInstallConfig(HELD, deps)).toEqual({
        status: "changed-elsewhere",
      });
      expect(Object.fromEntries(storage.items)).toEqual(entries);
      expect(deps.fetchConfig).not.toHaveBeenCalled();
    },
  );

  // A window that missed the storage event must not run on a replaced copy for
  // as long as its fetch takes.
  it("finds a copy another window stored before it fetches", async () => {
    const storage = memoryStorage({ [INSTALL_CONFIG_KEY]: OTHER_BACKEND_TEXT });
    const deps = depsFor(storage, () => new Promise<Response>(() => {}));

    expect(await refreshInstallConfig(HELD, deps)).toEqual({
      status: "changed-elsewhere",
    });
    expect(deps.fetchConfig).not.toHaveBeenCalled();
  });

  it("writes nothing when the stored copy cannot be read", async () => {
    const storage = memoryStorage({ [INSTALL_CONFIG_KEY]: STORED_TEXT });
    storage.getItem = () => refuse("getItem");
    const writes = vi.spyOn(storage, "setItem");
    const deps = depsFor(storage, () => answer(200, RENAMED_TEXT));

    expect(await refreshInstallConfig(HELD, deps)).toEqual({
      status: "unreachable",
    });
    expect(writes).not.toHaveBeenCalled();
  });

  // A refresh only stores the change; the outbox is counted when the next start
  // adopts it.
  it("adopts at a start, not at the refresh, so an entry queued in between holds the change", async () => {
    const served =
      '{"schemaVersion":1,"convexUrl":"https://other-heron-456.convex.cloud",' +
      '"appName":"Hangar Records"}';
    const next = { ...OTHER_BACKEND_CONFIG, appName: "Hangar Records" };
    const storage = memoryStorage({ [INSTALL_CONFIG_KEY]: STORED_TEXT });
    const deps = depsFor(storage, () => answer(200, served), {
      [STORED_NAMESPACE]: 0,
    });

    const refreshed = await refreshInstallConfig(HELD, deps);
    expect(refreshed).toMatchObject({
      status: "restart",
      namespaceChange: true,
    });
    expect(storage.items.get(INSTALL_CONFIG_KEY)).toBe(STORED_TEXT);
    requestAdoption(next, { override: false }, deps);
    deps.unsyncedCounts.mockResolvedValue(new Map([[STORED_NAMESPACE, 1]]));

    expect(await startInstallConfig(deps)).toEqual({
      ...readyOn(STORED_CONFIG, STORED_TEXT),
      waiting: { next, namespaceChange: true, reason: "unsynced" },
    });
  });
});

describe("watchInstallConfig", () => {
  const HELD: HeldConfig = { config: STORED_CONFIG, stored: STORED_TEXT };

  it("calls back when another window stores a different copy, until stopped", () => {
    const target = new EventTarget();
    const watch = { onChangedElsewhere: vi.fn(), onLiveChange: vi.fn() };

    const stop = watchInstallConfig(HELD, watch, target);
    target.dispatchEvent(storageEvent(INSTALL_CONFIG_KEY, STORED_TEXT));
    target.dispatchEvent(storageEvent(NEXT_INSTALL_CONFIG_KEY, "{}"));
    expect(watch.onChangedElsewhere).not.toHaveBeenCalled();
    target.dispatchEvent(storageEvent(INSTALL_CONFIG_KEY, OTHER_BACKEND_TEXT));
    expect(watch.onChangedElsewhere).toHaveBeenCalledTimes(1);
    stop();
    target.dispatchEvent(storageEvent(INSTALL_CONFIG_KEY, OTHER_BACKEND_TEXT));
    target.dispatchEvent(storageEvent(INSTALL_CONFIG_KEY, RENAMED_TEXT));

    expect(watch.onChangedElsewhere).toHaveBeenCalledTimes(1);
    expect(watch.onLiveChange).not.toHaveBeenCalled();
  });

  // Stopping every other window on a rename would lose what it was typing, for
  // settings that leave the backend as it is.
  it("hands over a copy another window stored with only a new name, without stopping", () => {
    const target = new EventTarget();
    const watch = { onChangedElsewhere: vi.fn(), onLiveChange: vi.fn() };

    watchInstallConfig(HELD, watch, target);
    target.dispatchEvent(storageEvent(INSTALL_CONFIG_KEY, RENAMED_TEXT));

    expect(watch.onLiveChange).toHaveBeenCalledExactlyOnceWith({
      config: { ...STORED_CONFIG, appName: "Ramp Records" },
      stored: RENAMED_TEXT,
    });
    expect(watch.onChangedElsewhere).not.toHaveBeenCalled();
  });

  it.each([
    ["another backend", OTHER_BACKEND_TEXT],
    ["a copy that is not a config", "{"],
    ["a removal", null],
    ...SAME_BACKEND_RESTARTS,
  ])("calls back that another window changed it for %s", (_, newValue) => {
    const target = new EventTarget();
    const watch = { onChangedElsewhere: vi.fn(), onLiveChange: vi.fn() };

    watchInstallConfig(HELD, watch, target);
    target.dispatchEvent(storageEvent(INSTALL_CONFIG_KEY, newValue));

    expect(watch.onChangedElsewhere).toHaveBeenCalledTimes(1);
    expect(watch.onLiveChange).not.toHaveBeenCalled();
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

  it.each([
    ["localStorage", () => defaultInstallConfigDeps.storage()],
    ["sessionStorage", () => defaultInstallConfigDeps.session()],
  ])("gives the browser's %s", (name, reach) => {
    const storage = memoryStorage();
    vi.stubGlobal(name, storage);

    expect(reach()).toBe(storage);
  });

  it.each([
    ["localStorage", () => defaultInstallConfigDeps.storage()],
    ["sessionStorage", () => defaultInstallConfigDeps.session()],
  ])("gives no storage when the browser blocks %s", (name, reach) => {
    const original = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, {
      configurable: true,
      get() {
        throw new DOMException("Access is denied", "SecurityError");
      },
    });
    try {
      expect(reach()).toBeNull();
    } finally {
      if (original) Object.defineProperty(globalThis, name, original);
      else Reflect.deleteProperty(globalThis, name);
    }
  });

  it.each([true, false])(
    "reads the connection from navigator.onLine (%s)",
    (onLine) => {
      vi.stubGlobal("navigator", { onLine });

      expect(defaultInstallConfigDeps.isOnline()).toBe(onLine);
    },
  );

  it("counts what waits on the device with the outbox's own count", () => {
    expect(defaultInstallConfigDeps.unsyncedCounts).toBe(unsyncedCounts);
  });

  it("counts the open flights kept in the browser's localStorage", () => {
    const key = flightSessionsKey(STORED_NAMESPACE, "pilot-1", "program-1");
    vi.stubGlobal("localStorage", {
      length: 1,
      key: (index: number) => (index === 0 ? key : null),
      getItem: () => "[{}]",
    });

    expect(defaultInstallConfigDeps.openFlightSessions()).toEqual(
      new Map([[STORED_NAMESPACE, 1]]),
    );
  });
});

// A device holding the stored copy and a waiting backend change, online, with
// nothing queued unless `counts` says so.
const WAITING_STORAGE = {
  [INSTALL_CONFIG_KEY]: STORED_TEXT,
  [NEXT_INSTALL_CONFIG_KEY]: OTHER_BACKEND_TEXT,
};

function waitingDevice(counts: Record<string, number> = {}) {
  const storage = memoryStorage(WAITING_STORAGE);
  const deps = depsFor(storage, () => answer(200, OTHER_BACKEND_TEXT), {
    [STORED_NAMESPACE]: 0,
    ...counts,
  });
  return { storage, deps };
}

function waitingFor(reason: string) {
  return { next: OTHER_BACKEND_CONFIG, namespaceChange: true, reason };
}

function readyOn(
  config: InstallConfig,
  stored: string | null,
  more: {
    stranded?: Map<string, number>;
    strandedFlights?: Map<string, number>;
    left?: string;
  } = {},
) {
  return {
    status: "ready",
    held: { config, stored },
    stranded: new Map(),
    strandedFlights: new Map(),
    ...more,
  };
}

function answer(status: number, body: string): Promise<Response> {
  return Promise.resolve(new Response(body, { status }));
}

function depsFor(
  storage: MemoryStorage,
  fetchConfig: (signal: AbortSignal) => Promise<Response>,
  counts: Record<string, number> = {},
) {
  const session = memoryStorage();
  return {
    storage: () => storage,
    session: () => session,
    isOnline: vi.fn(() => true),
    fetchConfig: vi.fn(fetchConfig),
    unsyncedCounts: vi.fn(() =>
      Promise.resolve(new Map(Object.entries(counts))),
    ),
    openFlightSessions: vi.fn(() => new Map<string, number>()),
  };
}

type MemoryStorage = ReturnType<typeof memoryStorage>;

function memoryStorage(entries: Record<string, string> = {}) {
  const items = new Map(Object.entries(entries));
  return {
    items,
    getItem: (key: string): string | null => items.get(key) ?? null,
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

function versionError() {
  return new DOMException("The requested version is older.", "VersionError");
}

// The edge runtime has no StorageEvent; the listener reads only these fields.
function storageEvent(key: string, newValue: string | null) {
  return Object.assign(new Event("storage"), { key, newValue });
}

function otherAuthorsEntry() {
  return {
    queuedAt: 1,
    operation: {
      kind: "discrepancy" as const,
      uuid: "entry-1",
      authorId: "user-b",
      aircraftUuid: "aircraft",
      description: "Broken light",
    },
  };
}

function queuedPhoto() {
  return {
    key: "page-1.jpg",
    aircraftUuid: "aircraft",
    linkedKind: "flight" as const,
    linkedUuid: "flight-1",
    authorId: "user-b",
    name: "page-1.jpg",
    type: "image/jpeg",
    size: 1,
    queuedAt: 1,
    blob: new Blob([new Uint8Array([1])], { type: "image/jpeg" }),
  };
}
