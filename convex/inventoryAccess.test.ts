/**
 * Responsibility: Runs the inventory role matrix through the real server
 *   functions: who may write stock, locations, vendors and their files, who
 *   reads them, and which neighbouring records stay administrator-only.
 * Layer: Test. convex-test suite; never shipped in the build.
 * Dependencies: convex/management.ts, inventoryFiles.ts, fileLinks.ts,
 *   operations.ts, purchaseOrders.ts, costs.ts, expiringItems.ts,
 *   savedAddresses.ts, convex/schema.ts, tests/fixtures/inventoryColumns.ts.
 *
 * The columns are the ones src/domain/inventoryAccess.test.ts asks of the
 * domain functions. An effect counts as allowed only when it landed in the
 * home program's records, so a member of another program who creates a
 * location in their own program is not mistaken for one who reached ours.
 */
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import schema from "./schema";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { demoSnapshot } from "../src/data/demo";
import { openFile } from "../tests/fixtures/fileLinks";
import {
  ADMINS,
  AIRCRAFT,
  COLUMNS,
  HOME,
  MANAGERS,
  OTHER,
  OTHER_AIRCRAFT,
  SPECS,
  component,
  lot,
  programOf,
  purchaseDraft,
  store,
  vendor,
  type Column,
} from "../tests/fixtures/inventoryColumns";

const modules = import.meta.glob([
  "./**/*.ts",
  "./_generated/*.js",
  "!./**/*.test.ts",
  "!./**/*.d.ts",
]);
const PDF = new TextEncoder().encode("%PDF-1.4\n%%EOF").buffer;
const SESSION_MS = 86_400_000;
const ITEMS = ["lot", "on-206", "on-208", "shelf"] as const;
// One lot per write, so the rows never depend on each other's order.
const RECEIPT_LOT = "lot-receipt";
const RECEIPT_NAME = "receipt.pdf";
const WRITE_LOTS = ["edit", "receive", "issue", "adjust"] as const;

type Client = ReturnType<ReturnType<typeof convexTest>["withIdentity"]>;

async function seedWorld() {
  const t = convexTest(schema, modules);
  const subjects = await t.run(async (ctx) => {
    await seedProgramsAndRecords(ctx);
    await seedFiles(ctx);
    await seedAuditRows(ctx);
    return seedAccounts(ctx);
  });
  const as = (column: Column): Client =>
    t.withIdentity({ subject: subjects[column] });
  return { t, as };
}

async function seedProgramsAndRecords(ctx: MutationCtx) {
  const demo = demoSnapshot();
  for (const uuid of [HOME, OTHER])
    await ctx.db.insert("programs", { ...demo.programs![0], uuid });
  for (const a of demo.aircraft.slice(0, 2)) await ctx.db.insert("aircraft", a);
  const records = [
    store(),
    vendor(),
    ...WRITE_LOTS.map((name) =>
      lot({ uuid: `lot-${name}`, quantity: 5, minimum: 0 }),
    ),
    lot({ minimum: 0 }),
    lot({ uuid: RECEIPT_LOT, minimum: 0 }),
    component("on-206", AIRCRAFT),
    component("on-208", OTHER_AIRCRAFT),
    component("shelf", ""),
  ];
  for (const r of records)
    await ctx.db.insert("management", {
      uuid: r.uuid,
      kind: r.kind,
      programUuid: r.programUuid,
      payload: JSON.stringify(r),
    });
}

// Rows the change log holds about the lots: a parts request's stock rows (their
// reasons name the request and an administrator's free-text cancellation
// reason), the receipt copy's, and a file on a component of the other aircraft.
async function seedAuditRows(ctx: MutationCtx) {
  const row = (action: string, entityUuid: string, reason: string) =>
    ctx.db.insert("audit", {
      programUuid: HOME,
      uuid: crypto.randomUUID(),
      actorId: "someone",
      at: Date.now(),
      action,
      entityUuid,
      reason,
    });
  await row("stock.issue", "lot", "Issued 1 for PR-00001");
  await row(
    "stock.release",
    "lot",
    "Released 1 from PR-00002: request cancelled (CANCEL-REASON-SECRET)",
  );
  await row(
    "inventory.attachment",
    RECEIPT_LOT,
    `Receipt attachment from PO-00001`,
  );
  await row("inventory.attachment", "on-208", "Attachment uploaded");
}

