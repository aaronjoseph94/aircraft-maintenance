/**
 * Responsibility: Pins that a flight saved from the shell's Log flight
 *   button offers the logbook-photo notice once, on any page, online or
 *   offline, painted above the header band, its sentence read once from a
 *   polite status without moving the controls when it arrives, with Done
 *   reached by Tab and dismissing it returning focus to the main content.
 * Layer: Test. Playwright suite against the production build in demo mode.
 * Dependencies: @playwright/test, sharp (pixel read),
 *   tests/fixtures/browserClock.ts, tests/fixtures/shell.ts.
 */
import { test, expect, type Locator, type Page } from "@playwright/test";
import sharp from "sharp";
import { pinBrowserClock, pinnedFlightTime } from "../fixtures/browserClock";
import { logFlightButton, openScreen } from "../fixtures/shell";

const NOTICE = "Flight saved.";
const SENTENCE = "Flight saved. Photo the paper logbook line now or later.";
// The top bar's controls lie between the closed form and the notice.
const MAX_TABS = 40;
// Inside the notice's left padding, clear of its icon and rounded corners.
const PADDING_PROBE_PX = 6;
// Antialiasing and colour management can shift a channel by a step or two.
const CHANNEL_TOLERANCE = 3;
// The desktop and the phone, where the sentence wraps onto two lines.
const LAYOUT_WIDTHS = [1440, 390];
const LAYOUT_HEIGHT = 900;

test.beforeEach(async ({ page }) => {
  await pinBrowserClock(page);
  await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Fleet overview" }),
  ).toBeVisible();
});

test("a flight logged from the shell on the Overview offers the photo once", async ({
  page,
}) => {
  await logFlightFromShell(page);
  await dismissNoticeOnce(page);
});

test("the shell's notice is painted above the header band", async ({
  page,
}) => {
  await logFlightFromShell(page);
  const prompt = page.locator(".lp-prompt");
  const fill = await prompt.evaluate((el) =>
    getComputedStyle(el).backgroundColor.match(/\d+/g)!.map(Number),
  );
  const painted = await paintedInside(page, prompt);
  const drift = painted.map((channel, i) => Math.abs(channel - fill[i]));
  expect(Math.max(...drift)).toBeLessThanOrEqual(CHANNEL_TOLERANCE);
});

for (const width of LAYOUT_WIDTHS)
  test(`at ${width}px the controls stay put when the sentence is announced`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: LAYOUT_HEIGHT });
    const first = await logFlightWatchingFirstLayout(page);
    expect(first.announced).toBe("");
    const prompt = page.locator(".lp-prompt");
    await expect(prompt.getByRole("status").first()).toHaveText(SENTENCE);
    expect(await noticeLayout(prompt)).toEqual(first.layout);
  });

test("a flight logged offline from the shell on Aircraft offers the photo once", async ({
  page,
  context,
}) => {
  await openScreen(page, "Aircraft");
  await expect(page).toHaveURL(/\/aircraft$/);
  await context.setOffline(true);
  await logFlightFromShell(page);
  await expect(page.getByText("1 entry waiting to send")).toBeVisible();
  await dismissNoticeOnce(page);
  await expect(page).toHaveURL(/\/aircraft$/);
});

async function logFlightFromShell(page: Page) {
  await logFlightButton(page).click();
  const start = page.getByLabel("Starting Hobbs (hours)");
  const ending = (Number(await start.inputValue()) + 1).toFixed(1);
  await page.getByLabel("Ending Hobbs *", { exact: true }).fill(ending);
  await page.getByLabel("Flight date & time").fill(pinnedFlightTime(5));
  await page.getByRole("button", { name: "Save flight", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

// Logs a flight and records the notice's layout when it is first inserted,
// before its live region is filled.
async function logFlightWatchingFirstLayout(page: Page) {
  await page.evaluate(() => {
    const record = window as unknown as { firstLayout?: object };
    new MutationObserver((_, observer) => {
      const prompt = document.querySelector(".lp-prompt");
      if (!prompt) return;
      observer.disconnect();
      const measure = (el: Element) => {
        const frame = el.getBoundingClientRect();
        const done = [...el.querySelectorAll("button")].find(
          (b) => b.textContent === "Done",
        );
        return {
          height: frame.height,
          photo:
            el.querySelector(".lp-button")!.getBoundingClientRect().top -
            frame.top,
          done: done!.getBoundingClientRect().top - frame.top,
        };
      };
      record.firstLayout = {
        ...measure(prompt),
        announced: prompt.querySelector("[role=status]")?.textContent,
      };
      (window as unknown as { measure?: typeof measure }).measure = measure;
    }).observe(document.body, { childList: true, subtree: true });
  });
  await logFlightFromShell(page);
  return page.evaluate(() => {
    const { announced, ...layout } = (
      window as unknown as {
        firstLayout: Record<string, number> & { announced: string };
      }
    ).firstLayout;
    return { announced, layout };
  });
}

// The notice's height and its controls' offsets from its top, as measured
// at insertion.
async function noticeLayout(prompt: Locator) {
  return prompt.evaluate((el) =>
    (
      window as unknown as {
        measure: (el: Element) => Record<string, number>;
      }
    ).measure(el),
  );
}

async function dismissNoticeOnce(page: Page) {
  const status = page.getByRole("status").filter({ hasText: NOTICE });
  await expect(status).toHaveText(SENTENCE);
  await expect(status.getByRole("button")).toHaveCount(0);
  await expect(page.getByText(NOTICE, { exact: true })).toHaveCount(1);
  const prompt = page.locator(".lp-prompt");
  await expect(prompt).not.toHaveAttribute("role");
  // The accessibility tree holds the sentence once: the words on screen are
  // hidden from it, so a screen reader does not read them twice.
  const tree = await prompt.ariaSnapshot();
  expect(tree.match(/Flight saved\./g)).toHaveLength(1);
  const done = prompt.getByRole("button", { name: "Done", exact: true });
  await tabTo(page, done);
  await page.keyboard.press("Enter");
  await expect(prompt).toHaveCount(0);
  await expect(page.locator("#main-content")).toBeFocused();
}

// The notice sits above the page's main landmark, so Tab from the closed
// form must still reach it.
async function tabTo(page: Page, target: Locator) {
  for (let step = 0; step < MAX_TABS; step++) {
    if (await target.evaluate((el) => el === document.activeElement)) return;
    await page.keyboard.press("Tab");
  }
  await expect(target).toBeFocused();
}

// The pixel actually painted in the notice's left padding, as [r, g, b]: hit
// testing finds the notice even where the band is drawn over it.
async function paintedInside(page: Page, target: Locator) {
  const box = (await target.boundingBox())!;
  const png = await page.screenshot({
    clip: {
      x: box.x + PADDING_PROBE_PX,
      y: box.y + box.height / 2,
      width: 1,
      height: 1,
    },
  });
  const { data } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
  return [data[0], data[1], data[2]];
}
