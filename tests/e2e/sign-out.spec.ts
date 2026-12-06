/**
 * Responsibility: Pins signing out on a device: a warning naming the work
 *   that has not synced, staying signed in to keep it, and a confirmed
 *   sign-out that leaves none of the user's data but keeps device settings.
 * Layer: Test. Playwright spec against the demo in a production build.
 * Dependencies: @playwright/test, tests/fixtures/localDateTime,
 *   tests/fixtures/samplePhoto.
 */
import { test, expect, type Page } from "@playwright/test";
import { localDateTime } from "../fixtures/localDateTime";
import { SAMPLE_PHOTO_PATH as PHOTO } from "../fixtures/samplePhoto";
import { openAccount, openScreen } from "../fixtures/shell";

const HOME = "Fleet overview";
const HOUR_MS = 60 * 60 * 1000;

test("warns before deleting unsynced work, keeps it on Stay signed in, and deletes it only when confirmed", async ({
  page,
  context,
}) => {
  await openDemo(page);
  await saveFavorites(page);
  expect((await deviceRecords(page)).favorites).toBe(true);
  await page.evaluate(() => localStorage.setItem("mr-theme", "dark"));
  await openScreen(page, "Flight log");
  await context.setOffline(true);
  await logFlightWithPhoto(page);
  await expect(
    page.getByText("1 entry waiting to send · Offline"),
  ).toBeVisible();

  await (
    await openAccount(page)
  )
    .getByRole("button", { name: "Sign out", exact: true })
    .click();
  const warning = page.getByRole("dialog", {
    name: "1 entry and 1 photo haven't synced",
  });
  await expect(warning).toContainText(
    "Signing out deletes them from this device.",
  );
  await warning.getByRole("button", { name: "Stay signed in" }).click();
  await expect(warning).not.toBeVisible();
  await expect(
    page.getByText("1 entry waiting to send · Offline"),
  ).toBeVisible();

  await (
    await openAccount(page)
  )
    .getByRole("button", { name: "Sign out", exact: true })
    .click();
  await Promise.all([
    page.waitForEvent("domcontentloaded"),
    warning.getByRole("button", { name: "Delete and sign out" }).click(),
  ]);
  await expect(page.getByRole("heading", { name: HOME })).toBeVisible();
  expect(await deviceRecords(page)).toEqual({
    outbox: 0,
    photos: 0,
    favorites: false,
    theme: "dark",
  });
  await openScreen(page, "Sync center");
  await expect(
    page.getByRole("heading", { name: "0 pending entries" }),
  ).toBeVisible();
});

test("signs out at once when everything has synced", async ({ page }) => {
  await openDemo(page);
  await Promise.all([
    page.waitForEvent("domcontentloaded"),
    (await openAccount(page))
      .getByRole("button", { name: "Sign out", exact: true })
      .click(),
  ]);
  await expect(page.getByRole("heading", { name: HOME })).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

/**
 * Opens the demo with the service worker controlling the page, so it still
 * loads after an offline sign-out reloads it.
 */
async function openDemo(page: Page) {
  await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
  await page.goto("/");
  const home = page.getByRole("heading", { name: HOME });
  await expect(home).toBeVisible();
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await expect(home).toBeVisible();
}

/** Logs a one-hour flight on N206DF and attaches a logbook page photo. */
async function logFlightWithPhoto(page: Page) {
  await page
    .getByRole("button", { name: "Log a completed flight", exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  const aircraft = dialog.getByLabel("Aircraft", { exact: true });
  const option = aircraft.locator("option").filter({ hasText: "N206DF" });
  await aircraft.selectOption(await option.getAttribute("value"));
  await dialog
    .getByLabel("Flight date & time")
    .fill(localDateTime(Date.now() - HOUR_MS));
  const starting = Number(
    await dialog.getByLabel("Starting Hobbs (hours)").inputValue(),
  );
  await dialog
    .getByLabel("Ending Hobbs", { exact: false })
    .fill((starting + 1).toFixed(1));
  await dialog
    .getByRole("button", { name: "Save flight", exact: true })
    .click();
  await expect(dialog).not.toBeVisible();
  const prompt = page.locator(".lp-prompt");
  await prompt.locator("input[type=file]").setInputFiles(PHOTO);
  await expect(
    prompt.getByRole("img", { name: "icon-192.png, waiting to upload" }),
  ).toBeVisible();
}

/**
 * Keeps a favourites list for the demo user in device settings, as the
 * Overview's star once did, so sign-out has a per-user setting to delete.
 */
async function saveFavorites(page: Page) {
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("mr-v1");
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result);
    });
    const tx = db.transaction("settings", "readwrite");
    tx.objectStore("settings").put(["demo-206"], "demo:demo-admin");
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  });
}

/** What the device still holds for the demo user after signing out. */
async function deviceRecords(page: Page) {
  return page.evaluate(async () => {
    const open = (name: string) =>
      new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(name);
        request.onerror = () => reject(request.error);
        request.onsuccess = () => resolve(request.result);
      });
    const read = <T>(db: IDBDatabase, store: string, op: string) =>
      new Promise<T>((resolve, reject) => {
        const source = db.transaction(store).objectStore(store);
        const request =
          op === "count" ? source.count() : source.get("demo:demo-admin");
        request.onerror = () => reject(request.error);
        request.onsuccess = () => resolve(request.result as T);
      });
    const cache = await open("mr-v1");
    const photos = await open("mr-logbook-photos-v1");
    const records = {
      outbox: await read<number>(cache, "outbox", "count"),
      photos: await read<number>(photos, "photos", "count"),
      favorites: (await read(cache, "settings", "get")) !== undefined,
      theme: localStorage.getItem("mr-theme"),
    };
    cache.close();
    photos.close();
    return records;
  });
}
