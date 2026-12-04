/**
 * Responsibility: Pins the install's manifest, icons and logo in the service
 *   worker: an offline start after one online visit has the manifest and
 *   icons, each icon and the logo keep one copy whatever their version, a
 *   copy never answers for another logo version, a logo answered 404 leaves
 *   no copy, the default aircraft photo stays for an offline reload beside
 *   the bundled one, a live install
 *   offline shows the bundled photo for a version it never fetched, a page
 *   answered at an icon path is never kept, and the cached manifest stands
 *   in for a failing Worker.
 * Layer: Test. Playwright spec against the demo in a production build,
 *   served through the install's Worker (scripts/serve-dist.mjs).
 * Dependencies: @playwright/test, src/domain/productIdentity.ts,
 *   tests/fixtures/brandImages.ts, tests/fixtures/fakeConvexSite.ts,
 *   tests/fixtures/installControl.ts.
 *
 * The headless browser fetches neither the favicon nor the manifest on its
 * own, so the page fetches them; its requests go through the service worker
 * as the browser's do. In Chromium, context.route also answers the worker's
 * own requests, which stands in for a failing Worker.
 */
import { test, expect, type Page } from "@playwright/test";
import { PRODUCT_NAME } from "../../src/domain/productIdentity";
import { pngOf } from "../fixtures/brandImages";
import {
  startFakeConvexSite,
  type FakeConvexSite,
} from "../fixtures/fakeConvexSite";
import {
  ageEdgeCache,
  resetInstall,
  setInstall,
} from "../fixtures/installControl";

const BRANDING_CACHE = "install-branding";
// Never linked by the page, so only this spec's requests cache it.
const ICON = "/icons/maskable-512.png";
// The per-version prune this replaced kept a copy in about one round in ten.
const CONCURRENT_ROUNDS = 5;
// Time for a racing delete to land once one copy shows. A cache keyed by
// path keeps that copy however long the wait, so it cannot fail a correct
// worker.
const SETTLE_MS = 300;
const LOGO = "/brand/logo";
const OLD_LOGO = "aaaaaaaaaaaaaaaa";
const NEW_LOGO = "bbbbbbbbbbbbbbbb";
const PHOTO = "/brand/aircraft";
const PHOTO_VERSION = "cccccccccccccccc";
const BUNDLED_PHOTO = "/branding/aircraft.webp";
// Past the Worker's 60 s fresh copy of the branding.
const PAST_FRESH_SECONDS = 61;
// A live install whose backend is never reached: the test runs offline.
const LIVE_INSTALL = {
  schemaVersion: 1,
  demo: "offered",
  convexUrl: "http://127.0.0.1:3210",
} as const;
// What signing in on LIVE_INSTALL keeps on the device (outboxNamespaceOf).
const LIVE_NAMESPACE = `live:${LIVE_INSTALL.convexUrl}`;

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
});

test("an offline start after one online visit still has the icons and the manifest", async ({
  page,
  context,
}) => {
  await openInstalled(page);
  await context.setOffline(true);
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Your fleet, at a glance." }),
  ).toBeVisible();

  expect(await page.evaluate(readBranding)).toEqual({
    manifestName: PRODUCT_NAME,
    iconWidths: [192, 192, 512, 512, 180],
  });
  await context.setOffline(false);
});

test("an icon fetched at a new version replaces the copy of the old one", async ({
  page,
}) => {
  await openControlled(page);

  await page.evaluate((icon) => fetch(`${icon}?v=old`), ICON);
  await expect.poll(() => cachedCopies(page)).toEqual(["?v=old"]);
  await page.evaluate((icon) => fetch(`${icon}?v=new`), ICON);
  await expect.poll(() => cachedCopies(page)).toEqual(["?v=new"]);
});

test("two versions of one icon fetched at once leave exactly one copy", async ({
  page,
}) => {
  await openControlled(page);

  for (let round = 0; round < CONCURRENT_ROUNDS; round++) {
    await page.evaluate(
      ([icon, at]) =>
        Promise.all([fetch(`${icon}?v=a${at}`), fetch(`${icon}?v=b${at}`)]),
      [ICON, round] as const,
    );
    await expect
      .poll(() => cachedCopies(page))
      .toEqual([expect.stringMatching(new RegExp(`^\\?v=[ab]${round}$`))]);
    await page.waitForTimeout(SETTLE_MS);
    expect(await cachedCopies(page), `round ${round}`).toHaveLength(1);
  }
});

test("a page answered at an icon path while installing is never kept", async ({
  page,
  context,
}) => {
  await context.route("**/icons/apple-touch.png", (route) =>
    route.fulfill({
      status: 200,
      contentType: "text/html; charset=utf-8",
      body: "<!doctype html><title>app</title>",
    }),
  );
  await openInstalled(page);

  expect(await cachedPaths(page)).toEqual([
    "/icons/192.png",
    "/icons/512.png",
    "/icons/maskable-512.png",
    "/manifest.webmanifest",
  ]);
});

