/**
 * Responsibility: Pins the board view in the demo: the board preview shows
 *   the read-only fleet summary for every route and nothing else, downloads
 *   the PDF board summary headed by the organization's name and dated by
 *   the records zone, and the administrator can open /board.
 * Layer: Test. Playwright spec against the demo in a production build.
 * Dependencies: @playwright/test, pdfjs-dist (legacy Node build), node:fs,
 *   tests/fixtures (demoOrganization, browserClock).
 */
import { test, expect, type Download } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { saveDemoOrganization } from "../fixtures/demoOrganization";
import { pinBrowserClock } from "../fixtures/browserClock";
import {
  menuButton,
  menuLink,
  openAccount,
  openMenuGroup,
  openScreen,
} from "../fixtures/shell";

// 02:00 UTC on 2 June is still 1 June in New York, the demo's records zone.
const NEW_YORK_EVENING = Date.parse("2026-06-02T02:00:00Z");

test("board preview shows the read-only fleet summary and nothing else", async ({
  page,
}) => {
  await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Your fleet, at a glance." }),
  ).toBeVisible();
  await (
    await openAccount(page)
  )
    .getByRole("button", { name: "Preview board view" })
    .click();
  await expect(
    page.getByRole("heading", { name: "Fleet summary" }),
  ).toBeVisible();
  // The board's menu is the board view and the Glossary, and nothing else.
  const manage = await openMenuGroup(page, "Manage");
  await expect(menuLink(manage, "Board view")).toBeVisible();
  await expect(manage.getByRole("link")).toHaveCount(2);
  for (const group of ["Fly", "Maintain"] as const)
    await expect(menuButton(page, group)).toHaveCount(0);
  await expect(
    page.getByRole("link", { name: "Overview", exact: true }),
  ).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(
    page.locator(".ds-kpi-label", { hasText: "Airworthy" }),
  ).toBeVisible();
  await expect(
    page.locator(".ds-kpi-label", { hasText: "Overdue items" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Due in the next 30 days" }),
  ).toBeVisible();
  await expect(
    page.getByText("Off-site backups run only on the production deployment."),
  ).toBeVisible();
  // The aircraft list shows status and spend totals, never descriptions.
  await expect(page.getByText("N208DF", { exact: true })).toBeVisible();
  await expect(page.getByText("1 open discrepancy")).toBeVisible();
  await expect(page.getByText("Left landing light")).toHaveCount(0);

  // Every route is the board view for a board member.
  await page.goto("/flights");
  await expect(
    page.getByRole("heading", { name: "Fleet summary" }),
  ).toBeVisible();

  const downloading = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "Download board summary (PDF)" })
    .click();
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(
    /^board-summary-\d{4}-\d{2}-\d{2}\.pdf$/,
  );
  const text = await pdfText(download);
  for (const phrase of [
    "Board summary",
    "Fleet status",
    "Due in the next 30 days",
    "Off-site backup",
    "N206DF",
    "Records time zone: Eastern Time (America/New_York)",
  ])
    expect(text).toContain(phrase);
  expect(text).toMatch(
    /Prepared \d{1,2} [A-Z][a-z]{2} \d{4}, Eastern Time \(America\/New_York\)\./,
  );
  expect(text).not.toContain("Left landing light");

  // The preview survives a reload; leaving it returns to the current route.
  await page.goto("/");
  await page.getByRole("button", { name: "Exit board preview" }).click();
  await expect(
    page.getByRole("heading", { name: "Your fleet, at a glance." }),
  ).toBeVisible();

  // Administrators open the same view from the navigation and keep theirs.
  await openScreen(page, "Board view");
  await expect(
    page.getByRole("heading", { name: "Fleet summary" }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Overview", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Exit board preview" }),
  ).toHaveCount(0);
});

test("the board summary opens with the organization's name, without its certificate number", async ({
  page,
}) => {
  await saveDemoOrganization(page, "Skyline Aviation", "SKY123");
  await page.goto("/board");
  const downloading = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "Download board summary (PDF)" })
    .click();
  const text = await pdfText(await downloading);
  expect(text).toMatch(/^Skyline Aviation Board summary - /);
  expect(text).not.toContain("SKY123");
});

test.describe("on a UTC device after midnight in the records zone", () => {
  test.use({ timezoneId: "UTC" });

  test("the screen and the file name use the records date", async ({
    page,
  }) => {
    await pinBrowserClock(page, NEW_YORK_EVENING);
    await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
    await page.goto("/board");
    await expect(
      page.getByText("Prepared 1 Jun 2026, Eastern Time (America/New_York)"),
    ).toBeVisible();
    const downloading = page.waitForEvent("download");
    await page
      .getByRole("button", { name: "Download board summary (PDF)" })
      .click();
    expect((await downloading).suggestedFilename()).toBe(
      "board-summary-2026-06-01.pdf",
    );
  });
});

// Each page's text items are joined with spaces; the pages run together.
async function pdfText(download: Download): Promise<string> {
  const doc = await getDocument({
    data: new Uint8Array(await readFile((await download.path())!)),
    useSystemFonts: true,
  }).promise;
  let text = "";
  for (let i = 1; i <= doc.numPages; i++)
    text += (await (await doc.getPage(i)).getTextContent()).items
      .map((item) => ("str" in item ? item.str : ""))
      .join(" ");
  return text;
}
