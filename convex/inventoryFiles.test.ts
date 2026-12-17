/**
 * Responsibility: Pins inventory attachments: who may upload and remove them,
 *   the file checks and per-item cap, their audit rows, and when a stored
 *   file is deleted.
 * Layer: Test. convex-test suite; never shipped in the build.
 * Dependencies: convex/inventoryFiles.ts, convex/schema.ts,
 *   src/domain/inventoryAttachments, tests/fixtures/requiredParts.
 */
import { convexTest } from "convex-test";
import { expect, it } from "vitest";
import schema from "./schema";
import { api, internal } from "./_generated/api";
import { partsFixture } from "../tests/fixtures/requiredParts";
import { workOrderComponent } from "../tests/fixtures/workOrders";
import {
  COMPONENT_AIRCRAFT_ACCESS_REQUIRED,
  INVENTORY_ACCESS_REQUIRED,
  validateInventoryFile,
} from "../src/domain/inventoryAttachments";
import type { Permission } from "../src/domain/model";
const modules = import.meta.glob([
  "./**/*.ts",
  "./_generated/*.js",
  "!./**/*.test.ts",
  "!./**/*.d.ts",
]);
const PROGRAM = "demo-program";
const STOCK = "parts-stock";
const PDF = new TextEncoder().encode("%PDF-1.4").buffer;