// One file on each item, and on RECEIPT_LOT the copy of a purchase-order
// receipt's document: it shares the order file's blob, as poFiles.finish
// files it.
async function seedFiles(ctx: MutationCtx) {
  const file = (
    stockUuid: string,
    storageId: Id<"_storage">,
    name: string,
  ) => ({
    stockUuid,
    programUuid: HOME,
    storageId,
    name,
    type: "application/pdf",
    size: 8,
    uploadedAt: Date.now(),
  });
  for (const stockUuid of ITEMS)
    await ctx.db.insert(
      "inventoryFiles",
      file(
        stockUuid,
        await ctx.storage.store(new Blob(["%PDF-1.4"])),
        "invoice.pdf",
      ),
    );
  const blob = await ctx.storage.store(new Blob(["%PDF-1.4"]));
  await ctx.db.insert("inventoryFiles", file(RECEIPT_LOT, blob, RECEIPT_NAME));
  await ctx.db.insert("poFiles", {
    poUuid: "po-of-the-receipt",
    programUuid: HOME,
    receiptUuid: "receipt",
    storageId: blob,
    name: RECEIPT_NAME,
    type: "application/pdf",
    size: 8,
    uploadedAt: Date.now(),
  });
}

async function seedAccounts(ctx: MutationCtx) {
  const accounts = {} as Record<Column, string>;
  for (const column of COLUMNS) {
    const spec = SPECS[column];
    const groupIds: Id<"groups">[] = [];
    if (spec.group)
      groupIds.push(
        await ctx.db.insert("groups", { name: column, ...spec.group }),
      );
    const user = await ctx.db.insert("users", {
      name: column,
      active: spec.active,
      isAdmin: spec.isAdmin,
      groupIds,
    });
    const session = await ctx.db.insert("authSessions", {
      userId: user,
      expirationTime: Date.now() + SESSION_MS,
    });
    accounts[column] = `${user}|${session}`;
  }
  return accounts;
}
type World = Awaited<ReturnType<typeof seedWorld>>;

const command = (fields: object) =>
  JSON.stringify({
    requestUuid: crypto.randomUUID(),
    reason: "Inventory change",
    ...fields,
  });

const settle = (call: Promise<unknown>) =>
  call.then(
    () => undefined,
    () => undefined,
  );

const managed = (world: World, uuid: string) =>
  world.t.run(async (ctx) => {
    const doc = await ctx.db
      .query("management")
      .withIndex("uuid", (q) => q.eq("uuid", uuid))
      .first();
    return doc && doc.programUuid === HOME ? JSON.parse(doc.payload) : null;
  });

const filesOf = (world: World, stockUuid: string) =>
  world.t.run(
    async (ctx) =>
      (
        await ctx.db
          .query("inventoryFiles")
          .withIndex("stock", (q) => q.eq("stockUuid", stockUuid))
          .collect()
      ).length,
  );

/** One action run as a column's person; true when it landed in HOME. */
type Landed = (world: World, column: Column) => Promise<boolean>;

const execute = (world: World, column: Column, fields: object) =>
  settle(
    world.as(column).mutation(api.management.execute, {
      programUuid: programOf(column),
      payload: command(fields),
    }),
  );

const upload = (world: World, column: Column, stockUuid: string) =>
  settle(
    world.as(column).action(api.inventoryFiles.upload, {
      stockUuid,
      programUuid: programOf(column),
      name: "extra.pdf",
      type: "application/pdf",
      bytes: PDF,
    }),
  );

