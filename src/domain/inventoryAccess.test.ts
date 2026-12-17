/**
 * Responsibility: Pins who may see and change the active Flight Program's
 *   inventory, and which neighbouring records stay administrator-only: one
 *   table of actions against the kinds of people who ask.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/domain (programs, purchaseOrders, partsRequests, costs,
 *   alerts, savedAddresses, expiringItems, rejection); src/data/demo.ts
 *   (fixture).
 *
 * The table is the specification. The server test (convex/inventoryAccess.test.ts)
 * runs the same columns through the real mutations, so a rule that moves
 * here must move there.
 */
import { describe, expect, it } from "vitest";
import { demoSnapshot } from "../data/demo";
import { computeAlerts } from "./alerts";
import { applyCostCommand } from "./costs/commands";
import { assertCostReportReader } from "./costs/costReport";
import { applyExpiringCommand } from "./expiringItems";
import type { ManagedRecord } from "./management";
import type { AuditEntry, Group, Snapshot } from "./model";
import {
  applyRequestCommand,
  requestDraftSchema,
  type PartsRequest,
} from "./partsRequests";
import { applyPOCommand, poDraftSchema } from "./purchaseOrders";
import { managesInventory, scopedSnapshot } from "./programs";
import { Rejection } from "./rejection";
import { parseAddressSave } from "./savedAddresses";

const HOME = "demo-program";
const OTHER = "other-program";
const AIRCRAFT = "demo-206";
const NOW = Date.parse("2026-10-20T12:00:00Z");
const TODAY = "2026-10-20";

/** The kinds of person the table asks about, in column order. */
export const COLUMNS = [
  "system administrator",
  "program administrator",
  "maintenance, every aircraft",
  "maintenance, one aircraft",
  "read-only",
  "pilot",
  "maintenance in another program",
  "inactive",
] as const;
export type Column = (typeof COLUMNS)[number];

const group = (id: string, patch: Partial<Group>): Group => ({
  id,
  name: id,
  programUuid: HOME,
  aircraftIds: [],
  permissions: ["read"],
  ...patch,
});

const GROUPS: Record<Column, Group | undefined> = {
  "system administrator": undefined,
  "program administrator": group("g", { programAdmin: true }),
  "maintenance, every aircraft": group("g", {
    permissions: ["read", "maintenance"],
  }),
  "maintenance, one aircraft": group("g", {
    aircraftIds: [AIRCRAFT],
    permissions: ["read", "maintenance"],
  }),
  "read-only": group("g", {}),
  pilot: group("g", { permissions: ["read", "flight"] }),
  "maintenance in another program": group("g", {
    programUuid: OTHER,
    permissions: ["read", "maintenance"],
  }),
  inactive: group("g", { programAdmin: true }),
};

/** A full (unscoped) snapshot of the home program, read by one kind of person. */
export function asColumn(base: Snapshot, column: Column): Snapshot {
  const s = structuredClone(base);
  const g = GROUPS[column];
  s.programs = [...(s.programs ?? []), { ...s.programs![0], uuid: OTHER }];
  s.groups = g ? [g] : [];
  s.user = {
    ...s.user,
    isAdmin: column === "system administrator",
    active: column !== "inactive",
    groupIds: g ? [g.id] : [],
    activeProgramUuid:
      column === "maintenance in another program" ? OTHER : HOME,
  };
  return s;
}

const lot = (patch: object = {}) =>
  ({
    uuid: "lot",
    version: 1,
    programUuid: HOME,
    kind: "stock",
    partNumber: "TIRE",
    description: "Tire",
    category: "part",
    condition: "new",
    locationUuid: "store",
    quantity: 2,
    minimum: 5,
    alternates: "",
    ...patch,
  }) as ManagedRecord;

const store = () =>
  ({
    uuid: "store",
    version: 1,
    programUuid: HOME,
    kind: "location",
    name: "Main store",
    address: "Hangar",
    contact: "",
  }) as ManagedRecord;

const entry = (patch: Partial<AuditEntry>) =>
  ({
    uuid: crypto.randomUUID(),
    action: "flight.save",
    entityUuid: "x",
    programUuid: HOME,
    ...patch,
  }) as AuditEntry;

/** The home program's records, as the server holds them before scoping. */
export function homeFixture(): Snapshot {
  const s = demoSnapshot();
  s.user.isAdmin = true;
  s.management = [store(), lot()];
  const draft = requestDraftSchema.parse({
    uuid: "request",
    version: 0,
    source: { kind: "discrepancy", uuid: "demo-report" },
    mode: "parts",
    date: TODAY,
    engineer: "Engineer",
    priority: "P2 Routine",
    requiredBy: "",
    vendor: "Vendor",
    currency: "USD",
    shipTo: "Hangar",
    lines: [
      { uuid: "item", partNumber: "TIRE", description: "Tire", quantity: 1 },
    ],
  });
  applyRequestCommand(s, { kind: "save", requestUuid: "save", draft }, NOW);
  applyPOCommand(
    s,
    { kind: "save", requestUuid: "po", drafts: [purchaseDraft()] },
    NOW,
  );
  applyExpiringCommand(
    s,
    { action: "save", requestUuid: "expiring", item: expiringItem() },
    NOW,
  );
  s.audit = [
    entry({ action: "stock.save", entityUuid: "lot" }),
    ...s.audit,
    entry({ action: "flight.save", aircraftUuid: AIRCRAFT }),
  ];
  return s;
}

