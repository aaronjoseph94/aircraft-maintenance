/**
 * Responsibility: Pins how overlays leave: a dialog, sheet, menu panel or
 *   account panel plays its exit while inert, hidden and no longer modal, so
 *   the page takes input and focus at once and a second Escape, Back or press
 *   of a double click reaches nothing; a dialog reopened mid-exit opens
 *   clean; under reduced motion everything closes at once. Also pins that
 *   the "All sections" sheet opens without its dialog scrolling, that lazy
 *   images in a dialog still load, and that an overlay closing under the Ask
 *   AI sidebar leaves the page as held as it was.
 * Layer: Test. Playwright spec against the demo in a production build.
 * Dependencies: @playwright/test, tests/fixtures/shell.ts.
 *
 * Exits last about 200ms, so a check that waits for one races it. Each case
 * holds the exit mid-way instead: a slowed animation and a paused clock keep
 * the fallback timer from unmounting the overlay until the case runs the
 * clock on.
 */
import { test, expect, type Locator, type Page } from "@playwright/test";
import {
  logFlightButton,
  menuButton,
  openAccount,
  openScreen,
} from "../fixtures/shell";

const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 800 };
// Narrower than 1200px, where the Ask AI sidebar covers the page and is modal.
const TABLET = { width: 1024, height: 768 };
// Longer than the sheet's 280ms enter, so the whole slide is sampled.
const SLIDE_SAMPLE_MS = 500;
// Past usePresence's 400ms fallback, which ends an exit with no animationend.
const PAST_EXIT_MS = 500;
// Holds every exit mid-way: the animation outlasts the test and the paused
// clock keeps the fallback timer from firing.
const SLOW_EXITS =
  ".closing, .closing::before, .closing .ds-dialog-panel { animation-duration: 600s !important; }";
const DISCARD_QUESTION = "Discard what you have entered in this form?";
const REMARKS = "Night leg, crosswind landing";
// Where the scrim shows above the phone sheet's panel.
const SCRIM_POINT = { x: 195, y: 10 };
// A path the app does not serve; the lazy-image case answers it itself.
const LAZY_PROBE_PATH = "/motion-lazy-probe.png";
// Distance below a dialog's box, inside the browser's lazy-load margin.
const LAZY_PROBE_OFFSET_PX = 300;
const ONE_PIXEL_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAwS2OUAAAAABJRU5ErkJggg==",
  "base64",
);

async function startDemo(page: Page, path = "/") {
  await page.clock.install();
  await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
  await page.goto(path);
}

// Freezes the next exit in place until the case runs the clock on.
async function holdExits(page: Page) {
  await page.addStyleTag({ content: SLOW_EXITS });
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);
}

// Waits out the enter animations of a dialog, so a box read afterwards is
// where its controls stay; a read taken mid-animation misses the click.
function settleAnimations(dialog: Locator) {
  return dialog.evaluate((d) =>
    Promise.all(
      d.getAnimations({ subtree: true }).map((a) => a.finished.catch(() => 0)),
    ),
  );
}

const moreButton = (page: Page) =>
  page.getByRole("button", { name: "More", exact: true });

async function openSheet(page: Page) {
  await moreButton(page).click();
  return page.locator("dialog.more-sheet");
}

// The shell's Log a flight form, opened from the Flight log. Typing in a
// field makes the form one that asks before it is discarded.
async function openFlightForm(page: Page, { dirty = false } = {}) {
  await openScreen(page, "Flight log");
  await logFlightButton(page).click();
  const form = page.getByRole("dialog", { name: "Log a flight" });
  if (dirty) await form.getByLabel("Remarks", { exact: true }).fill(REMARKS);
  return form;
}

// Whether the browser treats the dialog as modal: false once it has left
// modal mode, which is what hands the page back its input.
function isModal(dialog: Locator) {
  return dialog.evaluate((d) => d.matches(":modal"));
}

async function expectLeftAsClosing(closing: Locator) {
  await expect(closing).toHaveAttribute("inert", "");
  await expect(closing).toHaveAttribute("aria-hidden", "true");
  await expect(closing).not.toHaveAttribute("open");
  await expect(closing).toBeVisible();
  await expect.poll(() => isModal(closing)).toBe(false);
}

function answerQuestions(page: Page): string[] {
  const questions: string[] = [];
  page.on("dialog", (question) => {
    questions.push(question.message());
    void question.accept();
  });
  return questions;
}

