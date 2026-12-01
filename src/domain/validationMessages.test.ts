/**
 * Responsibility: Pins the plain, field-named message a user reads when a
 *   purchasing, inventory, work-order cost, flight, parts request or job card
 *   form is refused by its schema.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/domain/purchaseOrders.ts, ./management/schemas.ts,
 *   ./costs/records.ts, ./model.ts, ./partsRequests.ts, ./taskCards.ts,
 *   ./validationText.ts, tests/fixtures/taskCards.ts.
 */
import { describe, expect, it } from "vitest";
import { poCommandSchema, poDraftSchema } from "./purchaseOrders";
import {
  managementCommandSchema,
  stockLimitsSchema,
  stockSchema,
} from "./management/schemas";
import { vendorSchema } from "./management/schemas";
import { costCommandSchema } from "./costs/records";
import { flightInputSchema } from "./model";
import { requestCommandSchema, requestDraftSchema } from "./partsRequests";
import { taskCardFieldsSchema } from "./taskCards";
import { validationText } from "./validationText";
import { taskCardCommand } from "../../tests/fixtures/taskCards";

const UUID = "5b2f4c1e-8d3a-4f6b-9c7e-1a2b3c4d5e6f";
const LIBRARY_TEXT = /Too small|Too big|Invalid input|expected/;

const line = {
  uuid: "l1",
  locationUuid: "store",
  partNumber: "TIRE",
  description: "Tire",
  quantity: 3,
  unitCents: 1000,
  kind: "part",
};
const draft = {
  uuid: "d1",
  version: 0,
  vendor: "Acme",
  vendorContact: "",
  shipTo: "Dock A",
  expectedDate: "",
  currency: "USD",
  shippingCents: 0,
  notes: "",
  lines: [line],
};
const stock = {
  uuid: "s1",
  version: 0,
  kind: "stock",
  partNumber: "TIRE",
  description: "Tire",
  category: "part",
  condition: "new",
  locationUuid: "store",
  quantity: 1,
  minimum: 0,
  alternates: "",
};
const otherCost = {
  action: "other.add",
  workOrderUuid: "wo",
  entry: {
    uuid: UUID,
    date: "2026-12-01",
    description: "Paint",
    amountCents: 500,
  },
};

function refusal(
  schema: { safeParse(v: unknown): { success: boolean; error?: unknown } },
  value: unknown,
) {
  const parsed = schema.safeParse(value);
  if (parsed.success) throw new Error("Expected the schema to refuse.");
  const text = validationText(
    parsed.error as Parameters<typeof validationText>[0],
  );
  expect(text).not.toMatch(LIBRARY_TEXT);
  return text;
}

const withLine = (change: object) => ({
  ...draft,
  lines: [{ ...line, ...change }],
});
const receive = (quantity: number) => ({
  kind: "receive",
  requestUuid: "r1",
  uuid: "po",
  version: 1,
  date: "2026-12-01",
  invoice: "",
  notes: "",
  lines: [{ lineUuid: "l1", quantity, condition: "new" }],
});

describe("purchase order messages", () => {
  it.each([
    [
      "shipping address",
      { ...draft, shipTo: "" },
      "Enter the shipping address.",
    ],
    ["vendor name", { ...draft, vendor: "   " }, "Enter the vendor name."],
    ["part number", withLine({ partNumber: "  " }), "Enter the part number."],
    [
      "part description",
      withLine({ description: "" }),
      "Enter the part description.",
    ],
    [
      "quantity too big",
      withLine({ quantity: 1e12 }),
      "Part quantity must be a whole number from 1 to 1,000,000.",
    ],
    [
      "quantity not whole",
      withLine({ quantity: 1.5 }),
      "Part quantity must be a whole number from 1 to 1,000,000.",
    ],
    [
      "unit cost too big",
      withLine({ unitCents: 9.9e15 }),
      "Unit cost must be from $0.00 to $1,000,000,000.00.",
    ],
    [
      "shipping cost",
      { ...draft, shippingCents: -1 },
      "Shipping cost must be from $0.00 to $1,000,000,000.00.",
    ],
  ])("names the %s", (_, value, message) => {
    expect(refusal(poDraftSchema, value)).toBe(message);
  });

  it("says a received quantity must be a whole number", () => {
    expect(refusal(poCommandSchema, receive(1.5))).toBe(
      "Quantity received must be a whole number from 1 to 1,000,000.",
    );
  });
});

