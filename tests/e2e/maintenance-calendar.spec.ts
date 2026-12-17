/**
 * Responsibility: Pins the maintenance calendar on the demo fleet: the month
 *   grid on desktops and the agenda on phones, overdue items on today, month
 *   navigation, the aircraft filter, the undated table's sort cycle (a list
 *   on phones), item links and a busy day's "more" panel.
 * Layer: Test. Playwright spec against the demo in a production build.
 * Dependencies: @playwright/test.
 *
 * The demo's annuals fall due 24 days (N182DF) and 84 days (N206DF) from
 * today; its two 100-hour inspections have no flights to project from. The
 * spec adds a calendar inspection last done two years ago, so it is overdue.
 */
import { test, expect, type Page } from "@playwright/test";
import { openScreen } from "../fixtures/shell";

const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 900 };
const DAY_MS = 86_400_000;

test("lays the month out as a grid with overdue items on today (desktop)", async ({
  page,
}) => {
  await page.setViewportSize(DESKTOP);
  await openDemo(page);
  await addOverdueAnnual(page);
  await openScreen(page, "Maintenance calendar");
  await expect(
    page.getByRole("heading", { name: "Maintenance calendar", level: 1 }),
  ).toBeVisible();
  await expect(page.getByRole("heading", { level: 2 }).first()).toHaveText(
    monthLabel(new Date()),
  );

  const today = page.locator('td[aria-current="date"]');
  const overdue = today.getByRole("link", { name: /N206DF · OLD-ANNUAL/ });
  await expect(overdue).toContainText("Overdue");

  const undated = page.getByRole("complementary", {
    name: "Due by hours, no date",
  });
  await expect(undated.getByRole("link")).toHaveCount(2);
  await expect(
    undated.getByRole("row").filter({ hasText: "N208DF" }),
  ).toContainText("100-hour inspection");

  const annual = inDays(84);
  await showMonth(page, annual);
  await expect(
    page.getByRole("list", { name: dayLabel(annual) }).getByRole("link"),
  ).toHaveText("N206DF · Annual inspection");

  await page.getByLabel("Aircraft", { exact: true }).selectOption({
    label: "N182DF",
  });
  await expect(page.getByRole("list", { name: dayLabel(annual) })).toHaveCount(
    0,
  );
  await expect(undated.getByRole("link")).toHaveCount(0);
  await expect(undated).toContainText("Every usage limit has a date");

  await page.getByRole("button", { name: "Today", exact: true }).click();
  await page.getByLabel("Aircraft", { exact: true }).selectOption("");
  await overdue.click();
  await expect(page).toHaveURL(/\/inspections$/);
});

test("sorts the undated items by column, then back to least usage left", async ({
  page,
}) => {
  await page.setViewportSize(DESKTOP);
  await openDemo(page);
  await page.goto("/planning/calendar");
  const undated = page.getByRole("table", { name: "Due by hours, no date" });
  const header = (name: string) =>
    undated.getByRole("columnheader", { name, exact: true });
  const aircraftColumn = undated.locator("tbody tr td:first-child");
  // Least usage left first: N206DF has 8.8 h left, N208DF 31.4 h. That is
  // also Aircraft ascending, so each step pins its aria-sort state too.
  await expect(header("Remaining")).toHaveAttribute("aria-sort", "ascending");
  await expect(header("Aircraft")).toHaveAttribute("aria-sort", "none");
  await expect(aircraftColumn).toHaveText(["N206DF", "N208DF"]);

  await header("Aircraft").getByRole("button").click();
  await expect(header("Aircraft")).toHaveAttribute("aria-sort", "ascending");
  await expect(header("Remaining")).toHaveAttribute("aria-sort", "none");
  await expect(aircraftColumn).toHaveText(["N206DF", "N208DF"]);

  await header("Aircraft").getByRole("button").click();
  await expect(header("Aircraft")).toHaveAttribute("aria-sort", "descending");
  await expect(header("Remaining")).toHaveAttribute("aria-sort", "none");
  await expect(aircraftColumn).toHaveText(["N208DF", "N206DF"]);

  // A third click returns to the screen's own order: least usage left.
  await header("Aircraft").getByRole("button").click();
  await expect(header("Aircraft")).toHaveAttribute("aria-sort", "none");
  await expect(header("Remaining")).toHaveAttribute("aria-sort", "ascending");
  await expect(aircraftColumn).toHaveText(["N206DF", "N208DF"]);

  // Remaining sorted the other way reverses the list, so the sort, not the
  // data's own order, decides it.
  await header("Remaining").getByRole("button").click();
  await expect(header("Remaining")).toHaveAttribute("aria-sort", "descending");
  await expect(aircraftColumn).toHaveText(["N208DF", "N206DF"]);
});

