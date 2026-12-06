/**
 * Responsibility: Pins the Overview's order per role: an administrator reads
 *   the due counts and aircraft first, a mechanic what is overdue and due
 *   soon, and a pilot their aircraft and Log flight, then AD alerts; hours
 *   flown comes last, and wide screens set the outlook beside the ADs at
 *   the same height, paging both at one size.
 * Layer: Test. Playwright spec against the demo in a production build.
 * Dependencies: @playwright/test.
 */
import { test, expect, type Locator, type Page } from "@playwright/test";

type Permission = "read" | "flight" | "discrepancy" | "maintenance";

// Headings in one row start within a card's padding of each other.
const SAME_ROW_PX = 40;
const VIEWPORTS = [
  { name: "phone", width: 390, height: 844 },
  { name: "desktop", width: 1280, height: 900 },
];

for (const viewport of VIEWPORTS) {
  test.describe(`on a ${viewport.name}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize(viewport);
      await openDemo(page);
    });

    test("an administrator sees the fleet summary first", async ({ page }) => {
      const s = sections(page);
      await expectInOrder([s.kpis, s.fleet, s.outlook, s.adAlerts, s.hours]);
    });

    test("a mechanic sees the maintenance outlook first, then the fleet", async ({
      page,
    }) => {
      await becomeMember(page, ["read", "flight", "maintenance"]);
      const s = sections(page);
      await expectInOrder([s.outlook, s.adAlerts, s.kpis, s.fleet, s.hours]);
    });

    test("a pilot sees their aircraft first, then AD alerts", async ({
      page,
    }) => {
      await becomeMember(page, ["read", "flight", "discrepancy"]);
      const s = sections(page);
      await expectInOrder([s.fleet, s.adAlerts, s.kpis, s.hours]);
      await expect(s.outlook).toHaveCount(0);
      await expect(
        page.getByRole("button", { name: /^Log flight/ }).first(),
      ).toBeVisible();
    });
  });
}

test("a wide screen sets the outlook and the ADs side by side", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openDemo(page);
  const s = sections(page);
  const outlook = await box(s.outlook);
  const ads = await box(s.adAlerts);
  expect(ads.x).toBeGreaterThan(outlook.x + outlook.width);
  expect(Math.abs(ads.y - outlook.y)).toBeLessThan(SAME_ROW_PX);
  // The two cards are one pair: equal in height, so neither leaves a gap.
  const outlookCard = await box(page.locator(".dash-outlook"));
  const adsCard = await box(page.locator(".dash-ads"));
  expect(Math.abs(outlookCard.height - adsCard.height)).toBeLessThan(1);
});

test("the paired cards page at one size, and paging one leaves the other", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openDemo(page);
  await addADsAwaitingReview(page, 8);
  const outlook = page.locator(".dash-outlook");
  const ads = page.locator(".dash-ads");
  const pager = page.getByRole("navigation", {
    name: "Airworthiness directive pages",
  });
  // The outlook's three rows set the size: it has no pager, the ADs page.
  await expect(pager).toContainText("Showing 1–3 of 8");
  await expect(
    page.getByRole("navigation", { name: "Maintenance outlook pages" }),
  ).toHaveCount(0);
  const before = await pageBox(outlook);
  expect(Math.abs(before.height - (await box(ads)).height)).toBeLessThan(1);
  await pager.getByRole("button", { name: "Next" }).click();
  await expect(pager).toContainText("Showing 4–6 of 8");
  expect(await pageBox(outlook)).toEqual(before);
  expect(Math.abs(before.height - (await box(ads)).height)).toBeLessThan(1);
});

/** One landmark per Overview section, by what a reader sees. */
function sections(page: Page) {
  return {
    kpis: page.getByText("Aircraft in your fleet", { exact: true }),
    fleet: page.getByRole("heading", { name: /^Aircraft \d+$/ }),
    adAlerts: page.getByRole("heading", { name: "Airworthiness directives" }),
    outlook: page.getByRole("heading", { name: "Maintenance outlook" }),
    hours: page.getByRole("heading", { name: "Hours flown", exact: true }),
  };
}

// Document order is reading order: screen readers follow the document.
async function expectInOrder(landmarks: Locator[]) {
  for (const landmark of landmarks) await expect(landmark).toBeVisible();
  for (let i = 1; i < landmarks.length; i++) {
    const before = await landmarks[i - 1].elementHandle();
    const follows = await landmarks[i].evaluate(
      (after, earlier) =>
        !!earlier &&
        !!(
          earlier.compareDocumentPosition(after) &
          Node.DOCUMENT_POSITION_FOLLOWING
        ),
      before,
    );
    expect(follows, `section ${i} follows section ${i - 1}`).toBe(true);
  }
}

async function box(landmark: Locator) {
  await expect(landmark).toBeVisible();
  const found = await landmark.boundingBox();
  if (!found) throw new Error("The section heading is not on screen.");
  return found;
}

// Measured from the page's top, as a click can scroll the viewport.
async function pageBox(landmark: Locator) {
  const found = await box(landmark);
  const scrollY = await landmark.page().evaluate(() => window.scrollY);
  return { ...found, y: found.y + scrollY };
}

async function openDemo(page: Page) {
  await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Fleet overview" }),
  ).toBeVisible();
}

/**
 * Makes the demo user a non-administrator in one group of the demo program
 * with the given permissions, in every stored snapshot, and reopens the app.
 */
async function becomeMember(page: Page, permissions: Permission[]) {
  await page.evaluate(async (granted) => {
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
      s.groups.push({
        id: "role-under-test",
        name: "Role under test",
        programUuid: "demo-program",
        aircraftIds: [],
        permissions: granted,
      });
      s.user = {
        ...s.user,
        isAdmin: false,
        groupIds: ["role-under-test"],
        activeProgramUuid: "demo-program",
      };
      s.members = s.members.map((m: { id: string }) =>
        m.id === s.user.id ? s.user : m,
      );
      entry.update(s);
      entry.continue();
    };
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  }, permissions);
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Fleet overview" }),
  ).toBeVisible();
}

/** Stores `count` ADs awaiting review on N206DF and reopens the app. */
async function addADsAwaitingReview(page: Page, count: number) {
  await page.evaluate(async (count) => {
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
      s.airworthiness = Array.from({ length: count }, (_, n) => ({
        uuid: crypto.randomUUID(),
        version: 1,
        aircraftUuid: "demo-206",
        componentUuid: "",
        source: {
          number: `2030-0${n}-01`,
          amendment: "",
          issued: "",
          effective: "",
          subject: "",
          recurring: "Unknown",
          supersededBy: "",
          url: "",
          source: "Manual entry",
          section: "Airframe",
          make: "",
          model: "",
          sourceNotes: "",
        },
        applicability: "Needs review",
        reason: "",
        tasks: [],
        history: [],
        sourceHistory: [],
        reviewRequired: true,
        updatedAt: 0,
      }));
      entry.update(s);
      entry.continue();
    };
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  }, count);
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Fleet overview" }),
  ).toBeVisible();
}
