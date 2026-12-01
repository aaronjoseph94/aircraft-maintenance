/**
 * Responsibility: Pins the phone and keyboard accessibility fixes: 44 px tap
 *   targets on phones, no sideways scroll in Settings with larger text at
 *   320 px, bottom tab labels and key-figure labels that stay whole words,
 *   the skip link, a level-1 heading on the not-found page and no chart size
 *   warnings.
 * Layer: Test. Playwright spec against the demo in a production build.
 * Dependencies: @playwright/test.
 */
import { test, expect, type Page } from "@playwright/test";

const MIN_TARGET = 44;
const PHONE = { width: 390, height: 844 };
const NARROWEST = { width: 320, height: 844 };
const DESKTOP = { width: 1440, height: 900 };
const PHONE_WIDTHS = [320, 360, 390];
// Both screens draw key figures with the shared KpiTile.
const KPI_ROUTES = ["/", "/board"];
const TARGET_ROUTES = [
  "/",
  "/flights",
  "/work-orders",
  "/inventory",
  "/purchase-orders",
  "/settings",
];
const CHART_ROUTES = ["/", "/inspections", "/admin"];
const CHART_WARNING = /width\(0\) and height\(0\)/;

async function openDemo(page: Page, largeText = false) {
  await page.addInitScript((large) => {
    sessionStorage.setItem("mr-demo", "true");
    if (large) localStorage.setItem("mr-large-text", "on");
  }, largeText);
}

// Fails loudly if the setting's storage key drifts, which would otherwise let
// the larger-text tests pass at normal size.
async function expectLargeText(page: Page, on: boolean) {
  const html = page.locator("html");
  if (on) await expect(html).toHaveClass(/\blarge-text\b/);
  else await expect(html).not.toHaveClass(/\blarge-text\b/);
}

async function visit(page: Page, route: string) {
  await page.goto(route);
  await expect(page.getByRole("main")).toBeVisible();
  await page.waitForLoadState("networkidle");
  await expect(page.locator(".ds-skeleton")).toHaveCount(0);
}

test("phone tap targets are at least 44 px high", async ({ page }) => {
  test.setTimeout(TARGET_ROUTES.length * 15_000);
  await page.setViewportSize(PHONE);
  await openDemo(page);
  const small: string[] = [];
  for (const route of TARGET_ROUTES) {
    await visit(page, route);
    const found = await page.evaluate((min) => {
      const controls = document.querySelectorAll<HTMLElement>(
        "a, button, input, select, textarea, summary",
      );
      return [...controls]
        .filter((el) => el.checkVisibility() && !inSentence(el))
        .map((el) => {
          // A bare checkbox is hit through its label.
          const target =
            el instanceof HTMLInputElement &&
            (el.type === "checkbox" || el.type === "radio")
              ? (el.closest("label") ?? el)
              : el;
          const box = target.getBoundingClientRect();
          const name = (el.textContent || el.getAttribute("aria-label") || "")
            .trim()
            .slice(0, 30);
          return { name: `${el.tagName} "${name}"`, height: box.height };
        })
        .filter((c) => c.height < min - 0.5)
        .map((c) => `${c.name} is ${Math.round(c.height)}px`);

      // Links inside a running sentence are exempt (WCAG 2.5.8).
      function inSentence(el: HTMLElement) {
        if (el.tagName !== "A") return false;
        return [el.previousSibling, el.nextSibling].some(
          (n) => n?.nodeType === Node.TEXT_NODE && n.textContent?.trim(),
        );
      }
    }, MIN_TARGET);
    small.push(...found.map((f) => `${route}: ${f}`));
  }
  expect(small).toEqual([]);
});

test("Settings with larger text does not scroll sideways at 320 px", async ({
  page,
}) => {
  await page.setViewportSize(NARROWEST);
  await openDemo(page, true);
  await visit(page, "/settings");
  await expectLargeText(page, true);
  const [scrollWidth, clientWidth] = await page.evaluate(() => [
    document.documentElement.scrollWidth,
    document.documentElement.clientWidth,
  ]);
  expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
});

for (const largeText of [false, true])
  test(`bottom tab labels stay whole words at 320 px${largeText ? " with larger text" : ""}`, async ({
    page,
  }) => {
    await page.setViewportSize(NARROWEST);
    await openDemo(page, largeText);
    await visit(page, "/flights");
    await expectLargeText(page, largeText);
    const wrapped = await page.evaluate(() =>
      [
        ...document.querySelectorAll<HTMLElement>(
          ".tabbar > * > span:last-child",
        ),
      ]
        .filter((label) => {
          const lineHeight = parseFloat(getComputedStyle(label).lineHeight);
          return label.getBoundingClientRect().height > lineHeight * 1.5;
        })
        .map((label) => label.textContent),
    );
    expect(wrapped).toEqual([]);
  });

