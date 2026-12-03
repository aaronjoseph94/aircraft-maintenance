/**
 * Responsibility: Pins the label and tag length limits, the label QR size,
 *   the tag company's fitted size, and the escaping of printed text.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/data/inventoryPrintDocument.ts, tests/fixtures
 *   (workOrders, requiredParts, organizationMaximums).
 *
 * Tag content is pinned in src/domain/inventoryPrinting.test.ts.
 */
import { expect, it } from "vitest";
import {
  htmlEscape,
  inventoryPrintDocument,
  tagCompanyFontPt,
} from "./inventoryPrintDocument";
import { workOrderComponent } from "../../tests/fixtures/workOrders";
import { partsFixture } from "../../tests/fixtures/requiredParts";
import { inventoryTagFields } from "../domain/inventoryPrinting";
import { MAX_NAME, WIDE_NAME } from "../../tests/fixtures/organizationMaximums";

const component = workOrderComponent();
const tag = inventoryTagFields(partsFixture(), component);

it("accepts labels of 1 to 6 inches and tags of 3.5 to 6", async () => {
  for (const height of [1, 6])
    await expect(
      inventoryPrintDocument({ item: component, kind: "label", height }),
    ).resolves.toContain(`@page {size:2in ${height}in;margin:0}`);
  for (const height of [0.99, 6.01, Number.NaN])
    await expect(
      inventoryPrintDocument({ item: component, kind: "label", height }),
    ).rejects.toThrow("Choose a label length between 1 and 6 inches.");
  await expect(
    inventoryPrintDocument({ item: component, kind: "tag", height: 3.5, tag }),
  ).resolves.toContain("PARTS REMOVAL");
  await expect(
    inventoryPrintDocument({ item: component, kind: "tag", height: 3.4, tag }),
  ).rejects.toThrow("Choose a tag length between 3.5 and 6 inches.");
  await expect(
    inventoryPrintDocument({ item: component, kind: "tag", height: 4 }),
  ).rejects.toThrow("Tags are available only for tracked components.");
});

it("shrinks a short label's QR code to fit inside the sheet padding", async () => {
  const html = await inventoryPrintDocument({
    item: component,
    kind: "label",
    height: 1,
  });
  expect(html).toContain(".label .qr{width:0.88in;height:0.88in;");
  expect(html).toContain('class="qr-placeholder"');
});

it("escapes the five HTML-significant characters", () => {
  expect(htmlEscape(`<a href="x">Tom's & co</a>`)).toBe(
    "&lt;a href=&quot;x&quot;&gt;Tom&#39;s &amp; co&lt;/a&gt;",
  );
});

it("keeps a company that fits two lines at 8 pt", () => {
  expect(tagCompanyFontPt("Demo Flight Operations")).toBe(8);
  expect(tagCompanyFontPt("")).toBe(8);
});

it("steps a longer company down in half points to fit, never below 6 pt", () => {
  const longest = tagCompanyFontPt(MAX_NAME);
  expect(longest).toBeLessThan(8);
  expect(longest).toBeGreaterThan(6);
  expect(longest % 0.5).toBe(0);
  expect(tagCompanyFontPt(WIDE_NAME)).toBe(6);
  expect(tagCompanyFontPt("x".repeat(150))).toBe(6);
});

it("prints the whole company at its fitted size in a box that keeps its height", async () => {
  const html = await inventoryPrintDocument({
    item: component,
    kind: "tag",
    height: 4,
    tag: { ...tag, company: MAX_NAME },
  });
  expect(html).toContain(
    `<strong style="font-size:${tagCompanyFontPt(MAX_NAME)}pt">${MAX_NAME}</strong>`,
  );
  expect(html).toMatch(/\.tag header strong\{[^}]*min-height:19\.8pt/);
});