describe("inventory messages", () => {
  it.each([
    [
      "vendor name",
      vendorSchema,
      { uuid: "v", version: 0, kind: "vendor", name: "  " },
      "Enter the vendor name.",
    ],
    [
      "part number",
      stockSchema,
      { ...stock, partNumber: " " },
      "Enter the part number.",
    ],
    [
      "description",
      stockSchema,
      { ...stock, description: "" },
      "Enter the part description.",
    ],
    [
      "quantity",
      stockLimitsSchema,
      { ...stock, quantity: -1 },
      "Quantity must be a whole number from 0 to 1,000,000.",
    ],
    [
      "reorder level",
      stockLimitsSchema,
      { ...stock, minimum: 1.5 },
      "Reorder level must be a whole number from 0 to 1,000,000.",
    ],
    [
      "quantity limit (L3)",
      stockLimitsSchema,
      { ...stock, quantity: 1_000_000_000 },
      "Quantity must be a whole number from 0 to 1,000,000.",
    ],
    [
      "stock move",
      managementCommandSchema,
      {
        action: "stock.move",
        requestUuid: UUID,
        reason: "Count",
        uuid: "s1",
        version: 0,
        operation: "issue",
        quantity: -2,
      },
      "Quantity must be a whole number from 0 to 1,000,000.",
    ],
  ])("names the %s", (_, schema, value, message) => {
    expect(refusal(schema, value)).toBe(message);
  });
});

describe("work-order cost messages", () => {
  const entry = otherCost.entry;
  it.each([
    [
      "description",
      { ...otherCost, entry: { ...entry, description: "  " } },
      "Enter the description for the cost.",
    ],
    [
      "amount of zero",
      { ...otherCost, entry: { ...entry, amountCents: 0 } },
      "Cost amount must be from $0.01 to $1,000,000,000.00.",
    ],
    [
      "amount too large",
      { ...otherCost, entry: { ...entry, amountCents: 9.9e15 } },
      "Cost amount must be from $0.01 to $1,000,000,000.00.",
    ],
    [
      "technician",
      {
        action: "labor.add",
        workOrderUuid: "wo",
        entry: {
          uuid: UUID,
          date: "2026-12-01",
          technician: " ",
          seconds: 3600,
        },
      },
      "Enter the technician's name.",
    ],
    [
      "labor rate",
      { action: "settings.laborRate", laborRateCents: 7555.5 },
      "Labor rate must be from $0.00 to $100,000.00 an hour.",
    ],
    [
      "budget",
      { action: "budget.set", aircraftUuid: "a", year: 2026, amountCents: -1 },
      "Budget must be from $0.00 to $1,000,000,000.00.",
    ],
  ])("names the %s", (_, value, message) => {
    expect(refusal(costCommandSchema, value)).toBe(message);
  });
});

const flight = {
  aircraftUuid: "a1",
  pilotId: "p1",
  startTime: "2026-12-01T10:00:00Z",
  landings: 1,
  cycles: 1,
  origin: "KPAO",
  destination: "KSQL",
  operation: "Private (Part 91)",
  flightRules: "VFR",
  remarks: "",
  discrepancy: "",
};

