/**
 * Responsibility: Pins logbook page photos on flights: the offer after a
 *   flight saves, a photo kept on the device while the flight waits offline
 *   and uploaded once it syncs, the thumbnail on the flight row, the
 *   full-size view and archiving with a reason; attaching leaves the offer's
 *   live sentence as it was.
 * Layer: Test. Playwright spec against the demo in a production build.
 * Dependencies: @playwright/test, tests/fixtures/localDateTime,
 *   tests/fixtures/samplePhoto.
 */
import { test, expect, type Locator, type Page } from "@playwright/test";
import { localDateTime } from "../fixtures/localDateTime";
import { SAMPLE_PHOTO_PATH as PHOTO } from "../fixtures/samplePhoto";
import { openScreen } from "../fixtures/shell";

const HOUR_MS = 60 * 60 * 1000;
const THUMBNAIL = { name: "Open logbook photo icon-192.png", exact: true };
const SENTENCE = "Flight saved. Photo the paper logbook line now or later.";

test("offers a photo after a flight saves, shows it on the row and archives it with a reason", async ({
  page,
}) => {
  await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
  await page.goto("/flights");
  await logFlight(page, "PHOTO-ONLINE");
  const prompt = page.locator(".lp-prompt");
  const sentence = prompt.locator(".sr-only[role=status]");
  await expect(sentence).toHaveText(SENTENCE);
  await prompt.locator("input[type=file]").setInputFiles(PHOTO);
  await expect(prompt.getByRole("button", THUMBNAIL)).toBeVisible();
  // The thumbnail lands outside the live region, which keeps its words.
  await expect(sentence.getByRole("button")).toHaveCount(0);
  await expect(sentence).toHaveText(SENTENCE);
  await prompt.getByRole("button", { name: "Done", exact: true }).click();
  await expect(prompt).toHaveCount(0);
  const row = page.getByRole("row").filter({ hasText: "PHOTO-ONLINE" });
  await expect(row.getByRole("button", THUMBNAIL)).toBeVisible();
  await page.reload();
  await row.getByRole("button", THUMBNAIL).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Logbook page — N206DF");
  await expect(dialog.getByRole("img", { name: "icon-192.png" })).toBeVisible();
  await dialog
    .getByRole("button", { name: "Archive photo", exact: true })
    .click();
  await dialog.getByLabel("Reason for archiving icon-192.png").fill("Blurry");
  await dialog
    .getByRole("button", { name: "Archive copy", exact: true })
    .click();
  await expect(dialog).not.toBeVisible();
  await expect(row.getByRole("button", THUMBNAIL)).toHaveCount(0);
  await expect(row.getByText("Add a photo of the logbook line")).toBeVisible();
  await openScreen(page, "Change history");
  await expect(
    page.getByText("Aircraft · file archived").first(),
  ).toBeVisible();
});

test("keeps a photo on the device while the flight waits offline and uploads it once the flight syncs", async ({
  page,
  context,
}) => {
  await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
  await page.goto("/flights");
  // Offline once the screen has loaded, so only the save itself is offline.
  await logFlight(page, "PHOTO-OFFLINE", () => context.setOffline(true));
  const prompt = page.locator(".lp-prompt");
  await prompt.locator("input[type=file]").setInputFiles(PHOTO);
  await expect(
    prompt.getByRole("img", { name: "icon-192.png, waiting to upload" }),
  ).toBeVisible();
  await expect(prompt.getByRole("button", THUMBNAIL)).toHaveCount(0);
  await page.getByRole("link", { name: /awaiting sync/ }).click();
  await expect(page.getByText("Photo waiting", { exact: true })).toBeVisible();
  await expect(page.getByText("2 pending entries")).toBeVisible();
  await context.setOffline(false);
  await expect(page.getByText("Everything is synchronized")).toBeVisible();
  await openScreen(page, "Flight log");
  const row = page.getByRole("row").filter({ hasText: "PHOTO-OFFLINE" });
  await expect(row.getByRole("button", THUMBNAIL)).toBeVisible();
});

// The compact control in a flight's row or card keeps its size: 36 by 32 with
// a pointer in a window of 760px or more, and 44 by 44 on a touch screen or
// under 760px with a mouse.
const COMPACT_SIZES = [
  { name: "1440 pointer", viewport: [1440, 900], touch: false, size: [36, 32] },
  { name: "700 mouse", viewport: [700, 900], touch: false, size: [44, 44] },
  { name: "768 touch", viewport: [768, 1024], touch: true, size: [44, 44] },
  { name: "390 touch", viewport: [390, 844], touch: true, size: [44, 44] },
] as const;
for (const { name, viewport, touch, size } of COMPACT_SIZES) {
  test.describe(`compact photo control at ${name}`, () => {
    test.use({
      viewport: { width: viewport[0], height: viewport[1] },
      hasTouch: touch,
      isMobile: touch,
    });
    test(`is ${size[0]} by ${size[1]} and still named for the logbook line`, async ({
      page,
    }) => {
      await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
      await page.goto("/flights");
      await logFlight(page, "PHOTO-SIZE");
      const camera = page.locator(".lp-icon-button");
      await expect(camera).toHaveCount(1);
      await expect(
        camera.getByLabel("Add a photo of the logbook line"),
      ).toHaveCount(1);
      // One read of the box, polled, so a resize in flight cannot split it.
      await expect
        .poll(() =>
          camera.evaluate((el) => {
            const box = el.getBoundingClientRect();
            return [Math.round(box.width), Math.round(box.height)];
          }),
        )
        .toEqual(size);
    });
  });
}

/**
 * Logs a one-hour flight on the first aircraft from the given origin;
 * `beforeSave` runs once the form is filled.
 */
async function logFlight(
  page: Page,
  origin: string,
  beforeSave: () => Promise<void> = async () => undefined,
) {
  await page
    .getByRole("button", { name: "Log a completed flight", exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  await selectAircraft(dialog, "N206DF");
  await dialog
    .getByLabel("Flight date & time")
    .fill(localDateTime(Date.now() - HOUR_MS));
  const starting = Number(
    await dialog.getByLabel("Starting Hobbs (hours)").inputValue(),
  );
  await dialog
    .getByLabel("Ending Hobbs", { exact: false })
    .fill((starting + 1).toFixed(1));
  await dialog.getByLabel("Origin", { exact: true }).fill(origin);
  await beforeSave();
  await dialog
    .getByRole("button", { name: "Save flight", exact: true })
    .click();
  await expect(dialog).not.toBeVisible();
}

async function selectAircraft(dialog: Locator, registration: string) {
  const select = dialog.getByLabel("Aircraft", { exact: true });
  const option = select.locator("option").filter({ hasText: registration });
  await select.selectOption(await option.getAttribute("value"));
}
