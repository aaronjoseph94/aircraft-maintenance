/**
 * Responsibility: Pins the flight log's weekly charts: both figures and
 *   their data tables follow the stored flights and the filters, the plots
 *   draw, a phone does not mount them, and the shared bar chart's hover card
 *   stays beside the hovered week, with Larger text on too.
 * Layer: Test. Playwright spec against the demo in a production build.
 * Dependencies: @playwright/test.
 */
import { test, expect, type Locator, type Page } from "@playwright/test";

const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1440, height: 900 };
// The top label sits at least this far below the frame's top edge: the 14px
// plot margin measures about 6px; the old 8px margin measured about 1.6px.
const TOP_LABEL_CLEARANCE_PX = 4;
// The value labels end 10px before the plot; the chart library keeps a hidden
// 6px tick unless the axis sets its tick size to 0.
const VALUE_LABEL_GAP_PX = 10;
const HOUR_SECONDS = 3600;
const MINUTE_MS = 60_000;
const WEEK_LEGS = 6;
const LEG_HOURS = 20;
const WEEK_HOURS = 120;
// The card's gap to the column it describes (tipPosition's TIP_GAP).
const CARD_GAP_PX = 10;
const CARD_GAP_TOLERANCE_PX = 0.5;
const HOURS_CHART = "Hobbs hours flown per week";
const FLIGHTS_CHART = "Flights per week";
// How long one hover waits for its card before the plot is measured again.
// A page still loading pushed a plot down 82px after it was measured, and a
// pointer aimed at where a plot was finds nothing.
const CARD_ANSWER_MS = 1_000;
// How long a shown card may take to settle on its plot after a scroll.
const PLACEMENT_SETTLE_MS = 2_000;

test("flight log charts hours and flights by week for the flights in view", async ({
  page,
}) => {
  await demo(page);
  await storeFlights(page);
  await page.goto("/flights");
  const hours = page.getByRole("figure", { name: HOURS_CHART });
  const flights = page.getByRole("figure", { name: FLIGHTS_CHART });
  await expect(hours).toBeVisible();
  await expect(flights).toBeVisible();
  await expect(hours.locator(".recharts-surface")).toBeVisible();
  await expect(flights.locator(".recharts-surface")).toBeVisible();

  // Twelve weeks, oldest first, ending with the week of the newest flight:
  // Monday 9 Nov 2026 has two flights (1.5 h and 2.0 h), 2 Nov has one.
  const hourRows = hours.locator("tbody tr");
  await expect(hourRows).toHaveCount(12);
  await expect(hourRows.last()).toHaveText("Nov 93.5 h");
  await expect(hourRows.nth(10)).toHaveText("Nov 21.0 h");
  await expect(hourRows.first()).toHaveText("Aug 240.0 h");
  await expect(flights.locator("tbody tr").last()).toHaveText("Nov 92");

  // The charts follow the aircraft filter: N208DF flew only the 2.0 h leg.
  await page
    .getByLabel("Aircraft", { exact: true })
    .selectOption({ label: "N208DF" });
  await expect(hourRows.last()).toHaveText("Nov 92.0 h");
  await expect(flights.locator("tbody tr").last()).toHaveText("Nov 91");

  await page
    .getByRole("searchbox", { name: "Search flights" })
    .fill("no flight matches this");
  await expect(hours).toHaveCount(0);
  await expect(flights).toHaveCount(0);
});

test("a phone lists the flights without the charts", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await demo(page);
  await storeFlights(page);
  await page.goto("/flights");
  await expect(page.locator(".rec-flight-card")).toHaveCount(3);
  await expect(page.getByRole("figure")).toHaveCount(0);
});

test("a bar chart's hover card sits beside the hovered week", async ({
  page,
}) => {
  await demo(page);
  await storeFlights(page);
  await page.goto("/flights");
  const { plot, week, card, weekBox } = await expectCardBesideWeek(page);

  // The last week has no room on its right, so the card takes its left.
  await hoverAt(page, plot, { x: 0.97, y: 0.5 });
  await expect(async () => {
    const [lastBox, flipped] = [await boxOf(week), await boxOf(card)];
    expect(lastBox.x).toBeGreaterThan(weekBox.x);
    expect(flipped.x + flipped.width).toBeLessThanOrEqual(lastBox.x);
  }).toPass();
});