const move = (uuid: string, operation: string) => ({
  action: "stock.move",
  uuid,
  version: 1,
  operation,
  quantity: 1,
});

const creates =
  (record: Record<string, unknown> & { uuid: string }): Landed =>
  async (world, column) => {
    await execute(world, column, {
      action: "record.save",
      record: { ...record, programUuid: HOME, version: 0 },
    });
    return (await managed(world, record.uuid)) !== null;
  };

const moves =
  (name: (typeof WRITE_LOTS)[number], operation: string): Landed =>
  async (world, column) => {
    await execute(world, column, move(`lot-${name}`, operation));
    return (await managed(world, `lot-${name}`)).version === 2;
  };

const uploads =
  (stockUuid: string): Landed =>
  async (world, column) => {
    await upload(world, column, stockUuid);
    return (await filesOf(world, stockUuid)) === 2;
  };

const linkTo =
  (stockUuid: string): Landed =>
  async (world, column) => {
    const id = await world.t.run(
      async (ctx) =>
        (await ctx.db
          .query("inventoryFiles")
          .withIndex("stock", (q) => q.eq("stockUuid", stockUuid))
          .first())!._id,
    );
    try {
      return !!(await openFile(
        world.as(column),
        { kind: "inventoryFile", id },
        programOf(column),
      ));
    } catch {
      // A refused account is the answer "no link".
      return false;
    }
  };

/** The snapshot's management records and file names, as a column reads them. */
async function snapshotOf(world: World, column: Column) {
  return world.as(column).query(api.operations.snapshot, {});
}

const reads =
  (uuid: string): Landed =>
  async (world, column) =>
    column !== "maintenance in another program" &&
    !!(await snapshotOf(world, column))?.management?.some(
      (r) => r.uuid === uuid,
    );

const readsFile =
  (stockUuid: string): Landed =>
  async (world, column) =>
    !!(await snapshotOf(world, column))?.inventoryAttachments?.some(
      (f) => f.stockUuid === stockUuid,
    );

/** Rows the rule opens to everyone with maintenance permission. */
const WIDENED: Record<string, { run: Landed; allowed: readonly Column[] }> = {
  "create stock": {
    run: creates({ ...lot(), uuid: "new-lot", locationUuid: "store" }),
    allowed: MANAGERS,
  },
  "edit stock": {
    run: async (world, column) => {
      await execute(world, column, {
        action: "record.save",
        record: { ...lot({ uuid: "lot-edit" }), description: "Edited" },
      });
      return (await managed(world, "lot-edit")).description === "Edited";
    },
    allowed: MANAGERS,
  },
  "create a stock lot with a unit cost": {
    run: creates({
      ...lot(),
      uuid: "new-costed-lot",
      cost: 12.5,
      locationUuid: "store",
    }),
    allowed: MANAGERS,
  },
  "create a location": {
    run: creates({ ...store(), uuid: "new-store" }),
    allowed: MANAGERS,
  },
  "create a vendor": {
    run: creates({ ...vendor(), uuid: "new-vendor", name: "Fuel Supply" }),
    allowed: MANAGERS,
  },
  "receive stock": { run: moves("receive", "receive"), allowed: MANAGERS },
  "issue stock": { run: moves("issue", "issue"), allowed: MANAGERS },
  "adjust stock": { run: moves("adjust", "adjust"), allowed: MANAGERS },
  "file on a stock lot": { run: uploads("lot"), allowed: MANAGERS },
  "file on a component held in stock": {
    run: uploads("shelf"),
    allowed: MANAGERS,
  },
  "file on a component installed on their aircraft": {
    run: uploads("on-206"),
    allowed: MANAGERS,
  },
  "file on a component installed on another aircraft": {
    run: uploads("on-208"),
    allowed: [...ADMINS, "maintenance, every aircraft"],
  },
  "read stock": { run: reads("lot"), allowed: MANAGERS },
  "read locations": { run: reads("store"), allowed: MANAGERS },
  "read vendors": { run: reads("vendor"), allowed: MANAGERS },
  "list the files on a stock lot": { run: readsFile("lot"), allowed: MANAGERS },
  "open a stock file": { run: linkTo("lot"), allowed: MANAGERS },
  "open the file of a component held in stock": {
    run: linkTo("shelf"),
    allowed: MANAGERS,
  },
  "open the file of a component installed on their aircraft": {
    run: linkTo("on-206"),
    allowed: MANAGERS,
  },
  "open the file of a component installed on another aircraft": {
    run: linkTo("on-208"),
    allowed: [...ADMINS, "maintenance, every aircraft"],
  },
};

