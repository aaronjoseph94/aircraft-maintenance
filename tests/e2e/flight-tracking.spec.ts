/**
 * Responsibility: Pins Flight tracking in the demo: off until a system
 *   administrator saves a key and switches it on, then the Fly → Track
 *   entry, who is refused the screen, the list and its counts, Refresh
 *   positions, the chosen aircraft's card, All aircraft, Track flight from
 *   the Aircraft page, offline, the phone layout, and Flightradar24's
 *   credit line.
 * Layer: Test. Playwright spec against the demo in a production build.
 * Dependencies: @playwright/test, tests/fixtures (demoRoles, shell).
 *
 * The demo's provider is fake: no request leaves the browser, and the key
 * typed here is made up; the demo checks its shape and drops it.
 */
import { test, expect, type Locator, type Page } from "@playwright/test";
import { becomePilot } from "../fixtures/demoRoles";
import { openAccount, openScreen } from "../fixtures/shell";

const PHONE = { width: 390, height: 844 };
// The smallest tap target the app gives a control on a touch screen.
const MIN_TAP_PX = 44;
const REGISTRATIONS = ["N182DF", "N206DF", "N208DF"];
const MADE_UP_KEY = "demo-not-a-real-key-0000";

test("stays off, out of the menu for members, until switched on", async ({
  page,
}) => {
  await openDemo(page);
  await page.goto("/tracking");
  await expect(page.getByText("Flight tracking is off")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Refresh positions" }),
  ).toHaveCount(0);
  await page
    .getByRole("link", { name: "Open Flight tracking settings" })
    .click();
  await expect(page).toHaveURL(/\/settings#system$/);
  await expect(
    page.getByRole("form", { name: "Flight tracking settings" }),
  ).toBeVisible();
});

test("a member without See flight tracking gets no tracking at /tracking", async ({
  page,
}) => {
  await openDemo(page);
  await switchOn(page);
  await becomePilot(page);
  await page.goto("/tracking");
  await expect(page.getByText("Flight tracking access required")).toBeVisible();
  await expect(rows(page)).toHaveCount(0);
  await expect(page.getByText("All aircraft")).toHaveCount(0);
});

for (const [view, heading] of [
  ["owner portal", "Your aircraft"],
  ["board view", "Fleet summary"],
] as const)
  test(`the ${view} opens in place of /tracking`, async ({ page }) => {
    await openDemo(page);
    await switchOn(page);
    await page.goto("/tracking");
    await (
      await openAccount(page)
    )
      .getByRole("button", { name: `Preview ${view}` })
      .click();
    await expect(
      page.getByRole("heading", { name: heading, exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Flight tracking", level: 1 }),
    ).toHaveCount(0);
    await expect(rows(page)).toHaveCount(0);
  });

test("a saved key is never shown again, and Fly → Track lists the aircraft", async ({
  page,
}) => {
  await openDemo(page);
  await switchOn(page);
  await expect(page.locator("body")).not.toContainText(MADE_UP_KEY);
  await openScreen(page, "Flight tracking");
  await expect(page).toHaveURL(/\/tracking$/);
  await expect(
    page.getByRole("heading", { name: "Flight tracking", level: 1 }),
  ).toBeVisible();
  await expect(rows(page)).toHaveCount(REGISTRATIONS.length);
  for (const registration of REGISTRATIONS)
    await expect(pick(page, registration)).toBeVisible();
  await expect(page.locator(".tracking-counts")).toContainText(
    "Last refreshNot yet",
  );
  await expect(page.locator("canvas")).toHaveCount(0);
});

test("choosing another provider resets the budget to its default, in its unit", async ({
  page,
}) => {
  await openDemo(page);
  await page.goto("/settings#system");
  const settings = page.getByRole("form", { name: "Flight tracking settings" });
  await settings
    .getByLabel("Provider")
    .selectOption({ label: "Flightradar24" });
  await expect(settings.getByLabel("Monthly budget (credits)")).toHaveValue(
    "166666",
  );
  await expect(settings.getByRole("status")).toHaveText(
    "Budget reset to Flightradar24's default, 166,666 credits: it bills in credits.",
  );
  await settings
    .getByLabel("Provider")
    .selectOption({ label: "FlightAware AeroAPI" });
  await expect(settings.getByLabel("Monthly budget (US dollars)")).toHaveValue(
    "50",
  );
  await settings
    .getByRole("button", { name: "Save tracking settings" })
    .click();
  await expect(page.getByText("Flight tracking settings saved.")).toBeVisible();
});

test("Refresh positions looks the aircraft up and says what happened to each", async ({
  page,
}) => {
  await openDemo(page);
  await switchOn(page);
  await page.goto("/tracking");
  await page.getByRole("button", { name: "Refresh positions" }).click();
  await expect(page.getByText("3 of 3 aircraft up to date.")).toBeVisible();
  const list = page.getByRole("region", { name: "Aircraft" });
  await expect(list.getByText("Updated.")).toHaveCount(REGISTRATIONS.length);
  await expect(row(page, "N206DF")).toContainText(/Last seen .* ago/);
  await expect(row(page, "N206DF")).toContainText("8,500 ft · 142 kt");
  await expect(page.locator(".tracking-counts")).toContainText(
    "With a position3 of 3",
  );

  await pick(page, "N206DF").click();
  await expect(pick(page, "N206DF")).toHaveAttribute("aria-pressed", "true");
  const card = page.getByRole("complementary", { name: "N206DF details" });
  await expect(card.getByText(/° N, .*° W$/)).toBeVisible();
  await card.getByRole("button", { name: "Close details" }).click();
  await expect(card).toHaveCount(0);

  // A second press inside 5 minutes reuses the positions, free.
  await page.getByRole("button", { name: "Refresh positions" }).click();
  await expect(
    list.getByText("Up to date: looked up in the last 5 minutes."),
  ).toHaveCount(REGISTRATIONS.length);
});

test("All aircraft lists the fleet's stored positions without an error", async ({
  page,
}) => {
  await openDemo(page);
  await switchOn(page);
  await page.goto("/tracking");
  const all = page.getByRole("switch", { name: "All aircraft" });
  await all.check();
  await expect(all).toBeChecked();
  // The demo has one Flight Program, so the fleet adds no other rows.
  await expect(rows(page)).toHaveCount(REGISTRATIONS.length);
  await expect(page.getByText("Loading every aircraft…")).toHaveCount(0);
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("Track flight on the Aircraft page opens Flight tracking on that aircraft", async ({
  page,
}) => {
  await openDemo(page);
  await switchOn(page);
  await openScreen(page, "Aircraft");
  await page.getByRole("link", { name: "Track flight N208DF" }).click();
  await expect(page).toHaveURL(/\/tracking\?aircraft=N208DF$/);
  await expect(pick(page, "N208DF")).toHaveAttribute("aria-pressed", "true");
});

test("offline the screen says tracking needs a connection and lists nothing", async ({
  page,
  context,
}) => {
  await openDemo(page);
  await switchOn(page);
  await page.goto("/tracking");
  await expect(rows(page)).toHaveCount(REGISTRATIONS.length);
  await context.setOffline(true);
  await expect(
    page.getByText("Flight tracking needs a connection"),
  ).toBeVisible();
  await expect(rows(page)).toHaveCount(0);
  await context.setOffline(false);
});

test("on a phone the list fits the width and takes a thumb", async ({
  page,
}) => {
  await page.setViewportSize(PHONE);
  await openDemo(page);
  await switchOn(page);
  await page.goto("/tracking?aircraft=n206df");
  await expect(pick(page, "N206DF")).toHaveAttribute("aria-pressed", "true");
  for (const registration of REGISTRATIONS)
    expect(
      (await pick(page, registration).boundingBox())!.height,
    ).toBeGreaterThanOrEqual(MIN_TAP_PX);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(PHONE.width);
  const list = page.locator(".tracking-list .table-wrap");
  expect(
    await list.evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(0);
  const listed = row(page, "N208DF");
  await listed.scrollIntoViewIfNeeded();
  for (const cell of [
    listed.locator(".ds-pill"),
    listed.locator(".tracking-facts"),
  ])
    await expect(cell).toBeInViewport();
  await pick(page, "N208DF").click();
  await expect(
    page.getByRole("complementary", { name: "N208DF details" }),
  ).toBeInViewport();
});

test("Flightradar24 positions carry its credit line", async ({ page }) => {
  await openDemo(page);
  await switchOn(page, "Flightradar24");
  await page.goto("/tracking");
  await page.getByRole("button", { name: "Refresh positions" }).click();
  await expect(page.getByText("3 of 3 aircraft up to date.")).toBeVisible();
  await expect(page.getByText("Positions: Flightradar24")).toBeVisible();
});

/** Opens the demo as its system administrator. */
async function openDemo(page: Page) {
  await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Fleet overview" }),
  ).toBeVisible();
}

/** Saves a made-up key for the provider and switches tracking on with it. */
async function switchOn(page: Page, provider = "FlightAware AeroAPI") {
  await page.goto("/settings#system");
  await page.getByRole("button", { name: `Update ${provider} key` }).click();
  const keyForm = page.getByRole("form", { name: `New ${provider} key` });
  await keyForm.getByLabel("New API key").fill(MADE_UP_KEY);
  await keyForm.getByRole("button", { name: "Save key" }).click();
  await expect(keyForm).toHaveCount(0);
  const settings = page.getByRole("form", { name: "Flight tracking settings" });
  await settings.getByLabel("Provider").selectOption({ label: provider });
  await settings.getByRole("switch", { name: "Tracking on" }).check();
  await settings
    .getByRole("button", { name: "Save tracking settings" })
    .click();
  await expect(page.getByText("Flight tracking settings saved.")).toBeVisible();
}

/** Every aircraft row of the screen's list. */
function rows(page: Page): Locator {
  return page.locator(".tracking-row");
}

/** One aircraft's row. */
function row(page: Page, registration: string): Locator {
  return rows(page).filter({ hasText: registration });
}

/** The button that chooses one aircraft in the list. */
function pick(page: Page, registration: string): Locator {
  return page
    .getByRole("region", { name: "Aircraft" })
    .getByRole("button", { name: registration, exact: true });
}