// Larger text narrows the layout by a sixth, so "Inspections" ran out of room
// at 360 px and ended in an ellipsis.
for (const width of PHONE_WIDTHS)
  test(`bottom tab labels show in full with larger text at ${width} px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await openDemo(page, true);
    await visit(page, "/flights");
    await expectLargeText(page, true);
    const cut = await page.evaluate(() =>
      [
        ...document.querySelectorAll<HTMLElement>(
          ".tabbar > * > span:last-child",
        ),
      ]
        .filter((label) => label.scrollWidth > label.clientWidth)
        .map((label) => label.textContent),
    );
    expect(cut).toEqual([]);
  });

test("the skip link is the first tab stop and moves focus to main", async ({
  page,
}) => {
  await page.setViewportSize(DESKTOP);
  await openDemo(page);
  await visit(page, "/flights");
  await page.keyboard.press("Tab");
  const skip = page.getByRole("link", { name: "Skip to main content" });
  await expect(skip).toBeFocused();
  await expect(skip).toBeInViewport();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("main")).toBeFocused();
  expect(new URL(page.url()).hash).toBe("");
});

test("the skip link stays out of sight until it has focus", async ({
  page,
}) => {
  await page.setViewportSize(DESKTOP);
  await openDemo(page);
  await visit(page, "/flights");
  const skip = page.getByRole("link", { name: "Skip to main content" });
  await expect(skip).toBeAttached();
  await expect(skip).not.toBeInViewport();
});

test("the not-found page has a level-1 heading", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await openDemo(page);
  await visit(page, "/no-such-route");
  await expect(
    page.getByRole("heading", { level: 1, name: "Page not found" }),
  ).toBeVisible();
});

test("charts on phone raise no size warnings", async ({ page }) => {
  test.setTimeout(CHART_ROUTES.length * 15_000);
  await page.setViewportSize(PHONE);
  await openDemo(page);
  const warnings: string[] = [];
  page.on("console", (m) => {
    if (CHART_WARNING.test(m.text())) warnings.push(m.text());
  });
  for (const route of CHART_ROUTES) await visit(page, route);
  expect(warnings).toEqual([]);
});

for (const width of PHONE_WIDTHS)
  test(`Overview card titles wrap between words with larger text at ${width} px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await openDemo(page, true);
    await visit(page, "/");
    await expectLargeText(page, true);
    const split = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>(".dash-card h3")]
        .filter((title) => {
          // Rendered one word per line is fine; a word cut in two is not:
          // the title's widest word must fit the box it is drawn in.
          const probe = document.createRange();
          return (title.textContent ?? "").split(/\s+/).some((word) => {
            const node = title.firstChild;
            if (!node) return false;
            const start = (title.textContent ?? "").indexOf(word);
            probe.setStart(node, start);
            probe.setEnd(node, start + word.length);
            return probe.getClientRects().length > 1;
          });
        })
        .map((title) => title.textContent),
    );
    expect(split).toEqual([]);
  });

for (const route of KPI_ROUTES)
  for (const width of PHONE_WIDTHS)
    test(`key figures on ${route} keep whole words with larger text at ${width} px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 844 });
      await openDemo(page, true);
      await visit(page, route);
      await expectLargeText(page, true);
      await expect(page.locator(".ds-kpi-tile").first()).toBeVisible();
      expect(await page.evaluate(brokenKpiWords)).toEqual([]);
    });

/**
 * Runs in the page: each word of a key figure's label or footnote that is
 * split across lines, cut off by an ellipsis, or drawn past its tile's
 * padding.
 *
 * @returns The offending words, in page order.
 */
function brokenKpiWords(): string[] {
  const blocks = document.querySelectorAll<HTMLElement>(
    ".ds-kpi-label > span:first-child, .ds-kpi-foot",
  );
  return [...blocks].flatMap((block) => {
    const tile = block.closest<HTMLElement>(".ds-kpi-tile");
    if (!tile) return [];
    const limit = Math.min(
      block.getBoundingClientRect().right,
      innerRight(tile),
    );
    return wordBoxes(block)
      .filter((word) => word.lines > 1 || word.right > limit + 0.5)
      .map((word) => word.text);
  });

  function innerRight(tile: HTMLElement) {
    const box = tile.getBoundingClientRect();
    // Larger text zooms the page: the box is in screen pixels, the computed
    // padding in CSS pixels.
    const scale = box.width / tile.offsetWidth;
    const style = getComputedStyle(tile);
    const edge =
      parseFloat(style.paddingRight) + parseFloat(style.borderRightWidth);
    return box.right - edge * scale;
  }

  function wordBoxes(block: HTMLElement) {
    const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    const words: { text: string; lines: number; right: number }[] = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      for (const match of (node.textContent ?? "").matchAll(/\S+/g))
        words.push(measureWord(node, match.index, match[0]));
    }
    return words;
  }

  function measureWord(node: Node, start: number, text: string) {
    const range = document.createRange();
    range.setStart(node, start);
    range.setEnd(node, start + text.length);
    const rects = [...range.getClientRects()].filter((r) => r.width > 0);
    const tops = new Set(rects.map((r) => Math.round(r.top)));
    return {
      text,
      lines: tops.size,
      right: Math.max(...rects.map((r) => r.right)),
    };
  }
}