test.describe("on a phone", () => {
  test.use({ viewport: PHONE, hasTouch: true });

  test("the sheet slides in without the dialog scrolling to its first field", async ({
    page,
  }) => {
    await startDemo(page);
    const dialog = await openSheet(page);
    const maxScroll = await dialog.evaluate(async (d, sampleMs) => {
      let most = d.scrollTop;
      const end = performance.now() + sampleMs;
      while (performance.now() < end) {
        await new Promise(requestAnimationFrame);
        most = Math.max(most, d.scrollTop);
      }
      return most;
    }, SLIDE_SAMPLE_MS);
    expect(maxScroll).toBe(0);
  });

  test("a lazy image outside the dialog's box still loads", async ({
    page,
  }) => {
    await page.route(`**${LAZY_PROBE_PATH}`, (route) =>
      route.fulfill({ contentType: "image/png", body: ONE_PIXEL_PNG }),
    );
    await startDemo(page);
    const dialog = await openSheet(page);
    await dialog.evaluate(
      (d, [path, offset]) => {
        const img = document.createElement("img");
        img.id = "motion-lazy-probe";
        img.loading = "lazy";
        img.src = String(path);
        img.style.cssText = `position:absolute;left:0;top:calc(100% + ${offset}px);width:8px;height:8px`;
        d.append(img);
      },
      [LAZY_PROBE_PATH, LAZY_PROBE_OFFSET_PX],
    );
    await expect
      .poll(() =>
        page
          .locator("#motion-lazy-probe")
          .evaluate(
            (img: HTMLImageElement) => img.complete && img.naturalWidth,
          ),
      )
      .toBeGreaterThan(0);
  });

  test("the closing sheet is inert, hidden and not modal, then unmounts", async ({
    page,
  }) => {
    await startDemo(page);
    const dialog = await openSheet(page);
    expect(await isModal(dialog)).toBe(true);
    await holdExits(page);
    await dialog.getByRole("button", { name: "Close", exact: true }).click();
    await expectLeftAsClosing(page.locator("dialog.more-sheet.closing"));
    await expect(
      page.getByRole("dialog", { name: "All sections" }),
    ).toHaveCount(0);
    await page.clock.runFor(PAST_EXIT_MS);
    await expect(dialog).toHaveCount(0);
    await expect(moreButton(page)).toBeFocused();
  });

  const CLOSE_PATHS = [
    {
      by: "its close button",
      close: (page: Page) =>
        page
          .locator("dialog.more-sheet")
          .getByRole("button", { name: "Close", exact: true })
          .click(),
    },
    { by: "Escape", close: (page: Page) => page.keyboard.press("Escape") },
    {
      by: "a click on the scrim",
      close: (page: Page) => page.mouse.click(SCRIM_POINT.x, SCRIM_POINT.y),
    },
  ];
  for (const { by, close } of CLOSE_PATHS) {
    test(`focus returns to More at once when the sheet closes by ${by}`, async ({
      page,
    }) => {
      await startDemo(page);
      await openSheet(page);
      await holdExits(page);
      await close(page);
      await expect(page.locator("dialog.more-sheet.closing")).toHaveCount(1);
      await expect(moreButton(page)).toBeFocused();
    });
  }

  test("More reopens the sheet at once while the last one still closes", async ({
    page,
  }) => {
    await startDemo(page);
    const dialog = await openSheet(page);
    await holdExits(page);
    await dialog.getByRole("button", { name: "Close", exact: true }).click();
    await expect(page.locator("dialog.more-sheet.closing")).toHaveCount(1);
    await moreButton(page).click({ timeout: 2000 });
    const reopened = page.locator("dialog.more-sheet:not(.closing)");
    await expect(reopened).toHaveCount(1);
    await expect(page.locator("dialog.more-sheet")).toHaveCount(1);
    await expect.poll(() => isModal(reopened)).toBe(true);
    await page.clock.runFor(PAST_EXIT_MS);
    await expect(reopened).toHaveCount(1);
    await expect.poll(() => isModal(reopened)).toBe(true);
  });
});

