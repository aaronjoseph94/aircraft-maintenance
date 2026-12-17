/**
 * Responsibility: Pins the Ask AI sidebar in the demo build: it opens from
 *   the top bar and closes with Escape or its button, searches the loaded
 *   records on the device as one types and sends nothing, lists the kind
 *   above each title, says why asking is unavailable (the demo, the owner
 *   view), keeps nothing once closed, sits beside the page on a
 *   wide screen and fills a phone, fits Larger text, and leaves the phone
 *   top bar's product name whole beside the button, offline too. Where it
 *   covers the page it is modal: the page is shut out and the top bar stays
 *   live, so the Ask AI button there still closes it.
 * Layer: Test. Playwright spec against the demo in a production build.
 * Dependencies: @playwright/test, tests/fixtures/shell.ts.
 *
 * The demo has no provider, so sending a question, an answer shown as text
 * and the server's refusals are pinned in src/components/AskAI.test.ts.
 */
import { test, expect, type Locator, type Page } from "@playwright/test";
import { becomeRetiredBoardMember } from "../fixtures/demoRoles";
import { openAccount } from "../fixtures/shell";

const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1440, height: 900 };
// The size of a touch target (design tokens: --control-h-touch).
const TOUCH_TARGET_PX = 44;
const UNAVAILABLE =
  "Ask AI needs a connection and a provider key from a system administrator. Search still works.";
// The demo's inspections are named for the annual, so a search for it finds
// records of more than one kind.
const SEARCH = "annual";
const QUESTION = "zz-private-question-0451";
// Below this width the sidebar covers part of the page (the phone sheet, the
// tablet panel) and is modal; from it, the page makes room and stays live.
const OVERLAY_TABLET = { width: 768, height: 1024 };
// The widest window that is still modal: one pixel under the push layout.
const WIDEST_OVERLAY = { width: 1199, height: 800 };
// More Tab presses than the sidebar has controls, so a wrap must have shown.
const TAB_PRESSES = 30;
// Phone widths where the offline chip, the Ask AI button, the alerts bell
// and the theme button crowd the product name.
const NARROW_PHONE_WIDTHS = [360, 380, 400, 420, 450];

const askButton = (page: Page) =>
  page.getByRole("button", { name: "Ask AI", exact: true });
const sidebar = (page: Page) => page.getByRole("dialog", { name: "Ask AI" });
const field = (page: Page) =>
  sidebar(page).getByRole("searchbox", { name: "Search or ask a question" });
const results = (page: Page) =>
  sidebar(page).getByRole("list", { name: "Matching records" });