test("the hover card keeps its place with Larger text on", async ({ page }) => {
  // The device setting, as public/theme-init.js reads it before first paint.
  await page.addInitScript(() => localStorage.setItem("mr-large-text", "on"));
  await demo(page);
  await storeFlights(page);
  await page.goto("/flights");
  await expect(page.locator("html")).toHaveClass(/\blarge-text\b/);
  await expectCardBesideWeek(page);
});

// Hovers the middle of the flights chart and checks the card is right of the
// highlighted week, not over its bar. That chart is the right-hand one, so
// its last week is near the window's edge, the one place the card flips.
async function expectCardBesideWeek(page: Page) {
  const chart = page.getByRole("figure", { name: FLIGHTS_CHART });
  const plot = chart.locator(".recharts-surface");
  const week = chart.locator(".recharts-tooltip-cursor");
  const card = page.locator(".ds-chart-tip");
  await expect(async () => {
    await hoverAt(page, plot, { x: 0.5, y: 0.5 });
    await expect(card).toContainText("Flights", {
      timeout: CARD_ANSWER_MS,
    });
  }).toPass();
  // Retried: the card is re-placed each frame, so a page still scrolling the
  // plot into view can be measured one frame before the card catches up.
  let weekBox = await boxOf(week);
  await expect(async () => {
    const [placedWeek, cardBox] = [await boxOf(week), await boxOf(card)];
    weekBox = placedWeek;
    expect(cardBox.x).toBeGreaterThanOrEqual(weekBox.x + weekBox.width);
    // Within a pixel of 10px clear: a card placed in the wrong units drifts.
    expect(cardBox.x - (weekBox.x + weekBox.width)).toBeLessThan(12);
    expect(cardBox.y).toBeGreaterThanOrEqual(0);
  }).toPass({ timeout: PLACEMENT_SETTLE_MS });
  return { plot, week, card, weekBox };
}

/** Moves the pointer to a point given as shares of the plot's size. */
async function hoverAt(
  page: Page,
  plot: Locator,
  share: { x: number; y: number },
) {
  await plot.scrollIntoViewIfNeeded();
  const box = await boxOf(plot);
  // A second move, as a hover card only follows a pointer that moves.
  const [x, y] = [box.x + box.width * share.x, box.y + box.height * share.y];
  await page.mouse.move(x - 2, y - 2);
  await page.mouse.move(x, y);
}

async function boxOf(target: Locator) {
  const box = await target.boundingBox();
  if (!box) throw new Error("The chart part to measure is not on screen.");
  return box;
}

/** Opens the demo with the service worker controlling the page. */
async function demo(page: Page) {
  await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
  await page.goto("/");
  const home = page.getByRole("heading", { name: "Fleet overview" });
  await expect(home).toBeVisible();
  // The service worker controls only pages loaded after it activates.
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await expect(home).toBeVisible();
}

/** One stored flight: a fixed day of Nov 2026, or an exact instant. */
type Leg = {
  day?: number;
  startMs?: number;
  aircraftUuid: string;
  hours: number;
};
const FIXED_LEGS: Leg[] = [
  { day: 3, aircraftUuid: "demo-206", hours: 1 },
  { day: 10, aircraftUuid: "demo-206", hours: 1.5 },
  { day: 11, aircraftUuid: "demo-208", hours: 2 },
];

/**
 * Stores flights in every snapshot on the device, at local noon so
 * the week does not depend on the time zone. By default: 1.0 h on N206DF on
 * 3 Nov 2026, 1.5 h on N206DF on 10 Nov and 2.0 h on N208DF on 11 Nov.
 */
async function storeFlights(page: Page, legs: Leg[] = FIXED_LEGS) {
  await page.evaluate(
    async ({ hour, legs }) => {
      const flights = legs.map((leg, i) => ({
        uuid: `00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`,
        aircraftUuid: leg.aircraftUuid,
        authorId: "demo-admin",
        pilotId: "demo-admin",
        submittedAt:
          leg.startMs ?? new Date(2026, 10, leg.day ?? 1, 12).getTime(),
        status: "accepted",
        startTime: new Date(
          leg.startMs ?? new Date(2026, 10, leg.day ?? 1, 12).getTime(),
        ).toISOString(),
        hobbsOff: 100 * hour,
        hobbsOn: (100 + leg.hours) * hour,
        landings: 1,
        cycles: 0,
        origin: "KSEA",
        destination: "KBFI",
        operation: "Private (Part 91)",
        flightRules: "VFR",
        remarks: "",
        discrepancy: "",
      }));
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
        entry.update({ ...entry.value, flights });
        entry.continue();
      };
      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    },
    { hour: HOUR_SECONDS, legs },
  );
  await page.reload();
}

