/**
 * Responsibility: Pins start-up with and without a stored install config, the
 *   install's name from the first screen on, and a settings change while the
 *   app is open: a new name applies at once, a new backend waits for Reload
 *   now, online and with nothing waiting, other windows stop, a move removes
 *   the earlier backend's sign-in and copy, and work left under an earlier
 *   server is shown.
 * Layer: Test. Playwright spec against the demo in a production build.
 * Dependencies: @playwright/test, tests/fixtures/installControl.ts,
 *   src/data/installConfig.ts, src/domain/installConfig.ts.
 *
 * The server answers /config.json with tests/fixtures/install-e2e.json (the
 * demo offered) until a spec changes it. CI has no Convex backend, so a
 * backend change goes between the demo's namespace and a loopback address
 * the demo never opens, and a sign-in there is written by hand; the live
 * path is pinned by the loader's and src/main.tsx's unit tests.
 */
import { test, expect, type BrowserContext, type Page } from "@playwright/test";
import { resetInstall, setInstall } from "../fixtures/installControl";
import { requestAdoption } from "../../src/data/installConfig";
import { installConfigSchema } from "../../src/domain/installConfig";

const HOME = "Your fleet, at a glance.";
const INSTALL_CONFIG_KEY = "mr-install-config";
const DEMO_TAB_KEY = "mr-demo";
const OBSERVATION = "Start-up check: left landing light inoperative";
// Well under the first load's 10 s limit (FIRST_LOAD_TIMEOUT_MS), so a start
// that waited on /config.json would miss it.
const STORED_START_MS = 5_000;
// The device cache, which start-up's count of unsynced entries opens first.
const DEVICE_CACHE = "mr-v1";
const HOLD_FLAG = "test-hold-start-until-online";
const SYNC_HOLD_FLAG = "test-hold-sync";
const NEXT_INSTALL_CONFIG_KEY = "mr-install-config-next";
const ADOPT_REQUEST_KEY = "mr-install-adopt";
const OFFERED = { schemaVersion: 1, demo: "offered" } as const;
const NEW_BACKEND = { ...OFFERED, convexUrl: "http://127.0.0.1:3210" };
const NEW_NAME = "Hangar Test Records";
const EARLIER_NAMESPACE = "live:https://earlier.convex.cloud";
const READY = "This install's settings changed. Reload to apply.";
const OFFLINE_NOTICE =
  "This install's settings changed. Connect to the internet, then reload to apply.";
const CHANGED_ELSEWHERE = "Settings changed in another window.";
const EARLIER_WORK =
  "1 entry or photo from an earlier server is still on this device and can't sync here.";
// What a sign-in on NEW_BACKEND keeps: Convex Auth's tokens under this
// prefix (authStorageFor in src/main.tsx) and the records' cached copy.
const LOOPBACK_NAMESPACE = `live:${NEW_BACKEND.convexUrl}`;
const LOOPBACK_SIGN_IN = `mr-auth:${NEW_BACKEND.convexUrl}:`;

/** What the start-up hold's two init scripts share on `window`. */
interface StartHold {
  /** Set once the page's first open of the device cache is held. */
  holding: boolean;
  /** The online listeners the app added after the hold began. */
  appListeners: number;
  /** Settles on the browser's online event, which ends the hold. */
  online: Promise<void>;
  /**
   * Whether that event came while the open was held, before the app listened
   * for one.
   */
  onlineMidStart?: boolean;
}
type HoldWindow = Window & { startHold?: StartHold };

/** What Reload now asks the next start to adopt, and whether it overrides. */
interface Adoption {
  next?: object;
  override?: boolean;
}

interface SyncHold {
  /** Lets the held removal of a synced entry finish. */
  releaseSync?: () => void;
}

test.afterEach(({ request }) => resetInstall(request));

