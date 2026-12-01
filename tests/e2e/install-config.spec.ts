/**
 * Responsibility: Pins start-up with and without a stored install config: a
 *   later start opens from the stored copy offline or on a weak signal, a
 *   device whose copy is gone asks to connect, invalid settings name an
 *   administrator, a demo-only install skips sign-in, and entries queued
 *   offline sync when the connection returns mid-start.
 * Layer: Test. Playwright spec against the demo in a production build.
 * Dependencies: @playwright/test, tests/fixtures/installControl.ts.
 *
 * The server answers /config.json with tests/fixtures/install-e2e.json (the
 * demo offered) until a spec changes it.
 */
import { test, expect, type Page } from "@playwright/test";
import { resetInstall, setInstall } from "../fixtures/installControl";

const HOME = "Your fleet, at a glance.";
const INSTALL_CONFIG_KEY = "mr-install-config";
const OBSERVATION = "Start-up check: left landing light inoperative";
// Well under the first load's 10 s limit (FIRST_LOAD_TIMEOUT_MS), so a start
// that waited on /config.json would miss it.
const STORED_START_MS = 5_000;
// The device cache, which start-up's count of unsynced entries opens first.
const DEVICE_CACHE = "mr-v1";
const HOLD_FLAG = "test-hold-start-until-online";

interface StartWatch {
  /** Whether the online event came before the app listened for one. */
  onlineMidStart?: boolean;
}

test.afterEach(({ request }) => resetInstall(request));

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
        page.evaluate(() => (window as Window & StartWatch).onlineMidStart),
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
    await page.getByRole("link", { name: /Sync center/ }).click();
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
    await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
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
    await expect(page.getByText("Welcome back.")).toHaveCount(0);
  });
});

/** Opens the demo home, which stores the served config on this device. */
async function openDemo(page: Page) {
  await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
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

/** Reports a problem and waits until it is queued on the device. */
async function queueReport(page: Page) {
  await page.getByRole("link", { name: "Discrepancies", exact: true }).click();
  await page.getByRole("button", { name: "Report a problem" }).click();
  await page.getByLabel("What did you observe?").fill(OBSERVATION);
  await page.getByRole("button", { name: "Save report" }).click();
  await expect(
    page.getByText("1 entry waiting to send · Offline"),
  ).toBeVisible();
}

/**
 * Once HOLD_FLAG is set, holds the next page's first open of the device
 * cache until the browser goes online, and records in `onlineMidStart`
 * whether the app had added an online listener by then.
 */
async function holdStartUntilOnline(page: Page) {
  await page.addInitScript(
    ({ flag, database }) => {
      if (sessionStorage.getItem(flag) !== "true") return;
      sessionStorage.removeItem(flag);
      const watch = window as Window & StartWatch;
      const listen = window.addEventListener.bind(window);
      let holding = false;
      let appListeners = 0;
      const online = new Promise<void>((resolve) =>
        listen("online", () => {
          watch.onlineMidStart = appListeners === 0;
          resolve();
        }),
      );
      window.addEventListener = ((
        type: string,
        ...rest: [EventListener, AddEventListenerOptions?]
      ) => {
        if (holding && type === "online") appListeners += 1;
        listen(type, ...rest);
      }) as typeof window.addEventListener;
      const open = IDBFactory.prototype.open;
      IDBFactory.prototype.open = function (
        this: IDBFactory,
        name: string,
        version?: number,
      ) {
        const request = open.call(this, name, version);
        if (holding || name !== database) return request;
        holding = true;
        const listenTo = request.addEventListener.bind(request);
        request.addEventListener = ((
          type: string,
          listener: EventListener,
          options?: AddEventListenerOptions,
        ) => {
          const held: EventListener = (event) =>
            void online.then(() => listener(event));
          listenTo(type, type === "success" ? held : listener, options);
        }) as typeof request.addEventListener;
        return request;
      };
    },
    { flag: HOLD_FLAG, database: DEVICE_CACHE },
  );
}
