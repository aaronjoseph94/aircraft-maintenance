/**
 * Responsibility: Pins whole words on tablets and desktops, with normal and
 *   larger text, in the inspections' due column, the Board's key figures,
 *   the Overview's readiness legend and the maintenance calendar's days; a
 *   due column of at least 200 px; and a month that fits its card.
 * Layer: Test. Playwright spec against the demo in a production build.
 * Dependencies: @playwright/test, tests/fixtures/browserClock.ts,
 *   tests/fixtures/textFit.ts, tests/fixtures/viewport.ts.
 *
 * A sidebar used to take about 260 px from 1100 px of screen, and larger
 * text leaves about a sixth less room, so these blocks were narrowest just
 * above 1100 px: the due column was squeezed to a letter a line. The top
 * bar gave that room back; the widths still pin the old edge.
 */
import { test, expect, type Page } from "@playwright/test";
import { pinBrowserClock } from "../fixtures/browserClock";
import { textFit } from "../fixtures/textFit";
import { resizeTo } from "../fixtures/viewport";

const HEIGHT = 900;
// The three-column inspection row's narrowest due column (maintenance.css).
const MIN_DUE_COLUMN = 200;
// Narrower screens with larger text scroll the month inside its card.
const MONTH_FITS_FROM = 900;
// The top bar's compact edges, the old sidebar's first widths and laptops.
const WIDTHS = [760, 900, 1024, 1100, 1140, 1200, 1280, 1366, 1440];
// Text that must break only between words and stay inside its box. The
// pinned clock puts a demo annual in the calendar's first month.
const CHECKS = [
  {
    name: "the inspections' due column",
    route: "/inspections",
    blocks: ".mx-insp-due > *",
    within: ".mx-insp-due",
  },
  {
    name: "the Board's key figures",
    route: "/board",
    blocks: ".ds-kpi-label > span:first-child, .ds-kpi-foot",
    within: ".ds-kpi-tile",
  },
  {
    name: "the Overview's readiness legend",
    route: "/",
    blocks: ".dash-chart-readiness .ds-chart-legend li > span",
    within: ".ds-chart-legend li",
  },
  {
    name: "the maintenance calendar's days",
    route: "/planning/calendar",
    blocks: ".mcal-day .mcal-item",
    within: ".mcal-day",
  },
];

for (const check of CHECKS)
  for (const largeText of [false, true])
    test(`words stay whole in ${check.name} from 760 to 1440 px${largeText ? " with larger text" : ""}`, async ({
      page,
    }) => {
      await openDemo(page, largeText);
      await visit(page, check.route, largeText);
      const problems: string[] = [];
      for (const width of WIDTHS) {
        await resizeTo(page, { width, height: HEIGHT });
        await expect(page.locator(check.blocks).first()).toBeVisible();
        const { broken } = await page.evaluate(textFit, check);
        problems.push(...broken.map((word) => `${width} px: ${word}`));
        if (await sidewaysScroll(page))
          problems.push(`${width} px: the page scrolls sideways`);
      }
      expect(problems).toEqual([]);
    });

for (const largeText of [false, true])
  test(`the inspections' due column keeps ${MIN_DUE_COLUMN} px from 760 to 1440 px${largeText ? " with larger text" : ""}`, async ({
    page,
  }) => {
    await openDemo(page, largeText);
    await visit(page, "/inspections", largeText);
    const cell = page.locator(".mx-insp-due").first();
    const narrow = await failingWidths(page, WIDTHS, () =>
      cell.evaluate(
        (el: HTMLElement, min) => el.offsetWidth < min,
        MIN_DUE_COLUMN,
      ),
    );
    expect(narrow).toEqual([]);
  });

// The undated list moves under the month where beside it the days would
// have to scroll.
for (const largeText of [false, true])
  test(`the calendar's month fits its card from ${MONTH_FITS_FROM} to 1440 px${largeText ? " with larger text" : ""}`, async ({
    page,
  }) => {
    await openDemo(page, largeText);
    await visit(page, "/planning/calendar", largeText);
    const frame = page.locator(".mcal-grid-frame");
    const widths = WIDTHS.filter((width) => width >= MONTH_FITS_FROM);
    const scrolled = await failingWidths(page, widths, () =>
      frame.evaluate((el) => el.scrollWidth > el.clientWidth),
    );
    expect(scrolled).toEqual([]);
  });

async function openDemo(page: Page, largeText: boolean) {
  await pinBrowserClock(page);
  await page.addInitScript((large) => {
    sessionStorage.setItem("mr-demo", "true");
    if (large) localStorage.setItem("mr-large-text", "on");
  }, largeText);
}

async function visit(page: Page, route: string, largeText: boolean) {
  await page.goto(route);
  await expect(page.getByRole("main")).toBeVisible();
  await expect(page.locator(".ds-skeleton")).toHaveCount(0);
  // Fails loudly if the setting's storage key drifts, which would otherwise
  // let the larger-text tests pass at normal size.
  const html = page.locator("html");
  if (largeText) await expect(html).toHaveClass(/\blarge-text\b/);
  else await expect(html).not.toHaveClass(/\blarge-text\b/);
}

// The widths, in order, at which the check reports a failure.
async function failingWidths(
  page: Page,
  widths: number[],
  fails: () => Promise<boolean>,
) {
  const failed: number[] = [];
  for (const width of widths) {
    await resizeTo(page, { width, height: HEIGHT });
    if (await fails()) failed.push(width);
  }
  return failed;
}

async function sidewaysScroll(page: Page) {
  return page.evaluate(
    () =>
      document.documentElement.scrollWidth >
      document.documentElement.clientWidth,
  );
}