test.describe("on a desktop", () => {
  test.use({ viewport: DESKTOP });

  test("Escape and Back during a dialog's exit ask nothing more", async ({
    page,
  }) => {
    await startDemo(page);
    const questions = answerQuestions(page);
    const form = await openFlightForm(page, { dirty: true });
    await holdExits(page);
    await page.keyboard.press("Escape");
    const closing = page.locator("dialog.modal.closing");
    await expect(closing).toHaveCount(1);
    await expectLeftAsClosing(closing);
    await expect(form).toHaveCount(0);
    await page.keyboard.press("Escape");
    await page.goBack();
    await expect(page).toHaveURL(/\/$/);
    expect(questions).toEqual([DISCARD_QUESTION]);
    await page.clock.runFor(PAST_EXIT_MS);
    await expect(page.locator("dialog.modal")).toHaveCount(0);
  });

  test("a double-click on a dialog's close button presses nothing behind it", async ({
    page,
  }) => {
    await startDemo(page);
    const form = await openFlightForm(page);
    await settleAnimations(form);
    const close = form.getByRole("button", {
      name: "Close dialog",
      exact: true,
    });
    const box = (await close.boundingBox())!;
    await page.evaluate((b) => {
      const target = document.createElement("button");
      target.id = "under-close";
      target.dataset.hits = "0";
      target.style.cssText = `position:fixed;z-index:35;left:${b.x}px;top:${b.y}px;width:${b.width}px;height:${b.height}px`;
      target.onclick = () =>
        (target.dataset.hits = String(Number(target.dataset.hits) + 1));
      document.body.append(target);
    }, box);
    const target = page.locator("#under-close");
    await holdExits(page);
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    await page.mouse.click(x, y);
    await page.mouse.click(x, y);
    await expect(page.locator("dialog.modal.closing")).toHaveCount(1);
    await expect(target).toHaveAttribute("data-hits", "0");
    await page.clock.runFor(PAST_EXIT_MS);
    // The swallowing ends when React cleans the unmounted dialog up, a tick
    // after the node is gone: press again until a press gets through.
    await expect(page.locator("dialog.modal")).toHaveCount(0);
    await expect
      .poll(async () => {
        await page.mouse.click(x, y);
        return Number(await target.getAttribute("data-hits"));
      })
      .toBeGreaterThan(0);
  });

  const FORM_CLOSE_PATHS = [
    {
      by: "its close button",
      close: (page: Page) =>
        page
          .getByRole("dialog", { name: "Log a flight" })
          .getByRole("button", { name: "Close dialog", exact: true })
          .click(),
    },
    { by: "Escape", close: (page: Page) => page.keyboard.press("Escape") },
  ];
  for (const { by, close } of FORM_CLOSE_PATHS) {
    test(`focus returns to Log flight at once when the form closes by ${by}`, async ({
      page,
    }) => {
      await startDemo(page);
      await openFlightForm(page);
      await holdExits(page);
      await close(page);
      await expect(page.locator("dialog.modal.closing")).toHaveCount(1);
      await expect(logFlightButton(page)).toBeFocused();
    });
  }

  test("Characterizes current behaviour: focus falls to the page when the opener cannot take it", async ({
    page,
  }) => {
    await startDemo(page);
    await openFlightForm(page);
    await logFlightButton(page).evaluate((b) => (b.style.display = "none"));
    await holdExits(page);
    await page.keyboard.press("Escape");
    await expect(page.locator("dialog.modal.closing")).toHaveCount(1);
    await expect
      .poll(() => page.evaluate(() => document.activeElement === document.body))
      .toBe(true);
  });

  test("a form reopened during its exit opens clean and modal", async ({
    page,
  }) => {
    await startDemo(page);
    answerQuestions(page);
    const form = await openFlightForm(page, { dirty: true });
    await expect(form.getByLabel("Remarks", { exact: true })).toHaveValue(
      REMARKS,
    );
    await holdExits(page);
    await page.keyboard.press("Escape");
    await expect(page.locator("dialog.modal.closing")).toHaveCount(1);
    await logFlightButton(page).click({ timeout: 2000 });
    const reopened = page.locator("dialog.modal:not(.closing)");
    await expect(reopened).toHaveCount(1);
    await expect(page.locator("dialog.modal")).toHaveCount(1);
    await expect(form.getByLabel("Remarks", { exact: true })).toHaveValue("");
    await expect.poll(() => isModal(reopened)).toBe(true);
    await page.clock.runFor(PAST_EXIT_MS);
    await expect(reopened).toHaveCount(1);
    await expect.poll(() => isModal(reopened)).toBe(true);
  });

  test("the main menu's panel and scrim play their exit, inert", async ({
    page,
  }) => {
    await startDemo(page);
    const button = menuButton(page, "Fly");
    await button.click();
    await expect(button).toHaveAttribute("aria-expanded", "true");
    await holdExits(page);
    await page.keyboard.press("Escape");
    const panel = page.locator(".menu-panel.closing");
    await expect(panel).toHaveAttribute("inert", "");
    await expect(panel).toHaveAttribute("aria-hidden", "true");
    await expect(page.locator(".menu-scrim.closing")).toHaveCount(1);
    await expect(button).toHaveAttribute("aria-expanded", "false");
    await expect(button).toBeFocused();
    await page.clock.runFor(PAST_EXIT_MS);
    await expect(page.locator(".menu-panel, .menu-scrim")).toHaveCount(0);
  });

  test("the menu opens again at once while the last panel still closes", async ({
    page,
  }) => {
    await startDemo(page);
    const button = menuButton(page, "Fly");
    await button.click();
    await expect(button).toHaveAttribute("aria-expanded", "true");
    await holdExits(page);
    await page.keyboard.press("Escape");
    await expect(page.locator(".menu-panel.closing")).toHaveCount(1);
    await button.click({ timeout: 2000 });
    await expect(page.locator(".menu-panel:not(.closing)")).toBeVisible();
    await expect(page.locator(".menu-panel")).toHaveCount(1);
    await page.clock.runFor(PAST_EXIT_MS);
    await expect(page.locator(".menu-panel:not(.closing)")).toBeVisible();
  });

  test("the account panel plays its exit, inert", async ({ page }) => {
    await startDemo(page);
    const panel = await openAccount(page);
    await expect(panel).toBeVisible();
    await holdExits(page);
    await page.keyboard.press("Escape");
    const closing = page.locator(".account-panel.closing");
    await expect(closing).toHaveAttribute("inert", "");
    await expect(closing).toHaveAttribute("aria-hidden", "true");
    await expect(
      page.getByRole("button", { name: /^Account: / }),
    ).toBeFocused();
    await page.clock.runFor(PAST_EXIT_MS);
    await expect(page.locator(".account-panel")).toHaveCount(0);
  });
});