test.describe("a device's first load", () => {
  // A backend makes the first screen the sign-in screen, which stays up while
  // nobody is signed in.
  test("an install's name set before it names the sign-in screen, the workspace and the manifest", async ({
    page,
    request,
  }) => {
    await setInstall(request, {
      config: { ...NEW_BACKEND, appName: NEW_NAME },
    });
    await page.goto("/");
    await expect(
      page.getByRole("heading", { name: "Welcome back." }),
    ).toBeVisible();
    await expect(page).toHaveTitle(NEW_NAME);
    await expect(page.locator(".welcome-card .ds-wordmark")).toHaveText(
      NEW_NAME,
    );

    await page.getByRole("button", { name: /Explore the local demo/ }).click();
    await expect(page.getByRole("heading", { name: HOME })).toBeVisible();
    await expect(page).toHaveTitle(`Overview · ${NEW_NAME}`);
    const manifest = await page.evaluate(async () => {
      const answer = await fetch("/manifest.webmanifest");
      return (await answer.json()) as { name: string };
    });
    expect(manifest.name).toBe(NEW_NAME);
  });
});

test.describe("a device that has opened the app before", () => {
  test("starts offline from its stored copy, and what waited syncs", async ({
    page,
    context,
  }) => {
    await openDemoWithWorker(page);
    await context.setOffline(true);
    await page.reload();
    await expect(page.getByRole("heading", { name: HOME })).toBeVisible();
    await queueReport(page);
    await page.getByRole("link", { name: /Sync center/ }).click();
    await expect(
      page.getByRole("heading", { name: "1 pending entry" }),
    ).toBeVisible();
    await context.setOffline(false);
    await expect(
      page.getByRole("heading", { name: "0 pending entries" }),
    ).toBeVisible();
  });

  // The store reads the connection when its module loads, but listens for
  // changes only once the workspace mounts, after start-up's count. Holding
  // the count until the browser is online puts the online event in that gap;
  // onlineMidStart fails the spec if the count's time limit ran out first
  // (UNSYNCED_COUNT_TIMEOUT_MS).
  test("syncs what waited when the connection returns during start-up", async ({
    page,
    context,
  }) => {
    await holdStartUntilOnline(page);
    await openDemoWithWorker(page);
    await context.setOffline(true);
    await queueReport(page);
    await page.evaluate(
      (flag) => sessionStorage.setItem(flag, "true"),
      HOLD_FLAG,
    );
    await page.reload({ waitUntil: "domcontentloaded" });
    await context.setOffline(false);
    await expect
      .poll(() =>
        page.evaluate(() => (window as HoldWindow).startHold?.onlineMidStart),
      )
      .toBe(true);
    await page.getByRole("link", { name: /Sync center/ }).click();
    await expect(
      page.getByRole("heading", { name: "0 pending entries" }),
    ).toBeVisible();
  });

  test("asks to connect when its stored copy is gone, and keeps its entries", async ({
    page,
    context,
  }) => {
    await openDemoWithWorker(page);
    await context.setOffline(true);
    await queueReport(page);
    await page.evaluate(
      (key) => localStorage.removeItem(key),
      INSTALL_CONFIG_KEY,
    );
    await page.reload();
    await expect(
      page.getByRole("heading", { name: "Time to connect." }),
    ).toBeVisible();
    await expect(
      page.getByText(
        "Connect to the internet to finish setting up this device.",
      ),
    ).toBeVisible();
    await context.setOffline(false);
    await page.getByRole("button", { name: "Try again" }).click();
    const syncCenter = page.getByRole("link", { name: /Sync center/ });
    await expect(syncCenter).toBeVisible();
    await syncCenter.click();
    await expect(
      page.getByRole("heading", { name: "0 pending entries" }),
    ).toBeVisible();
    await page
      .getByRole("link", { name: "Discrepancies", exact: true })
      .click();
    await expect(page.getByText(OBSERVATION, { exact: true })).toHaveCount(1);
  });
});