// An inventory administrator, a reader, and mechanics of the parts fixture's
// program. The engine is installed on the first aircraft; `mechanicElsewhere`
// maintains the second only.
async function fixture() {
  const t = convexTest(schema, modules);
  const subjects = await t.run(async (ctx) => {
    const s = partsFixture();
    s.management!.push({ ...workOrderComponent(), programUuid: PROGRAM });
    for (const p of s.programs!) await ctx.db.insert("programs", p);
    for (const a of s.aircraft) await ctx.db.insert("aircraft", a);
    for (const r of s.management!)
      await ctx.db.insert("management", {
        uuid: r.uuid,
        kind: r.kind,
        programUuid: r.programUuid,
        payload: JSON.stringify(r),
      });
    const account = async (
      programAdmin: boolean,
      permissions: Permission[] = ["read"],
      aircraftIds: string[] = [],
    ) => {
      const group = await ctx.db.insert("groups", {
        name: "Inventory group",
        programUuid: PROGRAM,
        programAdmin,
        permissions,
        aircraftIds,
      });
      const user = await ctx.db.insert("users", {
        name: "Test user",
        active: true,
        isAdmin: false,
        groupIds: [group],
      });
      const session = await ctx.db.insert("authSessions", {
        userId: user,
        expirationTime: Date.now() + 86400000,
      });
      return { subject: `${user}|${session}` };
    };
    const maintenance: Permission[] = ["read", "maintenance"];
    return {
      admin: await account(true),
      reader: await account(false),
      mechanic: await account(false, maintenance),
      mechanicOnEngine: await account(false, maintenance, [s.aircraft[0].uuid]),
      mechanicElsewhere: await account(false, maintenance, [
        s.aircraft[1].uuid,
      ]),
    };
  });
  const idOf = (account: { subject: string }) => account.subject.split("|")[0];
  return {
    t,
    ids: { admin: idOf(subjects.admin), mechanic: idOf(subjects.mechanic) },
    admin: t.withIdentity(subjects.admin),
    reader: t.withIdentity(subjects.reader),
    mechanic: t.withIdentity(subjects.mechanic),
    mechanicOnEngine: t.withIdentity(subjects.mechanicOnEngine),
    mechanicElsewhere: t.withIdentity(subjects.mechanicElsewhere),
  };
}
it("stores inventory attachments, lists them only to those who manage the inventory, and rejects wrong scopes", async () => {
  const { t, admin, reader } = await fixture();
  const args = {
    stockUuid: "parts-stock",
    programUuid: "demo-program",
    name: "certificate.pdf",
    type: "application/pdf",
    bytes: new TextEncoder().encode("%PDF-1.4\n%%EOF").buffer,
  };
  await expect(reader.action(api.inventoryFiles.upload, args)).rejects.toThrow(
    INVENTORY_ACCESS_REQUIRED,
  );
  await expect(
    admin.action(api.inventoryFiles.upload, { ...args, stockUuid: "missing" }),
  ).rejects.toThrow();
  await expect(
    admin.action(api.inventoryFiles.upload, { ...args, programUuid: "wrong" }),
  ).rejects.toThrow("Program changed");
  await admin.action(api.inventoryFiles.upload, args);
  const snapshot = await admin.query(api.operations.snapshot, {});
  expect(snapshot!.inventoryAttachments).toHaveLength(1);
  expect(snapshot!.inventoryAttachments![0]).toMatchObject({
    stockUuid: "parts-stock",
    name: "certificate.pdf",
    type: "application/pdf",
    size: args.bytes.byteLength,
  });
  expect(snapshot!.inventoryAttachments![0]).not.toHaveProperty("url");
  // Filed under the item's program, which the snapshot reads files by.
  expect(
    await t.run(async (ctx) => (await ctx.db.query("inventoryFiles").first())!),
  ).toMatchObject({ stockUuid: "parts-stock", programUuid: "demo-program" });
  expect(snapshot!.audit.some((a) => a.action === "inventory.attachment")).toBe(
    true,
  );
  expect(
    (await reader.query(api.operations.snapshot, {}))!.inventoryAttachments,
  ).toEqual([]);
  await t.run(async (ctx) => {
    const location = await ctx.db
      .query("management")
      .withIndex("uuid", (q) => q.eq("uuid", "parts-location"))
      .unique();
    const stock = await ctx.db
      .query("management")
      .withIndex("uuid", (q) => q.eq("uuid", "parts-stock"))
      .unique();
    for (const doc of [location!, stock!])
      await ctx.db.patch(doc._id, {
        programUuid: "other-program",
        payload: JSON.stringify({
          ...JSON.parse(doc.payload),
          programUuid: "other-program",
        }),
      });
  });
  await expect(
    admin.query(internal.inventoryFiles.checkUpload, {
      stockUuid: "parts-stock",
      programUuid: "demo-program",
    }),
  ).rejects.toThrow(INVENTORY_ACCESS_REQUIRED);
  expect(
    (await admin.query(api.operations.snapshot, {}))!.inventoryAttachments,
  ).toEqual([]);
});
it("accepts supported files and rejects empty, oversized or mismatched uploads", () => {
  for (const [name, type] of [
    ["photo.JPG", "image/jpeg"],
    ["photo.png", "image/png"],
    ["photo.webp", "image/webp"],
    ["invoice.pdf", "application/pdf"],
  ])
    expect(() => validateInventoryFile(name, type, 10)).not.toThrow();
  expect(() => validateInventoryFile("test.html", "text/html", 10)).toThrow(
    "Choose",
  );
  expect(() =>
    validateInventoryFile("test.png", "application/pdf", 10),
  ).toThrow("Choose");
  expect(() => validateInventoryFile("test.pdf", "application/pdf", 0)).toThrow(
    "7 MiB",
  );
  expect(() =>
    validateInventoryFile("test.pdf", "application/pdf", 7 * 1024 * 1024 + 1),
  ).toThrow("7 MiB");
});
it("caps attachments per item and removes them with their unshared blob", async () => {
  const { t, admin } = await fixture();
  const ids = await t.run(async (ctx) => {
    const rows = [];
    for (let i = 0; i < 25; i++) {
      const storageId = await ctx.storage.store(new Blob([`file ${i}`]));
      rows.push({
        storageId,
        id: await ctx.db.insert("inventoryFiles", {
          stockUuid: "parts-stock",
          storageId,
          name: `file-${i}.pdf`,
          type: "application/pdf",
          size: 6,
          uploadedAt: i,
        }),
      });
    }
    return rows;
  });
  await expect(
    admin.action(api.inventoryFiles.upload, {
      stockUuid: "parts-stock",
      programUuid: "demo-program",
      name: "extra.pdf",
      type: "application/pdf",
      bytes: new TextEncoder().encode("%PDF-1.4").buffer,
    }),
  ).rejects.toThrow(/maximum of 25/);
  await admin.mutation(api.inventoryFiles.remove, {
    id: ids[0].id,
    programUuid: "demo-program",
  });
  expect(await t.run((ctx) => ctx.db.get(ids[0].id))).toBeNull();
  expect(await t.run((ctx) => ctx.storage.getUrl(ids[0].storageId))).toBeNull();
});
it("checks the file before access, and deletes the stored file when filing is refused", async () => {
  const { t, admin, reader } = await fixture();
  const upload = {
    stockUuid: STOCK,
    programUuid: PROGRAM,
    name: "extra.pdf",
    type: "application/pdf",
    bytes: PDF,
  };
  await expect(
    reader.action(api.inventoryFiles.upload, {
      ...upload,
      name: "page.html",
      type: "text/html",
    }),
  ).rejects.toThrow("Choose a PDF, JPEG, PNG or WebP file.");
  await expect(
    reader.action(api.inventoryFiles.upload, {
      ...upload,
      bytes: new TextEncoder().encode("<html></html>").buffer,
    }),
  ).rejects.toThrow("This file's contents do not match its type.");
  await expect(
    admin.action(api.inventoryFiles.upload, { ...upload, stockUuid: "gone" }),
  ).rejects.toThrow(INVENTORY_ACCESS_REQUIRED);
  const blobs = () => t.run((ctx) => ctx.db.system.query("_storage").collect());
  await t.run(async (ctx) => {
    const storageId = await ctx.storage.store(new Blob(["kept"]));
    for (let i = 0; i < 25; i++)
      await ctx.db.insert("inventoryFiles", {
        stockUuid: STOCK,
        storageId,
        name: `file-${i}.pdf`,
        type: "application/pdf",
        size: 4,
        uploadedAt: i,
      });
  });
  expect(await blobs()).toHaveLength(1);
  await expect(admin.action(api.inventoryFiles.upload, upload)).rejects.toThrow(
    "This record already has the maximum of 25 attachments.",
  );
  expect(await blobs()).toHaveLength(1);
});

