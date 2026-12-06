/**
 * Responsibility: Pins the phone and keyboard accessibility fixes: 44 px tap
 *   targets on phones, no sideways scroll in Settings with larger text at
 *   320 px, labels, figures, group headers and the product name that keep
 *   whole words (a word too wide ends in an ellipsis inside its box), level
 *   figures in normal text, the Glossary's chips and Copy link and the term
 *   tips as 44 px high targets, a focus ring no box clips and a white one
 *   on the header band, the skip link, a
 *   level-1 heading on the not-found page, no chart size warnings and
 *   controls reached with Tab kept clear of the phone tab bar.
 * Layer: Test. Playwright spec against the demo in a production build.
 * Dependencies: @playwright/test, tests/fixtures/textFit.ts.
 */
import { test, expect, type Page } from "@playwright/test";
import { textFit } from "../fixtures/textFit";

const MIN_TARGET = 44;
const PHONE = { width: 390, height: 844 };
const NARROWEST = { width: 320, height: 844 };
const DESKTOP = { width: 1440, height: 900 };
const PHONE_WIDTHS = [320, 360, 390];
type WholeWordCheck = {
  name: string;
  routes: string[];
  blocks: string;
  within: string;
  // Where the long-word test runs; the first route when not given.
  longWordRoutes?: string[];
  // Widths under 320 px where the whole-word test also runs, so a word that
  // only just fits fails here rather than in a Chromium build that draws the
  // font a pixel wider.
  narrowerWidths?: number[];
  // An element beside the text that must keep its full width.
  keeps?: { selector: string; width: number };
};
// Text that must break only between words, and show each word in full, with
// larger text on a phone.
const WHOLE_WORD_CHECKS: WholeWordCheck[] = [
  {
    name: "key figures",
    routes: ["/", "/board"],
    blocks: ".ds-kpi-label > span:first-child, .ds-kpi-foot",
    within: ".ds-kpi-tile",
  },
  {
    name: "figure labels",
    routes: [
      "/discrepancies",
      "/airworthiness",
      "/planning",
      "/inventory",
      "/work-orders",
      "/parts-requests",
      "/costs",
    ],
    blocks: ".ds-stat-label",
    within: ".ds-stat-tile",
    // The discrepancy figures' own label, then the shared one.
    longWordRoutes: ["/discrepancies", "/airworthiness", "/planning"],
    // "Insufficient" on Planning had 1 px to spare at 320 px.
    narrowerWidths: [312, 316],
  },
  {
    name: "component group headers",
    routes: ["/components"],
    blocks: ".mx-group-title, .mx-group-count",
    within: ".mx-group-summary",
    // The collapse caret, 18 px in Components.tsx.
    keeps: { selector: ".mx-group-caret", width: 18 },
  },
  {
    name: "the top bar's product name",
    routes: ["/flights"],
    blocks: ".topbar .ds-wordmark",
    within: ".topbar",
  },
];
const TARGET_ROUTES = [
  "/",
  "/flights",
  "/work-orders",
  "/inventory",
  "/purchase-orders",
  "/settings",
];
// The Glossary's own controls, which only an open card shows in full.
const GLOSSARY_TARGETS = [
  ".glossary-topic-chip",
  ".glossary-letters a",
  ".glossary-chip",
  ".glossary-copy",
];
// Phone pages that show a term tip: FAA, and Deferred.
const TERM_TIP_ROUTES = ["/airworthiness", "/discrepancies"];
const CHART_ROUTES = ["/", "/inspections", "/admin"];
const CHART_WARNING = /width\(0\) and height\(0\)/;
// Wider than any phone box: must end in an ellipsis, never spill.
const LONG_WORD = "W".repeat(40);
// Screens whose figure labels ran to two lines with normal text.
const LEVEL_FIGURE_ROUTES = ["/airworthiness", "/planning", "/inventory"];
// Where the review found the ring clipped: [width, larger text].
const FOCUS_RING_CASES: [number, boolean][] = [
  [1440, false],
  [1200, true],
  [390, true],
  [360, true],
  [320, true],
];
// Phone pages with controls near the bottom: [width, larger text] cases.
const TAB_BAR_ROUTES = ["/", "/discrepancies", "/settings"];
const TAB_BAR_CASES: [number, boolean][] = [
  [390, false],
  [320, true],
];
// More than any of those pages has, so the tab order always comes round.
const MAX_TAB_STOPS = 150;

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

test("the Glossary's chips and Copy link are 44 px targets on a phone", async ({
  page,
}) => {
  await page.setViewportSize(PHONE);
  await openDemo(page);
  await visit(page, "/glossary");
  const card = page.locator("#term-ia");
  await card.click();
  await expect(card).toHaveAttribute("aria-expanded", "true");
  for (const selector of GLOSSARY_TARGETS) {
    const heights = await page
      .locator(selector)
      .evaluateAll((els) =>
        els
          .filter((el) => el.checkVisibility())
          .map((el) => el.getBoundingClientRect().height),
      );
    // An empty list would pass for any height, so a renamed class fails here.
    expect(heights.length, `${selector} is on the page`).toBeGreaterThan(0);
    for (const height of heights)
      expect(height, selector).toBeGreaterThanOrEqual(MIN_TARGET - 0.5);
  }
});