test("opens from the top bar with the search focused, and closes with Escape", async ({
  page,
}) => {
  await openDemo(page);
  await expect(askButton(page)).toHaveAttribute("aria-expanded", "false");
  await askButton(page).click();
  await expect(askButton(page)).toHaveAttribute("aria-expanded", "true");
  await expect(sidebar(page)).toBeVisible();
  await expect(field(page)).toBeFocused();
  await expect(
    sidebar(page).getByText(
      "Search your records, or ask a question about the app or your records.",
    ),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(sidebar(page)).toHaveCount(0);
  await expect(askButton(page)).toBeFocused();
  await askButton(page).click();
  await sidebar(page).getByRole("button", { name: "Close Ask AI" }).click();
  await expect(sidebar(page)).toHaveCount(0);
  await expect(askButton(page)).toBeFocused();
});

test("searches on the device as one types, with the kind above each title, and sends nothing", async ({
  page,
}) => {
  await openDemo(page);
  await askButton(page).click();
  const sent = watchRequests(page);
  await field(page).pressSequentially(SEARCH);
  await expect(results(page)).toBeVisible();
  const first = results(page).getByRole("link").first();
  await expect(first).toBeVisible();
  const kind = await first.locator(".ask-ai-kind").boundingBox();
  const title = await first.locator(".ask-ai-title").boundingBox();
  expect(kind!.y + kind!.height).toBeLessThanOrEqual(title!.y + 1);
  await field(page).fill("zzzz-no-such-record");
  // No Ask AI button is on offer in the demo, so nothing points at one.
  await expect(
    sidebar(page).getByText("No records match.", { exact: true }),
  ).toBeVisible();
  await expect(sidebar(page).getByText("Try Ask AI")).toHaveCount(0);
  expect(sent()).toEqual([]);
});

test("Enter in the field only moves to the first result, and sends nothing", async ({
  page,
}) => {
  await openDemo(page);
  await askButton(page).click();
  await field(page).fill(SEARCH);
  await expect(results(page)).toBeVisible();
  const sent = watchRequests(page);
  await field(page).press("Enter");
  await expect(results(page).getByRole("link").first()).toBeFocused();
  await expect(sidebar(page)).toBeVisible();
  // A question sent from the demo would come back refused, in an alert.
  await expect(sidebar(page).getByRole("alert")).toHaveCount(0);
  expect(sent()).toEqual([]);
});

test("says why there is no Ask AI button in the demo, and keeps search", async ({
  page,
}) => {
  await openDemo(page);
  await askButton(page).click();
  await expect(sidebar(page).getByText(UNAVAILABLE)).toBeVisible();
  await expect(
    sidebar(page).getByRole("button", { name: "Ask AI", exact: true }),
  ).toHaveCount(0);
  await expect(field(page)).toBeEnabled();
});

// The demo is not live, so the owner view reads the demo's own reason; its own
// message needs a connection (src/components/AskAI.test.ts).
test("offers no Ask AI button in the owner portal, and keeps search", async ({
  page,
}) => {
  await openDemo(page);
  await (
    await openAccount(page)
  )
    .getByRole("button", { name: "Preview owner portal", exact: true })
    .click();
  await expect(askButton(page)).toBeVisible();
  await askButton(page).click();
  await expect(sidebar(page).getByText(UNAVAILABLE)).toBeVisible();
  await expect(
    sidebar(page).getByRole("button", { name: "Ask AI", exact: true }),
  ).toHaveCount(0);
  await expect(field(page)).toBeEnabled();
});

// ADR-0026: a member whose only group is a retired board group is a member
// with no access, so the sidebar gives the demo's reason and keeps search,
// the same as for any member.
test("gives a member whose only group is a retired board group the demo's reason, and keeps search", async ({
  page,
}) => {
  await openDemo(page);
  await becomeRetiredBoardMember(page);
  await page.reload();
  await expect(askButton(page)).toBeVisible();
  await askButton(page).click();
  await expect(sidebar(page).getByText(UNAVAILABLE)).toBeVisible();
  await expect(
    sidebar(page).getByRole("button", { name: "Ask AI", exact: true }),
  ).toHaveCount(0);
  await expect(field(page)).toBeEnabled();
});

test("keeps nothing of what was typed once the sidebar closes", async ({
  page,
}) => {
  await openDemo(page);
  await askButton(page).click();
  await field(page).fill(QUESTION);
  expect(await storedText(page)).not.toContain(QUESTION);
  expect(page.url()).not.toContain(QUESTION);
  await page.keyboard.press("Escape");
  await askButton(page).click();
  await expect(field(page)).toHaveValue("");
  expect(await storedText(page)).not.toContain(QUESTION);
});

test("sits beside the page on a wide screen: nothing under it, the top bar still in reach", async ({
  page,
}) => {
  await page.setViewportSize(DESKTOP);
  await openDemo(page);
  await askButton(page).click();
  const panel = (await sidebar(page).boundingBox())!;
  const main = (await page.getByRole("main").boundingBox())!;
  expect(main.x + main.width).toBeLessThanOrEqual(panel.x + 1);
  const bar = (await page.locator(".topbar").boundingBox())!;
  expect(panel.y).toBeGreaterThanOrEqual(bar.y + bar.height - 1);
  await page
    .getByRole("link", { name: /^Alerts/ })
    .or(page.getByRole("button", { name: /^Alerts/ }))
    .first()
    .click({ trial: true });
  await field(page).fill(SEARCH);
  await results(page).getByRole("link").first().click();
  await expect(sidebar(page)).toBeVisible();
  expect(await sidewaysScroll(page)).toBe(false);
});

test("fills a phone, closes by its button, and leaves it when a result is followed", async ({
  page,
}) => {
  await page.setViewportSize(PHONE);
  await openDemo(page);
  await askButton(page).click();
  const panel = (await sidebar(page).boundingBox())!;
  expect([panel.x, panel.width]).toEqual([0, PHONE.width]);
  await expectTouchTarget(
    sidebar(page).getByRole("button", { name: "Close Ask AI" }),
  );
  expect(await sidewaysScroll(page)).toBe(false);
  await field(page).fill(SEARCH);
  await results(page).getByRole("link").first().click();
  await expect(sidebar(page)).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
});

for (const size of [OVERLAY_TABLET, WIDEST_OVERLAY])
  test(`leaves the sidebar when a result is followed at ${size.width}px, even to the page it is on`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await openDemo(page);
    await askButton(page).click();
    await field(page).fill(SEARCH);
    const first = results(page).getByRole("link").first();
    const target = new URL((await first.getAttribute("href"))!, page.url());
    await first.click();
    await expect(sidebar(page)).toHaveCount(0);
    await expect(page).toHaveURL(
      (url) => url.pathname === target.pathname && url.search === target.search,
    );
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    expect(await inertCount(page)).toBe(0);
    // Followed again from the page it leads to, the address does not change,
    // so only the click can close it.
    await askButton(page).click();
    await field(page).fill(SEARCH);
    await results(page).getByRole("link").first().click();
    await expect(sidebar(page)).toHaveCount(0);
  });

