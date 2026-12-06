/**
 * Responsibility: Pins a manual uploaded from an aircraft: listed and kept
 *   through reloads, an inspection's saved page reference opening that PDF
 *   page in the viewer and at its own address, and a row's More menu.
 * Layer: Test. Playwright spec against the demo in a production build.
 * Dependencies: @playwright/test, node:path, node:fs.
 */
import { test, expect } from "@playwright/test";
import path from "node:path";
import fs from "node:fs";

// A full-size manual is not in the repository. With a local copy at the
// root, the test also checks its page count and size, and links page 79.
const ACTUAL_MANUAL = path.resolve("sample-manual.pdf");

test("uploads a manual from an aircraft, persists it and opens a saved inspection page reference", async ({
  page,
}) => {
  test.setTimeout(120000);
  await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
  await page.goto("/aircraft");
  await page
    .getByRole("button", { name: "Manuals", exact: true })
    .first()
    .click();
  await page
    .getByRole("button", { name: "Upload manual", exact: true })
    .click();
  const upload = page.getByRole("dialog", {
    name: "Upload reference manual",
    exact: true,
  });
  await upload
    .getByLabel("Manual title", { exact: true })
    .fill("Demo Aircraft Maintenance Manual");
  await upload.getByLabel("Document number", { exact: true }).fill("DEMO-0001");
  await upload
    .getByLabel("Revision / temporary revisions", { exact: true })
    .fill("1");
  const usesActualManual = fs.existsSync(ACTUAL_MANUAL);
  await upload
    .getByLabel("PDF manual", { exact: true })
    .setInputFiles(
      usesActualManual
        ? ACTUAL_MANUAL
        : path.resolve("tests/fixtures/icao-flight-plan.pdf"),
    );
  await upload
    .getByRole("button", { name: "Save manual", exact: true })
    .click();
  await expect(upload).not.toBeVisible({ timeout: 90000 });
  await page.goto("/manuals");
  await expect(
    page.getByRole("cell", {
      name: "Demo Aircraft Maintenance Manual DEMO-0001",
    }),
  ).toBeVisible();
  if (usesActualManual)
    await expect(page.getByText("2,937 pages · 98.5 MB")).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole("link", { name: "Open manual", exact: true }),
  ).toBeVisible();
  await page.goto("/inspections");
  const row = page
    .getByRole("row")
    .filter({ hasText: "100-hour inspection" })
    .first();
  await row.getByRole("button", { name: "Details", exact: true }).click();
  const editor = page.getByRole("dialog");
  await editor
    .getByLabel("Reference library manual", { exact: true })
    .selectOption({
      label: "Demo Aircraft Maintenance Manual · 1",
    });
  await editor.getByLabel("Manual section", { exact: true }).fill("5-12-02");
  await editor.getByLabel("Printed page label", { exact: true }).fill("1");
  const pdfPage = usesActualManual ? 79 : 1;
  const pageLabel = new RegExp(`PDF page ${pdfPage}$`);
  await editor
    .getByLabel("PDF page number", { exact: true })
    .fill(String(pdfPage));
  await editor
    .getByRole("button", { name: "Save inspection", exact: true })
    .click();
  await expect(editor).not.toBeVisible();
  await page.reload();
  const reference = page.getByRole("link", {
    name: new RegExp(`Demo Aircraft Maintenance Manual.*PDF page ${pdfPage}`),
  });
  await expect(reference).toHaveAttribute(
    "href",
    new RegExp(`page=${pdfPage}`),
  );
  const href = await reference.getAttribute("href");
  await reference.click();
  const viewer = page.getByRole("dialog", {
    name: "Manual reference",
    exact: true,
  });
  await expect(
    viewer.getByRole("heading", { name: "Demo Aircraft Maintenance Manual" }),
  ).toBeVisible();
  await expect(viewer.locator("canvas[role=img]")).toHaveAttribute(
    "aria-label",
    pageLabel,
  );
  await page.goto(href!);
  await expect(page.locator("canvas[role=img]")).toHaveAttribute(
    "aria-label",
    pageLabel,
  );
  await page.reload();
  await expect(page.locator("canvas[role=img]")).toHaveAttribute(
    "aria-label",
    pageLabel,
  );
});

test("keeps a manual's occasional actions behind More, by keyboard and pointer", async ({
  page,
}) => {
  await page.addInitScript(() => sessionStorage.setItem("mr-demo", "true"));
  await page.goto("/manuals");
  await page
    .getByRole("button", { name: "Upload manual", exact: true })
    .click();
  const upload = page.getByRole("dialog", {
    name: "Upload reference manual",
    exact: true,
  });
  await upload.getByLabel("Manual title", { exact: true }).fill("Menu manual");
  await upload
    .getByLabel("Revision / temporary revisions", { exact: true })
    .fill("R1");
  await upload
    .getByLabel("PDF manual", { exact: true })
    .setInputFiles(path.resolve("tests/fixtures/icao-flight-plan.pdf"));
  await upload
    .getByRole("button", { name: "Save manual", exact: true })
    .click();
  await expect(upload).not.toBeVisible();

  const more = page.getByRole("button", {
    name: "More actions for Menu manual",
    exact: true,
  });
  const menu = page.getByRole("menu", { name: "More actions for Menu manual" });
  const item = (name: string) => menu.getByRole("menuitem", { name });
  await expect(page.getByRole("menuitem")).toHaveCount(0);
  await more.focus();
  await page.keyboard.press("Enter");
  await expect(more).toHaveAttribute("aria-expanded", "true");
  await expect(menu.getByRole("menuitem")).toHaveText([
    "Edit reference",
    "Find maintenance items",
    "Import maintenance CSV",
  ]);
  await expect(item("Edit reference")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(item("Find maintenance items")).toBeFocused();
  await page.keyboard.press("End");
  await expect(item("Import maintenance CSV")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(item("Edit reference")).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(item("Import maintenance CSV")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(more).toBeFocused();
  await expect(more).toHaveAttribute("aria-expanded", "false");

  await more.click();
  await item("Edit reference").click();
  const edit = page.getByRole("dialog", { name: "Edit manual reference" });
  await expect(edit).toBeVisible();
  await expect(menu).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(edit).toBeHidden();
  await expect(more).toBeFocused();
});
