/**
 * Responsibility: Pins the ten-row paging of the Overview's and the Aircraft
 *   page's aircraft lists, that the Aircraft page's pager sits under the
 *   cards in line with them, and the header sort cycle of the aircraft setup
 *   review: ascending, descending, then the file's own order, back on page 1.
 * Layer: Test. Playwright spec against the demo in a production build.
 * Dependencies: @playwright/test.
 */
import { test, expect, type Page } from "@playwright/test";

const INSPECTION_HEADER =
  "name,interval_hours,interval_months,interval_cycles,interval_landings,last_done_date,last_done_hours,last_done_cycles,last_done_landings,manual_reference";
// Out of order on purpose, so the file's own order differs from both sorts.
const CHECKS = [5, 12, 1, 9, 3, 11, 7, 2, 10, 4, 8, 6].map(
  (n) => `Check ${String(n).padStart(2, "0")}`,
);
// The demo's three aircraft plus nine copies: one full page and two more.
const EXTRA_AIRCRAFT = 9;

test("the Overview and Aircraft page show ten aircraft a page", async ({
  page,
}) => {
  await openDemo(page);
  await addAircraft(page, EXTRA_AIRCRAFT);
  const overview = page.getByRole("navigation", { name: "Aircraft pages" });
  await expect(overview).toContainText("Showing 1–10 of 12");
  await expect(page.locator(".dash-card")).toHaveCount(10);
  await overview.getByRole("button", { name: "Next" }).click();
  await expect(overview).toContainText("Showing 11–12 of 12");
  await expect(page.locator(".dash-card")).toHaveCount(2);

  await page.goto("/aircraft");
  const fleet = page.getByRole("navigation", { name: "Aircraft pages" });
  const rows = page
    .getByRole("list", { name: "Aircraft", exact: true })
    .locator(":scope > li");
  await expect(fleet).toContainText("Showing 1–10 of 12");
  await expect(rows).toHaveCount(10);
  await fleet.getByRole("button", { name: "Next" }).click();
  await expect(fleet).toContainText("Showing 11–12 of 12");
  await expect(rows).toHaveCount(2);
});

test("the Aircraft page's pager sits under the cards, lined up with them", async ({
  page,
}) => {
  await openDemo(page);
  await addAircraft(page, EXTRA_AIRCRAFT);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/aircraft");
  const pager = page.getByRole("navigation", { name: "Aircraft pages" });
  await expect(pager).toContainText("Showing 1–10 of 12");
  await expect
    .poll(() =>
      page.evaluate(() => {
        const nav = document.querySelector<HTMLElement>(
          'nav[aria-label="Aircraft pages"]',
        )!;
        const list = document.querySelector('ul[aria-label="Aircraft"]')!;
        const firstCard = list.querySelector(".fleet-card")!;
        const range = nav.querySelector(".dt-pager-range")!;
        const lined =
          Math.abs(
            range.getBoundingClientRect().left -
              firstCard.getBoundingClientRect().left,
          ) <= 1;
        return {
          divider: getComputedStyle(nav).borderTopWidth,
          lined,
          inCard: !!nav.closest(".ds-card, .ds-list-card"),
          afterList: nav.previousElementSibling === list,
        };
      }),
    )
    .toEqual({ divider: "0px", lined: true, inCard: false, afterList: true });
});

test("a setup review column sorts ascending, descending, then as loaded", async ({
  page,
}) => {
  await openDemo(page);
  await reviewTwelveInspections(page);
  const table = page.getByRole("table", { name: "Records to save" });
  const pager = page.getByRole("navigation", {
    name: "Records to save pages",
  });
  const header = table.getByRole("columnheader", { name: "Record" });
  const firstRecord = table.getByRole("row").nth(1).getByRole("cell").nth(1);
  await expect(pager).toContainText("Showing 1–10 of 12");
  await expect(firstRecord).toHaveText(CHECKS[0]);
  await pager.getByRole("button", { name: "Next" }).click();
  await expect(pager).toContainText("Showing 11–12 of 12");

  // A sort starts again from the first page.
  await header.getByRole("button").click();
  await expect(header).toHaveAttribute("aria-sort", "ascending");
  await expect(pager).toContainText("Showing 1–10 of 12");
  await expect(firstRecord).toHaveText("Check 01");
  await header.getByRole("button").click();
  await expect(header).toHaveAttribute("aria-sort", "descending");
  await expect(firstRecord).toHaveText("Check 12");
  await header.getByRole("button").click();
  await expect(header).toHaveAttribute("aria-sort", "none");
  await expect(firstRecord).toHaveText(CHECKS[0]);
});

async function openDemo(page: Page) {
  await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Fleet overview" }),
  ).toBeVisible();
}

// Adds an aircraft through the wizard, then pastes twelve inspections and
// opens the dry run, which saves nothing.
async function reviewTwelveInspections(page: Page) {
  await page.goto("/aircraft/setup");
  await page.getByLabel("Registration", { exact: true }).fill("N412PG");
  await page.getByLabel("Make", { exact: true }).fill("Cessna");
  await page.getByLabel("Model", { exact: true }).fill("206 Stationair");
  await page.getByLabel("Current Hobbs (hours)", { exact: true }).fill("1200");
  await page.getByLabel("Current tach (hours)", { exact: true }).fill("1100");
  await page.getByLabel("Current landings", { exact: true }).fill("800");
  await page.getByRole("button", { name: "Add aircraft", exact: true }).click();
  await page.getByRole("button", { name: "Next: Inspections" }).click();
  const rows = CHECKS.map((name) => `${name},,12,,,2026-01-10,,,,91.409`);
  await page
    .getByLabel("Inspections rows (CSV)")
    .fill([INSPECTION_HEADER, ...rows].join("\n"));
  await page.getByRole("button", { name: /Review \(dry run\)/ }).click();
  await expect(
    page.getByText(/^Save will write 12 inspections and 0 ADs\./),
  ).toBeVisible();
}

// The app has no bulk import of aircraft, so copies of N182DF are added to
// every snapshot the demo cached; the reload shows them.
async function addAircraft(page: Page, count: number) {
  await page.evaluate(async (count) => {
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
      const model = s.aircraft.find(
        (a: { uuid: string }) => a.uuid === "demo-182",
      );
      for (let n = 1; n <= count; n++)
        s.aircraft.push({
          ...model,
          uuid: `paging-${n}`,
          registration: `N90${n}PG`,
        });
      entry.update(s);
      entry.continue();
    };
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  }, count);
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Fleet overview" }),
  ).toBeVisible();
}