describe("flight messages", () => {
  it.each([
    ["aircraft", { aircraftUuid: "" }, "Select the aircraft."],
    ["pilot", { pilotId: "" }, "Select the pilot."],
    [
      "start time",
      { startTime: "yesterday" },
      "Enter the flight date and time.",
    ],
    [
      "landings",
      { landings: 1.5 },
      "Landings must be a whole number from 0 to 1,000.",
    ],
    [
      "cycles",
      { cycles: 1001 },
      "Cycles must be a whole number from 0 to 1,000.",
    ],
    [
      "origin",
      { origin: "K".repeat(101) },
      "Origin can be at most 100 characters.",
    ],
    [
      "destination",
      { destination: "K".repeat(101) },
      "Destination can be at most 100 characters.",
    ],
    ["operation", { operation: "Joyride" }, "Select the type of operation."],
    ["flight rules", { flightRules: "SVFR" }, "Select VFR or IFR."],
    ["landing surface", { landingSurface: "ice" }, "Select sea or land."],
    [
      "remarks",
      { remarks: "r".repeat(5001) },
      "Remarks can be at most 5,000 characters.",
    ],
    [
      "discrepancy",
      { discrepancy: "d".repeat(5001) },
      "Discrepancy can be at most 5,000 characters.",
    ],
    [
      "engine start time",
      { engineStarts: [{ engine: "single", durationSeconds: -1 }] },
      "Engine start time must be zero or more seconds.",
    ],
    [
      "engine start EGT",
      { engineStarts: [{ engine: "single", maxEgtC: Infinity }] },
      "Engine start max EGT must be a number.",
    ],
    [
      "fuel level",
      { fuel: { unit: "US gal", start: -1 } },
      "Fuel levels must be from 0 to 1,000,000.",
    ],
    [
      "oil level",
      { oil: [{ engine: "single", unit: "US qt", added: 1e7 }] },
      "Oil levels must be from 0 to 1,000,000.",
    ],
    [
      "oil stock units",
      {
        oil: [
          {
            engine: "single",
            unit: "US qt",
            added: 1,
            inventory: { locationUuid: "l", stockUuid: "s", quantity: 0.5 },
          },
        ],
      },
      "Oil stock units used must be a whole number of 1 or more.",
    ],
  ])("names the %s", (_, change, message) => {
    expect(refusal(flightInputSchema, { ...flight, ...change })).toBe(message);
  });
});

const requestLine = {
  uuid: "l1",
  partNumber: "TIRE",
  description: "Tire",
  quantity: 2,
};
const requestDraft = {
  uuid: "r1",
  version: 0,
  source: { kind: "stock" },
  mode: "parts",
  date: "2026-12-01",
  engineer: "Sam",
  priority: "P2 Routine",
  requiredBy: "",
  currency: "USD",
  lines: [requestLine],
};
const requestWithLine = (change: object) => ({
  ...requestDraft,
  lines: [{ ...requestLine, ...change }],
});

describe("parts request messages", () => {
  it.each([
    ["request date", { ...requestDraft, date: "" }, "Enter the request date."],
    [
      "requester",
      { ...requestDraft, engineer: "  " },
      "Enter the engineer or requester.",
    ],
    [
      "required-by date",
      { ...requestDraft, requiredBy: "soon" },
      "Enter the required-by date as a date, or leave it blank.",
    ],
    [
      "priority",
      { ...requestDraft, priority: "Urgent" },
      "Select the priority.",
    ],
    [
      "request type",
      { ...requestDraft, mode: "loan" },
      "Select the request type.",
    ],
    [
      "currency",
      { ...requestDraft, currency: "dollars" },
      "Enter the currency as a three-letter code, such as USD.",
    ],
    [
      "timeframe",
      { ...requestDraft, timeframe: "t".repeat(4001) },
      "Anticipated timeframe can be at most 4,000 characters.",
    ],
    [
      "notes",
      { ...requestDraft, notes: "n".repeat(4001) },
      "Notes can be at most 4,000 characters.",
    ],
    ["lines", { ...requestDraft, lines: [] }, "Add at least one part."],
    [
      "part number",
      requestWithLine({ partNumber: "" }),
      "Enter the part number.",
    ],
    [
      "part name",
      requestWithLine({ description: " " }),
      "Enter the part name.",
    ],
    [
      "quantity",
      requestWithLine({ quantity: 0 }),
      "Quantity must be a whole number from 1 to 1,000,000.",
    ],
    [
      "quoted cost",
      requestWithLine({ quotedCents: -1 }),
      "Quoted cost must be from $0.00 to $1,000,000,000.00.",
    ],
    [
      "work type",
      requestWithLine({ service: "polish" }),
      "Select the work type.",
    ],
    [
      "defect",
      requestWithLine({ defect: "d".repeat(4001) }),
      "Defect can be at most 4,000 characters.",
    ],
  ])("names the %s", (_, value, message) => {
    expect(refusal(requestDraftSchema, value)).toBe(message);
  });

  it.each([
    [
      "cancellation reason",
      { kind: "cancel", requestUuid: "c", uuid: "r1", version: 1, reason: "" },
      "Enter the cancellation reason.",
    ],
    [
      "stock quantity",
      {
        kind: "issue",
        requestUuid: "c",
        uuid: "r1",
        version: 1,
        lineUuid: "l1",
        stockUuid: "s1",
        quantity: 1.5,
      },
      "Quantity must be a whole number from 1 to 1,000,000.",
    ],
  ])("names the %s", (_, value, message) => {
    expect(refusal(requestCommandSchema, value)).toBe(message);
  });
});