test.describe("served without the service worker", () => {
  // page.route misses requests a service worker answers, and these specs
  // need no worker.
  test.use({ serviceWorkers: "block" });

  test("a later start opens at once while /config.json never answers", async ({
    page,
  }) => {
    await openDemo(page);
    await page.route("**/config.json", () => {});
    await page.reload();
    await expect(page.getByRole("heading", { name: HOME })).toBeVisible({
      timeout: STORED_START_MS,
    });
  });

  test("names an administrator when the install's settings are not valid, and opens once fixed", async ({
    page,
    request,
  }) => {
    await setInstall(request, { vars: { DEMO: "maybe" } });
    await chooseDemoInTab(page);
    await page.goto("/");
    await expect(
      page.getByRole("heading", { name: "This install needs attention." }),
    ).toBeVisible();
    await expect(
      page.getByText(
        "This install is not set up correctly. Contact your administrator.",
      ),
    ).toBeVisible();
    expect(
      await page.evaluate(
        (key) => localStorage.getItem(key),
        INSTALL_CONFIG_KEY,
      ),
    ).toBeNull();
    await resetInstall(request);
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByRole("heading", { name: HOME })).toBeVisible();
  });

  test("a demo-only install opens the demo with no sign-in", async ({
    page,
    request,
  }) => {
    await setInstall(request, { config: { schemaVersion: 1, demo: "only" } });
    await page.goto("/");
    await expect(page.getByRole("heading", { name: HOME })).toBeVisible();
  });
});

