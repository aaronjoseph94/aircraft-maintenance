/**
 * Responsibility: Resizes the page and waits for the app shell to take the
 *   layout that width implies, so a measurement never sees the old one.
 * Layer: Test. Fixture for the Playwright specs; needs the app shell on screen.
 * Dependencies: @playwright/test, src/components/design.tsx (Breakpoint type).
 *
 * The shell picks desktop, tablet or phone in JavaScript, on matchMedia change
 * events Chromium sends at its next rendering step. setViewportSize returns
 * before that step, so layout read straight away can be the old shell at the
 * new width (a wide layout held at 760 px scrolls the page sideways).
 */
import { expect, type Page } from "@playwright/test";
import type { Breakpoint } from "../../src/components/design";

// DESKTOP_QUERY and PHONE_QUERY in src/components/design.tsx. Copied because
// the app keeps them private, and exporting them would change app code.
const DESKTOP_MIN_WIDTH = 1100;
const PHONE_MAX_WIDTH = 759;

/**
 * Resizes the page and waits until `.app-layout` carries the class of the
 * breakpoint the new width falls in.
 *
 * @param page - A page already showing the app shell.
 * @param size - The new viewport, in CSS pixels.
 * @throws Playwright's assertion error when the shell does not reach that
 *   layout within the expect timeout.
 */
export async function resizeTo(
  page: Page,
  size: { width: number; height: number },
): Promise<void> {
  await page.setViewportSize(size);
  await expect(page.locator(".app-layout")).toHaveClass(
    new RegExp(`\\b${breakpointFor(size.width)}\\b`),
  );
}

function breakpointFor(width: number): Breakpoint {
  if (width >= DESKTOP_MIN_WIDTH) return "desktop";
  return width <= PHONE_MAX_WIDTH ? "phone" : "tablet";
}
