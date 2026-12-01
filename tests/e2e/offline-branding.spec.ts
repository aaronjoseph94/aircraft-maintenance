/**
 * Responsibility: Pins the install's manifest and icons in the service
 *   worker: an offline start after one online visit still has both, and an
 *   icon cached under a new version replaces the copy of the old one.
 * Layer: Test. Playwright spec against the demo in a production build,
 *   served through the install's Worker (scripts/serve-dist.mjs).
 * Dependencies: @playwright/test, src/domain/productIdentity.ts.
 *
 * The headless browser fetches neither the favicon nor the manifest on its
 * own, so the page fetches them; its requests go through the service worker
 * as the browser's do.
 */
import { test, expect, type Page } from "@playwright/test";
import { PRODUCT_NAME } from "../../src/domain/productIdentity";

const BRANDING_CACHE = "install-branding";
// Never linked by the page, so only this spec's requests cache it.
const ICON = "/icons/maskable-512.png";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
  await page.goto("/");
  // Active only once its install, which fetches the branding, has finished.
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
});

test("an offline start after one online visit still has the icons and the manifest", async ({
  page,
  context,
}) => {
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
  await page.reload();
  expect(
    await page.evaluate(() => navigator.serviceWorker.controller !== null),
  ).toBe(true);

  await page.evaluate((icon) => fetch(`${icon}?v=old`), ICON);
  await expect.poll(() => cachedVersions(page)).toEqual(["?v=old"]);
  await page.evaluate((icon) => fetch(`${icon}?v=new`), ICON);
  await expect.poll(() => cachedVersions(page)).toEqual(["?v=new"]);
  expect(await matchedVersion(page)).toBe("?v=new");
});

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

/** The query of each entry the worker keeps for {@link ICON}, oldest first. */
function cachedVersions(page: Page): Promise<string[]> {
  return page.evaluate(
    async ([cacheName, icon]) => {
      const cache = await caches.open(cacheName);
      const entries = await cache.keys(icon, { ignoreSearch: true });
      return entries.map((entry) => new URL(entry.url).search);
    },
    [BRANDING_CACHE, ICON],
  );
}

/** The query of the entry the worker's icon route answers with. */
function matchedVersion(page: Page): Promise<string | undefined> {
  return page.evaluate(
    async ([cacheName, icon]) => {
      const cache = await caches.open(cacheName);
      const match = await cache.match(`${icon}?v=new`, { ignoreSearch: true });
      return match && new URL(match.url).search;
    },
    [BRANDING_CACHE, ICON],
  );
}