test.describe("a settings change while the app is open", () => {
  // The device's copy names the demo's namespace, whatever the server
  // started with.
  test.beforeEach(({ request }) => setInstall(request, { config: OFFERED }));

  test("a new name applies while the app is open", async ({
    page,
    context,
    request,
  }) => {
    await openDemo(page);
    await expect(page).not.toHaveTitle(new RegExp(NEW_NAME));
    await setInstall(request, { config: { ...OFFERED, appName: NEW_NAME } });
    await reconnect(context);
    await expect(page).toHaveTitle(`Overview · ${NEW_NAME}`);
  });

  // A rename leaves the backend as it is, so another window keeps working, and
  // keeps what it was typing.
  test("a new name another window stored applies here, keeping what was typed", async ({
    context,
    request,
  }) => {
    const windowA = await openHome(context);
    await typeReport(windowA);
    const windowB = await openHome(context);
    await setInstall(request, { config: { ...OFFERED, appName: NEW_NAME } });
    await windowB.reload();
    await expect(windowB).toHaveTitle(`Overview · ${NEW_NAME}`);

    await expect(windowA).toHaveTitle(new RegExp(`· ${NEW_NAME}$`));
    await expect(windowA.getByLabel("What did you observe?")).toHaveValue(
      OBSERVATION,
    );
    await expect(windowA.getByText(CHANGED_ELSEWHERE)).toHaveCount(0);
  });

  test("a new backend waits for Reload now, then applies online", async ({
    page,
    context,
    request,
  }) => {
    await openDemo(page);
    const active = await stored(page, INSTALL_CONFIG_KEY);
    await setInstall(request, { config: NEW_BACKEND });
    await reconnect(context);
    await expect(page.getByText(READY)).toBeVisible();

    await page.reload();
    await expect(page.getByRole("heading", { name: HOME })).toBeVisible();
    expect(await stored(page, INSTALL_CONFIG_KEY)).toBe(active);
    await page.getByRole("button", { name: "Reload now" }).click();
    await expectAdopted(page);
    await expect(page.getByRole("heading", { name: HOME })).toBeVisible();
    await expect(page.getByText(READY)).toHaveCount(0);
  });

  // An adoption at any start with an empty outbox would lock the pilot out
  // offline: the new backend has no snapshot and no sign-in yet.
  test("an offline start never adopts a waiting backend change", async ({
    page,
    context,
    request,
  }) => {
    await openDemoWithWorker(page);
    const active = await stored(page, INSTALL_CONFIG_KEY);
    await setInstall(request, { config: NEW_BACKEND });
    await waitWithReloadNow(page);
    await context.setOffline(true);
    await page.reload();
    await expect(page.getByRole("heading", { name: HOME })).toBeVisible();
    expect(await stored(page, INSTALL_CONFIG_KEY)).toBe(active);
    await expect(page.getByText(OFFLINE_NOTICE)).toBeVisible();

    await context.setOffline(false);
    await expect(
      page.getByRole("button", { name: "Reload now" }),
    ).toBeVisible();
    // The offline start kept the request for an online one, which shows it
    // named this exact copy.
    await page.reload();
    await expectAdopted(page);
  });

  test("a held device keeps its backend until its entries sync", async ({
    page,
    context,
    request,
  }) => {
    await holdSyncUntilReleased(page);
    await openDemoWithWorker(page);
    const active = await stored(page, INSTALL_CONFIG_KEY);
    await context.setOffline(true);
    await queueReport(page);
    await setInstall(request, { config: NEW_BACKEND });
    await waitWithReloadNow(page);
    await page.evaluate(
      (flag) => sessionStorage.setItem(flag, "true"),
      SYNC_HOLD_FLAG,
    );
    // Brought online while open, the page would sync the entry before a
    // start could count it; so it is left offline and opened again online.
    await page.goto("about:blank");
    await context.setOffline(false);
    await page.goto("/");
    await expect(page.getByText("Yours: 1. Other people's: 0.")).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Export my pending entries" }),
    ).toBeVisible();
    expect(await stored(page, INSTALL_CONFIG_KEY)).toBe(active);
    expect(await session(page, ADOPT_REQUEST_KEY)).toBeNull();

    await page.getByRole("link", { name: /Sync center/ }).click();
    await expect(
      page.getByRole("heading", { name: "1 pending entry" }),
    ).toBeVisible();
    await page.evaluate(() => (window as Window & SyncHold).releaseSync?.());
    await expect(
      page.getByRole("heading", { name: "0 pending entries" }),
    ).toBeVisible();
    await expect(page.getByText(READY)).toBeVisible();
    await page.getByRole("button", { name: "Reload now" }).click();
    await expectAdopted(page);
  });

  // Without a watch and a compare-and-set, a window still on the old copy
  // would keep working on it and write it back over the adoption.
  test("another window stops when one adopts", async ({ context, request }) => {
    const windowA = await openHome(context);
    const windowB = await openHome(context);
    await setInstall(request, { config: NEW_BACKEND });
    await reconnect(context);
    await expect(windowB.getByText(READY)).toBeVisible();

    await windowB.getByRole("button", { name: "Reload now" }).click();
    await expectAdopted(windowB);
    await expect(
      windowA.getByRole("heading", { name: CHANGED_ELSEWHERE }),
    ).toBeVisible();
    await expect(windowA.getByRole("heading", { name: HOME })).toHaveCount(0);

    const adopted = await stored(windowB, INSTALL_CONFIG_KEY);
    const fetchedByA: string[] = [];
    windowA.on("request", (sent) => {
      if (sent.url().endsWith("/config.json")) fetchedByA.push(sent.url());
    });
    const refreshedB = windowB.waitForResponse("**/config.json");
    await reconnect(context);
    await refreshedB;
    expect(fetchedByA).toEqual([]);
    expect(await stored(windowA, INSTALL_CONFIG_KEY)).toBe(adopted);

    await windowA.getByRole("button", { name: "Reload now" }).click();
    await expect(windowA.getByRole("heading", { name: HOME })).toBeVisible();
    await expect(windowA.getByText(CHANGED_ELSEWHERE)).toHaveCount(0);
  });

  // Entries under an earlier server never sync from here.
  test("entries left under an earlier server are shown, never hidden", async ({
    page,
    context,
  }) => {
    await openDemoWithWorker(page);
    await context.setOffline(true);
    await queueReport(page);
    await moveQueueTo(page, EARLIER_NAMESPACE);
    await context.setOffline(false);
    await page.reload();
    await expect(page.getByText(EARLIER_WORK)).toBeVisible();
  });

  // The earlier address reaches the same deployment, so a sign-in kept for it
  // would still work there, and no sign-out on the new address removes it.
  test("a move to a new backend removes the earlier sign-in and copy, and keeps its entries", async ({
    page,
    context,
    request,
  }) => {
    await setInstall(request, { config: NEW_BACKEND });
    await openDemoWithWorker(page);
    await context.setOffline(true);
    await queueReport(page);
    await moveQueueTo(page, LOOPBACK_NAMESPACE);
    await signInOnLoopback(page);
    expect(await signInKeys(page)).toHaveLength(2);
    expect(await cacheKeys(page, "snapshots")).toContain(LOOPBACK_NAMESPACE);
    await setInstall(request, { config: OFFERED });
    await waitWithReloadNow(page, { next: OFFERED, override: true });
    await context.setOffline(false);
    await page.reload();

    await expect(page.getByText(EARLIER_WORK)).toBeVisible();
    const adopted: unknown = JSON.parse(
      (await stored(page, INSTALL_CONFIG_KEY)) ?? "null",
    );
    expect(adopted).toMatchObject(OFFERED);
    expect(adopted).not.toHaveProperty("convexUrl");
    expect(await signInKeys(page)).toEqual([]);
    await expect
      .poll(() => cacheKeys(page, "snapshots"))
      .not.toContain(LOOPBACK_NAMESPACE);
    expect(await cacheKeys(page, "outbox")).toEqual([
      expect.stringMatching(`^${LOOPBACK_NAMESPACE}:`),
    ]);
  });
});

