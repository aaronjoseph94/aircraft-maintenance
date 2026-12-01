/**
 * Responsibility: Pins the plain, field-named message a user reads when a
 *   purchasing, inventory or work-order cost form is refused by its schema.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/domain/purchaseOrders.ts, ./management/schemas.ts,
 *   ./costs/records.ts, ./validationText.ts.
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
import { validationText } from "./validationText";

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
