/**
 * Responsibility: Pins what the purchase order PDF prints: the buyer block
 *   (without hidden characters) and logo, the draft marker, amounts, the parts requests and repair work
 *   its lines fill, and text outside Latin-1 exactly as entered.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/data/poPdf.ts, src/data/demo.ts, src/domain
 *   (organization, hiddenCharacters, productIdentity, purchaseOrders types), tests/fixtures
 *   (pdfText, pdfRuns, pdfImages).
 */
// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { poPdf, type PurchaseOrderBuyer } from "./poPdf";
import { paragraphPdf } from "./pdfLayout";
import { demoSnapshot } from "./demo";
import { pdfLines, serveDejaVuFont } from "../../tests/fixtures/pdfText";
import {
  expectApart,
  linesOf,
  MAX_CERTIFICATE,
  MAX_NAME,
  MM_PER_PT,
  pageRuns,
} from "../../tests/fixtures/pdfRuns";
import { drawablePngOf, imageBoxes } from "../../tests/fixtures/pdfImages";
import {
  exportIdentity,
  organizationOf,
  type Organization,
} from "../domain/organization";
import { hasHiddenCharacter } from "../domain/hiddenCharacters";
import { PRODUCT_NAME } from "../domain/productIdentity";
import type { PurchaseOrder } from "../domain/purchaseOrders";

// A glyph's reach above its baseline, as a share of its size.
const ASCENT = 0.76;
const CONTACT = ["Pat Doe", "pat@skyline.example", "316 555 0100"];
const SKYLINE: Organization = {
  name: "Skyline Aviation",
  website: "https://skyline.example",
  certificateNumber: "SKY123",
  address: {
    addressName: "Head office",
    organization: "Skyline Aviation",
    street: "1 Hangar Way",
    street2: "Suite 4",
    city: "Wichita",
    region: "KS",
    postalCode: "67209",
    country: "US",
    contactName: CONTACT[0],
    email: CONTACT[1],
    phone: CONTACT[2],
  },
} as Organization;
// No organization saved: the PDF names the install alone.
const BUYER: PurchaseOrderBuyer = {
  identity: { name: "Hangar Install" },
  organization: null,
  logo: null,
};
const allocation = { requestUuid: "request", lineUuid: "item", quantity: 2 };

// PDF.js drops direction controls when it reads text back, so the hidden
// character test reads what poPdf hands the layout instead.
vi.mock("./pdfLayout", async (importOriginal) => {
  const layout = await importOriginal<typeof import("./pdfLayout")>();
  return { ...layout, paragraphPdf: vi.fn(layout.paragraphPdf) };
});

beforeEach(serveDejaVuFont);
afterEach(() => vi.unstubAllGlobals());

function order(over: Partial<PurchaseOrder> = {}): PurchaseOrder {
  return {
    number: "PO-1",
    phase: "issued",
    currency: "USD",
    shippingCents: 500,
    receipts: [],
    shipments: [],
    vendor: "Vendor",
    vendorContact: "",
    shipTo: "Hangar",
    notes: "",
    lines: [
      {
        uuid: "line",
        partNumber: "PN-1",
        description: "Pump",
        quantity: 2,
        unitCents: 1250,
        kind: "part",
        cancelled: 0,
        repairComponentUuid: "pump",
        repairWork: "overhaul",
        requestAllocations: [allocation],
      },
    ],
    ...over,
  } as PurchaseOrder;
}

function snapshot() {
  const s = demoSnapshot();
  s.partsRequests = [
    {
      uuid: "request",
      number: "PR-9",
      aircraftRegistration: "",
      lines: [{ uuid: "item", defect: "Leak", workRequested: "Reseal" }],
    },
  ] as never;
  return s;
}

it("prints amounts, the requests a line fills and their repair work", async () => {
  const lines = await pdfLines(await poPdf(order(), BUYER, snapshot()));
  expect(lines).toEqual(
    expect.arrayContaining([
      "Qty: 2 | Unit: USD 12.50 | Amount: USD 25.00",
      "Request: PR-9 | Aircraft: Stock | Allocated: 2",
      "Repair service: overhaul | Serial: Not recorded",
      "Work requested: Reseal",
      "Total ordered: USD 30.00",
    ]),
  );
  expect(lines.join("\n")).not.toContain("DRAFT");
  expect(fetch).toHaveBeenCalledWith("/fonts/DejaVuSans.ttf");
});

