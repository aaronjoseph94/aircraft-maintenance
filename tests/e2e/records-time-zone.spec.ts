/**
 * Responsibility: Pins the records time zone in the browser: a change needs
 *   a reason, warns when it moves today's date and the number year and says
 *   the digest's new hour, a member who is not an administrator reads it on
 *   About these records, a device on another offset is told, and Keep this
 *   time zone shows only while the zone is unconfirmed; a save refused
 *   because another tab saved first opens the review, and focus stays on the
 *   block after a save.
 * Layer: Test. Playwright spec against the demo in a production build.
 * Dependencies: @playwright/test, tests/fixtures (browserClock, demoRoles).
 *
 * Zones are asserted by IANA id, not by name: the browser's ICU may name a
 * zone differently from Node's. Two tabs share the demo's stored state, so
 * one tab stands in for another administrator.
 */
import { test, expect, type Locator, type Page } from "@playwright/test";
import { pinBrowserClock } from "../fixtures/browserClock";
import { becomePilot } from "../fixtures/demoRoles";

const SETTINGS = "/settings#records-time-zone";
const CHICAGO = "America/Chicago";
const DENVER = "America/Denver";

test("requires a reason to change the zone", async ({ page }) => {
  await openDemo(page, SETTINGS);
  const block = zoneBlock(page);
  await block.getByLabel("Time zone", { exact: true }).selectOption(CHICAGO);
  await block.getByRole("button", { name: "Change time zone" }).click();
  await expect(block.getByRole("alert")).toHaveText(
    "Enter the reason for the change.",
  );
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("warns at 23:30 on 31 December that the date and number year change", async ({
  page,
}) => {
  await pinBrowserClock(page, Date.parse("2027-01-01T04:30:00Z"));
  await openDemo(page, SETTINGS);
  const block = zoneBlock(page);
  await block.getByLabel("Time zone", { exact: true }).selectOption("UTC");
  await block.getByLabel("Reason for the change").fill("Records kept in UTC");
  await block.getByRole("button", { name: "Change time zone" }).click();
  const dialog = page.getByRole("dialog", {
    name: "Change the records time zone?",
  });
  await expect(
    dialog.getByText(
      "Today's date changes from Thu 31 Dec 2026 to Fri 1 Jan 2027.",
    ),
  ).toBeVisible();
  await expect(
    dialog.getByText(
      "New work order and job card numbers will start using 2027.",
    ),
  ).toBeVisible();
  await expect(
    dialog.getByText(
      /^The daily alert digest then comes at about 08:00 .*\(UTC\)\.$/,
    ),
  ).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
});

test("shows a change to a member who is not an administrator", async ({
  page,
}) => {
  await openDemo(page, SETTINGS);
  await changeZone(page, CHICAGO, "Base moved to Chicago");
  await becomePilot(page);
  await page.goto("/about");
  const section = page.getByRole("region", { name: "Records time zone" });
  await expect(section).toContainText(CHICAGO);
  await expect(section.getByRole("listitem").first()).toContainText(
    "from America/New_York to America/Chicago by Alex Morgan: Base moved to Chicago",
  );
});

test.describe("on a device in Los Angeles", () => {
  test.use({ timezoneId: "America/Los_Angeles" });

  test("notes a device on another offset", async ({ page }) => {
    await openDemo(page, "/about");
    await expect(
      page.getByRole("region", { name: "Records time zone" }),
    ).toContainText("this device is on Pacific Time.");
  });

  test("lists each change's time in UTC, not the device's", async ({
    page,
  }) => {
    // 12:00 UTC is 05:00 in Los Angeles.
    await pinBrowserClock(page, Date.parse("2026-06-01T12:00:00Z"));
    await openDemo(page, SETTINGS);
    await changeZone(page, CHICAGO, "Base moved to Chicago");
    await page.goto("/about");
    await expect(
      page
        .getByRole("region", { name: "Records time zone" })
        .getByRole("listitem")
        .first(),
    ).toContainText(
      /^2026-06-01 12:0\d UTC from America\/New_York to America\/Chicago/,
    );
  });
});

test("offers Keep this time zone only while unconfirmed", async ({ page }) => {
  await openDemo(page, SETTINGS);
  const block = zoneBlock(page);
  await expect(
    block.getByRole("button", { name: "Change time zone" }),
  ).toBeVisible();
  await expect(
    block.getByRole("button", { name: "Keep this time zone" }),
  ).toHaveCount(0);

  await dropConfirmation(page);
  await page.reload();
  await expect(
    block.getByText(
      "Unconfirmed: adopted from the deployment. Confirm or change it.",
    ),
  ).toBeVisible();
  await block.getByLabel("Reason for the change").fill("Our base keeps it");
  await block.getByRole("button", { name: "Keep this time zone" }).click();
  await expect(block.locator(".set-live")).toHaveText(
    "Records time zone saved.",
  );
  await expect(block.getByLabel("Time zone", { exact: true })).toBeFocused();
  await expect(
    block.getByRole("button", { name: "Keep this time zone" }),
  ).toHaveCount(0);
  await expect(
    block.getByRole("button", { name: "Change time zone" }),
  ).toBeVisible();
});

test("a save refused because another tab saved first opens the review, and Keep mine saves the chosen zone", async ({
  page,
  context,
}) => {
  await openDemo(page, SETTINGS);
  const other = await context.newPage();
  await openDemo(other, SETTINGS);
  await changeZone(other, CHICAGO, "Base moved to Chicago");

  const review = await refusedChange(page, DENVER);
  await expect(review.getByRole("cell", { name: CHICAGO })).toBeVisible();
  await review.getByRole("button", { name: "Keep mine" }).click();
  await expect(review).not.toBeVisible();
  const block = zoneBlock(page);
  await expect(block.locator(".set-live")).toHaveText(
    "Records time zone saved.",
  );
  await expect(block.getByLabel("Time zone", { exact: true })).toHaveValue(
    DENVER,
  );
});

test("Use theirs reloads the form on the zone the other tab saved", async ({
  page,
  context,
}) => {
  page.on("dialog", (dialog) => void dialog.accept());
  await openDemo(page, SETTINGS);
  const other = await context.newPage();
  await openDemo(other, SETTINGS);
  await changeZone(other, CHICAGO, "Base moved to Chicago");

  const review = await refusedChange(page, DENVER);
  await review.getByRole("button", { name: "Use theirs" }).click();
  await expect(review).not.toBeVisible();
  const block = zoneBlock(page);
  await expect(block.getByLabel("Time zone", { exact: true })).toHaveValue(
    CHICAGO,
  );
  await expect(block.getByLabel("Reason for the change")).toHaveValue("");
});

test("is read-only offline", async ({ page, context }) => {
  await openDemo(page, SETTINGS);
  const block = zoneBlock(page);
  await expect(block.getByLabel("Time zone", { exact: true })).toBeEnabled();
  await context.setOffline(true);
  await expect(block.getByText("Reconnect to change.")).toBeVisible();
  await expect(block.getByLabel("Time zone", { exact: true })).toBeDisabled();
  await expect(
    block.getByRole("button", { name: "Change time zone" }),
  ).toBeDisabled();
});

test("the confirm dialog cannot be confirmed after the connection drops", async ({
  page,
  context,
}) => {
  await openDemo(page, SETTINGS);
  const block = zoneBlock(page);
  await block.getByLabel("Time zone", { exact: true }).selectOption(CHICAGO);
  await block.getByLabel("Reason for the change").fill("Base moved");
  await block.getByRole("button", { name: "Change time zone" }).click();
  const dialog = page.getByRole("dialog", {
    name: "Change the records time zone?",
  });
  const confirm = dialog.getByRole("button", { name: "Change time zone" });
  await expect(confirm).toBeEnabled();
  await context.setOffline(true);
  await expect(dialog.getByText("Reconnect to change.")).toBeVisible();
  await expect(confirm).toBeDisabled();
});

async function openDemo(page: Page, path: string) {
  await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
  await page.goto(path);
}

function zoneBlock(page: Page): Locator {
  return page.locator("#records-time-zone");
}

async function changeZone(page: Page, zone: string, reason: string) {
  const block = zoneBlock(page);
  await block.getByLabel("Time zone", { exact: true }).selectOption(zone);
  await block.getByLabel("Reason for the change").fill(reason);
  await block.getByRole("button", { name: "Change time zone" }).click();
  await page
    .getByRole("dialog", { name: "Change the records time zone?" })
    .getByRole("button", { name: "Change time zone" })
    .click();
  await expect(block.locator(".set-live")).toHaveText(
    "Records time zone saved.",
  );
  await expect(block.getByLabel("Time zone", { exact: true })).toBeFocused();
}

// Sends a change from a tab opened before another tab saved, so it is
// refused as stale and the review opens.
async function refusedChange(page: Page, zone: string): Promise<Locator> {
  const block = zoneBlock(page);
  await block.getByLabel("Time zone", { exact: true }).selectOption(zone);
  await block.getByLabel("Reason for the change").fill("Base moved again");
  await block.getByRole("button", { name: "Change time zone" }).click();
  await page
    .getByRole("dialog", { name: "Change the records time zone?" })
    .getByRole("button", { name: "Change time zone" })
    .click();
  const review = page.getByRole("dialog", {
    name: "Someone else changed this records time zone",
  });
  await expect(review).toBeVisible();
  return review;
}

// Removes the demo seed's confirming version from every stored snapshot, so
// the zone reads as the system's unconfirmed adoption.
async function dropConfirmation(page: Page) {
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("mr-v1");
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve(request.result);
    });
    const tx = db.transaction("snapshots", "readwrite");
    const cursor = tx.objectStore("snapshots").openCursor();
    cursor.onsuccess = () => {
      const entry = cursor.result;
      if (!entry) return;
      const s = entry.value;
      const rows = s.settingVersions?.recordsTimeZone;
      if (rows) s.settingVersions.recordsTimeZone = rows.slice(1);
      entry.update(s);
      entry.continue();
    };
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  });
}