test("the cached manifest answers when the Worker fails", async ({
  page,
  context,
}) => {
  await openControlled(page);
  await context.route("**/manifest.webmanifest", (route) =>
    route.fulfill({ status: 503, body: "down" }),
  );

  expect(
    await page.evaluate(async () => {
      const answer = await fetch("/manifest.webmanifest");
      return answer.ok ? (await answer.json()).name : answer.status;
    }),
  ).toBe(PRODUCT_NAME);
});

test.describe("the install's logo and default aircraft photo", () => {
  let site: FakeConvexSite;

  test.beforeAll(async () => {
    site = await startFakeConvexSite();
  });

  test.afterAll(() => site.close());

  test.afterEach(({ request }) => resetInstall(request));

  test("a logo fetched at a new version replaces the old copy, which never answers for it", async ({
    page,
    context,
    request,
  }) => {
    await showLogo(site, OLD_LOGO, 100);
    await setInstall(request, {
      vars: { DEMO: "offered", CONVEX_SITE_URL: site.url },
    });
    await openControlled(page);
    await page.evaluate((at) => fetch(at), `${LOGO}?v=${OLD_LOGO}`);
    await expect.poll(() => cachedLogoTags(page)).toEqual([`"${OLD_LOGO}"`]);

    await showLogo(site, NEW_LOGO, 200);
    await ageEdgeCache(request, PAST_FRESH_SECONDS);
    expect(await logoBytes(page, NEW_LOGO)).toBe(200);
    await expect.poll(() => cachedLogoTags(page)).toEqual([`"${NEW_LOGO}"`]);

    await context.setOffline(true);
    expect(await logoBytes(page, NEW_LOGO)).toBe(200);
    expect(await logoBytes(page, OLD_LOGO)).toBeNull();
    await context.setOffline(false);
  });

  // The Worker answers 404 only when fresh branding names no such image, as
  // after the logo is taken away or a removed version is asked for.
  test("a logo the Worker answers 404 for leaves no copy on the device, online or offline", async ({
    page,
    context,
    request,
  }) => {
    await showLogo(site, OLD_LOGO, 100);
    await setInstall(request, {
      vars: { DEMO: "offered", CONVEX_SITE_URL: site.url },
    });
    await openControlled(page);
    expect(await logoBytes(page, OLD_LOGO)).toBe(100);
    await expect.poll(() => cachedLogoTags(page)).toEqual([`"${OLD_LOGO}"`]);

    site.set({ schemaVersion: 1, accent: "cobalt" });
    site.setImage(`logo/${OLD_LOGO}`, null);
    await ageEdgeCache(request, PAST_FRESH_SECONDS);
    // Stale-while-revalidate answers from the copy once more; the refresh
    // behind it meets the 404 and drops the copy.
    expect(await logoBytes(page, OLD_LOGO)).toBe(100);
    await expect.poll(() => cachedLogoTags(page)).toEqual([]);
    expect(await logoBytes(page, OLD_LOGO)).toBeNull();

    await context.setOffline(true);
    expect(await logoBytes(page, OLD_LOGO)).toBeNull();
    await context.setOffline(false);
  });

  // A version the device never fetched answers nothing offline, so the page
  // shows the bundled photo, which every install keeps.
  test("an offline reload keeps the default aircraft photo, and the bundled one is there for a version never fetched", async ({
    page,
    context,
    request,
  }) => {
    site.set({
      schemaVersion: 1,
      accent: "cobalt",
      aircraftPhoto: { version: PHOTO_VERSION },
    });
    site.setImage(`aircraft-photo/${PHOTO_VERSION}`, pngOf(1280, 500, 300));
    await setInstall(request, {
      vars: { DEMO: "offered", CONVEX_SITE_URL: site.url },
    });
    await openControlled(page);
    expect(await imageBytes(page, `${PHOTO}?v=${PHOTO_VERSION}`)).toBe(300);

    await context.setOffline(true);
    await page.reload();
    expect(await imageBytes(page, `${PHOTO}?v=${PHOTO_VERSION}`)).toBe(300);
    expect(await imageBytes(page, `${PHOTO}?v=${NEW_LOGO}`)).toBeNull();
    expect(await imageBytes(page, BUNDLED_PHOTO)).toBeGreaterThan(0);
    await context.setOffline(false);
  });

  // A live install opens its kept copy offline; the photo that copy names
  // was never fetched on this device, so its address fails and the page
  // shows the bundled photo, never a broken image.
  test("a live install opened offline shows the bundled photo for a version never fetched", async ({
    page,
    context,
    request,
  }) => {
    await setInstall(request, { config: LIVE_INSTALL });
    await openControlled(page);
    await keepLiveCopyNaming(page, PHOTO_VERSION);
    await context.setOffline(true);

    const live = await context.newPage();
    const asked = live.waitForRequest(`**${PHOTO}?v=${PHOTO_VERSION}`);
    await live.goto("/");
    await asked;
    const art = live.locator("img.ds-aircraft-art").first();
    await expect(art).toHaveAttribute("src", BUNDLED_PHOTO);
    await art.scrollIntoViewIfNeeded();
    await expect
      .poll(() => art.evaluate((img: HTMLImageElement) => img.naturalWidth))
      .toBeGreaterThan(0);
    await context.setOffline(false);
  });
});

