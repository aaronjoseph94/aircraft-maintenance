/**
 * Responsibility: Checks the Overview card of a program with one aircraft:
 *   the hero layout on a desktop and the usual card on a phone, nothing
 *   clipped or overflowing in either, and its actions working.
 * Layer: Test. Playwright spec against the demo in a production build.
 * Dependencies: @playwright/test.
 */
import { test, expect, type Locator, type Page } from "@playwright/test";

const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
// N182DF is the demo aircraft with several status reasons to unfold.
const LONE_UUID = "demo-182";
const LONE_REGISTRATION = "N182DF";
const FIRST_REASON = "Components missing";

for (const [name, viewport] of [
  ["desktop", DESKTOP],
  ["phone", PHONE],
] as const) {
  test(`one aircraft's card fits a ${name} and its actions work`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    const card = await openWithOneAircraft(page);
    expect(await overflowing(card)).toEqual([]);
    expect(await pageScrollsSideways(page)).toBe(false);

    const reasons = card.getByRole("list", {
      name: `${LONE_REGISTRATION} status reasons`,
    });
    await expect(reasons).toBeHidden();
    await card.getByText("Show all 3 reasons").click();
    await expect(reasons.getByText(FIRST_REASON)).toBeVisible();
    expect(await overflowing(card)).toEqual([]);
    await card.getByText("Show all 3 reasons").click();
    await expect(reasons).toBeHidden();

    await card.getByRole("button", { name: /View aircraft/ }).click();
    const detail = page.getByRole("dialog", { name: LONE_REGISTRATION });
    await expect(detail).toBeVisible();
    await detail.getByRole("button", { name: "Close dialog" }).click();

    await card.getByRole("button", { name: "Log flight" }).click();
    await expect(page.getByLabel("Starting Hobbs (hours)")).toBeVisible();
  });
}

test("one aircraft's card is a hero on a desktop only", async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  const card = await openWithOneAircraft(page);
  const logFlight = card.getByRole("button", { name: "Log flight" });
  const figures = card.locator(".dash-meters");
  const label = card.getByText("Next inspection", { exact: true });
  // The identity panel, with the actions, is beside the figures.
  await expect(label).toBeVisible();
  expect(await rightEdge(logFlight)).toBeLessThan(await leftEdge(figures));

  await page.setViewportSize(PHONE);
  await expect(label).toBeHidden();
  expect(await topEdge(logFlight)).toBeGreaterThan(await topEdge(figures));
});

test("a fleet of several keeps its cards as they were", async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await openDemo(page);
  await expect(page.locator(".dash-card")).toHaveCount(3);
  await expect(page.locator(".dash-card-hero")).toHaveCount(0);
  await expect(page.getByText("Next inspection", { exact: true })).toHaveCount(
    0,
  );
});

async function openDemo(page: Page) {
  await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Fleet overview" }),
  ).toBeVisible();
}

// The demo has three aircraft and the app has no way to remove one, so the
// others are taken out of every snapshot the demo cached; the reload shows
// the result.
async function openWithOneAircraft(page: Page): Promise<Locator> {
  await openDemo(page);
  await page.evaluate(keepOneAircraft, LONE_UUID);
  await page.reload();
  const card = page.locator(".dash-card");
  await expect(card).toHaveCount(1);
  await expect(card).toContainText(LONE_REGISTRATION);
  return card;
}

function keepOneAircraft(uuid: string) {
  return new Promise<void>((resolve, reject) => {
    const request = indexedDB.open("mr-v1");
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction("snapshots", "readwrite");
      const cursor = tx.objectStore("snapshots").openCursor();
      cursor.onsuccess = () => {
        const entry = cursor.result;
        if (!entry) return;
        const s = entry.value;
        s.aircraft = s.aircraft.filter(
          (a: { uuid: string }) => a.uuid === uuid,
        );
        entry.update(s);
        entry.continue();
      };
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => reject(tx.error);
    };
  });
}

/** Parts of the card that reach outside it or cut off their own content. */
function overflowing(card: Locator) {
  return card.evaluate((el) => {
    const TOLERANCE = 1;
    const box = el.getBoundingClientRect();
    const found: string[] = [];
    for (const node of [el, ...el.querySelectorAll("*")]) {
      const r = node.getBoundingClientRect();
      // A closed reasons list keeps a size although nothing of it is drawn.
      if (!node.checkVisibility()) continue;
      const name = `${node.tagName} ${node.getAttribute("class") ?? ""}`;
      const outside =
        r.left < box.left - TOLERANCE ||
        r.right > box.right + TOLERANCE ||
        r.top < box.top - TOLERANCE ||
        r.bottom > box.bottom + TOLERANCE;
      if (outside) found.push(`outside the card: ${name}`);
      const clips = getComputedStyle(node).overflowX !== "visible";
      if (clips && node.scrollWidth > node.clientWidth + TOLERANCE)
        found.push(`cut off: ${name}`);
    }
    return found;
  });
}

function pageScrollsSideways(page: Page) {
  return page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth,
  );
}

const edges = async (target: Locator) => {
  const box = await target.boundingBox();
  if (!box) throw new Error("The element is not on the page.");
  return box;
};
const leftEdge = async (target: Locator) => (await edges(target)).x;
const topEdge = async (target: Locator) => (await edges(target)).y;
const rightEdge = async (target: Locator) => {
  const box = await edges(target);
  return box.x + box.width;
};
