/**
 * Responsibility: Pins the Ask AI sidebar in the demo build: it opens from
 *   the top bar and closes with Escape or its button, searches the loaded
 *   records on the device as one types and sends nothing, lists the kind
 *   above each title, says why asking is unavailable (the demo, the owner
 *   and board views), keeps nothing once closed, sits beside the page on a
 *   wide screen and fills a phone, fits Larger text, and leaves the phone
 *   top bar's product name whole beside the button, offline too.
 * Layer: Test. Playwright spec against the demo in a production build.
 * Dependencies: @playwright/test, tests/fixtures/shell.ts.
 *
 * The demo has no provider, so sending a question, an answer shown as text
 * and the server's refusals are pinned in src/components/AskAI.test.ts.
 */
import { test, expect, type Locator, type Page } from "@playwright/test";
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

// The demo is not live, so the owner and board views read the demo's own
// reason; their own message needs a connection (src/components/AskAI.test.ts).
for (const view of ["owner portal", "board view"])
  test(`offers no Ask AI button in the ${view}, and keeps search`, async ({
    page,
  }) => {
    await openDemo(page);
    await (
      await openAccount(page)
    )
      .getByRole("button", { name: `Preview ${view}`, exact: true })
      .click();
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

const MODAL_CASES = [
  { name: "390px", size: PHONE, theme: "light", large: false },
  { name: "390px in the dark theme", size: PHONE, theme: "dark", large: false },
  { name: "390px in Larger text", size: PHONE, theme: "light", large: true },
  { name: "768px", size: OVERLAY_TABLET, theme: "light", large: false },
] as const;

for (const { name, size, theme, large } of MODAL_CASES)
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
    expect(await pageOutsideInert(page)).toBe("all");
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
    expect(await pageOutsideInert(page)).toBe("none");
  });

test("is not modal at 1440px: the page stays live and Tab can leave the sidebar", async ({
  page,
}) => {
  await page.setViewportSize(DESKTOP);
  await openDemo(page);
  await askButton(page).click();
  await expect(sidebar(page)).toHaveAttribute("aria-modal", "false");
  expect(await pageOutsideInert(page)).toBe("none");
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

test("becomes modal when the window narrows with it open, and frees the page when it widens", async ({
  page,
}) => {
  await page.setViewportSize(DESKTOP);
  await openDemo(page);
  await askButton(page).click();
  await page.getByRole("main").focus();
  await page.setViewportSize(OVERLAY_TABLET);
  await expect(sidebar(page)).toHaveAttribute("aria-modal", "true");
  expect(await pageOutsideInert(page)).toBe("all");
  expect(await focusInside(page)).toBe(true);
  await page.setViewportSize(DESKTOP);
  await expect(sidebar(page)).toHaveAttribute("aria-modal", "false");
  expect(await pageOutsideInert(page)).toBe("none");
});

// Whether the things on the page outside the sidebar (the app, and whatever
// else sits on the body beside it) are all inert, or none is.
async function pageOutsideInert(page: Page): Promise<"all" | "none" | "some"> {
  return page.evaluate(() => {
    const outside = Array.from(document.body.children).filter(
      (el) => !el.matches(".ask-ai, script, style, link, noscript"),
    ) as HTMLElement[];
    const inert = outside.filter((el) => el.inert).length;
    if (outside.length && inert === outside.length) return "all";
    return inert === 0 && outside.length ? "none" : "some";
  });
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