test("a 120 hour week's value labels fit on one line inside the chart", async ({
  page,
}) => {
  await page.setViewportSize(DESKTOP);
  await demo(page);
  // Six 20 h legs a few minutes apart, so they fall in the current week
  // whatever the time zone. Stored directly: the form would refuse more
  // hours than N208DF's 31.4 h before its 100-hour inspection. The busiest
  // week then labels its axis "150.0 h" or more, seven characters.
  const now = Date.now();
  await storeFlights(
    page,
    Array.from({ length: WEEK_LEGS }, (_, i) => ({
      startMs: now - (i + 1) * MINUTE_MS,
      aircraftUuid: "demo-208",
      hours: LEG_HOURS,
    })),
  );
  await page.goto("/flights");
  const chart = page.getByRole("figure", { name: HOURS_CHART });
  await expect(chart.locator(".recharts-surface")).toBeVisible();

  // One read of the frame and every label, so nothing moves between them.
  await expect(async () => {
    const labels = await readValueLabels(chart);
    expect(labels.count).toBeGreaterThan(0);
    expect(Math.max(...labels.texts.map((t) => t.length))).toBeGreaterThan(6);
    expect(labels.wrapped).toEqual([]);
    expect(labels.outside).toEqual([]);
    expect(labels.gaps).toEqual(labels.texts.map(() => VALUE_LABEL_GAP_PX));
    // The unit is joined with a no-break space, never a plain one.
    for (const text of labels.texts) expect(text).toMatch(/^[\d,.]+\u00a0h$/);
  }).toPass();
});

test("the hover card sits 10px from its column on a wide value axis", async ({
  page,
}) => {
  await page.setViewportSize(DESKTOP);
  await demo(page);
  const now = Date.now();
  await storeFlights(page, [
    { startMs: now - MINUTE_MS, aircraftUuid: "demo-208", hours: WEEK_HOURS },
  ]);
  await page.goto("/flights");
  const chart = page.getByRole("figure", { name: HOURS_CHART });
  const plot = chart.locator(".recharts-surface");
  const card = page.locator(".ds-chart-tip");
  await expect(plot).toBeVisible();
  // The newest week is the last column; the chart is the left half of the
  // page, so the card sits right of it. A column width worked out from a 44px
  // axis puts the card 1px or more off.
  await expect(async () => {
    await hoverAt(page, plot, { x: 0.97, y: 0.5 });
    await expect(card).toContainText("Hobbs hours", {
      timeout: CARD_ANSWER_MS,
    });
    const gap = await chart.evaluate((figure) => {
      const cursor = figure.querySelector(".recharts-tooltip-cursor");
      const card = document.querySelector(".ds-chart-tip");
      if (!cursor || !card) throw new Error("The column or card is missing.");
      return (
        card.getBoundingClientRect().left - cursor.getBoundingClientRect().right
      );
    });
    expect(Math.abs(gap - CARD_GAP_PX)).toBeLessThanOrEqual(
      CARD_GAP_TOLERANCE_PX,
    );
  }).toPass({ timeout: PLACEMENT_SETTLE_MS });
});

/**
 * In one evaluate: every value-axis label's text, whether it wraps, and
 * whether its box leaves the chart's frame.
 */
async function readValueLabels(chart: Locator) {
  return chart.evaluate((figure, clearance) => {
    const frame = figure
      .querySelector(".ds-plot-frame")!
      .getBoundingClientRect();
    const plotLeft = figure
      .querySelector(".recharts-cartesian-grid-horizontal line")!
      .getBoundingClientRect().left;
    const items = [
      ...figure.querySelectorAll(
        "text.recharts-cartesian-axis-tick-value[orientation=left]",
      ),
    ].map((label) => {
      const box = label.getBoundingClientRect();
      const size = parseFloat(getComputedStyle(label).fontSize);
      return {
        text: label.textContent ?? "",
        gap: plotLeft - box.right,
        wrapped:
          box.height >= size * 1.5 ||
          label.querySelectorAll("tspan").length > 1,
        outside: box.top < frame.top + clearance || box.left < frame.left,
      };
    });
    return {
      count: items.length,
      texts: items.map((i) => i.text),
      wrapped: items.filter((i) => i.wrapped).map((i) => i.text),
      outside: items.filter((i) => i.outside).map((i) => i.text),
      gaps: items.map((i) => Math.round(i.gap)),
    };
  }, TOP_LABEL_CLEARANCE_PX);
}
