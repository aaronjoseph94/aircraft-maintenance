/**
 * Responsibility: Pins that the page header's band never hides what sits
 *   above the header in the main area (the staging label, the demo banner,
 *   the update and install notices, a workspace error), that the demo banner
 *   is a solid chip, and that the browser bar takes the band's colour in the
 *   app's theme.
 * Layer: Test. Playwright spec against the demo in a production build.
 * Dependencies: @playwright/test.
 *
 * The band is painted by the header's ::before from far above the header and
 * takes no pointer events, so a hidden notice still answers elementFromPoint.
 * The spec turns pointer events on for the band, so a hit test follows paint
 * order and lands on the header wherever the band covers the notice.
 */
import { test, expect, type Locator, type Page } from "@playwright/test";

const SIZES = [
  { name: "desktop", width: 1440, height: 900 },
  { name: "phone", width: 390, height: 844 },
];
const THEMES = ["light", "dark"] as const;
const WORKSPACE_ERROR = "Could not save the entry. Try again.";
// Copies of what App.tsx renders above the screen that the demo cannot
// raise: the staging label (StagingLabel.tsx), the update notice
// (appUpdate.tsx) and the install notice (InstallSettingsNotice.tsx).
const NOTICES = [
  { tag: "p", className: "demo-banner", role: "note", text: "Staging copy" },
  {
    tag: "div",
    className: "notice app-update",
    role: "status",
    text: "Update copy",
  },
  {
    tag: "div",
    className: "ds-notice install-notice",
    role: "status",
    text: "Install copy",
  },
];

for (const size of SIZES) {
  test(`the band leaves notices above the header visible (${size.name})`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
    await page.goto("/");
    await expect(page.locator(".ds-page-header").first()).toBeVisible();
    await page.addStyleTag({
      content: ".ds-page-header::before { pointer-events: auto !important; }",
    });
    await addWorkspaceError(page);

    await expectPainted(
      page.locator("main > .demo-banner").filter({ hasText: "Demo workspace" }),
    );
    await expectPainted(
      page.getByRole("alert").filter({ hasText: WORKSPACE_ERROR }),
    );
    for (const notice of NOTICES)
      await expectPainted(page.getByText(notice.text, { exact: true }));
  });
}

test("the demo banner is a solid navy chip in both themes", async ({
  page,
}) => {
  await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
  await page.goto("/");
  for (const theme of THEMES) {
    await page.evaluate((t) => localStorage.setItem("mr-theme", t), theme);
    await page.reload();
    await expect(page.locator("html")).toHaveClass(
      theme === "dark" ? /\bdark\b/ : /^(?![\s\S]*\bdark\b)/,
    );
    const banner = page.locator("main > .demo-banner");
    await expect(banner).toBeVisible();
    const fill = await banner.evaluate((element) => {
      const style = getComputedStyle(element);
      const band = getComputedStyle(document.documentElement);
      return {
        background: style.backgroundColor,
        backdrop: style.backdropFilter,
        bandDeep: band.getPropertyValue("--band-deep").trim(),
      };
    });
    expect(fill.backdrop).toBe("none");
    expect(fill.background).toBe(rgbOf(fill.bandDeep));
  }
});

// "#rrggbb" as the computed "rgb(r, g, b)".
function rgbOf(hex: string): string {
  const [red, green, blue] = [1, 3, 5].map((start) =>
    parseInt(hex.slice(start, start + 2), 16),
  );
  return `rgb(${red}, ${green}, ${blue})`;
}

// The workspace shows its error as this paragraph, between the notices and
// the screen (App.tsx); the demo has no failing save to raise a real one.
// The notices go in App.tsx's order: staging label first, the rest after
// the demo banner.
async function addWorkspaceError(page: Page) {
  await page.evaluate(
    ({ text, notices }) => {
      const make = (n: (typeof notices)[number]) => {
        const element = document.createElement(n.tag);
        element.className = n.className;
        element.setAttribute("role", n.role);
        element.textContent = n.text;
        return element;
      };
      const banner = document.querySelector("main > .demo-banner");
      if (!banner) throw new Error("The demo banner is missing.");
      const [staging, ...rest] = notices.map(make);
      banner.before(staging);
      const error = make({ tag: "p", className: "error", role: "alert", text });
      banner.after(...rest, error);
    },
    { text: WORKSPACE_ERROR, notices: NOTICES },
  );
}

async function expectPainted(notice: Locator) {
  await expect(notice).toBeVisible();
  const onTop = await notice.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const hit = document.elementFromPoint(
      box.left + box.width / 2,
      box.top + box.height / 2,
    );
    return hit !== null && element.contains(hit);
  });
  expect(onTop).toBe(true);
}

// The default accent's bands (--blue-fill and dark --band-mid in tokens.css).
const LIGHT_BAND = "#1f5fcf";
const DARK_BAND = "#123a96";

test("the browser bar follows the app's theme, not the device's", async ({
  page,
}) => {
  await page.setViewportSize(SIZES[0]);
  await page.emulateMedia({ colorScheme: "dark" });
  await page.addInitScript(() => {
    sessionStorage.setItem("mr-demo", "true");
    localStorage.setItem("mr-theme", "light");
  });
  await page.goto("/");
  await expectBrowserBar(page, LIGHT_BAND);

  await page.emulateMedia({ colorScheme: "light" });
  await page
    .getByRole("button", { name: "Switch to dark theme", exact: true })
    .click();
  await expectBrowserBar(page, DARK_BAND);
});

async function expectBrowserBar(page: Page, colour: string) {
  const metas = page.locator('meta[name="theme-color"]');
  await expect(metas).toHaveCount(2);
  for (const meta of await metas.all())
    await expect(meta).toHaveAttribute("content", colour);
}
