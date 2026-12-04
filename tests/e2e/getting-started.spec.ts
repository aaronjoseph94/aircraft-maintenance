/**
 * Responsibility: Pins Getting started in the demo: first on a system
 *   administrator's overview with the demo-only steps unavailable, asking
 *   before it hides open steps, shown again from Settings → Organization,
 *   and never shown to other members.
 * Layer: Test. Playwright spec against the demo in a production build.
 * Dependencies: @playwright/test.
 */
import { test, expect, type Page } from "@playwright/test";

const FLEET_HEADING = "Your fleet, at a glance.";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: FLEET_HEADING }),
  ).toBeVisible();
});

test("a system administrator sees Getting started first on the overview, with demo-only items unavailable", async ({
  page,
}) => {
  const card = page.getByRole("region", { name: "Getting started" });
  await expect(card).toBeVisible();
  const kpis = page.getByText("Aircraft in your fleet", { exact: true });
  expect(await follows(card, kpis)).toBe(true);
  for (const label of [
    "Email sending",
    "Privacy notice and terms of use",
    "Off-site backups",
  ])
    await expect(row(page, label)).toContainText(
      "Not part of the demoNot available",
    );
  await expect(row(page, "First Flight Program")).toContainText("Done");
  await expect(card).toContainText(/\d of 5 done/);
});

test("hiding asks first while items are open, and Settings → Organization shows the list again", async ({
  page,
}) => {
  await page.getByRole("button", { name: "Hide Getting started" }).click();
  const dialog = page.getByRole("dialog", { name: "Hide Getting started?" });
  await expect(dialog).toContainText(
    /\d items? (is|are) not done\. You can show this list again in Settings → Organization\./,
  );
  await dialog.getByRole("button", { name: "Hide the list" }).click();
  await expect(
    page.getByRole("region", { name: "Getting started" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: FLEET_HEADING }),
  ).toBeVisible();

  await page.goto("/settings#getting-started");
  const block = page.locator("#getting-started");
  await expect(block.getByText("Organization details")).toBeVisible();
  await block.getByRole("button", { name: "Show on the overview" }).click();
  await expect(block.getByRole("status")).toHaveText("Shown on the overview.");
  await expect(
    block.getByRole("button", { name: "Hide from the overview" }),
  ).toBeVisible();

  await page.goto("/");
  await expect(
    page.getByRole("region", { name: "Getting started" }),
  ).toBeVisible();
});

test("members who are not system administrators never see Getting started", async ({
  page,
}) => {
  await becomeProgramAdministrator(page);
  await expect(
    page.getByRole("heading", { name: FLEET_HEADING }),
  ).toBeVisible();
  await expect(page.getByText("Aircraft in your fleet")).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Getting started" }),
  ).toHaveCount(0);
  await page.goto("/settings");
  await expect(
    page.getByRole("heading", { name: "Flight Program", level: 2 }),
  ).toBeVisible();
  await expect(page.locator("#getting-started")).toHaveCount(0);
});

function row(page: Page, label: string) {
  return page
    .getByRole("region", { name: "Getting started" })
    .getByRole("listitem")
    .filter({ hasText: label });
}

async function follows(
  earlier: ReturnType<Page["locator"]>,
  later: ReturnType<Page["locator"]>,
) {
  const before = await earlier.elementHandle();
  return later.evaluate(
    (after, first) =>
      !!first &&
      !!(
        first.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING
      ),
    before,
  );
}

/**
 * Makes the demo user a program administrator who is not a system
 * administrator, in every stored snapshot, and reopens the app.
 */
async function becomeProgramAdministrator(page: Page) {
  await page.evaluate(async () => {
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
        id: "program-admins",
        name: "Program administrators",
        programUuid: "demo-program",
        aircraftIds: [],
        permissions: ["read", "flight", "maintenance"],
        programAdmin: true,
      });
      s.user = {
        ...s.user,
        isAdmin: false,
        groupIds: ["program-admins"],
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
  });
  await page.reload();
}
