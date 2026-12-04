/**
 * Responsibility: Pins the label and tag length limits, the label QR size,
 *   the tag company's fitted size, the tag rows' densities, the tag's
 *   records time zone note, and the escaping of printed text.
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
  TAG_DENSITY_COUNT,
  tagCompanyFontPt,
} from "./inventoryPrintDocument";
import { workOrderComponent } from "../../tests/fixtures/workOrders";
import { partsFixture } from "../../tests/fixtures/requiredParts";
import { inventoryTagFields } from "../domain/inventoryPrinting";
import { MAX_NAME, WIDE_NAME } from "../../tests/fixtures/organizationMaximums";

const component = workOrderComponent();
const tag = inventoryTagFields(partsFixture(), component);
const zoneNote = "Records time zone: Chatham Time (Pacific/Chatham)";

it("accepts labels of 1 to 6 inches and tags of 3.5 to 6", async () => {
  for (const height of [1, 6])
    await expect(
      inventoryPrintDocument({
        item: component,
        kind: "label",
        height,
        zoneNote,
      }),
    ).resolves.toContain(`@page {size:2in ${height}in;margin:0}`);
  for (const height of [0.99, 6.01, Number.NaN])
    await expect(
      inventoryPrintDocument({
        item: component,
        kind: "label",
        height,
        zoneNote,
      }),
    ).rejects.toThrow("Choose a label length between 1 and 6 inches.");
  await expect(
    inventoryPrintDocument({
      item: component,
      kind: "tag",
      height: 3.5,
      tag,
      zoneNote,
    }),
  ).resolves.toContain("PARTS REMOVAL");
  await expect(
    inventoryPrintDocument({
      item: component,
      kind: "tag",
      height: 3.4,
      tag,
      zoneNote,
    }),
  ).rejects.toThrow("Choose a tag length between 3.5 and 6 inches.");
  await expect(
    inventoryPrintDocument({
      item: component,
      kind: "tag",
      height: 4,
      zoneNote,
    }),
  ).rejects.toThrow("Tags are available only for tracked components.");
});

it("prints record text on a tag and label without hidden characters", async () => {
  const item = { ...component, partNumber: "PN\u202E12", serial: "S\u2066N" };
  const fields = { ...tag, company: "Sky\u202Eline", reason: "Worn\u200F" };
  const tagHtml = await inventoryPrintDocument({
    item,
    kind: "tag",
    height: 4,
    tag: fields,
    zoneNote,
  });
  const labelHtml = await inventoryPrintDocument({
    item,
    kind: "label",
    height: 1.25,
    zoneNote,
  });
  for (const html of [tagHtml, labelHtml])
    expect(html).not.toMatch(/[\u202E\u2066\u200F]/);
  expect(tagHtml).toContain(">Skyline</strong>");
  expect(labelHtml).toContain("<strong>PN12</strong>");
});

it("refuses a tag without its records time zone line", async () => {
  for (const blank of ["", "  "])
    await expect(
      inventoryPrintDocument({
        item: component,
        kind: "tag",
        height: 4,
        tag,
        zoneNote: blank,
      }),
    ).rejects.toThrow("A tag prints its records time zone line (R84).");
});

it("shrinks a short label's QR code to fit inside the sheet padding", async () => {
  const html = await inventoryPrintDocument({
    item: component,
    kind: "label",
    height: 1,
    zoneNote,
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
    zoneNote,
  });
  expect(html).toContain(
    `<strong style="font-size:${tagCompanyFontPt(MAX_NAME)}pt">${MAX_NAME}</strong>`,
  );
  expect(html).toMatch(/\.tag header strong\{[^}]*min-height:19\.8pt/);
});

it("prints a tag's rows at the density asked for, roomy by default", async () => {
  const style = async (density?: number) => {
    const html = await inventoryPrintDocument({
      item: component,
      kind: "tag",
      height: 4,
      tag,
      zoneNote,
      density,
    });
    const text = /\.tag\{font-size:([\d.]+)pt/.exec(html)?.[1];
    const row = /\.field\{[^}]*min-height:([\d.]+)pt/.exec(html)?.[1];
    const label = /\.field b\{[^}]*font-size:([\d.]+)pt/.exec(html)?.[1];
    return [text, row, label];
  };
  expect(TAG_DENSITY_COUNT).toBe(4);
  expect(await style()).toEqual(["7", "10.8", "6.5"]);
  expect(await style(1)).toEqual(["7", "0", "6.5"]);
  expect(await style(2)).toEqual(["6.5", "0", "6.5"]);
  expect(await style(3)).toEqual(["6", "0", "6"]);
  for (const density of [-1, 4, 1.5])
    await expect(
      inventoryPrintDocument({
        item: component,
        kind: "tag",
        height: 4,
        tag,
        zoneNote,
        density,
      }),
    ).rejects.toThrow(new RangeError("Choose a tag density from 0 to 3."));
});

it("prints the records time zone line, escaped, beside a tag's QR code only", async () => {
  const note = `${zoneNote} <b>`;
  const html = await inventoryPrintDocument({
    item: component,
    kind: "tag",
    height: 4,
    tag,
    zoneNote: note,
  });
  expect(html).toMatch(
    /<footer><div class="qr">.*<\/div><div>.*<small class="zone-note">Records time zone: Chatham Time \(Pacific\/Chatham\) &lt;b&gt;<\/small><\/div><\/footer>/,
  );
  const label = await inventoryPrintDocument({
    item: component,
    kind: "label",
    height: 1.25,
    zoneNote: note,
  });
  expect(label).not.toContain("Records time zone");
});