test("keeps its controls inside the window in Larger text on a phone", async ({
  page,
}) => {
  await page.setViewportSize(PHONE);
  await page.addInitScript(() => localStorage.setItem("mr-large-text", "on"));
  await openDemo(page);
  await expect(page.locator("html")).toHaveClass(/\blarge-text\b/);
  await askButton(page).click();
  await field(page).fill(SEARCH);
  await expect(results(page)).toBeVisible();
  expect(await sidewaysScroll(page)).toBe(false);
  const close = (await sidebar(page)
    .getByRole("button", { name: "Close Ask AI" })
    .boundingBox())!;
  expect(close.x + close.width).toBeLessThanOrEqual(PHONE.width);
});

for (const width of NARROW_PHONE_WIDTHS)
  for (const largeText of [false, true])
    test(`keeps the offline phone top bar's name whole beside the Ask AI button at ${width}px${largeText ? " in Larger text" : ""}`, async ({
      page,
      context,
    }) => {
      await page.setViewportSize({ width, height: PHONE.height });
      await page.addInitScript((large) => {
        sessionStorage.setItem("mr-demo", "true");
        if (large) localStorage.setItem("mr-large-text", "on");
      }, largeText);
      await page.goto("/flights");
      await expect(page.locator(".topbar")).toBeVisible();
      await context.setOffline(true);
      await expect(page.locator(".topbar .connection.offline")).toBeVisible();
      await expect(askButton(page)).toBeVisible();
      // The name either shows whole or gives way; it never breaks a word.
      expect(await splitFirstWordRects(page)).toBeLessThanOrEqual(1);
      expect(await sidewaysScroll(page)).toBe(false);
    });

// A phone's sheet covers the top bar, so the bar is shut out with the page;
// on a tablet the sidebar starts below the bar, which stays live.
const MODAL_CASES = [
  { name: "390px", size: PHONE, theme: "light", large: false, bar: false },
  {
    name: "390px in the dark theme",
    size: PHONE,
    theme: "dark",
    large: false,
    bar: false,
  },
  {
    name: "390px in Larger text",
    size: PHONE,
    theme: "light",
    large: true,
    bar: false,
  },
  {
    name: "768px",
    size: OVERLAY_TABLET,
    theme: "light",
    large: false,
    bar: true,
  },
  {
    name: "1199px",
    size: WIDEST_OVERLAY,
    theme: "light",
    large: false,
    bar: true,
  },
] as const;

