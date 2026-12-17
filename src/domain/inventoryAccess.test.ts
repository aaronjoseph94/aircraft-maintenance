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
import { inventoryAttachmentAccess } from "./inventoryAttachments";
import { resolveInventoryCode } from "./inventoryScan";
import {
  applyManagement,
  componentSchema,
  type ManagedRecord,
  type ManagementCommand,
} from "./management";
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
const OTHER_AIRCRAFT = "demo-208";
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

const vendor = () =>
  ({
    uuid: "vendor",
    version: 1,
    programUuid: HOME,
    kind: "vendor",
    name: "Tire Supply",
    accountNumber: "ACCT-1",
    paymentTerms: "Net 30",
    website: "",
    notes: "",
  }) as ManagedRecord;

// Installed on one aircraft, or held in stock when `aircraftUuid` is "".
const component = (uuid: string, aircraftUuid: string) =>
  componentSchema.parse({
    uuid,
    version: 1,
    programUuid: HOME,
    kind: "component",
    aircraftUuid,
    componentType: "Appliance",
    partNumber: `ALT-${uuid}`,
    serial: `SN-${uuid}`,
    manufacturer: "Acme",
    notes: "",
    trackTime: true,
    trackCycles: false,
    trackCalendar: false,
    installed: !!aircraftUuid,
    installedSeconds: 0,
    installedCycles: 0,
    timeSinceNew: 0,
    timeSinceOverhaul: null,
    timeSinceRepair: null,
    cyclesSinceNew: 0,
    serviceDaysBase: 0,
  }) as ManagedRecord;

const file = (stockUuid: string) => ({
  uuid: `file-${stockUuid}`,
  stockUuid,
  name: "invoice.pdf",
  type: "application/pdf",
  size: 10,
  uploadedAt: NOW,
});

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
  s.management = [
    store(),
    lot(),
    vendor(),
    component("on-206", AIRCRAFT),
    component("on-208", OTHER_AIRCRAFT),
    component("shelf", ""),
  ];
  s.inventoryAttachments = ["lot", "on-206", "on-208", "shelf"].map(file);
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
    entry({ action: "vendor.save", entityUuid: "vendor" }),
    entry({ action: "inventory.attachment", entityUuid: "lot" }),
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

/** An action, and the kinds of person who pass it. */
export interface Row {
  probe: Probe;
  allowed: readonly Column[];
}

const ADMINS: readonly Column[] = [
  "system administrator",
  "program administrator",
];
/** Administrators and everyone with maintenance permission in the program. */
const MANAGERS: readonly Column[] = [
  ...ADMINS,
  "maintenance, every aircraft",
  "maintenance, one aircraft",
];

const kept = (probe: Probe): Row => ({ probe, allowed: ADMINS });
const widened = (probe: Probe): Row => ({ probe, allowed: MANAGERS });

const sees = (s: Snapshot, uuid: string) =>
  !!scopedSnapshot(s).management?.some((r) => r.uuid === uuid);
const seesFile = (s: Snapshot, stockUuid: string) =>
  !!scopedSnapshot(s).inventoryAttachments?.some(
    (f) => f.stockUuid === stockUuid,
  );
const seesRow = (s: Snapshot, action: string) =>
  scopedSnapshot(s).audit.some((a) => a.action === action);

/**
 * Rows that stay with administrators whatever else changes (ADR-0029). Each
 * is checked with the real domain function or the real scoped snapshot.
 */
export const KEPT_ROWS: Record<string, Row> = {
  "write a purchase order": kept((s) =>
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
  ),
  "cancel a parts request": kept((s) =>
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
  ),
  "set the labor rate": kept((s) =>
    attempt(() =>
      applyCostCommand(
        structuredClone(s),
        { action: "settings.laborRate", laborRateCents: 10000 },
        NOW,
      ),
    ),
  ),
  "read an aircraft's cost report": kept((s) =>
    attempt(() => assertCostReportReader(s, AIRCRAFT)),
  ),
  "save an address": kept((s) =>
    attempt(() => parseAddressSave(s, HOME, address)),
  ),
  "save an expiring date": kept((s) =>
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
  ),
  "see purchase orders": kept(
    (s) => (scopedSnapshot(s).purchaseOrders ?? []).length > 0,
  ),
  "see an expiring-date change-log row": kept((s) =>
    seesRow(s, "expiring-date.saved"),
  ),
  "see low-stock alerts": kept((s) =>
    computeAlerts(scopedSnapshot(s), TODAY).some((a) => a.kind === "low-stock"),
  ),
};

