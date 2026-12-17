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
import { applyManagement, type ManagementCommand } from "./management";
import type { AuditEntry, Snapshot } from "./model";
import {
  applyRequestCommand,
  requestDraftSchema,
  type PartsRequest,
} from "./partsRequests";
import { applyPOCommand } from "./purchaseOrders";
import { menuPaths } from "./navigation";
import { searchWorkspace } from "./workspaceSearch";
import {
  managesInventory,
  programPermission,
  scopedSnapshot,
} from "./programs";
import { Rejection } from "./rejection";
import { parseAddressSave } from "./savedAddresses";
import {
  type Column,
  ADMINS,
  AIRCRAFT,
  COLUMNS,
  HOME,
  MANAGERS,
  OTHER_AIRCRAFT,
  asColumn,
  component,
  file,
  lot,
  purchaseDraft,
  store,
  vendor,
} from "../../tests/fixtures/inventoryColumns";

const NOW = Date.parse("2026-10-20T12:00:00Z");
const TODAY = "2026-10-20";

const entry = (patch: Partial<AuditEntry>) =>
  ({
    uuid: crypto.randomUUID(),
    action: "flight.save",
    entityUuid: "x",
    programUuid: HOME,
    ...patch,
  }) as AuditEntry;

/** The home program's records, as the server holds them before scoping. */
function homeFixture(): Snapshot {
  const s = demoSnapshot();
  s.user.isAdmin = true;
  addRecordsAndFiles(s);
  addRequestsOrdersAndDates(s);
  s.audit = [
    ...inventoryAuditRows(),
    ...s.audit,
    entry({ action: "flight.save", aircraftUuid: AIRCRAFT }),
  ];
  return s;
}

function addRecordsAndFiles(s: Snapshot) {
  s.management = [
    store(),
    lot(),
    vendor(),
    component("on-206", AIRCRAFT),
    component("on-208", OTHER_AIRCRAFT),
    component("shelf", ""),
  ];
  s.inventoryAttachments = [
    ...["lot", "on-206", "on-208", "shelf"].map(file),
    // The copy of a purchase-order receipt's document, filed on the lot.
    {
      ...file("lot"),
      uuid: "file-receipt",
      name: "receipt.pdf",
      receiptCopy: true,
    },
  ] as Snapshot["inventoryAttachments"];
}