for (const { name, size, theme, large, bar } of MODAL_CASES)
  test(`is modal at ${name}: focus stays in it, the page is out of reach, Escape closes and returns focus`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await page.addInitScript(
      ([t, l]) => {
        localStorage.setItem("mr-theme", t);
        if (l) localStorage.setItem("mr-large-text", "on");
      },
      [theme, large] as const,
    );
    await openDemo(page);
    await askButton(page).click();
    await expect(sidebar(page)).toHaveAttribute("aria-modal", "true");
    await field(page).fill(SEARCH);
    await expect(results(page)).toBeVisible();
    expect(await shutOutState(page)).toEqual({ strayLive: 0, barInert: !bar });
    for (let press = 0; press < TAB_PRESSES; press++) {
      await page.keyboard.press("Tab");
      expect(await focusInside(page)).toBe(true);
    }
    const close = sidebar(page).getByRole("button", { name: "Close Ask AI" });
    const last = results(page).getByRole("link").last();
    await close.focus();
    await page.keyboard.press("Shift+Tab");
    await expect(last).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(close).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(sidebar(page)).toHaveCount(0);
    await expect(askButton(page)).toBeFocused();
    expect(await inertCount(page)).toBe(0);
  });

for (const size of [OVERLAY_TABLET, WIDEST_OVERLAY])
  test(`keeps the top bar live at ${size.width}px, so its Ask AI button closes the sidebar`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await openDemo(page);
    await askButton(page).click();
    await expect(sidebar(page)).toHaveAttribute("aria-modal", "true");
    await expect(askButton(page)).toHaveAttribute("aria-expanded", "true");
    // Playwright clicks only a control that receives the pointer, so this
    // fails if anything, a scrim or an inert bar, sits over the button.
    await askButton(page).click();
    await expect(sidebar(page)).toHaveCount(0);
    await expect(askButton(page)).toHaveAttribute("aria-expanded", "false");
    await expect(askButton(page)).toBeFocused();
    expect(await inertCount(page)).toBe(0);
  });

const SCRIM_CASES = [
  { name: "768px", size: OVERLAY_TABLET, theme: "light", large: false },
  {
    name: "768px in the dark theme",
    size: OVERLAY_TABLET,
    theme: "dark",
    large: false,
  },
  {
    name: "768px in Larger text",
    size: OVERLAY_TABLET,
    theme: "light",
    large: true,
  },
  { name: "1199px", size: WIDEST_OVERLAY, theme: "light", large: false },
] as const;

for (const { name, size, theme, large } of SCRIM_CASES)
  test(`dims the page at ${name}: under the top bar, beneath the sidebar, in the theme's scrim colour`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await page.addInitScript(
      ([t, l]) => {
        localStorage.setItem("mr-theme", t);
        if (l) localStorage.setItem("mr-large-text", "on");
      },
      [theme, large] as const,
    );
    await openDemo(page);
    await askButton(page).click();
    const scrim = page.locator(".ask-ai-scrim");
    await expect(scrim).toBeVisible();
    const bar = (await page.locator(".topbar").boundingBox())!;
    const box = (await scrim.boundingBox())!;
    expect([box.x, box.width, box.height]).toEqual([
      0,
      size.width,
      size.height - (bar.y + bar.height),
    ]);
    expect(box.y).toBeCloseTo(bar.y + bar.height, 0);
    const below = bar.y + bar.height + 100;
    expect(await drawnAt(page, 40, below)).toBe("scrim");
    expect(await drawnAt(page, size.width - 100, below)).toBe("sidebar");
    const button = (await askButton(page).boundingBox())!;
    expect(await drawnAt(page, button.x + button.width / 2, button.y + 4)).toBe(
      "bar",
    );
    const colour = await scrim.evaluate((el) => {
      const probe = document.createElement("div");
      probe.style.background = "var(--scrim)";
      document.body.append(probe);
      const token = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return { drawn: getComputedStyle(el).backgroundColor, token };
    });
    expect(colour.drawn).toBe(colour.token);
    expect(colour.drawn).not.toBe("rgba(0, 0, 0, 0)");
  });

for (const size of [OVERLAY_TABLET, WIDEST_OVERLAY])
  test(`closes at a click on the dimmed page at ${size.width}px and returns focus to the Ask AI button`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await openDemo(page);
    await askButton(page).click();
    await field(page).fill(SEARCH);
    await expect(field(page)).toBeFocused();
    await page.mouse.click(40, size.height / 2);
    await expect(sidebar(page)).toHaveCount(0);
    await expect(page.locator(".ask-ai-scrim")).toHaveCount(0);
    await expect(askButton(page)).toBeFocused();
    await expect(askButton(page)).toHaveAttribute("aria-expanded", "false");
    expect(await inertCount(page)).toBe(0);
  });