test("term tips are 44 px high targets on a phone, at any text size", async ({
  page,
}) => {
  await page.setViewportSize(PHONE);
  for (const large of [false, true]) {
    await openDemo(page, large);
    for (const route of TERM_TIP_ROUTES) {
      await visit(page, route);
      await expectLargeText(page, large);
      const heights = await page
        .locator(".term-tip-term")
        .evaluateAll((els) =>
          els
            .filter((el) => el.checkVisibility())
            .map((el) => el.getBoundingClientRect().height),
        );
      expect(heights.length, `${route} shows a term tip`).toBeGreaterThan(0);
      for (const height of heights)
        expect(height, `${route}, larger text ${large}`).toBeGreaterThanOrEqual(
          MIN_TARGET - 0.5,
        );
    }
  }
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
  await expect(
    page.getByText("This address does not match a page in the app."),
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

for (const check of WHOLE_WORD_CHECKS)
  for (const width of [...(check.narrowerWidths ?? []), ...PHONE_WIDTHS])
    test(`words stay whole in ${check.name} with larger text at ${width} px`, async ({
      page,
    }) => {
      test.setTimeout(check.routes.length * 15_000);
      await page.setViewportSize({ width, height: 844 });
      await openDemo(page, true);
      const broken: string[] = [];
      for (const route of check.routes) {
        await visit(page, route);
        await expectLargeText(page, true);
        await expect(page.locator(check.blocks).first()).toBeVisible();
        const { broken: words } = await page.evaluate(textFit, check);
        broken.push(...words.map((word) => `${route}: ${word}`));
      }
      expect(broken).toEqual([]);
    });

for (const check of WHOLE_WORD_CHECKS)
  for (const route of check.longWordRoutes ?? check.routes.slice(0, 1))
    test(`a word too wide for ${check.name} on ${route} ends in an ellipsis inside its box at 320 px`, async ({
      page,
    }) => {
      await page.setViewportSize(NARROWEST);
      await openDemo(page, true);
      await visit(page, route);
      await expectLargeText(page, true);
      await page
        .locator(check.blocks)
        .first()
        .evaluate((block, word) => {
          const text = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
          text.nextNode()!.textContent = word;
        }, LONG_WORD);
      const fit = await page.evaluate(textFit, check);
      expect(fit.split).toEqual([]);
      expect(fit.spilled).toEqual([]);
      const [scrollWidth, clientWidth] = await page.evaluate(() => [
        document.documentElement.scrollWidth,
        document.documentElement.clientWidth,
      ]);
      expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
      if (check.keeps) {
        const { selector, width } = check.keeps;
        const kept = await page.locator(selector).first().evaluate(cssWidth);
        expect(kept).toBeGreaterThanOrEqual(width - 0.5);
      }
    });

// With normal text a figure's label stays on one line, ending in an ellipsis
// where it does not fit, so the values in a row of tiles sit level.
for (const width of [320, 768])
  test(`figures in a row sit level with normal text at ${width} px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await openDemo(page);
    const uneven: string[] = [];
    for (const route of LEVEL_FIGURE_ROUTES) {
      await visit(page, route);
      await expectLargeText(page, false);
      // Maintenance tiles rise in turn on hover devices; measure once they
      // have settled, not part-way through the stagger.
      await page.evaluate(() =>
        Promise.all(document.getAnimations().map((a) => a.finished)),
      );
      const tops = await page.evaluate(valueTopsByRow);
      for (const row of tops)
        if (new Set(row).size > 1) uneven.push(`${route}: ${row.join(", ")}`);
    }
    expect(uneven).toEqual([]);
  });

// Tabbed to, the Deferred term tip's 2 px ring with its 2 px offset must
// show in full: no box between it and its tile may clip it.
for (const [width, largeText] of FOCUS_RING_CASES)
  test(`the Deferred term tip's focus ring shows in full at ${width} px${largeText ? " with larger text" : ""}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await openDemo(page, largeText);
    await visit(page, "/discrepancies");
    await expectLargeText(page, largeText);
    const tip = page
      .locator(".disc-stats")
      .getByRole("button", { name: /^Deferred/ });
    await tip.focus();
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    await expect(tip).toBeFocused();
    expect(await tip.evaluate(ringClippers, ".ds-stat-tile")).toEqual([]);
  });

// On the header band a focused term tip hugs its word with a white outline;
// the band's white halo is a box-shadow and would draw around the whole
// 15px reach, across the line below.
test("a term tip on the header band shows a white outline, not the halo", async ({
  page,
}) => {
  await page.setViewportSize(PHONE);
  await openDemo(page);
  await visit(page, "/airworthiness");
  const tip = page.locator(".ds-page-header .term-tip-term").first();
  await tip.focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  await expect(tip).toBeFocused();
  const ring = await tip.evaluate((el) => {
    const style = getComputedStyle(el);
    return { shadow: style.boxShadow, outline: style.outlineColor };
  });
  expect(ring).toEqual({ shadow: "none", outline: "rgb(255, 255, 255)" });
});

// A control reached with Tab on a phone shows above the fixed tab bar, not
// under it (WCAG 2.4.11).
test.describe("the phone tab bar", () => {
  // The offline-ready notice arrives at no set time and would push the page
  // down after a control has scrolled into view.
  test.use({ serviceWorkers: "block" });
  for (const [width, largeText] of TAB_BAR_CASES)
    test(`controls reached with Tab stay clear of the tab bar at ${width} px${largeText ? " with larger text" : ""}`, async ({
      page,
    }) => {
      test.setTimeout(TAB_BAR_ROUTES.length * 30_000);
      await page.setViewportSize({ width, height: 844 });
      await openDemo(page, largeText);
      const covered: string[] = [];
      for (const route of TAB_BAR_ROUTES) {
        await visit(page, route);
        await expectLargeText(page, largeText);
        const names = await tabbedUnderBar(page);
        covered.push(...names.map((name) => `${route}: ${name}`));
      }
      expect(covered).toEqual([]);
    });
});

// Tabs from the top of the page through each control once, and returns the
// names of those the tab bar covers when they have focus.
async function tabbedUnderBar(page: Page) {
  const covered: string[] = [];
  for (let press = 0; press < MAX_TAB_STOPS; press++) {
    await page.keyboard.press("Tab");
    const stop = await page.evaluate(coveredByTabBar);
    if (stop.done) break;
    if (stop.covered) covered.push(stop.name);
  }
  return covered;
}

/**
 * Runs in the page: an element's rendered width in CSS pixels, so larger
 * text's zoom does not count.
 *
 * @returns The width of the element's box divided by the page zoom.
 */
function cssWidth(el: Element) {
  const html = document.documentElement;
  const scale = html.getBoundingClientRect().width / html.offsetWidth;
  return el.getBoundingClientRect().width / scale;
}

/**
 * Runs in the page: the top of each stat tile's value, grouped by the row
 * of tiles it sits in.
 *
 * @returns One array per row of tiles, in page order, of rounded value tops.
 */
function valueTopsByRow() {
  const rows = new Map<number, number[]>();
  for (const tile of document.querySelectorAll(".ds-stat-tile")) {
    const value = tile.querySelector(".ds-stat-value");
    if (!value) continue;
    const row = Math.round(tile.getBoundingClientRect().top);
    const top = Math.round(value.getBoundingClientRect().top);
    rows.set(row, [...(rows.get(row) ?? []), top]);
  }
  return [...rows.values()];
}

/**
 * Runs in the page: whether the phone's fixed tab bar covers the focused
 * control. Marks each control, so a second visit ends the round.
 *
 * @returns `done` when focus has left the page or come back to a marked
 *   control; otherwise the control's name, and `covered` when its box
 *   reaches below the tab bar's top edge.
 */
function coveredByTabBar() {
  const el = document.activeElement;
  const bar = document.querySelector(".tabbar");
  const done = { done: true, covered: false, name: "" };
  if (!bar || !(el instanceof HTMLElement) || el === document.body) return done;
  if (el.dataset.tabSweep) return done;
  el.dataset.tabSweep = "seen";
  const box = el.getBoundingClientRect();
  const name = (el.getAttribute("aria-label") || el.textContent || el.tagName)
    .trim()
    .slice(0, 40);
  const under = box.height > 0 && box.bottom > bar.getBoundingClientRect().top;
  return { done: false, covered: under && !bar.contains(el), name };
}

/**
 * Runs in the page: the boxes, from the focused element up to the nearest
 * `stop`, that clip its focus outline.
 *
 * @param stop - Selector of the last box to check.
 * @returns The class names of each clipping box, nearest first; "no focus
 *   ring" when the element shows no outline.
 */
function ringClippers(el: Element, stop: string) {
  const style = getComputedStyle(el);
  if (!el.matches(":focus-visible") || style.outlineStyle === "none")
    return ["no focus ring"];
  const html = document.documentElement;
  const scale = html.getBoundingClientRect().width / html.offsetWidth;
  const reach =
    (parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset)) * scale;
  const box = el.getBoundingClientRect();
  const clippers: string[] = [];
  for (let at = el.parentElement; at; at = at.parentElement) {
    if (clips(at, box, reach, scale)) clippers.push(at.className);
    if (at.matches(stop)) break;
  }
  return clippers;

  function clips(at: Element, ring: DOMRect, grow: number, zoom: number) {
    const css = getComputedStyle(at);
    if (css.overflowX === "visible" && css.overflowY === "visible")
      return false;
    const edge = at.getBoundingClientRect();
    const inset = (side: string) =>
      parseFloat(css.getPropertyValue(`border-${side}-width`)) * zoom;
    return (
      ring.left - grow < edge.left + inset("left") - 0.5 ||
      ring.right + grow > edge.right - inset("right") + 0.5 ||
      ring.top - grow < edge.top + inset("top") - 0.5 ||
      ring.bottom + grow > edge.bottom - inset("bottom") + 0.5
    );
  }
}