/** An action whose effect is a stored row in HOME, counted before and after. */
const stores =
  (
    table: "purchaseOrders" | "costs" | "expiringItems" | "savedAddresses",
    send: (client: Client, program: string) => Promise<unknown>,
  ): Landed =>
  async (world, column) => {
    const count = () =>
      world.t.run(async (ctx) => (await ctx.db.query(table).collect()).length);
    const before = await count();
    await settle(send(world.as(column), programOf(column)));
    return (await count()) > before;
  };

const expiringItem = (program: string) => ({
  uuid: crypto.randomUUID(),
  programUuid: HOME,
  // Tagged with an aircraft, as an insurance or registration row is: the
  // change-log filter must hide its rows whatever the tag.
  aircraftUuid: AIRCRAFT,
  kind: "insurance",
  label: `Hull policy ${program}`,
  expiresOn: "2027-01-31",
  warnDays: 60,
  version: 0,
});

const snapshotHas =
  (
    find: (
      view: NonNullable<Awaited<ReturnType<typeof snapshotOf>>>,
    ) => boolean,
  ): Landed =>
  async (world, column) => {
    const view = await snapshotOf(world, column);
    return !!view && find(view);
  };

const receiptFileId = (world: World) =>
  world.t.run(async (ctx) => {
    const files = await ctx.db
      .query("inventoryFiles")
      .withIndex("stock", (q) => q.eq("stockUuid", RECEIPT_LOT))
      .collect();
    return files[0]._id;
  });