test("keeps the dimmed page out of the keyboard and the accessibility tree: the sidebar is the one dialog", async ({
  page,
}) => {
  await page.setViewportSize(OVERLAY_TABLET);
  await openDemo(page);
  await askButton(page).click();
  const scrim = page.locator(".ask-ai-scrim");
  await expect(scrim).toHaveAttribute("aria-hidden", "true");
  await expect(scrim).not.toHaveAttribute("tabindex");
  await expect(scrim).not.toHaveAttribute("role");
  expect(
    await scrim.evaluate((el) => el.matches("a, button, input, [tabindex]")),
  ).toBe(false);
  await expect(page.getByRole("dialog")).toHaveCount(1);
  for (let press = 0; press < TAB_PRESSES; press++) {
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe(
      "BODY",
    );
    expect(await focusInside(page)).toBe(true);
  }
});

test("draws no scrim where the page makes room beside the sidebar", async ({
  page,
}) => {
  await page.setViewportSize(DESKTOP);
  await openDemo(page);
  await askButton(page).click();
  await expect(sidebar(page)).toBeVisible();
  await expect(page.locator(".ask-ai-scrim")).toHaveCount(0);
});

test("fades its scrim in, unless reduced motion is asked for", async ({
  page,
}) => {
  await page.setViewportSize(OVERLAY_TABLET);
  await openDemo(page);
  await askButton(page).click();
  const fade = () =>
    page
      .locator(".ask-ai-scrim")
      .evaluate((el) => getComputedStyle(el).animationName);
  expect(await fade()).toBe("fade");
  await page.emulateMedia({ reducedMotion: "reduce" });
  expect(await fade()).toBe("none");
});

test("keeps its tint in forced colours, where a plain page colour would hide the page", async ({
  page,
}) => {
  await page.setViewportSize(OVERLAY_TABLET);
  await page.emulateMedia({ forcedColors: "active" });
  await openDemo(page);
  await askButton(page).click();
  // The emulation switches the media query, not the palette, so the tint
  // itself cannot be seen here: this pins that the scrim opts out of the swap.
  await expect(page.locator(".ask-ai-scrim")).toHaveCSS(
    "forced-color-adjust",
    "none",
  );
});

test("leaves Tab and Escape to the top bar while focus is on it", async ({
  page,
}) => {
  await page.setViewportSize(OVERLAY_TABLET);
  await openDemo(page);
  await askButton(page).click();
  await page.getByRole("button", { name: /^Switch to \w+ theme$/ }).focus();
  await page.keyboard.press("Tab");
  expect(await focusInside(page)).toBe(false);
  await page.keyboard.press("Escape");
  await expect(sidebar(page)).toBeVisible();
  await field(page).focus();
  await page.keyboard.press("Escape");
  await expect(sidebar(page)).toHaveCount(0);
});

test("closes the modal sidebar when the top bar goes to another page, and keeps the wide one open", async ({
  page,
}) => {
  const home = page
    .locator(".topbar")
    .getByRole("link", { name: "Overview", exact: true });
  await page.setViewportSize(OVERLAY_TABLET);
  await openDemo(page, "/flights");
  await askButton(page).click();
  await expect(sidebar(page)).toBeVisible();
  await home.click();
  await expect(page).toHaveURL(/\/$/);
  await expect(sidebar(page)).toHaveCount(0);
  expect(await inertCount(page)).toBe(0);
  await page.setViewportSize(DESKTOP);
  await page.goto("/flights");
  await askButton(page).click();
  await home.click();
  await expect(page).toHaveURL(/\/$/);
  await expect(sidebar(page)).toBeVisible();
});