const expiringItem = () => ({
  uuid: crypto.randomUUID(),
  programUuid: HOME,
  kind: "insurance" as const,
  label: "Hull policy",
  expiresOn: "2027-01-31",
  warnDays: 60,
  version: 0,
});

const attempt = (run: () => unknown) => {
  try {
    run();
    return true;
  } catch (error) {
    // A refusal is the answer; anything else is a broken fixture.
    if (error instanceof Rejection) return false;
    throw error;
  }
};

const purchaseDraft = () =>
  poDraftSchema.parse({
    uuid: crypto.randomUUID(),
    version: 0,
    vendor: "Vendor A",
    vendorContact: "vendor@example.test",
    shipTo: "Main hangar",
    expectedDate: "",
    currency: "USD",
    shippingCents: 0,
    notes: "",
    lines: [
      {
        uuid: "line",
        stockUuid: "lot",
        locationUuid: "store",
        partNumber: "TIRE",
        description: "Tire",
        quantity: 1,
        unitCents: 100,
        kind: "part",
      },
    ],
  });

const address = {
  uuid: "saved",
  version: 0,
  name: "Receiving",
  address: {
    street: "123 Main St",
    city: "Wichita",
    region: "KS",
    postalCode: "67209",
    country: "USA",
    contactName: "Receiving",
    email: "receiving@example.com",
    phone: "316 555 0100",
  },
};

/** One action: true when this person is allowed to do it or read it. */
export type Probe = (s: Snapshot) => boolean;

/**
 * Rows that stay with administrators whatever else changes (ADR-0029). Each
 * is checked with the real domain function or the real scoped snapshot.
 */
export const KEPT_ROWS: Record<string, Probe> = {
  "write a purchase order": (s) =>
    attempt(() =>
      applyPOCommand(
        structuredClone(s),
        {
          kind: "save",
          requestUuid: crypto.randomUUID(),
          drafts: [purchaseDraft()],
        },
        NOW,
      ),
    ),
  "cancel a parts request": (s) =>
    attempt(() => {
      const request = s.partsRequests![0] as PartsRequest;
      applyRequestCommand(
        structuredClone(s),
        {
          kind: "cancel",
          requestUuid: crypto.randomUUID(),
          uuid: request.uuid,
          version: request.version,
          reason: "No longer needed",
        },
        NOW,
      );
    }),
  "set the labor rate": (s) =>
    attempt(() =>
      applyCostCommand(
        structuredClone(s),
        { action: "settings.laborRate", laborRateCents: 10000 },
        NOW,
      ),
    ),
  "read an aircraft's cost report": (s) =>
    attempt(() => assertCostReportReader(s, AIRCRAFT)),
  "save an address": (s) => attempt(() => parseAddressSave(s, HOME, address)),
  "save an expiring date": (s) =>
    attempt(() =>
      applyExpiringCommand(
        structuredClone(s),
        {
          action: "save",
          requestUuid: crypto.randomUUID(),
          item: expiringItem(),
        },
        NOW,
      ),
    ),
  "see purchase orders": (s) =>
    (scopedSnapshot(s).purchaseOrders ?? []).length > 0,
  "see an expiring-date change-log row": (s) =>
    scopedSnapshot(s).audit.some((a) => a.action.startsWith("expiring-date.")),
  "see low-stock alerts": (s) =>
    computeAlerts(scopedSnapshot(s), TODAY).some((a) => a.kind === "low-stock"),
};

const ADMINS: readonly Column[] = [
  "system administrator",
  "program administrator",
];

/** Column order of expected answers for a row only administrators pass. */
export const adminsOnly = (column: Column) => ADMINS.includes(column);

describe("who manages inventory", () => {
  // A mechanic of another program manages that program's inventory, not
  // this one's: the helper is about the active program, so the column is
  // asked of the home program's records in the rows below instead.
  const MAINTAINERS: readonly Column[] = [
    ...ADMINS,
    "maintenance, every aircraft",
    "maintenance, one aircraft",
  ];
  const HOME_COLUMNS = COLUMNS.filter(
    (c) => c !== "maintenance in another program",
  );
  it.each(HOME_COLUMNS)("answers for the %s", (column) => {
    const s = asColumn(homeFixture(), column);
    expect(managesInventory(s)).toBe(MAINTAINERS.includes(column));
  });
});

describe("rows that stay administrator-only", () => {
  const base = homeFixture();
  for (const [row, probe] of Object.entries(KEPT_ROWS)) {
    it.each(COLUMNS)(`${row}: %s`, (column) => {
      expect(probe(asColumn(base, column))).toBe(adminsOnly(column));
    });
  }
});