/**
 * Leaves on the device what signing in on LIVE_INSTALL would: a copy of the
 * records (the demo's), signed in now, whose branding names `photo`.
 */
async function keepLiveCopyNaming(page: Page, photo: string) {
  await page.evaluate(
    async ({ to, version }) => {
      const settled = <T>(request: IDBRequest<T>) =>
        new Promise<T>((resolve, reject) => {
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
      const cache = await settled(indexedDB.open("mr-v1"));
      const snapshots = cache
        .transaction("snapshots", "readwrite")
        .objectStore("snapshots");
      const copy = await settled(snapshots.get("demo"));
      if (copy === undefined) throw new Error("The demo has no cached copy.");
      const branding = { accent: "cobalt", aircraftPhoto: version };
      copy.authenticatedAt = Date.now();
      copy.installProfile = { ...copy.installProfile, branding };
      await settled(snapshots.put(copy, to));
      cache.close();
    },
    { to: LIVE_NAMESPACE, version: photo },
  );
}

// The fixture's pixels never decode, so each version is told by its size.
async function showLogo(site: FakeConvexSite, version: string, bytes: number) {
  site.set({ schemaVersion: 1, accent: "cobalt", logo: { version } });
  site.setImage(`logo/${version}`, pngOf(300, 100, bytes));
}

/** The size of the logo the page gets at `version`, or null for none. */
function logoBytes(page: Page, version: string): Promise<number | null> {
  return imageBytes(page, `${LOGO}?v=${version}`);
}

/** The size of the image the page gets at `address`, or null for none. */
function imageBytes(page: Page, address: string): Promise<number | null> {
  return page.evaluate(async (at) => {
    try {
      const answer = await fetch(at);
      return answer.ok ? (await answer.arrayBuffer()).byteLength : null;
    } catch {
      // Offline with no copy of this version: the fetch fails, as intended.
      return null;
    }
  }, address);
}

/** The ETag of each copy of the logo the worker keeps. */
function cachedLogoTags(page: Page): Promise<(string | null)[]> {
  return page.evaluate(
    async ([cacheName, logo]) => {
      const cache = await caches.open(cacheName);
      const tags: (string | null)[] = [];
      for (const key of await cache.keys()) {
        const copy = await cache.match(key);
        if (copy && new URL(key.url).pathname === logo)
          tags.push(copy.headers.get("ETag"));
      }
      return tags;
    },
    [BRANDING_CACHE, LOGO],
  );
}

/** Opens the demo once the worker is active, its install finished. */
async function openInstalled(page: Page): Promise<void> {
  await page.goto("/");
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
}

/** Opens the demo, then reloads it so the worker controls the page. */
async function openControlled(page: Page): Promise<void> {
  await openInstalled(page);
  await page.reload();
  expect(
    await page.evaluate(() => navigator.serviceWorker.controller !== null),
  ).toBe(true);
}

// In the page: the manifest's name, and each icon's width as decoded, the
// favicon both with and without its version.
async function readBranding() {
  const manifest = await (await fetch("/manifest.webmanifest")).json();
  const icons = [
    "/icons/192.png",
    "/icons/192.png?v=default",
    "/icons/512.png",
    "/icons/maskable-512.png",
    "/icons/apple-touch.png",
  ];
  const iconWidths: number[] = [];
  for (const icon of icons) {
    const image = await createImageBitmap(await (await fetch(icon)).blob());
    iconWidths.push(image.width);
  }
  return { manifestName: manifest.name, iconWidths };
}

/** The version each cached copy of {@link ICON} was fetched at. */
function cachedCopies(page: Page): Promise<string[]> {
  return page.evaluate(
    async ([cacheName, icon]) => {
      const cache = await caches.open(cacheName);
      const copies: string[] = [];
      for (const key of await cache.keys()) {
        const copy = await cache.match(key);
        if (copy && new URL(key.url).pathname === icon)
          copies.push(new URL(copy.url).search);
      }
      return copies;
    },
    [BRANDING_CACHE, ICON],
  );
}

/** The path of every entry the worker keeps, sorted. */
function cachedPaths(page: Page): Promise<string[]> {
  return page.evaluate(async (cacheName) => {
    const keys = await (await caches.open(cacheName)).keys();
    return keys.map((key) => new URL(key.url).pathname).sort();
  }, BRANDING_CACHE);
}