test("becomes an agenda by day on phones", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await openDemo(page);
  await page.goto("/planning/calendar");
  await expect(page.getByRole("table")).toHaveCount(0);
  await expect(
    page.getByRole("list", { name: "Due by hours, no date" }).getByRole("link"),
  ).toHaveCount(2);
  const soon = inDays(24);
  await showMonth(page, soon);
  const agenda = page.getByRole("list", { name: /^Due in / });
  await expect(
    agenda.getByRole("heading", { name: dayLabel(soon) }),
  ).toBeVisible();
  // The item says Due soon in words, so its state is not the dot's colour alone.
  await expect(
    agenda.getByRole("list", { name: dayLabel(soon) }).getByRole("link"),
  ).toHaveText("N182DF · Annual inspectionDue soon");
  await page.getByRole("button", { name: "Next month" }).click();
  await page.getByRole("button", { name: "Next month" }).click();
  await page.getByRole("button", { name: "Next month" }).click();
  await page.getByRole("button", { name: "Next month" }).click();
  await expect(
    page.getByRole("heading", { name: /^Nothing falls due in / }),
  ).toBeVisible();
});

const BUSY_REFERENCES = ["OLD-A", "OLD-B", "OLD-C", "OLD-D"];
const MORE_GAP = 4;
const WIDTHS = [
  { name: "1280", width: 1280, height: 900 },
  { name: "768", width: 768, height: 900 },
];

// Today's cell holds four overdue inspections: one card and "+3 more".
async function openBusyDay(
  page: Page,
  size: { width: number; height: number },
  largeText = false,
) {
  await page.setViewportSize(size);
  if (largeText)
    await page.addInitScript(() => localStorage.setItem("mr-large-text", "on"));
  await openDemo(page);
  for (const reference of BUSY_REFERENCES)
    await addOverdueAnnual(page, reference);
  await openScreen(page, "Maintenance calendar");
  const cell = page.locator('td[aria-current="date"]');
  const button = cell.getByRole("button", { name: /^Show 3 more on / });
  const panel = cell.getByRole("group", { name: /^More due on / });
  await expect(button).toBeVisible();
  return { cell, button, panel };
}

for (const size of WIDTHS) {
  test.describe(`a busy day at ${size.name} px`, () => {
    test("shows one card and a +3 more button, no sideways scroll", async ({
      page,
    }) => {
      const { cell, button } = await openBusyDay(page, size);
      await expect(cell.getByRole("link")).toHaveCount(1);
      await expect(cell.getByRole("link")).toContainText("OLD-A");
      await expect(button).toHaveText("+3 more");
      await expect(button).toHaveAttribute("aria-expanded", "false");
      const box = await button.evaluate(
        (el) => el.getBoundingClientRect().height,
      );
      expect(box).toBeGreaterThanOrEqual(44 - 1);
      const sideways = await page.evaluate(
        () =>
          document.documentElement.scrollWidth >
          document.documentElement.clientWidth,
      );
      expect(sideways).toBe(false);
    });

    test("opens the rest over the grid without moving any week", async ({
      page,
    }) => {
      const { button, panel } = await openBusyDay(page, size);
      const rows = () =>
        page.evaluate(() =>
          [...document.querySelectorAll(".mcal-grid tbody tr")].map(
            (tr) => tr.getBoundingClientRect().height,
          ),
        );
      const before = await rows();
      await button.click();
      await expect(panel.getByRole("link")).toHaveCount(3);
      await expect(button).toHaveAttribute("aria-expanded", "true");
      await expect(panel.getByRole("link").first()).toBeVisible();
      // Poll until placed: left and width follow the cell, top follows the button.
      await expect
        .poll(async () => {
          const m = await measure(page);
          return [
            Math.abs(m.panel.left - m.cell.left) <= 1,
            Math.abs(m.panel.width - m.cell.width) <= 1,
            Math.abs(m.panel.top - (m.button.bottom + MORE_GAP)) <= 1,
          ];
        })
        .toEqual([true, true, true]);
      const after = await rows();
      expect(after).toHaveLength(before.length);
      after.forEach((h, i) =>
        expect(Math.abs(h - before[i])).toBeLessThanOrEqual(1),
      );
    });

    test("closes by Escape (focus on the button), a second press and another cell", async ({
      page,
    }) => {
      const { button, panel } = await openBusyDay(page, size);
      await button.click();
      await expect(panel).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(panel).toBeHidden();
      await expect(button).toBeFocused();
      await button.click();
      await expect(panel).toBeVisible();
      await button.click();
      await expect(panel).toBeHidden();
      await button.click();
      await expect(panel).toBeVisible();
      await page
        .locator(".mcal-day.outside, .mcal-day:not(.today)")
        .first()
        .click();
      await expect(panel).toBeHidden();
    });

    test("closes when the page scrolls", async ({ page }) => {
      const { button, panel } = await openBusyDay(page, size);
      const scrollable = await page.evaluate(
        () =>
          document.documentElement.scrollHeight >
          document.documentElement.clientHeight,
      );
      expect(scrollable).toBe(true);
      await button.click();
      await expect(panel).toBeVisible();
      await page.mouse.move(5, 5);
      await page.mouse.wheel(0, 300);
      await expect(panel).toBeHidden();
    });

    test("opens above the button near the bottom of the screen", async ({
      page,
    }) => {
      const { button, panel } = await openBusyDay(page, size);
      await button.evaluate((el) => el.scrollIntoView({ block: "end" }));
      await button.click();
      await expect(panel).toBeVisible();
      await expect
        .poll(async () => {
          const m = await measure(page);
          return Math.abs(m.panel.bottom - (m.button.top - MORE_GAP)) <= 1;
        })
        .toBe(true);
    });

    test("reaches the button and each link by keyboard, in order", async ({
      page,
    }) => {
      const { cell, button, panel } = await openBusyDay(page, size);
      await cell.getByRole("link").focus();
      await page.keyboard.press("Tab");
      await expect(button).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(panel).toBeVisible();
      const links = panel.getByRole("link");
      for (const reference of ["OLD-B", "OLD-C", "OLD-D"]) {
        await page.keyboard.press("Tab");
        await expect(links.filter({ hasText: reference })).toBeFocused();
      }
    });
  });
}

