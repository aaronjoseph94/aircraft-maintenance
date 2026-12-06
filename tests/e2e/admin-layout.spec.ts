/**
 * Responsibility: Pins the Administration layout for system and program
 *   administrators, on desktop and phone: no figures, the tab bar, the
 *   people search, filters and sort, the group cards, aircraft access, and
 *   what moved to Settings.
 * Layer: Test. Playwright spec against the demo in a production build.
 * Dependencies: @playwright/test.
 */
import { test, expect, type Page } from "@playwright/test";

/** Opens Administration in the demo, signed in as its system administrator. */
async function openAdmin(page: Page) {
  await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
  await page.goto("/admin");
  await expect(
    page.getByRole("heading", { name: "Administration", exact: true }),
  ).toBeVisible();
}

test("administration tabs drive the primary action; backups and keys are in Settings", async ({
  page,
}) => {
  await openAdmin(page);
  await expect(page.getByText("Local demo.", { exact: true })).toBeVisible();
  const tabs = page.getByRole("group", { name: "Administration sections" });
  for (const [tab, action] of [
    ["Permission groups", "Add group"],
    ["Aircraft", "Add aircraft"],
    ["Users", "Add user"],
  ]) {
    await tabs.getByRole("button", { name: tab, exact: true }).click();
    await expect(
      tabs.getByRole("button", { name: tab, exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      page.getByRole("button", { name: action, exact: true }),
    ).toBeVisible();
  }
  await expect(
    page.getByRole("button", { name: "Add group", exact: true }),
  ).toHaveCount(0);
  const admin = page
    .locator(".list-row")
    .filter({ hasText: "alex@example.test" });
  await expect(admin).toContainText("Administrator");
  await expect(
    admin.getByRole("button", { name: "Edit access", exact: true }),
  ).toBeEnabled();
  // Demo accounts have no stored password to reset.
  await expect(
    admin.getByRole("button", { name: "Reset password", exact: true }),
  ).toBeDisabled();
  // Backups and keys live in Settings → System, which the Settings menu
  // reaches; Administration carries no notice or link for it.
  await expect(page.getByText(/Settings → System/)).toHaveCount(0);
  await page.goto("/settings#system");
  const download = page.waitForEvent("download");
  await page
    .getByRole("region", { name: "System", exact: true })
    .getByRole("button", { name: "Download aircraft.csv", exact: true })
    .click();
  expect((await download).suggestedFilename()).toMatch(/^aircraft-.+\.csv$/);
  for (const heading of [
    "CSV extract (partial)",
    "FAA API key and renewal",
    "Address verification",
  ])
    await expect(
      page
        .getByRole("region", { name: "System", exact: true })
        .getByRole("heading", { name: heading, exact: true }),
    ).toBeVisible();
});

test("the tab bar, people filters, group cards and aircraft access explain who can do what", async ({
  page,
}) => {
  await openAdmin(page);
  // No figures above the tabs, and no gap in the demo for the overview.
  await expect(page.locator(".ds-kpi-tile")).toHaveCount(0);
  await expect(
    page.getByRole("region", { name: "Overview", exact: true }),
  ).toHaveCount(0);
  // One line under the tab bar says what the tab shows.
  await expect(
    page.getByText("People get access through their permission groups."),
  ).toBeVisible();
  // Search reads names, emails and group names; filters narrow by status.
  const rows = page.locator(".adm-row");
  await expect(rows).toHaveCount(2);
  const search = page.getByRole("searchbox", { name: "Search users" });
  await search.fill("pilots");
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("jordan@example.test");
  await search.fill("");
  const filters = page.getByRole("group", { name: "Show users" });
  await filters
    .getByRole("button", { name: "Administrators", exact: true })
    .click();
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("alex@example.test");
  await filters.getByRole("button", { name: "No group", exact: true }).click();
  await expect(page.getByText("No users match", { exact: true })).toBeVisible();
  await page
    .getByRole("button", { name: "Show all users", exact: true })
    .click();
  await expect(rows).toHaveCount(2);
  // Name sorts both ways from its column header.
  const byName = page.getByRole("columnheader", { name: "User", exact: true });
  await byName.getByRole("button").click();
  await expect(byName).toHaveAttribute("aria-sort", "ascending");
  await byName.getByRole("button").click();
  await expect(byName).toHaveAttribute("aria-sort", "descending");
  await expect(rows.first()).toContainText("jordan@example.test");
  // A third click returns to the list's own order.
  await byName.getByRole("button").click();
  await expect(byName).toHaveAttribute("aria-sort", "none");
  await expect(rows.first()).toContainText("alex@example.test");

  const tabs = page.getByRole("group", { name: "Administration sections" });
  await tabs
    .getByRole("button", { name: "Permission groups", exact: true })
    .click();
  const pilots = page.locator(".adm-group").filter({ hasText: "Pilots" });
  await expect(pilots.locator(".adm-group-meta")).toContainText(
    "read, flight, discrepancy",
  );
  await expect(pilots.locator(".adm-group-meta")).toContainText(
    "1 active: Jordan Lee",
  );

  await tabs.getByRole("button", { name: "Aircraft", exact: true }).click();
  const n206 = page.locator(".adm-row").filter({ hasText: "N206DF" });
  await expect(n206).toContainText("1 person");
  await expect(n206).toContainText("Pilots");
  // Registration sorts both ways, then back to fleet order.
  const aircraftRows = page.locator(".adm-row .adm-name");
  const fleetOrder = await aircraftRows.allTextContents();
  const byReg = page.getByRole("columnheader", {
    name: "Registration",
    exact: true,
  });
  await byReg.getByRole("button").click();
  await expect(aircraftRows).toHaveText([...fleetOrder].sort());
  await byReg.getByRole("button").click();
  await expect(aircraftRows).toHaveText([...fleetOrder].sort().reverse());
  await byReg.getByRole("button").click();
  await expect(aircraftRows).toHaveText(fleetOrder);
  // The cross-link leads back to where access is changed.
  await page
    .getByRole("button", { name: "edit a permission group", exact: true })
    .click();
  await expect(pilots).toBeVisible();
});

test("the people list restacks on a 360px phone without overflowing", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await openAdmin(page);
  await expect(page.locator(".adm-row")).toHaveCount(2);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  // The filter chips stay on one row that scrolls inside itself.
  const filters = page.getByRole("group", { name: "Show users" });
  // Measured once the card's entrance has settled, as the chips rise with it.
  await page.evaluate(() =>
    Promise.all(document.getAnimations().map((a) => a.finished)),
  );
  const tops = new Set<number>();
  for (const chip of await filters.getByRole("button").all())
    tops.add(Math.round((await chip.boundingBox())!.y));
  expect(tops.size).toBe(1);
  expect(await filters.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(
    true,
  );
  await filters.getByRole("button", { name: "Disabled", exact: true }).click();
  await expect(
    filters.getByRole("button", { name: "Disabled", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await filters.getByRole("button", { name: "All", exact: true }).click();
  await expect(page.locator(".adm-row")).toHaveCount(2);
  // Every row button is a full-size touch target.
  for (const button of await page.locator(".adm-actions button").all()) {
    const box = await button.boundingBox();
    expect(box!.height).toBeGreaterThanOrEqual(44);
    expect(box!.width).toBeGreaterThanOrEqual(44);
  }
});

test("administration tabs fit a phone without horizontal scrolling", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openAdmin(page);
  const tabs = page.getByRole("group", { name: "Administration sections" });
  // The tabs rise into place on desktop-class pointers; measuring mid-motion
  // reads a fractional height (39.99997px in CI), so wait for it to settle.
  await tabs.evaluate((el) =>
    Promise.all(el.getAnimations().map((a) => a.finished)),
  );
  const box = await tabs
    .getByRole("button", { name: "Aircraft", exact: true })
    .boundingBox();
  expect(box).not.toBeNull();
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  // The segmented control's 40px minimum keeps each tab easy to tap.
  expect(box!.height).toBeGreaterThanOrEqual(40);
});

test("program administrators see sectioned users, groups and aircraft, with exports in Settings", async ({
  page,
}) => {
  await openAdmin(page);
  // Makes the demo user a program administrator, not a system administrator,
  // in every snapshot the demo cached; the reload below shows the result.
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open("mr-v1");
        request.onsuccess = () => {
          const db = request.result,
            tx = db.transaction("snapshots", "readwrite"),
            cursor = tx.objectStore("snapshots").openCursor();
          cursor.onsuccess = () => {
            const entry = cursor.result;
            if (!entry) return;
            const s = entry.value;
            s.groups.push({
              id: "program-admin",
              programUuid: "demo-program",
              name: "Program administrators",
              programAdmin: true,
              aircraftIds: [],
              permissions: ["read"],
            });
            s.user = {
              ...s.user,
              isAdmin: false,
              groupIds: ["program-admin"],
              activeProgramUuid: "demo-program",
            };
            s.members = s.members.map((m: { id: string }) =>
              m.id === s.user.id ? s.user : m,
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
      }),
  );
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Administration", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Local demo.", { exact: true })).toBeVisible();
  for (const heading of ["Users", "Permission groups", "Aircraft"])
    await expect(
      page.getByRole("heading", { level: 2, name: heading, exact: true }),
    ).toBeVisible();
  await expect(
    page.getByRole("group", { name: "Administration sections" }),
  ).toHaveCount(0);
  await expect(
    page
      .locator(".list-row")
      .filter({ hasText: "Program administrators" })
      .getByRole("button", { name: "Edit group", exact: true }),
  ).toBeVisible();
  // Program details and exports moved to Settings → Flight Program.
  await expect(
    page.getByRole("heading", { name: "CSV extract (partial)", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByText(
      "Program settings and exports moved to Settings → Flight Program.",
    ),
  ).toBeVisible();
  await page
    .getByRole("link", { name: "Flight Program settings", exact: true })
    .click();
  await expect(page).toHaveURL(/\/settings#program$/);
  await expect(
    page.getByRole("heading", {
      level: 3,
      name: "CSV extract (partial)",
      exact: true,
    }),
  ).toBeVisible();
  const download = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "Download flights.csv", exact: true })
    .click();
  expect((await download).suggestedFilename()).toBe("demo-program-flights.csv");
});
