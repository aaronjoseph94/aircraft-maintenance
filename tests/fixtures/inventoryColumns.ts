/**
 * Responsibility: The kinds of person the inventory role matrix asks about,
 *   as data, and the snapshot each one reads.
 * Layer: Test. Fixture shared by the domain and the server matrix.
 * Dependencies: src/domain (management, model, purchaseOrders).
 *
 * One list of columns feeds both src/domain/inventoryAccess.test.ts and
 * convex/inventoryAccess.test.ts, so the two cannot drift apart.
 */
import {
  componentSchema,
  type ManagedRecord,
} from "../../src/domain/management";
import type { Group, Permission, Snapshot } from "../../src/domain/model";
import { poDraftSchema } from "../../src/domain/purchaseOrders";

const FILED_AT = Date.parse("2026-10-20T12:00:00Z");

/** The program the records belong to. */
export const HOME = "demo-program";
/** A second program, whose members must reach nothing of HOME's. */
export const OTHER = "other-program";
/** The aircraft the one-aircraft mechanic maintains. */
export const AIRCRAFT = "demo-206";
/** Another aircraft of HOME. */
export const OTHER_AIRCRAFT = "demo-208";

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

/** What a column's person is: a system administrator, or one group. */
export interface ColumnSpec {
  isAdmin: boolean;
  active: boolean;
  /** The one group the person holds; none for a system administrator. */
  group?: Pick<Group, "programUuid" | "aircraftIds" | "permissions"> & {
    programAdmin?: boolean;
  };
}

const maintenance: Permission[] = ["read", "maintenance"];

/** Who each column is. */
export const SPECS: Record<Column, ColumnSpec> = {
  "system administrator": { isAdmin: true, active: true },
  "program administrator": {
    isAdmin: false,
    active: true,
    group: {
      programUuid: HOME,
      aircraftIds: [],
      permissions: ["read"],
      programAdmin: true,
    },
  },
  "maintenance, every aircraft": {
    isAdmin: false,
    active: true,
    group: { programUuid: HOME, aircraftIds: [], permissions: maintenance },
  },
  "maintenance, one aircraft": {
    isAdmin: false,
    active: true,
    group: {
      programUuid: HOME,
      aircraftIds: [AIRCRAFT],
      permissions: maintenance,
    },
  },
  "read-only": {
    isAdmin: false,
    active: true,
    group: { programUuid: HOME, aircraftIds: [], permissions: ["read"] },
  },
  pilot: {
    isAdmin: false,
    active: true,
    group: {
      programUuid: HOME,
      aircraftIds: [],
      permissions: ["read", "flight"],
    },
  },
  "maintenance in another program": {
    isAdmin: false,
    active: true,
    group: { programUuid: OTHER, aircraftIds: [], permissions: maintenance },
  },
  inactive: {
    isAdmin: false,
    active: false,
    group: {
      programUuid: HOME,
      aircraftIds: [],
      permissions: ["read"],
      programAdmin: true,
    },
  },
};

/** Administrators: the system's and the program's. */
export const ADMINS: readonly Column[] = [
  "system administrator",
  "program administrator",
];
/** Administrators and everyone with maintenance permission in the program. */
export const MANAGERS: readonly Column[] = [
  ...ADMINS,
  "maintenance, every aircraft",
  "maintenance, one aircraft",
];

/** The program a column's person works in: where their own records are. */
export const programOf = (column: Column) =>
  SPECS[column].group?.programUuid ?? HOME;

/**
 * A full (unscoped) snapshot of the home program, read by one kind of person.
 *
 * @param base - A snapshot of the home program; it is copied.
 * @param column - Who reads it.
 */
export function asColumn(base: Snapshot, column: Column): Snapshot {
  const s = structuredClone(base);
  const spec = SPECS[column];
  const group: Group[] = spec.group
    ? [{ id: "g", name: "g", ...spec.group }]
    : [];
  s.programs = [...(s.programs ?? []), { ...s.programs![0], uuid: OTHER }];
  s.groups = group;
  s.user = {
    ...s.user,
    isAdmin: spec.isAdmin,
    active: spec.active,
    groupIds: group.map((g) => g.id),
    activeProgramUuid: programOf(column),
  };
  return s;
}

/** A stock lot of the home program, quantity 2 against a minimum of 5. */
export const lot = (patch: object = {}) =>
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

/** The home program's storage location. */
export const store = () =>
  ({
    uuid: "store",
    version: 1,
    programUuid: HOME,
    kind: "location",
    name: "Main store",
    address: "Hangar",
    contact: "",
  }) as ManagedRecord;

/** A vendor with an account number and payment terms. */
export const vendor = () =>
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

/** A component installed on `aircraftUuid`, or held in stock when it is "". */
export const component = (uuid: string, aircraftUuid: string) =>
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

/** A file kept with `stockUuid`. */
export const file = (stockUuid: string) => ({
  uuid: `file-${stockUuid}`,
  stockUuid,
  name: "invoice.pdf",
  type: "application/pdf",
  size: 10,
  uploadedAt: FILED_AT,
});

/** A draft purchase order for one tire from the home program's lot. */
export const purchaseDraft = () =>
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