test("closes the panel when the aircraft filter changes", async ({ page }) => {
  const { button, panel } = await openBusyDay(page, WIDTHS[0]);
  await button.click();
  await expect(panel).toBeVisible();
  await page.getByLabel("Aircraft", { exact: true }).selectOption({
    label: "N182DF",
  });
  await expect(panel).toHaveCount(0);
});

test("closes the panel when the window is resized", async ({ page }) => {
  const { button, panel } = await openBusyDay(page, WIDTHS[0]);
  await button.click();
  await expect(panel).toBeVisible();
  await page.setViewportSize({ width: 1180, height: 900 });
  await expect(panel).toBeHidden();
  await expect(button).toHaveAttribute("aria-expanded", "false");
});

test("places the panel on its cell with larger text", async ({ page }) => {
  const { button, panel } = await openBusyDay(page, WIDTHS[0], true);
  await expect(page.locator("html")).toHaveClass(/\blarge-text\b/);
  await button.click();
  await expect(panel).toBeVisible();
  await expect
    .poll(async () => {
      const m = await measure(page);
      return [
        Math.abs(m.panel.left - m.cell.left) <= 1,
        Math.abs(m.panel.width - m.cell.width) <= 1,
        Math.abs(m.panel.top - (m.button.bottom + MORE_GAP)) <= 1,
      ];
    })
    .toEqual([true, true, true]);
});

// Boxes of today's cell, button and panel read in one evaluate, so they agree.
function measure(page: Page) {
  return page.evaluate(() => {
    const cell = document.querySelector('td[aria-current="date"]')!;
    const box = (el: Element | null) => {
      const r = el!.getBoundingClientRect();
      return { left: r.left, top: r.top, width: r.width, bottom: r.bottom };
    };
    return {
      cell: box(cell),
      button: box(cell.querySelector(".mcal-more")),
      panel: box(cell.querySelector(".mcal-more-panel")),
    };
  });
}

async function openDemo(page: Page) {
  await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Fleet overview" }),
  ).toBeVisible();
}

async function addOverdueAnnual(page: Page, reference = "OLD-ANNUAL") {
  await page.goto("/inspections");
  await page
    .getByRole("button", { name: "New inspection", exact: true })
    .click();
  const form = page.getByRole("dialog", { name: "New inspection" });
  await form.getByLabel("Reference", { exact: true }).fill(reference);
  await form.getByLabel("Description", { exact: true }).fill("Calendar check");
  await form.getByRole("checkbox", { name: "Calendar", exact: true }).check();
  await form.getByLabel("Repeat every (months)", { exact: true }).fill("12");
  await form.getByLabel("Last compliance date").fill(inDays(-730));
  await form
    .getByRole("button", { name: "Save inspection", exact: true })
    .click();
  await expect(form).not.toBeVisible();
}

// Steps forward from this month until the date's month shows.
async function showMonth(page: Page, iso: string) {
  const target = monthLabel(new Date(iso + "T00:00:00Z"));
  const heading = page.locator(".mcal-month");
  for (let step = 0; step < 4; step++) {
    if ((await heading.textContent()) === target) return;
    await page.getByRole("button", { name: "Next month" }).click();
  }
  await expect(heading).toHaveText(target);
}

// The demo seeds its dates the same way: today plus whole days, in UTC.
function inDays(days: number) {
  return new Date(Date.now() + days * DAY_MS).toISOString().slice(0, 10);
}

function monthLabel(date: Date) {
  return date.toLocaleDateString("en-GB", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

function dayLabel(iso: string) {
  return new Date(iso + "T00:00:00Z").toLocaleDateString("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  });
}