it("prints repair work only on repair lines", async () => {
  const [line] = order().lines;
  const parts = order({ lines: [{ ...line, repairComponentUuid: undefined }] });
  const lines = await pdfLines(await poPdf(parts, BUYER, snapshot()));
  expect(lines).toContain("Request: PR-9 | Aircraft: Stock | Allocated: 2");
  expect(lines.join("\n")).not.toContain("Repair service:");
});

it("marks a draft and leaves allocations out without a snapshot", async () => {
  const lines = await pdfLines(await poPdf(order({ phase: "draft" }), BUYER));
  expect(lines).toContain("DRAFT - NOT ISSUED");
  expect(lines.join("\n")).not.toContain("Request:");
  expect(lines.join("\n")).not.toContain("Repair service:");
});

it("prints vendor, address and descriptions outside Latin-1 as entered", async () => {
  const [line] = order().lines;
  const po = order({
    vendor: "Łódź Aero",
    shipTo: "Żwirki i Wigury 1 №5, Łódź",
    lines: [
      {
        ...line,
        partNumber: "AN3-5A",
        description: "Bolt ⅜ in ≥ 10 kΩ",
        repairComponentUuid: undefined,
        requestAllocations: [],
      },
    ],
  });
  expect(await pdfLines(await poPdf(po, BUYER))).toEqual(
    expect.arrayContaining([
      "Vendor: Łódź Aero",
      "Deliver to: Żwirki i Wigury 1 №5, Łódź",
      "1. AN3-5A - Bolt ⅜ in ≥ 10 kΩ",
    ]),
  );
});

it("prints a character the font lacks as a box in the vendor and part number", async () => {
  const [line] = order().lines;
  const po = order({
    vendor: "Tokyo 航空 Parts",
    lines: [
      { ...line, partNumber: "AB-漢字-12", description: "Fuel 🔥 pump ЖЩ" },
    ],
  });
  expect(await pdfLines(await poPdf(po, BUYER))).toEqual(
    expect.arrayContaining([
      "Vendor: Tokyo □□ Parts",
      "1. AB-□□-12 - Fuel □ pump ЖЩ",
    ]),
  );
});

it("asks the user to reconnect when the font cannot be loaded", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("", { status: 404 })),
  );
  await expect(poPdf(order(), BUYER)).rejects.toThrow(
    "Unable to load the PDF font. Reconnect and try again.",
  );
});

// The buyer as the Purchase orders screen builds it, from the profile.
function skylineBuyer(over: Partial<PurchaseOrderBuyer> = {}) {
  const s = { installProfile: { organization: SKYLINE } };
  return {
    identity: exportIdentity(s as never, "Hangar Install"),
    organization: organizationOf(s as never),
    logo: null,
    ...over,
  };
}

it("prints the buyer block between the status line and the vendor", async () => {
  const lines = await pdfLines(await poPdf(order(), skylineBuyer()));
  const vendor = lines.indexOf("Vendor: Vendor");
  expect(lines[1]).toMatch(/^Issued \| Revision /);
  expect(lines.slice(2, vendor)).toEqual([
    "Buyer: Skyline Aviation",
    "1 Hangar Way",
    "Suite 4",
    "Wichita, KS, 67209",
    "US",
    "https://skyline.example",
  ]);
});

it("names the install alone as the buyer when no organization is saved", async () => {
  const lines = await pdfLines(await poPdf(order({ phase: "draft" }), BUYER));
  expect(lines.slice(1, 4)).toEqual([
    expect.stringMatching(/^Draft \| Revision /),
    "DRAFT - NOT ISSUED",
    "Buyer: Hangar Install",
  ]);
  expect(lines[4]).toBe("Vendor: Vendor");
});

