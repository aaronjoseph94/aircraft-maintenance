/**
 * Responsibility: Pins the Aircraft page's cards in a real browser: each card
 *   is an article named by its h2 under the page's one h1, a phone card keeps
 *   the picture beside the registration and the total under it, long words
 *   wrap inside the card and never scroll the page sideways, the footer's
 *   buttons are tap-sized on a phone and a touch tablet and compact with a
 *   mouse, and Tab shows a focus ring on them.
 * Layer: Test. Playwright spec against the demo in a production build.
 * Dependencies: @playwright/test, tests/fixtures/viewport.ts.
 */
import { test, expect, type Page } from "@playwright/test";
import { resizeTo } from "../fixtures/viewport";

const PHONE = { width: 390, height: 844 };
const TABLET = { width: 768, height: 1024 };
const DESKTOP = { width: 1440, height: 900 };
const MIN_TARGET = 43.5;
const COMPACT_MAX = 44;
const TOLERANCE = 1;
const LONG_WORD = "W".repeat(60);
// FLEET_NAME_MAX_LENGTH is 150; 120 characters need wrapping at 820px too.
const LONG_REGISTRATION = `N${"W".repeat(119)}`;
const DEMO_REGISTRATIONS = ["N206DF", "N208DF", "N182DF"];
const FOOTER_BUTTONS =
  ".fleet-card-foot > .button, .fleet-card-tools > .button";

test.describe("the card's layout", () => {
  for (const large of [false, true]) {
    test(`a phone card keeps the picture beside the registration and the total under it${
      large ? " (Larger text)" : ""
    }`, async ({ page }) => {
      await openDemo(page, large);
      await page.setViewportSize(PHONE);
      await page.goto("/aircraft");
      await expect(card(page, "demo-206")).toBeVisible();
      await expect
        .poll(() => phoneLayout(page))
        .toEqual({
          pictureBesideTitle: true,
          totalUnderHeader: true,
          labelAtLeft: true,
          figureAtRight: true,
          twoAcross: true,
          fitsPage: true,
        });
    });
  }

  for (const width of [PHONE.width, 820]) {
    test(`long words wrap inside a card and never scroll the page sideways at ${width}`, async ({
      page,
    }) => {
      await openDemo(page, false);
      await page.goto("/aircraft");
      await expect(card(page, "demo-206")).toBeVisible();
      await putLongWordsInTheCachedSnapshots(page);
      await page.setViewportSize({ width, height: PHONE.height });
      await page.reload();
      await expect(card(page, "demo-206")).toBeVisible();
      await expect
        .poll(() => longWordFit(page, width === PHONE.width))
        .toEqual({
          fitsPage: true,
          cardFits: true,
          titleFits: true,
          reasonsFit: true,
          subFits: true,
          subTitleKeepsWord: true,
        });
    });
  }
});

test.describe("the footer's buttons", () => {
  test("are tap-sized on a phone", async ({ page }) => {
    await openDemo(page, false);
    await page.setViewportSize(PHONE);
    await page.goto("/aircraft");
    await expect(card(page, "demo-206")).toBeVisible();
    await expect
      .poll(() => footerHeights(page))
      .toEqual({ count: 4, allAtLeast: true, allBelow: false });
  });

  test("are compact with a mouse on a desktop", async ({ page }) => {
    await openDemo(page, false);
    await page.setViewportSize(DESKTOP);
    await page.goto("/aircraft");
    await expect(card(page, "demo-206")).toBeVisible();
    await expect
      .poll(() => footerHeights(page))
      .toEqual({ count: 4, allAtLeast: false, allBelow: true });
  });

  test.describe("on a touch tablet", () => {
    test.use({ viewport: TABLET, hasTouch: true, isMobile: true });

    test("are tap-sized", async ({ page }) => {
      await openDemo(page, false);
      await page.goto("/aircraft");
      await expect(card(page, "demo-206")).toBeVisible();
      await expect
        .poll(() => footerHeights(page))
        .toEqual({ count: 4, allAtLeast: true, allBelow: false });
    });
  });
});

test("each card is an article named by its h2, under the page's one h1", async ({
  page,
}) => {
  await openDemo(page, false);
  await page.goto("/aircraft");
  await resizeTo(page, DESKTOP);
  const main = page.getByRole("main");
  await expect(main.getByRole("heading", { level: 1 })).toHaveCount(1);
  await expect(
    page
      .getByRole("list", { name: "Aircraft", exact: true })
      .locator(":scope > li"),
  ).toHaveCount(DEMO_REGISTRATIONS.length);
  await expect(main.getByRole("heading", { level: 2 })).toHaveCount(
    DEMO_REGISTRATIONS.length,
  );
  for (const registration of DEMO_REGISTRATIONS) {
    const article = page.getByRole("article", {
      name: registration,
      exact: true,
    });
    await expect(article).toHaveCount(1);
    await expect(
      article.getByRole("heading", { level: 2, name: registration }),
    ).toHaveCount(1);
  }
});

