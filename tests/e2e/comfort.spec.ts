/**
 * Responsibility: Pins the comfort features: the "Larger text" device
 *   setting, the waiting-to-send line, term tips, the Glossary page and that
 *   the keyboard shortcuts are gone, at phone and desktop sizes.
 * Layer: Test. Playwright spec against the demo in a production build.
 * Dependencies: @playwright/test, tests/fixtures/browserClock.ts,
 *   tests/fixtures/shell.ts.
 */
import { test, expect, type Page } from "@playwright/test";
import { pinBrowserClock, pinnedFlightTime } from "../fixtures/browserClock";
import { becomeRetiredBoardMember } from "../fixtures/demoRoles";
import { logFlightButton, openAccount, openScreen } from "../fixtures/shell";

const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 900 };
// Top bar widths where larger text leaves the least room: the tablet's
// narrowest, the steps of the bar's container queries (shell.css) and the
// desktop's first widths.
const LARGE_TEXT_BARS = [760, 900, 1100, 1200, 1299];
const MENU_TABS = ["Overview", "Fly", "Maintain", "Manage"];
// Offline, the Offline chip is about 56px wider than the online circle.
// Just above each of the bar's steps it once covered the Manage tab; these
// widths sit in those gaps, with and without Larger text.
const OFFLINE_BARS = [
  { width: 860, large: false },
  { width: 940, large: false },
  { width: 1120, large: false },
  { width: 1020, large: true },
  { width: 1120, large: true },
  { width: 1340, large: true },
];
// The "Larger text" zoom in src/styles/largeText.css.
const TEXT_ZOOM = 1.18;

test("Larger text grows the interface on this device, survives a reload and fits a phone", async ({
  page,
}) => {
  await page.setViewportSize(PHONE);
  await openDemo(page);
  const heading = page.getByRole("heading", { level: 1 });
  const normal = (await heading.boundingBox())!.height;
  await page.goto("/settings#device");
  const larger = page.getByRole("switch", { name: "Larger text" });
  await larger.check();
  await expect(page.locator("html")).toHaveClass(/\blarge-text\b/);
  await page.goto("/");
  await page.reload();
  await expect(page.locator("html")).toHaveClass(/\blarge-text\b/);
  const grown = (await heading.boundingBox())!.height;
  expect(grown).toBeGreaterThanOrEqual(normal * TEXT_ZOOM - 1);
  expect(await sidewaysScroll(page)).toBe(false);
  await page.goto("/settings#device");
  await page.getByRole("switch", { name: "Larger text" }).uncheck();
  await expect(page.locator("html")).not.toHaveClass(/\blarge-text\b/);
});

