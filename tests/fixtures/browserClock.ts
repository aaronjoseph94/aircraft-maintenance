/**
 * Responsibility: Fixes the browser clock for specs that type flight dates,
 *   and builds those dates from it.
 * Layer: Test. Fixture for the Playwright specs.
 * Dependencies: @playwright/test (types), tests/fixtures/localDateTime.ts.
 *
 * A flight over a year old is held for review, so a hard-coded date turns a
 * passing spec red once the calendar moves on. Dates built from the pinned
 * clock stay the same age whenever the suite runs.
 */
import type { Page } from "@playwright/test";
import { localDateTime } from "./localDateTime";

const DAY_MS = 86_400_000;

/** The instant the browser reports as now in a pinned spec. */
export const PINNED_NOW = Date.parse("2026-06-01T12:00:00Z");

/**
 * Starts the page's clock at `at` and lets it run, so two entries queued in
 * one test still get different times (the outbox orders by them). Call it
 * before the page loads.
 * @param page - The page under test.
 * @param at - The starting instant in epoch ms; {@link PINNED_NOW} by default.
 */
export async function pinBrowserClock(page: Page, at = PINNED_NOW) {
  await page.clock.install({ time: at });
}

/**
 * A flight date for a datetime-local input, a whole number of days before the
 * pinned clock.
 * @param daysAgo - How many days before {@link PINNED_NOW}.
 * @returns `YYYY-MM-DDTHH:mm`, as {@link localDateTime} formats it.
 */
export function pinnedFlightTime(daysAgo: number) {
  return localDateTime(PINNED_NOW - daysAgo * DAY_MS);
}