describe("job card messages", () => {
  const card = () => taskCardCommand().fields;
  const reference = {
    manualUuid: UUID,
    section: "5-10",
    printedPage: "12",
    pdfPage: 3,
  };
  const step = (change: object) => {
    const fields = card();
    return { ...fields, steps: [{ ...fields.steps[0], ...change }] };
  };
  const part = (change: object) => ({
    ...card(),
    partsUsed: [
      {
        uuid: UUID,
        partNumber: "P",
        description: "",
        quantity: 1,
        serialLot: "",
        removedComponent: "",
        installedComponent: "",
        ...change,
      },
    ],
  });
  it.each([
    ["aircraft", { ...card(), aircraftUuid: "" }, "Select the aircraft."],
    ["title", { ...card(), title: "  " }, "Enter the title."],
    [
      "card number",
      { ...card(), cardNumber: "C".repeat(101) },
      "Card number can be at most 100 characters.",
    ],
    [
      "description",
      { ...card(), description: "d".repeat(10001) },
      "Description can be at most 10,000 characters.",
    ],
    [
      "findings",
      { ...card(), findings: "f".repeat(10001) },
      "Findings can be at most 10,000 characters.",
    ],
    [
      "reference date",
      { ...card(), referenceDate: "2026-13-01" },
      "Enter the reference date as a date, or leave it blank.",
    ],
    [
      "completion date",
      { ...card(), completionDate: "tomorrow" },
      "Enter the completion date as a date, or leave it blank.",
    ],
    [
      "estimated labor",
      { ...card(), estimatedLabor: -1 },
      "Estimated labor must be zero or more hours.",
    ],
    [
      "actual labor",
      { ...card(), actualLabor: Infinity },
      "Actual labor must be zero or more hours.",
    ],
    ["status", { ...card(), status: "done" }, "Select the task status."],
    [
      "functional test outcome",
      { ...card(), functionalTestOutcome: "maybe" },
      "Select the functional test outcome.",
    ],
    [
      "step instruction",
      step({ instruction: "" }),
      "Enter the step instruction.",
    ],
    [
      "step units",
      step({ units: "u".repeat(101) }),
      "Step units can be at most 100 characters.",
    ],
    [
      "step measurement",
      step({ measurement: Infinity }),
      "Step measurement must be a number.",
    ],
    [
      "step lower limit",
      step({ lowerLimit: Infinity }),
      "Step lower limit must be a number.",
    ],
    [
      "logbook phrase",
      { ...card(), logbookPhrase: " " },
      "Enter the logbook phrase.",
    ],
    ["ATA chapter", { ...card(), ataChapter: "99X" }, "Select an ATA chapter."],
    [
      "manual",
      { ...card(), manualReference: { ...reference, manualUuid: "" } },
      "Select the manual.",
    ],
    [
      "manual section",
      {
        ...card(),
        manualReference: { ...reference, section: "s".repeat(201) },
      },
      "Manual section can be at most 200 characters.",
    ],
    [
      "printed page label",
      {
        ...card(),
        manualReference: { ...reference, printedPage: "p".repeat(101) },
      },
      "Printed page label can be at most 100 characters.",
    ],
    [
      "PDF page number",
      { ...card(), manualReference: { ...reference, pdfPage: 0 } },
      "PDF page number must be a whole number of 1 or more.",
    ],
    ["part number", part({ partNumber: " " }), "Enter the part number."],
    [
      "part quantity",
      part({ quantity: 0 }),
      "Part quantity must be more than zero.",
    ],
  ])("names the %s", (_, value, message) => {
    expect(refusal(taskCardFieldsSchema, value)).toBe(message);
  });
});