test.describe("with reduced motion", () => {
  test.use({ contextOptions: { reducedMotion: "reduce" } });

  // Counts the nodes on the next frame after a click, since an exit that
  // played would still be there.
  function nodesNextFrame(press: Locator, selector: string) {
    return press.evaluate(async (el: HTMLElement, sel) => {
      el.click();
      await new Promise(requestAnimationFrame);
      return document.querySelectorAll(sel).length;
    }, selector);
  }

  test("the sheet unmounts as soon as it is closed", async ({ page }) => {
    await page.setViewportSize(PHONE);
    await startDemo(page);
    await openSheet(page);
    const close = page.locator(".more-sheet [aria-label='Close']");
    expect(await nodesNextFrame(close, "dialog.more-sheet")).toBe(0);
  });

  test("the main menu's panel and scrim unmount as soon as it is closed", async ({
    page,
  }) => {
    await page.setViewportSize(DESKTOP);
    await startDemo(page);
    const button = menuButton(page, "Fly");
    await button.click();
    await expect(page.locator(".menu-panel")).toBeVisible();
    expect(await nodesNextFrame(button, ".menu-panel, .menu-scrim")).toBe(0);
  });
});

test.describe("under the Ask AI sidebar", () => {
  test.use({ viewport: TABLET });

  // The part of the page the sidebar shuts out: controls live outside the
  // sidebar and the top bar, and how many elements are inert.
  function heldState(page: Page) {
    return page.evaluate(() => {
      const focusable =
        'a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"])';
      const strayLive = Array.from(document.querySelectorAll(focusable)).filter(
        (el) => !el.closest(".ask-ai, .topbar, [inert]"),
      ).length;
      return {
        strayLive,
        inert: document.querySelectorAll("[inert]").length,
      };
    });
  }

  test("an account panel opened and closed leaves the page as held as before", async ({
    page,
  }) => {
    await startDemo(page);
    await page.getByRole("button", { name: "Ask AI", exact: true }).click();
    const sidebar = page.getByRole("dialog", { name: "Ask AI" });
    await expect(sidebar).toBeVisible();
    const before = await heldState(page);
    expect(before.strayLive).toBe(0);
    await expect(await openAccount(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator(".account-panel")).toHaveCount(0);
    await expect(sidebar).toBeVisible();
    expect(await heldState(page)).toEqual(before);
    const focusIsLive = await page.evaluate(
      () => !!document.activeElement?.closest(".ask-ai, .topbar"),
    );
    expect(focusIsLive).toBe(true);
  });
});