/** Makes every page this test loads open the demo, as its button would. */
async function chooseDemoInTab(page: Page) {
  await page.addInitScript(
    (key) => sessionStorage.setItem(key, "true"),
    DEMO_TAB_KEY,
  );
}

/** Opens the demo home, which stores the served config on this device. */
async function openDemo(page: Page) {
  await chooseDemoInTab(page);
  await page.goto("/");
  await expect(page.getByRole("heading", { name: HOME })).toBeVisible();
}

/** Opens the demo with a service worker active, so a reload opens offline. */
async function openDemoWithWorker(page: Page) {
  await openDemo(page);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
}

/** Opens the demo home in a new window of `context`. */
async function openHome(context: BrowserContext) {
  const page = await context.newPage();
  await openDemo(page);
  return page;
}

/** Goes offline and back online: each open window refreshes its config. */
async function reconnect(context: BrowserContext) {
  await context.setOffline(true);
  await context.setOffline(false);
}

/** What this origin's localStorage holds under `key`. */
function stored(page: Page, key: string) {
  return page.evaluate((name) => localStorage.getItem(name), key);
}

/** What this tab's sessionStorage holds under `key`. */
function session(page: Page, key: string) {
  return page.evaluate((name) => sessionStorage.getItem(name), key);
}

/**
 * Waits until the device's active copy names the new backend. Reload now
 * reloads the page, and a read made while it navigates counts as not yet.
 */
async function expectAdopted(page: Page) {
  const activeCopy = () =>
    stored(page, INSTALL_CONFIG_KEY).then(
      (text) => JSON.parse(text ?? "null") as unknown,
      () => null,
    );
  await expect
    .poll(activeCopy)
    .toMatchObject({ convexUrl: NEW_BACKEND.convexUrl });
}

/**
 * Stores `next` (the new backend unless given) as the waiting copy, with the
 * adoption request Reload now writes for it, as if pressed just before the
 * device lost its connection; `override` as a system administrator's Move to
 * the new settings anyway.
 */
