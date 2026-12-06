/**
 * Responsibility: Pins that every aircraft's detail header shows its type's
 *   built-in picture: sized, lazy, hidden from screen readers, with a fine
 *   drop shadow, and that the picture loads; and that the card and detail
 *   of each other pictured type show its picture.
 * Layer: Test. Playwright spec against the demo in a production build.
 * Dependencies: @playwright/test.
 */
import { test, expect, type Page } from "@playwright/test";

const VIEWPORTS = [
  { name: "phone", width: 390, height: 844 },
  { name: "desktop", width: 1440, height: 900 },
];
const STOCK = "/branding/aircraft.webp";
// The demo's 206 Stationair and 182 Skylane have type pictures; its 208
// Caravan has none, so it keeps the stock picture.
const DEMO_FLEET = [
  ["N206DF", "/branding/aircraft-cessna-206.webp"],
  ["N208DF", STOCK],
  ["N182DF", "/branding/aircraft-cessna-182.webp"],
] as const;
// The picture's proportions (640 x 250), which its width and height keep.
const PICTURE_RATIO = 2.56;

for (const viewport of VIEWPORTS) {
  test.describe(viewport.name, () => {
    test.use({ viewport });

    test("each aircraft's detail header shows its type's picture", async ({
      page,
    }) => {
      await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
      await page.goto("/");
      // A fleet of several has no one type, so its header keeps the stock
      // picture.
      await expect(page.locator(".ds-page-art img")).toHaveAttribute(
        "src",
        STOCK,
      );
      for (const [registration, src] of DEMO_FLEET) {
        await openDetail(page, registration);
        const picture = page.locator(".dash-detail-art");
        await expect(picture).toHaveAttribute("src", src);
        await expect(picture).toHaveAttribute("alt", "");
        await expect(picture).toHaveAttribute("aria-hidden", "true");
        await expect(picture).toHaveAttribute("loading", "lazy");
        await expect
          .poll(() =>
            picture.evaluate((img: HTMLImageElement) => img.naturalWidth),
          )
          .toBeGreaterThan(0);
        const drawn = await picture.evaluate((img: HTMLImageElement) => ({
          ratio: img.width / img.height,
          filter: getComputedStyle(img).filter,
        }));
        expect(drawn.ratio).toBeCloseTo(PICTURE_RATIO, 1);
        expect(drawn.filter).toContain("drop-shadow");
        await page.getByRole("button", { name: "Close dialog" }).click();
      }
    });
  });
}

// The demo has none of these types, so its Caravan is relabelled as each in
// the cached snapshot; the reload shows it.
const RELABELLED = [
  {
    type: {
      make: "Robinson Helicopter Company",
      model: "R44 II",
      helicopter: true,
    },
    src: "/branding/aircraft-robinson.webp",
  },
  {
    type: { make: "Cessna", model: "A185F Skywagon", helicopter: false },
    src: "/branding/aircraft-cessna-185.webp",
  },
  {
    type: { make: "Cessna", model: "441 Conquest II", helicopter: false },
    src: "/branding/aircraft-cessna-441.webp",
  },
];

for (const { type, src } of RELABELLED) {
  test(`a ${type.make} ${type.model} shows its picture on its card and in its detail`, async ({
    page,
  }) => {
    await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
    await page.goto("/");
    await expect(
      page.getByRole("heading", { name: "Fleet overview" }),
    ).toBeVisible();
    await page.evaluate(relabel, { uuid: "demo-208", type });
    await page.reload();
    const card = page
      .locator("article")
      .filter({ has: page.getByRole("heading", { name: "N208DF" }) });
    await expect(card.locator(".dash-card-art")).toHaveAttribute("src", src);
    await openDetail(page, "N208DF");
    await expect(page.locator(".dash-detail-art")).toHaveAttribute("src", src);
  });
}

test("no line drawings are left in the build", async ({ request }) => {
  for (const drawing of [
    "aircraft-high-wing.svg",
    "aircraft-caravan.svg",
    "aircraft-twin.svg",
    "aircraft-generic.svg",
    "cessna-oblique.svg",
  ]) {
    const response = await request.get(`/branding/${drawing}`);
    // The static server answers unknown paths with the app shell, as the
    // production host does; a real drawing would be served as SVG.
    expect(response.headers()["content-type"] ?? "").not.toContain("svg");
  }
});

async function openDetail(page: Page, registration: string) {
  await page
    .locator("article")
    .filter({
      has: page.getByRole("heading", { name: registration, exact: true }),
    })
    .getByRole("button", { name: /View aircraft/ })
    .click();
  await expect(page.getByRole("dialog")).toBeVisible();
}

function relabel({
  uuid,
  type,
}: {
  uuid: string;
  type: { make: string; model: string; helicopter: boolean };
}) {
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
        for (const a of s.aircraft) if (a.uuid === uuid) Object.assign(a, type);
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