// A request on the one aircraft the one-aircraft mechanic maintains, so it
// reaches the stock rule for them too; a purchase order; an expiring date.
function addRequestsOrdersAndDates(s: Snapshot) {
  s.discrepancies.push({
    uuid: "report-206",
    aircraftUuid: AIRCRAFT,
    description: "Replace the tire",
    status: "open",
    authorId: s.user.id,
    createdAt: NOW,
  });
  const draft = requestDraftSchema.parse({
    uuid: "request",
    version: 0,
    source: { kind: "discrepancy", uuid: "report-206" },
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
}

function inventoryAuditRows() {
  return [
    entry({ action: "stock.save", entityUuid: "lot" }),
    entry({ action: "vendor.save", entityUuid: "vendor" }),
    entry({ action: "inventory.attachment", entityUuid: "lot" }),
    entry({ action: "inventory.attachment", entityUuid: "on-208" }),
    entry({
      action: "inventory.attachment",
      entityUuid: "lot",
      reason: "Receipt attachment from PO-00001",
    }),
    entry({
      action: "stock.release",
      entityUuid: "lot",
      reason: "Released 1 from PR-00002: request cancelled (reason text)",
    }),
    entry({
      action: "stock.issue",
      entityUuid: "lot",
      reason: "Issued 1 for PR-00001",
    }),
  ];
}

const expiringItem = () => ({
  uuid: crypto.randomUUID(),
  programUuid: HOME,
  // Tagged with an aircraft, as an insurance or registration row is: the
  // change-log filter must hide its rows whatever the tag.
  aircraftUuid: AIRCRAFT,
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
type Probe = (s: Snapshot) => boolean;

/** An action, and the kinds of person who pass it. */
interface Row {
  probe: Probe;
  allowed: readonly Column[];
}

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

/**
 * Rows that stay with administrators whatever else changes (ADR-0029). Each
 * is checked with the real domain function or the real scoped snapshot.
 */
const KEPT_ROWS: Record<string, Row> = {
  "see Purchase orders in the menu": kept((s) =>
    menuPaths(s).includes("/purchase-orders"),
  ),
  "see Costs in the menu": kept((s) => menuPaths(s).includes("/costs")),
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
  "change a stock lot's unit cost": kept(manage(save({ ...lot(), cost: 99 }))),
  "see a receipt document filed on a lot": kept(
    (s) =>
      !!scopedSnapshot(s).inventoryAttachments?.some(
        (f) => f.name === "receipt.pdf",
      ),
  ),
  "see the change-log row of a receipt document": kept((s) =>
    scopedSnapshot(s).audit.some((a) =>
      a.reason?.startsWith("Receipt attachment from"),
    ),
  ),
  "see the stock rows a parts request writes": kept((s) =>
    scopedSnapshot(s).audit.some(
      (a) => a.action === "stock.issue" || a.action === "stock.release",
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

// A member of another program whose own program they maintain: their menu
// shows Inventory, for that program's inventory and none of this one's.
const OWN_PROGRAM = [...MANAGERS, "maintenance in another program"] as const;

/** Rows the rule opens to everyone with maintenance permission in the program. */
const WIDENED_ROWS: Record<string, Row> = {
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
  // Search, like alerts and the AI tools, reads the scoped snapshot and has
  // no rule of its own.
  "find a stock lot by search": widened((s) =>
    searchWorkspace(scopedSnapshot(s), "tire").some((h) => h.kind === "stock"),
  ),
  "see Inventory in the menu": {
    probe: (s) => menuPaths(s).includes("/inventory"),
    allowed: OWN_PROGRAM,
  },
  "see Vendors in the menu": {
    probe: (s) => menuPaths(s).includes("/vendors"),
    allowed: OWN_PROGRAM,
  },
  "create a stock lot with a unit cost": widened(
    manage(save({ ...newLot(), cost: 5 })),
  ),
  "see the change-log row of a file on a component installed on another aircraft":
    {
      probe: (s) =>
        scopedSnapshot(s).audit.some(
          (a) =>
            a.action === "inventory.attachment" && a.entityUuid === "on-208",
        ),
      allowed: [...ADMINS, "maintenance, every aircraft"],
    },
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

describe("a system administrator working in no program", () => {
  // Characterizes current behaviour: the same answer programPermission gives
  // for administration, so choosing "Unassigned records" changes nothing.
  it("manages the inventory, as before", () => {
    const s = asColumn(homeFixture(), "system administrator");
    s.user = { ...s.user, activeProgramUuid: "" };
    expect(managesInventory(s)).toBe(true);
    expect(programPermission(s, "admin")).toBe(true);
  });
  it("is refused when inactive, though still a system administrator", () => {
    const s = asColumn(homeFixture(), "system administrator");
    s.user = { ...s.user, active: false };
    expect(managesInventory(s)).toBe(false);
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

describe("the change-log row of an inventory write", () => {
  // The same request, saved by an administrator and by a mechanic, leaves
  // the same row: action, record, program, before, after and reason. Only
  // the actor differs, and it is the mechanic.
  const REQUEST = "11111111-1111-4111-8111-111111111111";
  const commands: [string, () => ManagementCommand][] = [
    ["create a lot", () => save(newLot())],
    ["edit a lot", () => save(editedLot())],
    ["create a location", () => save({ ...store(), uuid: "n", version: 0 })],
    [
      "create a vendor",
      () => save({ ...vendor(), uuid: "v", name: "Other", version: 0 }),
    ],
    ["receive stock", () => move("receive")],
    ["issue stock", () => move("issue")],
    ["adjust stock", () => move("adjust")],
  ];
  const rowOf = (column: Column, id: string, command: ManagementCommand) => {
    const s = asColumn(homeFixture(), column);
    s.user = { ...s.user, id };
    s.audit = [];
    applyManagement(s, { ...command, requestUuid: REQUEST }, NOW);
    return s.audit[0];
  };
  it.each(commands)("%s", (_name, command) => {
    const admin = rowOf("program administrator", "admin-id", command());
    for (const column of [
      "maintenance, every aircraft",
      "maintenance, one aircraft",
    ] as const) {
      const mine = rowOf(column, "mechanic-id", command());
      expect(mine.actorId).toBe("mechanic-id");
      expect(admin.actorId).toBe("admin-id");
      expect({ ...mine, actorId: "" }).toEqual({ ...admin, actorId: "" });
      expect(mine.programUuid).toBe(HOME);
    }
  });
});