const save = (record: object): ManagementCommand =>
  ({
    action: "record.save",
    requestUuid: crypto.randomUUID(),
    reason: "Inventory change",
    record,
  }) as ManagementCommand;

const move = (
  operation: "receive" | "issue" | "adjust",
): ManagementCommand => ({
  action: "stock.move",
  requestUuid: crypto.randomUUID(),
  reason: "Inventory change",
  uuid: "lot",
  version: 1,
  operation,
  quantity: 1,
});

/** Runs a management command on a copy and says whether it was allowed. */
const manage =
  (command: ManagementCommand): Probe =>
  (s) =>
    attempt(() => applyManagement(structuredClone(s), command, NOW));

const newLot = () => ({ ...lot(), uuid: "new-lot", version: 0 });
const editedLot = () => ({ ...lot(), description: "Tire, new" });

/** Rows the rule opens to everyone with maintenance permission in the program. */
export const WIDENED_ROWS: Record<string, Row> = {
  "see stock": widened((s) => sees(s, "lot")),
  "see locations": widened((s) => sees(s, "store")),
  "see vendors": widened((s) => sees(s, "vendor")),
  "see a stock change-log row": widened((s) => seesRow(s, "stock.save")),
  "see a vendor change-log row": widened((s) => seesRow(s, "vendor.save")),
  "see an inventory file change-log row": widened((s) =>
    seesRow(s, "inventory.attachment"),
  ),
  "see the files on a stock lot": widened((s) => seesFile(s, "lot")),
  "see the files on a component in stock": widened((s) => seesFile(s, "shelf")),
  // Only the aircraft's maintainers: the one-aircraft mechanic is
  // maintaining AIRCRAFT, so the table is the same here.
  "see the files on a component installed on their aircraft": widened((s) =>
    seesFile(s, "on-206"),
  ),
  "create a stock lot": widened(manage(save(newLot()))),
  "edit a stock lot": widened(manage(save(editedLot()))),
  "create a location": widened(
    manage(save({ ...store(), uuid: "new-store", version: 0 })),
  ),
  "create a vendor": widened(
    manage(
      save({
        ...vendor(),
        uuid: "new-vendor",
        name: "Fuel Supply",
        version: 0,
      }),
    ),
  ),
  "receive stock": widened(manage(move("receive"))),
  "issue stock": widened(manage(move("issue"))),
  "adjust stock": widened(manage(move("adjust"))),
  "resolve a stock label": widened((s) =>
    attempt(() =>
      resolveInventoryCode(
        scopedSnapshot(s),
        `https://ops.example.test/inventory?item=lot&program=${HOME}`,
      ),
    ),
  ),
  "file on a stock lot": widened((s) =>
    attempt(() => inventoryAttachmentAccess(s, "lot")),
  ),
  "file on a component held in stock": widened((s) =>
    attempt(() => inventoryAttachmentAccess(s, "shelf")),
  ),
  "file on a component installed on their aircraft": widened((s) =>
    attempt(() => inventoryAttachmentAccess(s, "on-206")),
  ),
  // A mechanic limited to one aircraft may not touch another aircraft's
  // component, though the program is the same.
  "file on a component installed on another aircraft": {
    probe: (s) => attempt(() => inventoryAttachmentAccess(s, "on-208")),
    allowed: [...ADMINS, "maintenance, every aircraft"],
  },
};

describe("who manages inventory", () => {
  // A mechanic of another program manages that program's inventory, not
  // this one's: the helper is about the active program, so the column is
  // asked of the home program's records in the rows below instead.
  const HOME_COLUMNS = COLUMNS.filter(
    (c) => c !== "maintenance in another program",
  );
  it.each(HOME_COLUMNS)("answers for the %s", (column) => {
    const s = asColumn(homeFixture(), column);
    expect(managesInventory(s)).toBe(MANAGERS.includes(column));
  });
});

describe.each([
  ["rows that stay administrator-only", KEPT_ROWS],
  ["rows opened to maintenance permission", WIDENED_ROWS],
])("%s", (_name, rows) => {
  const base = homeFixture();
  for (const [row, { probe, allowed }] of Object.entries(rows)) {
    it.each(COLUMNS)(`${row}: %s`, (column) => {
      expect(probe(asColumn(base, column))).toBe(allowed.includes(column));
    });
  }
});