async function waitWithReloadNow(
  page: Page,
  { next = NEW_BACKEND, override = false }: Adoption = {},
) {
  let request = "";
  requestAdoption(
    installConfigSchema.parse(next),
    { override },
    {
      session: () => ({
        getItem: () => null,
        setItem: (_key, text) => void (request = text),
        removeItem: () => undefined,
      }),
    },
  );
  await page.evaluate(
    ({ keys, next, adopt }) => {
      localStorage.setItem(keys.next, next);
      sessionStorage.setItem(keys.adopt, adopt);
    },
    {
      keys: { next: NEXT_INSTALL_CONFIG_KEY, adopt: ADOPT_REQUEST_KEY },
      next: JSON.stringify(next),
      adopt: request,
    },
  );
}

/** Moves every entry queued for the demo to `namespace` in the device cache. */
async function moveQueueTo(page: Page, namespace: string) {
  await page.evaluate(
    async ({ database, to }) => {
      const settled = <T>(request: IDBRequest<T>) =>
        new Promise<T>((resolve, reject) => {
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
      const cache = await settled(indexedDB.open(database));
      const transaction = cache.transaction("outbox", "readwrite");
      const outbox = transaction.objectStore("outbox");
      const entries: { namespace: string; operation: { uuid: string } }[] =
        await settled(outbox.getAll());
      for (const entry of entries.filter((e) => e.namespace === "demo")) {
        outbox.delete(`demo:${entry.operation.uuid}`);
        outbox.put(
          { ...entry, namespace: to },
          `${to}:${entry.operation.uuid}`,
        );
      }
      await new Promise((resolve) => (transaction.oncomplete = resolve));
      cache.close();
    },
    { database: DEVICE_CACHE, to: namespace },
  );
}

/**
 * Leaves on the device what signing in on NEW_BACKEND would: Convex Auth's
 * tokens under its sign-in prefix, and a cached copy of the records (the
 * demo's, copied).
 */
async function signInOnLoopback(page: Page) {
  await page.evaluate(
    async ({ database, to, prefix }) => {
      for (const token of ["__convexAuthJWT", "__convexAuthRefreshToken"])
        localStorage.setItem(`${prefix}${token}_loopback`, "token");
      const settled = <T>(request: IDBRequest<T>) =>
        new Promise<T>((resolve, reject) => {
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
      const cache = await settled(indexedDB.open(database));
      const snapshots = cache
        .transaction("snapshots", "readwrite")
        .objectStore("snapshots");
      const copy: unknown = await settled(snapshots.get("demo"));
      if (copy === undefined) throw new Error("The demo has no cached copy.");
      await settled(snapshots.put(copy, to));
      cache.close();
    },
    {
      database: DEVICE_CACHE,
      to: LOOPBACK_NAMESPACE,
      prefix: LOOPBACK_SIGN_IN,
    },
  );
}

/** The sign-in keys this origin's localStorage holds for NEW_BACKEND. */
function signInKeys(page: Page) {
  return page.evaluate(
    (prefix) =>
      Object.keys(localStorage).filter((key) => key.startsWith(prefix)),
    LOOPBACK_SIGN_IN,
  );
}

/** The keys of one object store in the device cache. */
function cacheKeys(page: Page, store: "snapshots" | "outbox") {
  return page.evaluate(
    async ({ database, name }) => {
      const settled = <T>(request: IDBRequest<T>) =>
        new Promise<T>((resolve, reject) => {
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
      const cache = await settled(indexedDB.open(database));
      const keys = await settled(
        cache.transaction(name).objectStore(name).getAllKeys(),
      );
      cache.close();
      return keys.map(String);
    },
    { database: DEVICE_CACHE, name: store },
  );
}

/** Opens the problem report form and types the observation, unsaved. */
async function typeReport(page: Page) {
  await page.getByRole("link", { name: "Discrepancies", exact: true }).click();
  await page.getByRole("button", { name: "Report a problem" }).click();
  await page.getByLabel("What did you observe?").fill(OBSERVATION);
}

/** Reports a problem and waits until it is queued on the device. */
async function queueReport(page: Page) {
  await typeReport(page);
  await page.getByRole("button", { name: "Save report" }).click();
  await expect(
    page.getByText("1 entry waiting to send · Offline"),
  ).toBeVisible();
}

/**
 * Once HOLD_FLAG is set, holds the next page's first open of the device
 * cache until the browser goes online, and records in `onlineMidStart`
 * whether the event came mid-start. Init scripts run in the order added,
 * before the page's own scripts.
 */
async function holdStartUntilOnline(page: Page) {
  await page.addInitScript(watchOnlineEvent, HOLD_FLAG);
  await page.addInitScript(holdFirstOpen, DEVICE_CACHE);
}

/** Init script: starts the hold's state and counts the app's listeners. */
function watchOnlineEvent(flag: string) {
  if (sessionStorage.getItem(flag) !== "true") return;
  sessionStorage.removeItem(flag);
  const listen = window.addEventListener.bind(window);
  let release = () => {};
  const hold: StartHold = {
    holding: false,
    appListeners: 0,
    online: new Promise<void>((resolve) => (release = resolve)),
  };
  (window as HoldWindow).startHold = hold;
  listen("online", () => {
    hold.onlineMidStart = hold.holding && hold.appListeners === 0;
    release();
  });
  window.addEventListener = ((
    type: string,
    ...rest: [EventListener, AddEventListenerOptions?]
  ) => {
    if (hold.holding && type === "online") hold.appListeners += 1;
    listen(type, ...rest);
  }) as typeof window.addEventListener;
}

/** Init script: holds the first open of `database` until the online event. */
function holdFirstOpen(database: string) {
  const hold = (window as HoldWindow).startHold;
  if (hold === undefined) return;
  const holdSuccess = (request: IDBOpenDBRequest) => {
    const listen = request.addEventListener.bind(request);
    request.addEventListener = ((
      type: string,
      listener: EventListener,
      options?: AddEventListenerOptions,
    ) => {
      const held: EventListener = (event) =>
        void hold.online.then(() => listener(event));
      listen(type, type === "success" ? held : listener, options);
    }) as typeof request.addEventListener;
  };
  const open = IDBFactory.prototype.open;
  IDBFactory.prototype.open = function (
    this: IDBFactory,
    name: string,
    version?: number,
  ) {
    const request = open.call(this, name, version);
    if (hold.holding || name !== database) return request;
    hold.holding = true;
    holdSuccess(request);
    return request;
  };
}

/**
 * Once SYNC_HOLD_FLAG is set, holds back the page's next removal of a synced
 * entry from the device's outbox until `releaseSync()`: the workspace keeps
 * showing the entry as waiting, as on a slow connection.
 */
async function holdSyncUntilReleased(page: Page) {
  await page.addInitScript(holdNextRemoval, SYNC_HOLD_FLAG);
}

/** Init script: once `flag` is set, holds the next outbox removal's success. */
function holdNextRemoval(flag: string) {
  let release = () => {};
  const released = new Promise<void>((resolve) => (release = resolve));
  (window as Window & SyncHold).releaseSync = () => release();
  const holdSuccess = (request: IDBRequest) => {
    const listen = request.addEventListener.bind(request);
    request.addEventListener = ((
      type: string,
      listener: EventListener,
      options?: AddEventListenerOptions,
    ) => {
      const held: EventListener = (event) =>
        void released.then(() => listener(event));
      listen(type, type === "success" ? held : listener, options);
    }) as typeof request.addEventListener;
  };
  const remove = IDBObjectStore.prototype.delete;
  IDBObjectStore.prototype.delete = function (
    this: IDBObjectStore,
    query: IDBValidKey | IDBKeyRange,
  ) {
    const request = remove.call(this, query);
    if (this.name !== "outbox" || sessionStorage.getItem(flag) !== "true")
      return request;
    sessionStorage.removeItem(flag);
    holdSuccess(request);
    return request;
  };
}