it("never prints the organization's contact person or certificate number, even given the full record", async () => {
  for (const organization of [
    organizationOf({ installProfile: { organization: SKYLINE } } as never),
    SKYLINE,
  ]) {
    const buyer = { ...skylineBuyer(), organization };
    const text = (await pdfLines(await poPdf(order(), buyer))).join("\n");
    expect(text).toContain("Wichita, KS, 67209");
    for (const hidden of [...CONTACT, "SKY123", "Contact:"])
      expect(text).not.toContain(hidden);
  }
});

it("draws the logo when given, and prints without one when the logo is null (never cached, removed or 404)", async () => {
  const logo = { data: drawablePngOf(400, 100), width: 400, height: 100 };
  const withLogo = await poPdf(order(), skylineBuyer({ logo }));
  expect(imageBoxes(withLogo)).toHaveLength(1);
  const without = await poPdf(order(), skylineBuyer());
  expect(imageBoxes(without)).toEqual([]);
  expect((await pdfLines(without)).slice(0, 3)).toEqual(
    (await pdfLines(withLogo)).slice(0, 3),
  );
});

it("no PDF names the product", async () => {
  const text = (
    await pdfLines(await poPdf(order(), skylineBuyer(), snapshot()))
  ).join("\n");
  expect(text).not.toContain(PRODUCT_NAME);
});

it("prints the longest name and postal lines whole and apart beside a wide logo, with no line lost", async () => {
  // Six postal fields near the 300-character field limit, within the
  // address's 1900-character total with the contact.
  const long = (word: string) => `${word} `.repeat(60).slice(0, 290).trim();
  const address = {
    ...SKYLINE.address!,
    organization: long("Company"),
    street: long("Street"),
    street2: long("Suite"),
    city: long("City"),
    region: long("Region"),
    postalCode: "67209-0000",
    country: long("Country"),
  };
  const s = {
    installProfile: {
      organization: {
        ...SKYLINE,
        name: MAX_NAME,
        certificateNumber: MAX_CERTIFICATE,
        address,
      },
    },
  };
  const [line] = order().lines;
  const lines = Array.from({ length: 40 }, (_, i) => ({
    ...line,
    uuid: `l${i}`,
    partNumber: `PN-${i}`,
    repairComponentUuid: undefined,
    requestAllocations: [],
  }));
  const doc = await poPdf(order({ lines }), {
    identity: exportIdentity(s as never, "Hangar Install"),
    organization: organizationOf(s as never),
    logo: { data: drawablePngOf(1024, 100), width: 1024, height: 100 },
  });
  const runs = await pageRuns(doc, 1);
  expectApart(runs);
  const [logo] = imageBoxes(doc);
  for (const run of runs)
    expect(run.top - run.size * ASCENT * MM_PER_PT).toBeGreaterThan(
      logo.top + logo.height,
    );
  for (const text of [
    `Buyer: ${MAX_NAME}`,
    address.organization,
    address.street,
    address.street2,
    `${address.city}, ${address.region}, ${address.postalCode}`,
    address.country,
  ])
    expect(linesOf(runs, text)).toBe(text);
  const printed = (await pdfLines(doc)).join("\n");
  for (let i = 0; i < 40; i++)
    expect(printed).toContain(`${i + 1}. PN-${i} - Pump`);
  expect(printed).toContain("Total ordered:");
});

it("drops hidden characters from the buyer's name, postal lines and website", async () => {
  const organization = {
    ...organizationOf({ installProfile: { organization: SKYLINE } } as never)!,
    website: "https://skyline.example\u200b",
  };
  organization.address = {
    ...organization.address!,
    street: "1 \u202eyaW\u202c Hangar\ufeff Way",
  };
  const buyer = {
    identity: { name: "Sky\u202eenil\u202c Aviation\u200b" },
    organization,
    logo: null,
  };
  await poPdf(order(), buyer);
  const [paragraphs] = vi.mocked(paragraphPdf).mock.lastCall!;
  const written = paragraphs.map((p) => p.text);
  expect(written.slice(2, 5)).toEqual([
    "Buyer: Skyenil Aviation",
    "1 yaW Hangar Way\nSuite 4\nWichita, KS, 67209\nUS",
    "https://skyline.example",
  ]);
  expect(written.some(hasHiddenCharacter)).toBe(false);
});