it("keeps a file a PO receipt still uses, and audits each change with the file's name and size", async () => {
  const { t, admin } = await fixture();
  const { id, storageId } = await t.run(async (ctx) => {
    const storageId = await ctx.storage.store(new Blob(["receipt"]));
    const file = {
      storageId,
      name: "receipt.pdf",
      type: "application/pdf",
      size: 7,
      uploadedAt: 1,
    };
    await ctx.db.insert("poFiles", {
      ...file,
      poUuid: "po",
      programUuid: PROGRAM,
    });
    return {
      storageId,
      id: await ctx.db.insert("inventoryFiles", { ...file, stockUuid: STOCK }),
    };
  });
  await admin.mutation(api.inventoryFiles.remove, { id, programUuid: PROGRAM });
  expect(await t.run((ctx) => ctx.db.get(id))).toBeNull();
  expect(await t.run((ctx) => ctx.storage.getUrl(storageId))).not.toBeNull();
  await admin.action(api.inventoryFiles.upload, {
    stockUuid: STOCK,
    programUuid: PROGRAM,
    name: "invoice.pdf",
    type: "application/pdf",
    bytes: PDF,
  });
  const rows = await t.run((ctx) => ctx.db.query("audit").collect());
  expect(
    rows.map(({ action, entityUuid, programUuid, before, after }) => ({
      action,
      entityUuid,
      programUuid,
      before,
      after,
    })),
  ).toEqual([
    {
      action: "inventory.attachment_removed",
      entityUuid: STOCK,
      programUuid: PROGRAM,
      before: JSON.stringify({ name: "receipt.pdf", size: 7 }),
      after: undefined,
    },
    {
      action: "inventory.attachment",
      entityUuid: STOCK,
      programUuid: PROGRAM,
      before: undefined,
      after: JSON.stringify({ name: "invoice.pdf", size: PDF.byteLength }),
    },
  ]);
});