// Larger text turns 760 px of screen into about 644 px of page. The bar
// steps down by its own width (shell.css): every group keeps its name, and
// Log flight, the connection icon and the account button stay inside it.
for (const width of LARGE_TEXT_BARS)
  test(`Larger text keeps every menu name and top bar control in full at ${width} px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.addInitScript(() => localStorage.setItem("mr-large-text", "on"));
    await openDemo(page);
    await expect(page.locator("html")).toHaveClass(/\blarge-text\b/);
    await page.goto("/airworthiness");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    expect(await sidewaysScroll(page)).toBe(false);
    const menu = page.getByRole("navigation", { name: "Main" });
    for (const name of MENU_TABS) {
      const tab = menu.getByText(name, { exact: true });
      await expect(tab).toBeVisible();
      expect(await shownInFull(tab)).toBe(true);
    }
    const bar = page.locator(".topbar");
    for (const control of [
      logFlightButton(page),
      page.locator(".connection"),
      page.getByRole("button", { name: /^Account: / }),
    ])
      expect(await insideOf(control, bar)).toBe(true);
    expect(await menuOverlap(page)).toBeLessThanOrEqual(0);
  });

for (const { width, large } of OFFLINE_BARS)
  test(`offline, the Offline chip stays clear of the menu at ${width} px${large ? " with Larger text" : ""}`, async ({
    page,
    context,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    if (large)
      await page.addInitScript(() =>
        localStorage.setItem("mr-large-text", "on"),
      );
    await openDemo(page);
    await context.setOffline(true);
    await expect(page.locator(".connection.offline")).toHaveText("Offline");
    expect(await menuOverlap(page)).toBeLessThanOrEqual(0);
    for (const name of MENU_TABS)
      await expect(
        page.getByRole("navigation", { name: "Main" }).getByText(name, {
          exact: true,
        }),
      ).toBeVisible();
  });

test("the waiting-to-send line counts offline entries and links to the Sync center", async ({
  page,
  context,
}) => {
  await page.setViewportSize(PHONE);
  await pinBrowserClock(page);
  await openDemo(page, { offlineReady: true });
  const line = page.locator(".outbox-line [aria-live=polite]");
  await expect(line).toHaveText("");
  await context.setOffline(true);
  await page
    .getByRole("navigation", { name: "Primary" })
    .getByRole("button", { name: "Log flight" })
    .click();
  const start = await page.getByLabel("Starting Hobbs (hours)").inputValue();
  await page
    .getByLabel("Ending Hobbs *", { exact: true })
    .fill(String(Number(start) + 1));
  await page.getByLabel("Flight date & time").fill(pinnedFlightTime(5));
  await page.getByRole("button", { name: "Save flight", exact: true }).click();
  await expect(line).toHaveText("1 entry waiting to send · Offline");
  await expect(line).toBeInViewport();
  await page.getByRole("link", { name: "See entries" }).click();
  await expect(
    page.getByRole("heading", { name: "1 pending entry" }),
  ).toBeVisible();
  await context.setOffline(false);
  await expect(line).toHaveText("");
});

for (const size of [PHONE, DESKTOP])
  test(`a term tip explains a word and opens the Glossary at it (${size.width}px)`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await openDemo(page);
    await page.goto("/airworthiness");
    const faa = page.getByRole("button", { name: "FAA, what it means" });
    await faa.focus();
    await page.keyboard.press("Enter");
    const tip = page.locator(".term-tip-pop:popover-open");
    await expect(tip).toContainText("Federal Aviation Administration");
    await expect(tip).toBeInViewport({ ratio: 1 });
    await expect(faa).toHaveAttribute("aria-expanded", "true");
    await page.keyboard.press("Escape");
    await expect(tip).toHaveCount(0);
    await faa.click();
    await tip.getByRole("link", { name: "See all terms" }).click();
    await expect(page).toHaveURL(/\/glossary#term-faa$/);
    await expect(page.locator("#term-faa")).toBeFocused();
    expect(await sidewaysScroll(page)).toBe(false);
  });

test("the Glossary searches, jumps by letter and opens at a linked term", async ({
  page,
}) => {
  await openDemo(page);
  await openScreen(page, "Glossary");
  await expect(page.getByRole("heading", { name: "Glossary" })).toBeVisible();
  await expect(page.getByText("Aviation terms in plain words.")).toBeVisible();
  await page.getByRole("searchbox", { name: "Search terms" }).fill("minimum");
  await expect(page.getByRole("status").filter({ hasText: "term" })).toHaveText(
    "1 term",
  );
  await expect(page.locator("#term-mel")).toBeVisible();
  await page.getByRole("searchbox", { name: "Search terms" }).fill("");
  await page
    .getByRole("navigation", { name: "Jump to letter" })
    .getByRole("link", { name: "T", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "T", exact: true }),
  ).toBeInViewport();
  await page.goto("/glossary#term-ia");
  await expect(page.locator("#term-ia")).toBeFocused();
  await page
    .locator(".glossary-term.target .glossary-def")
    .getByRole("link", { name: "annual inspection" })
    .click();
  await expect(page).toHaveURL(/#term-annual$/);
  await expect(page.locator("#term-annual")).toBeFocused();
});

test("the Glossary filters by topic, opens cards and moves between related terms", async ({
  page,
}) => {
  await page.setViewportSize(DESKTOP);
  await openDemo(page);
  await page.goto("/glossary");
  const search = page.getByRole("searchbox", { name: "Search terms" });
  await expect(search).toBeVisible();
  const people = page
    .getByRole("group", { name: "Filter by topic" })
    .getByRole("button", { name: /^People & roles/ });
  await people.click();
  await expect(people).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#term-owner")).toBeVisible();
  await expect(page.locator("#term-hobbs")).toHaveCount(0);
  const ia = page.locator("#term-ia");
  await ia.click();
  await expect(ia).toHaveAttribute("aria-expanded", "true");
  // A related chip opens its term like a link: the filter clears, and the
  // term is focused and open.
  await page
    .locator("#term-ia-more")
    .getByRole("link", { name: "Annual inspection" })
    .click();
  await expect(page).toHaveURL(/#term-annual$/);
  await expect(people).toHaveAttribute("aria-pressed", "false");
  const annual = page.locator("#term-annual");
  await expect(annual).toBeFocused();
  await expect(annual).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("ArrowRight");
  await expect(page.locator("#term-aog")).toBeFocused();
});

test("the owner portal reaches the Glossary from its one view", async ({
  page,
}) => {
  await openDemo(page);
  await (
    await openAccount(page)
  )
    .getByRole("button", { name: "Preview owner portal" })
    .click();
  await openScreen(page, "Glossary");
  await expect(page.getByRole("heading", { name: "Glossary" })).toBeVisible();
  await expect(page.locator("#term-airworthy")).toBeAttached();
});

// ADR-0026: a retired board group grants nothing, so its only member has the
// menu of a member with no group, and the Glossary is on it.
test("a member whose only group is a retired board group reaches the Glossary", async ({
  page,
}) => {
  await openDemo(page);
  await becomeRetiredBoardMember(page);
  await page.reload();
  await openScreen(page, "Glossary");
  await expect(page.getByRole("heading", { name: "Glossary" })).toBeVisible();
  await expect(page.locator("#term-airworthy")).toBeAttached();
});

// The /, N and ? shortcuts were removed: the keys type into fields and do
// nothing elsewhere. Search, Log flight and Escape on dialogs still work.
test("the keyboard shortcuts are gone, and search, Log flight and Escape still work", async ({
  page,
}) => {
  await page.setViewportSize(DESKTOP);
  await openDemo(page);
  await expect(page.getByText(/keyboard shortcuts/i)).toHaveCount(0);
  // The Overview has no search of its own; the Flight log has one.
  await openScreen(page, "Flight log");
  const search = page.locator('main input[type="search"]').first();
  await expect(search).toBeVisible();
  for (const key of ["/", "n", "?"]) {
    await page.keyboard.press(key);
    await expect(search).not.toBeFocused();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }
  await search.click();
  await page.keyboard.type("n/");
  await expect(search).toHaveValue("n/");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await logFlightButton(page).click();
  const flight = page.getByRole("dialog", { name: "Log a flight" });
  await expect(flight).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(flight).toHaveCount(0);
});

test("touch-only phones show no shortcut hint", async ({ browser }) => {
  const context = await browser.newContext({
    viewport: PHONE,
    hasTouch: true,
    isMobile: true,
  });
  const page = await context.newPage();
  await openDemo(page);
  await expect(page.getByText(/keyboard shortcuts/i)).toHaveCount(0);
  await context.close();
});

async function openDemo(page: Page, options: { offlineReady?: boolean } = {}) {
  await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
  await page.goto("/");
  const home = page.getByRole("heading", { name: "Fleet overview" });
  await expect(home).toBeVisible();
  if (!options.offlineReady) return;
  // The service worker must control the page before it can go offline.
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await expect(home).toBeVisible();
}

// Wider than a visually hidden 1 px box, and not cut off.
async function shownInFull(text: ReturnType<Page["locator"]>) {
  return text.evaluate(
    (el) => el.clientWidth > 1 && el.scrollWidth <= el.clientWidth,
  );
}

async function sidewaysScroll(page: Page) {
  return page.evaluate(
    () =>
      document.documentElement.scrollWidth >
      document.documentElement.clientWidth,
  );
}

// How far the menu's last tab reaches past the start of the bar's status
// controls (connection, bell, theme, Log flight, account); 0 or less is
// clear.
async function menuOverlap(page: Page) {
  return page.evaluate(() => {
    const tabs = document.querySelectorAll(".menu-capsule > *");
    const status = document.querySelector(".topbar-status");
    if (!tabs.length || !status) throw new Error("The top bar is missing.");
    const right = Math.max(
      ...[...tabs].map((tab) => tab.getBoundingClientRect().right),
    );
    return right - status.getBoundingClientRect().left;
  });
}

// Whether a control's box lies within the container's, so nothing on the
// bar is pushed past its edge.
async function insideOf(
  control: ReturnType<Page["locator"]>,
  container: ReturnType<Page["locator"]>,
) {
  const [inner, outer] = await Promise.all([
    control.boundingBox(),
    container.boundingBox(),
  ]);
  if (!inner || !outer) return false;
  return inner.x >= outer.x && inner.x + inner.width <= outer.x + outer.width;
}