test("Tab shows a focus ring on a card's buttons", async ({ page }) => {
  await openDemo(page, false);
  await page.goto("/aircraft");
  await resizeTo(page, DESKTOP);
  const article = page.getByRole("article", { name: "N206DF", exact: true });
  await article.getByRole("button", { name: /^Engine trends/ }).focus();
  await page.keyboard.press("Tab");
  const edit = article.getByRole("button", { name: /^Edit aircraft/ });
  await expect(edit).toBeFocused();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const style = getComputedStyle(document.activeElement!);
        return {
          style: style.outlineStyle,
          width: style.outlineWidth,
        };
      }),
    )
    .toEqual({ style: "solid", width: "3px" });
});

async function openDemo(page: Page, largeText: boolean) {
  await page.addInitScript((large) => {
    sessionStorage.setItem("mr-demo", "true");
    if (large) localStorage.setItem("mr-large-text", "on");
  }, largeText);
}

const card = (page: Page, uuid: string) => page.locator(`#fleet-reg-${uuid}`);

// Every box of the phone card, read in one evaluate so no layout change falls
// between two reads.
function phoneLayout(page: Page) {
  return page.evaluate((tolerance) => {
    const box = (e: Element | null) => e!.getBoundingClientRect();
    const heading = document.getElementById("fleet-reg-demo-206")!;
    const article = heading.closest("article")!;
    const picture = box(article.querySelector(".fleet-art"));
    const title = box(heading);
    const id = box(article.querySelector(".fleet-card-id"));
    const totalElement = article.querySelector(".fleet-card-total")!;
    const total = box(totalElement);
    const label = box(totalElement.querySelector(".fleet-card-label"));
    const figure = box(totalElement.querySelector("strong"));
    const [first, second, third] = [
      ...article.querySelectorAll(".fleet-readout > div"),
    ].map(box);
    const root = document.documentElement;
    return {
      pictureBesideTitle:
        picture.right <= title.left + tolerance &&
        picture.top < title.bottom &&
        title.top < picture.bottom,
      totalUnderHeader:
        total.top >= Math.max(picture.bottom, id.bottom) - tolerance,
      labelAtLeft: Math.abs(label.left - total.left) <= tolerance,
      figureAtRight: Math.abs(figure.right - total.right) <= tolerance,
      twoAcross:
        Math.abs(first.top - second.top) <= tolerance &&
        third.top > first.top + tolerance &&
        Math.abs(third.left - first.left) <= tolerance,
      fitsPage: root.scrollWidth <= root.clientWidth,
    };
  }, TOLERANCE);
}

function longWordFit(page: Page, phone: boolean) {
  return page.evaluate(
    ({ phone, word, tolerance }) => {
      const heading = document.querySelector<HTMLElement>(
        "#fleet-reg-demo-206",
      )!;
      const article = heading.closest("article")!;
      const sub = article.querySelector<HTMLElement>(".fleet-card-sub")!;
      const reasons = [
        ...article.querySelectorAll<HTMLElement>(".dash-status-reasons li"),
      ];
      const root = document.documentElement;
      // An element that cannot wrap grows to fit its own text, so each is
      // measured against the card; .main-area clips what runs past the page.
      const cardRight = article.getBoundingClientRect().right + tolerance;
      return {
        fitsPage: root.scrollWidth <= root.clientWidth,
        cardFits: article.scrollWidth <= article.clientWidth + tolerance,
        titleFits: heading.getBoundingClientRect().right <= cardRight,
        reasonsFit:
          reasons.length > 0 &&
          reasons.every((li) => li.getBoundingClientRect().right <= cardRight),
        subFits: !phone || sub.scrollWidth <= sub.clientWidth + tolerance,
        subTitleKeepsWord: phone || sub.title.includes(word),
      };
    },
    { phone, word: LONG_WORD, tolerance: TOLERANCE },
  );
}

function footerHeights(page: Page) {
  return page.evaluate(
    ({ selector, min, max }) => {
      const article = document
        .getElementById("fleet-reg-demo-206")!
        .closest("article")!;
      const heights = [...article.querySelectorAll(selector)].map(
        (e) => e.getBoundingClientRect().height,
      );
      return {
        count: heights.length,
        allAtLeast: heights.every((h) => h >= min),
        allBelow: heights.every((h) => h < max),
      };
    },
    { selector: FOOTER_BUTTONS, min: MIN_TARGET, max: COMPACT_MAX },
  );
}

// The demo's cached snapshots hold the aircraft the page shows; a long
// registration and model, and a long word in each of N206DF's inspections,
// are written into every one, and the reload shows them.
async function putLongWordsInTheCachedSnapshots(page: Page) {
  await page.evaluate(
    async ({ word, registration }) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open("mr-v1");
        request.onerror = () => reject(request.error);
        request.onsuccess = () => resolve(request.result);
      });
      const tx = db.transaction("snapshots", "readwrite");
      const cursor = tx.objectStore("snapshots").openCursor();
      cursor.onsuccess = () => {
        const entry = cursor.result;
        if (!entry) return;
        const s = entry.value;
        for (const a of s.aircraft)
          if (a.uuid === "demo-206") {
            a.registration = registration;
            a.model = `${a.model} ${word}`;
          }
        for (const i of s.inspections)
          if (i.aircraftUuid === "demo-206") {
            i.reference = `${i.reference} ${word}`;
            i.description = `${i.description ?? ""} ${word}`;
          }
        entry.update(s);
        entry.continue();
      };
      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    },
    { word: LONG_WORD, registration: LONG_REGISTRATION },
  );
}