/** Rows that stay with administrators whatever else changes (ADR-0029). */
const KEPT: Record<string, { run: Landed; allowed: readonly Column[] }> = {
  "write a purchase order": {
    run: stores("purchaseOrders", (client, programUuid) =>
      client.mutation(api.purchaseOrders.execute, {
        programUuid,
        payload: JSON.stringify({
          kind: "save",
          requestUuid: crypto.randomUUID(),
          drafts: [purchaseDraft()],
        }),
      }),
    ),
    allowed: ADMINS,
  },
  "set the labor rate": {
    run: stores("costs", (client, programUuid) =>
      client.mutation(api.costs.execute, {
        programUuid,
        payload: JSON.stringify({
          requestUuid: crypto.randomUUID(),
          action: "settings.laborRate",
          laborRateCents: 10000,
        }),
      }),
    ),
    allowed: ADMINS,
  },
  "save an expiring date": {
    run: stores("expiringItems", (client, programUuid) =>
      client.mutation(api.expiringItems.save, {
        programUuid,
        payload: JSON.stringify({
          action: "save",
          requestUuid: crypto.randomUUID(),
          item: expiringItem(programUuid),
        }),
      }),
    ),
    allowed: ADMINS,
  },
  "change a stock lot's unit cost": {
    run: async (world, column) => {
      await execute(world, column, {
        action: "record.save",
        record: { ...lot({ uuid: "lot-edit" }), cost: 9 },
      });
      return (await managed(world, "lot-edit")).cost === 9;
    },
    allowed: ADMINS,
  },
  "list a receipt document filed on a lot": {
    run: snapshotHas((v) =>
      (v.inventoryAttachments ?? []).some((f) => f.name === RECEIPT_NAME),
    ),
    allowed: ADMINS,
  },
  "open a receipt document filed on a lot": {
    run: async (world, column) => {
      try {
        return !!(await openFile(
          world.as(column),
          { kind: "inventoryFile", id: await receiptFileId(world) },
          programOf(column),
        ));
      } catch {
        // A refused account is the answer "no link".
        return false;
      }
    },
    allowed: ADMINS,
  },
  "remove a receipt document filed on a lot": {
    run: async (world, column) => {
      const id = await receiptFileId(world);
      await settle(
        world.as(column).mutation(api.inventoryFiles.remove, {
          id,
          programUuid: programOf(column),
        }),
      );
      return (await world.t.run((ctx) => ctx.db.get(id))) === null;
    },
    allowed: ADMINS,
  },
  "see the change-log rows of a receipt document and of a parts request's stock changes":
    {
      run: snapshotHas((v) =>
        v.audit.some(
          (a) =>
            a.reason?.startsWith("Receipt attachment from") ||
            a.action === "stock.issue" ||
            a.action === "stock.release",
        ),
      ),
      allowed: ADMINS,
    },
  "see the change-log row of a file on a component of an aircraft they cannot manage":
    {
      run: snapshotHas((v) =>
        v.audit.some(
          (a) =>
            a.action === "inventory.attachment" && a.entityUuid === "on-208",
        ),
      ),
      allowed: [...ADMINS, "maintenance, every aircraft"],
    },
  "save an address": {
    run: stores("savedAddresses", (client, programUuid) =>
      client.mutation(api.savedAddresses.save, {
        programUuid,
        payload: JSON.stringify({
          uuid: crypto.randomUUID(),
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
        }),
      }),
    ),
    allowed: ADMINS,
  },
};

describe.each([
  ["widened to maintenance permission", WIDENED],
  ["still administrator-only", KEPT],
])("the server matrix: %s", (_name, rows) => {
  for (const [row, { run, allowed }] of Object.entries(rows))
    it.each(COLUMNS)(`${row}: %s`, async (column) => {
      const world = await seedWorld();
      expect(await run(world, column)).toBe(allowed.includes(column));
    });
});

// What only administrators hold in the program, put there by one.
async function seedAdministratorRecords(world: World) {
  const admin = world.as("system administrator");
  const at = (payload: object) => ({
    programUuid: HOME,
    payload: JSON.stringify(payload),
  });
  await admin.mutation(
    api.purchaseOrders.execute,
    at({
      kind: "save",
      requestUuid: crypto.randomUUID(),
      drafts: [purchaseDraft()],
    }),
  );
  await admin.mutation(
    api.expiringItems.save,
    at({
      action: "save",
      requestUuid: crypto.randomUUID(),
      item: expiringItem(HOME),
    }),
  );
  await admin.mutation(
    api.costs.execute,
    at({
      requestUuid: crypto.randomUUID(),
      action: "settings.laborRate",
      laborRateCents: 10000,
    }),
  );
  await admin.mutation(
    api.partsRequests.execute,
    at({
      kind: "save",
      requestUuid: crypto.randomUUID(),
      draft: restockDraft(),
    }),
  );
}