test("is not modal at 1440px: the page stays live and Tab can leave the sidebar", async ({
  page,
}) => {
  await page.setViewportSize(DESKTOP);
  await openDemo(page);
  await askButton(page).click();
  await expect(sidebar(page)).toHaveAttribute("aria-modal", "false");
  expect(await inertCount(page)).toBe(0);
  await field(page).fill(SEARCH);
  await expect(results(page)).toBeVisible();
  await results(page).getByRole("link").last().focus();
  await page.keyboard.press("Tab");
  expect(await focusInside(page)).toBe(false);
  await sidebar(page).getByRole("button", { name: "Close Ask AI" }).focus();
  await page.keyboard.press("Shift+Tab");
  expect(await focusInside(page)).toBe(false);
  await expect(sidebar(page)).toBeVisible();
});

// Pressing text that is no control drops focus to the body, outside the
// sidebar's own key listener, so only the modal's listener can answer Escape.
const pressSidebarText = async (page: Page) => {
  await sidebar(page).getByRole("heading", { name: "Ask AI" }).click();
  expect(await page.evaluate(() => document.activeElement?.tagName)).toBe(
    "BODY",
  );
};

for (const { name, size } of [
  { name: "390px", size: PHONE },
  { name: "768px", size: OVERLAY_TABLET },
  { name: "1199px", size: WIDEST_OVERLAY },
])
  test(`closes with Escape at ${name} when focus has fallen to the page body, and returns focus to the button`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await openDemo(page);
    await askButton(page).click();
    await expect(sidebar(page)).toHaveAttribute("aria-modal", "true");
    await pressSidebarText(page);
    await page.keyboard.press("Escape");
    await expect(sidebar(page)).toHaveCount(0);
    await expect(askButton(page)).toBeFocused();
    expect(await inertCount(page)).toBe(0);
  });

test("leaves Escape to the page at 1440px when focus is on the page body, beside the open sidebar", async ({
  page,
}) => {
  await page.setViewportSize(DESKTOP);
  await openDemo(page);
  await askButton(page).click();
  await expect(sidebar(page)).toHaveAttribute("aria-modal", "false");
  await pressSidebarText(page);
  await page.keyboard.press("Escape");
  await expect(sidebar(page)).toBeVisible();
  await field(page).focus();
  await page.keyboard.press("Escape");
  await expect(sidebar(page)).toHaveCount(0);
});

test("becomes modal when the window narrows with it open, and frees the page when it widens", async ({
  page,
}) => {
  await page.setViewportSize(DESKTOP);
  await openDemo(page);
  await askButton(page).click();
  await page.getByRole("main").focus();
  await page.setViewportSize(OVERLAY_TABLET);
  await expect(sidebar(page)).toHaveAttribute("aria-modal", "true");
  expect(await shutOutState(page)).toEqual({ strayLive: 0, barInert: false });
  expect(await focusInside(page)).toBe(true);
  await page.setViewportSize(DESKTOP);
  await expect(sidebar(page)).toHaveAttribute("aria-modal", "false");
  expect(await inertCount(page)).toBe(0);
});

// A window crossing 760px swaps the shell's desktop top bar for its phone
// one (a phone turning to landscape does): the sidebar and what was typed in
// it must outlast the swap, in either direction.
const CROSSINGS = [
  {
    name: "a narrowing window",
    wide: { width: 1000, height: 800 },
    narrow: { width: 700, height: 800 },
  },
  {
    name: "a phone turning to landscape",
    wide: { width: 844, height: 390 },
    narrow: PHONE,
  },
] as const;

for (const { name, wide, narrow } of CROSSINGS)
  test(`keeps the sidebar and what was typed through ${name}`, async ({
    page,
  }) => {
    await page.setViewportSize(wide);
    await openDemo(page);
    await askButton(page).click();
    await field(page).fill(SEARCH);
    await expect(results(page)).toBeVisible();
    await page.setViewportSize(narrow);
    await expect(page.locator(".topbar-title")).toBeVisible();
    await expect(sidebar(page)).toBeVisible();
    await expect(askButton(page)).toHaveAttribute("aria-expanded", "true");
    await expect(field(page)).toHaveValue(SEARCH);
    await expect(results(page)).toBeVisible();
    expect(await focusInside(page)).toBe(true);
    expect(await shutOutState(page)).toEqual({ strayLive: 0, barInert: true });
    await page.setViewportSize(wide);
    await expect(
      page.locator(".topbar-brand, .menu-capsule").first(),
    ).toBeVisible();
    await expect(sidebar(page)).toBeVisible();
    await expect(field(page)).toHaveValue(SEARCH);
    expect(await shutOutState(page)).toEqual({ strayLive: 0, barInert: false });
    // The button now on screen is the one that closes it and takes focus.
    await askButton(page).click();
    await expect(sidebar(page)).toHaveCount(0);
    await expect(askButton(page)).toBeFocused();
    expect(await inertCount(page)).toBe(0);
  });