it("lets a member with maintenance permission file, list and remove a stock file, and audits the mechanic", async () => {
  const { ids, mechanic, admin } = await fixture();
  const args = {
    stockUuid: STOCK,
    programUuid: PROGRAM,
    name: "invoice.pdf",
    type: "application/pdf",
    bytes: new TextEncoder().encode("%PDF-1.4\n%%EOF").buffer,
  };
  await mechanic.action(api.inventoryFiles.upload, args);
  const row = (await mechanic.query(api.operations.snapshot, {}))!.audit.find(
    (a) => a.action === "inventory.attachment",
  );
  expect(row).toMatchObject({
    entityUuid: STOCK,
    programUuid: PROGRAM,
    actorId: ids.mechanic,
  });
  // The administrator's own upload writes the same row shape.
  await admin.action(api.inventoryFiles.upload, { ...args, name: "b.pdf" });
  const rows = (await admin.query(api.operations.snapshot, {}))!.audit.filter(
    (a) => a.action === "inventory.attachment",
  );
  expect(rows).toHaveLength(2);
  expect(Object.keys(rows[0]).sort()).toEqual(Object.keys(rows[1]).sort());
  expect(rows.map((r) => r.actorId).sort()).toEqual(
    [ids.admin, ids.mechanic].sort(),
  );
  const [file] = (await admin.query(api.operations.snapshot, {}))!
    .inventoryAttachments!;
  await mechanic.mutation(api.inventoryFiles.remove, {
    id: file.uuid as never,
    programUuid: PROGRAM,
  });
  expect(
    (await admin.query(api.operations.snapshot, {}))!.inventoryAttachments,
  ).toHaveLength(1);
});
it("refuses a read-only member the removal of a stock file", async () => {
  const { admin, reader } = await fixture();
  await admin.action(api.inventoryFiles.upload, {
    stockUuid: STOCK,
    programUuid: PROGRAM,
    name: "invoice.pdf",
    type: "application/pdf",
    bytes: PDF,
  });
  const [file] = (await admin.query(api.operations.snapshot, {}))!
    .inventoryAttachments!;
  await expect(
    reader.mutation(api.inventoryFiles.remove, {
      id: file.uuid as never,
      programUuid: PROGRAM,
    }),
  ).rejects.toThrow("Attachment not found.");
});
it("files on an installed component only for those who maintain its aircraft", async () => {
  const { mechanicOnEngine, mechanicElsewhere, mechanic, reader } =
    await fixture();
  const upload = {
    stockUuid: "engine",
    programUuid: PROGRAM,
    name: "log.pdf",
    type: "application/pdf",
    bytes: PDF,
  };
  // Aircraft 1 is invisible to this mechanic: the answer is the one for a
  // uuid that does not exist.
  await expect(
    mechanicElsewhere.action(api.inventoryFiles.upload, upload),
  ).rejects.toThrow(INVENTORY_ACCESS_REQUIRED);
  await expect(
    mechanicElsewhere.action(api.inventoryFiles.upload, {
      ...upload,
      stockUuid: "missing-uuid",
    }),
  ).rejects.toThrow(INVENTORY_ACCESS_REQUIRED);
  await expect(
    reader.action(api.inventoryFiles.upload, upload),
  ).rejects.toThrow(COMPONENT_AIRCRAFT_ACCESS_REQUIRED);
  await mechanicOnEngine.action(api.inventoryFiles.upload, upload);
  await mechanic.action(api.inventoryFiles.upload, {
    ...upload,
    name: "b.pdf",
  });
});