const restockDraft = () => ({
  uuid: crypto.randomUUID(),
  version: 0,
  source: { kind: "stock" },
  mode: "parts",
  date: "2026-10-20",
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

describe("what the server snapshot holds for each kind of person", () => {
  it.each(COLUMNS)(
    "%s: purchase orders, restock requests, costs and expiring-date rows stay with administrators",
    async (column) => {
      const world = await seedWorld();
      await seedAdministratorRecords(world);
      const view = await snapshotOf(world, column);
      const admin = ADMINS.includes(column);
      const held = {
        purchaseOrders: (view?.purchaseOrders ?? []).length,
        restockRequests: (view?.partsRequests ?? []).filter(
          (r) => !r.aircraftUuid,
        ).length,
        costs: (view?.costs ?? []).length,
        expiringDateRows: (view?.audit ?? []).filter((a) =>
          a.action.startsWith("expiring-date."),
        ).length,
      };
      const everyone = (count: number) => (admin ? count : 0);
      expect(held).toEqual({
        purchaseOrders: everyone(1),
        restockRequests: everyone(1),
        costs: everyone(1),
        expiringDateRows: everyone(1),
      });
    },
  );

  it("a read-only member's snapshot holds no stock, location, vendor or inventory file", async () => {
    const world = await seedWorld();
    const view = (await snapshotOf(world, "read-only"))!;
    expect(
      (view.management ?? []).filter((r) =>
        ["stock", "location", "vendor"].includes(r.kind),
      ),
    ).toEqual([]);
    expect(view.inventoryAttachments).toEqual([]);
  });
});

// A draft purchase order with one file of its own, and an expiring date, put
// there by an administrator: the targets of the purchasing sites below.
async function seedPurchasing(world: World) {
  const admin = world.as("system administrator");
  const draft = purchaseDraft();
  const at = (payload: object) => ({
    programUuid: HOME,
    payload: JSON.stringify(payload),
  });
  await admin.mutation(
    api.purchaseOrders.execute,
    at({ kind: "save", requestUuid: crypto.randomUUID(), drafts: [draft] }),
  );
  await admin.action(api.poFiles.upload, {
    poUuid: draft.uuid,
    programUuid: HOME,
    name: "quote.pdf",
    type: "application/pdf",
    bytes: PDF,
  });
  await admin.mutation(
    api.expiringItems.save,
    at({
      action: "save",
      requestUuid: crypto.randomUUID(),
      item: expiringItem(HOME),
    }),
  );
  return draft.uuid;
}

const poFile = (world: World, name: string) =>
  world.t.run(async (ctx) =>
    (await ctx.db.query("poFiles").collect()).find((f) => f.name === name),
  );

type Seeded = { world: World; poUuid: string };
const PURCHASING: Record<
  string,
  (seeded: Seeded, column: Column) => Promise<boolean>
> = {
  "list a purchase order's files": async ({ world, poUuid }, column) => {
    try {
      await world.as(column).query(api.purchaseOrders.files, {
        poUuid,
        programUuid: programOf(column),
      });
      return true;
    } catch {
      return false;
    }
  },
  "upload a purchase order's file": async ({ world, poUuid }, column) => {
    await settle(
      world.as(column).action(api.poFiles.upload, {
        poUuid,
        programUuid: programOf(column),
        name: "extra.pdf",
        type: "application/pdf",
        bytes: PDF,
      }),
    );
    return !!(await poFile(world, "extra.pdf"));
  },
  "remove a purchase order's file": async ({ world }, column) => {
    const file = (await poFile(world, "quote.pdf"))!;
    await settle(
      world.as(column).mutation(api.poFiles.remove, {
        id: file._id,
        programUuid: programOf(column),
      }),
    );
    return !(await poFile(world, "quote.pdf"));
  },
  "open a purchase order's file": async ({ world }, column) => {
    const file = (await poFile(world, "quote.pdf"))!;
    try {
      return !!(await openFile(
        world.as(column),
        { kind: "poFile", id: file._id },
        programOf(column),
      ));
    } catch {
      // A refused account is the answer "no link".
      return false;
    }
  },
  "see an expiring date in the snapshot": async ({ world }, column) =>
    ((await snapshotOf(world, column))?.expiringItems ?? []).length > 0,
};

describe("purchasing files and expiring dates stay administrator-only on the server", () => {
  for (const [row, run] of Object.entries(PURCHASING))
    it.each(COLUMNS)(`${row}: %s`, async (column) => {
      const world = await seedWorld();
      const poUuid = await seedPurchasing(world);
      expect(await run({ world, poUuid }, column)).toBe(
        ADMINS.includes(column),
      );
    });
});