// What the modal sidebar has shut out: how many focusable controls are still
// live outside it and outside the top bar (none, while modal), and whether the
// bar itself was shut out (only where the sidebar covers it).
async function shutOutState(
  page: Page,
): Promise<{ strayLive: number; barInert: boolean }> {
  return page.evaluate(() => {
    const focusable =
      'a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"])';
    const strayLive = Array.from(document.querySelectorAll(focusable)).filter(
      (el) => !el.closest(".ask-ai, .topbar, [inert]"),
    ).length;
    const barInert = !!document.querySelector(".topbar")?.closest("[inert]");
    return { strayLive, barInert };
  });
}

// How many elements are inert: none once the sidebar has let go of the page.
async function inertCount(page: Page): Promise<number> {
  return page.evaluate(() => document.querySelectorAll("[inert]").length);
}

// What is drawn on top at a point: the scrim, the sidebar, the top bar, or
// the page itself.
async function drawnAt(
  page: Page,
  x: number,
  y: number,
): Promise<"scrim" | "sidebar" | "bar" | "page"> {
  return page.evaluate(
    ([px, py]) => {
      const top = document.elementFromPoint(px, py);
      if (top?.closest(".ask-ai-scrim")) return "scrim";
      if (top?.closest(".ask-ai")) return "sidebar";
      return top?.closest(".topbar") ? "bar" : "page";
    },
    [x, y],
  );
}

async function focusInside(page: Page): Promise<boolean> {
  return page.evaluate(() => !!document.activeElement?.closest(".ask-ai"));
}

async function openDemo(page: Page, path = "/") {
  await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
  await page.goto(path);
  await expect(page.locator(".topbar")).toBeVisible();
}

// Every request made from now on that is not a read of this app's own
// files: nothing a search or a Enter press does may send anything.
function watchRequests(page: Page): () => string[] {
  const sent: string[] = [];
  const origin = new URL(page.url()).origin;
  page.on("request", (request) => {
    const own = request.url().startsWith(origin);
    if (request.method() !== "GET" || !own)
      sent.push(`${request.method()} ${request.url()}`);
  });
  return () => sent;
}

// Everything this page keeps on the device, as one string to search.
async function storedText(page: Page): Promise<string> {
  return page.evaluate(async () => {
    const parts = [
      JSON.stringify(localStorage),
      JSON.stringify(sessionStorage),
    ];
    for (const { name } of await indexedDB.databases()) {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(name!);
        request.onerror = () => reject(request.error);
        request.onsuccess = () => resolve(request.result);
      });
      for (const store of Array.from(db.objectStoreNames)) {
        const all = db.transaction(store).objectStore(store).getAll();
        await new Promise<void>((resolve) => (all.onsuccess = () => resolve()));
        parts.push(JSON.stringify(all.result));
      }
      db.close();
    }
    return parts.join("\n");
  });
}

async function sidewaysScroll(page: Page) {
  return page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth,
  );
}

async function expectTouchTarget(control: Locator) {
  const box = (await control.boundingBox())!;
  expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(
    TOUCH_TARGET_PX - 1,
  );
}

// How many lines the product name's first word is drawn on (0 when the name
// is hidden): more than one means a word was broken across lines.
async function splitFirstWordRects(page: Page): Promise<number> {
  return page.evaluate(() => {
    const name = document.querySelector(".topbar .ds-wordmark");
    const text = name?.firstChild;
    if (!name || !text || getComputedStyle(name).display === "none") return 0;
    if (!name.getClientRects().length) return 0;
    const word = document.createRange();
    word.setStart(text, 0);
    word.setEnd(text, text.textContent!.indexOf(" "));
    return word.getClientRects().length;
  });
}
