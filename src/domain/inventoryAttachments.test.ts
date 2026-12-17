/**
 * Responsibility: Pins the inventory attachment file rule, the check of a
 *   file's first bytes, who may manage an item's attachments, and the rows a
 *   purchase-order upload logs.
 * Layer: Test. Vitest suite; never shipped in the build.
 * Dependencies: src/domain/inventoryAttachments.ts, rejection.ts,
 *   src/data/demo.ts (fixture).
 */
import { describe, expect, it } from "vitest";
import { demoSnapshot } from "../data/demo";
import {
  COMPONENT_AIRCRAFT_ACCESS_REQUIRED,
  FILE_SIGNATURE_LENGTH,
  INVENTORY_ACCESS_REQUIRED,
  MAX_ACTION_FILE_BYTES,
  assertFileContents,
  inventoryAttachmentAccess,
  matchesFileType,
  validateInventoryFile,
  poAttachmentChanges,
  receiptItemUuids,
} from "./inventoryAttachments";
import { Rejection } from "./rejection";
import { componentSchema, type Stock } from "./management";
import type { Group, Snapshot } from "./model";

describe("attachment contents", () => {
  const bytes = (...values: (number | string)[]) =>
    new Uint8Array(
      values.flatMap((v) =>
        typeof v === "string" ? [...new TextEncoder().encode(v)] : [v],
      ),
    ).buffer;
  const matches = (type: string, file: ArrayBuffer) => {
    try {
      assertFileContents(type, file, [type]);
      return true;
    } catch (e) {
      expect(e).toBeInstanceOf(Rejection);
      return false;
    }
  };

  it("accepts each type's own first bytes and refuses the others", () => {
    const files = {
      "application/pdf": bytes("%PDF-1.7"),
      "image/jpeg": bytes(0xff, 0xd8, 0xff, 0xe1),
      "image/png": bytes(0x89, "PNG", 0x0d, 0x0a, 0x1a, 0x0a, 0),
      "image/webp": bytes("RIFF", 1, 2, 3, 4, "WEBPVP8 "),
    };
    for (const type of Object.keys(files))
      expect(
        Object.entries(files).map(([, file]) => matches(type, file)),
      ).toEqual(Object.keys(files).map((t) => t === type));
  });

  it("refuses a file too short to tell, a RIFF that is not WebP and an unknown type", () => {
    expect(matches("image/jpeg", bytes(0xff, 0xd8))).toBe(false);
    expect(matches("image/webp", bytes("RIFF", 1, 2, 3, 4, "WAVE"))).toBe(
      false,
    );
    expect(matches("image/svg+xml", bytes("<svg"))).toBe(false);
  });

  it("accepts a HEIC or HEIF image by its HEIF brand and refuses other ISO media files", () => {
    const iso = (brand: string) => bytes(0, 0, 0, 24, "ftyp", brand);
    for (const type of ["image/heic", "image/heif"]) {
      expect(matches(type, iso("heic"))).toBe(true);
      expect(matches(type, iso("mif1"))).toBe(true);
      expect(matches(type, iso("isom"))).toBe(false);
      expect(matches(type, bytes(0xff, 0xd8, 0xff, 0xe1, "JFIF0000"))).toBe(
        false,
      );
      expect(matches(type, bytes(0, 0, 0, 24, "ftyphei"))).toBe(false);
    }
    expect(matches("image/jpeg", iso("heic"))).toBe(false);
  });

  it("names the types the caller accepts in its refusal", () => {
    const html = bytes("<html>");
    expect(() =>
      assertFileContents("application/pdf", html, ["application/pdf"]),
    ).toThrow(
      Error("This file's contents do not match its type. Choose a PDF file."),
    );
    expect(() =>
      assertFileContents("image/png", html, ["image/jpeg", "image/png"]),
    ).toThrow(
      Error(
        "This file's contents do not match its type. Choose a JPEG or PNG file.",
      ),
    );
    expect(() =>
      assertFileContents("image/heic", html, [
        "application/pdf",
        "image/webp",
        "image/heic",
        "image/heif",
      ]),
    ).toThrow(
      Error(
        "This file's contents do not match its type. Choose a PDF, WebP, HEIC or HEIF file.",
      ),
    );
  });

  it("answers the same question as a predicate, for callers with their own refusal", () => {
    expect(matchesFileType("application/pdf", bytes("%PDF-1.7"))).toBe(true);
    expect(matchesFileType("application/pdf", bytes("<html>"))).toBe(false);
    expect(matchesFileType("image/svg+xml", bytes("<svg"))).toBe(false);
  });

  it("accepts a PDF header that starts anywhere in the first 1,024 bytes", () => {
    const after = (leading: number) =>
      bytes(...new Array<number>(leading).fill(0x20), "%PDF-1.7\n");
    expect(matches("application/pdf", after(3))).toBe(true);
    expect(matches("application/pdf", after(1019))).toBe(true);
    expect(matches("application/pdf", after(1020))).toBe(false);
    expect(matches("application/pdf", bytes("<html>%PDF"))).toBe(false);
    // Only a PDF's header may come late.
    expect(matches("image/png", bytes(0x20, 0x89, "PNG", 13, 10, 26, 10))).toBe(
      false,
    );
  });

  it("needs exactly the first FILE_SIGNATURE_LENGTH bytes to tell any type", () => {
    const latePdf = bytes(...new Array<number>(1019).fill(0x20), "%PDF-");
    expect(FILE_SIGNATURE_LENGTH).toBe(1024);
    expect(
      matches("application/pdf", latePdf.slice(0, FILE_SIGNATURE_LENGTH)),
    ).toBe(true);
    expect(
      matches("application/pdf", latePdf.slice(0, FILE_SIGNATURE_LENGTH - 1)),
    ).toBe(false);
  });
});

describe("attachment files", () => {
  it("accepts each type with its extension in any case, up to 7 MiB", () => {
    expect(MAX_ACTION_FILE_BYTES).toBe(7 * 1024 * 1024);
    for (const [name, type] of [
      ["invoice.PDF", "application/pdf"],
      ["tag.jpg", "image/jpeg"],
      ["tag.JPEG", "image/jpeg"],
      ["label.png", "image/png"],
      ["photo.webp", "image/webp"],
    ])
      expect(() =>
        validateInventoryFile(name, type, MAX_ACTION_FILE_BYTES),
      ).not.toThrow();
    expect(() =>
      validateInventoryFile(`${"n".repeat(251)}.pdf`, "application/pdf", 1),
    ).not.toThrow();
  });
  it("refuses another type, a mismatched or long name, and a bad size", () => {
    const wrongFile = Error("Choose a PDF, JPEG, PNG or WebP file.");
    for (const [name, type] of [
      ["scan.gif", "image/gif"],
      ["scan.png", "image/jpeg"],
      [" ", "application/pdf"],
      [`${"n".repeat(252)}.pdf`, "application/pdf"],
    ]) {
      expect(() => validateInventoryFile(name, type, 1)).toThrow(Rejection);
      expect(() => validateInventoryFile(name, type, 1)).toThrow(wrongFile);
    }
    const wrongSize = Error("Attachments must be between 1 byte and 7 MiB.");
    for (const size of [0, 1.5, MAX_ACTION_FILE_BYTES + 1]) {
      expect(() =>
        validateInventoryFile("a.pdf", "application/pdf", size),
      ).toThrow(wrongSize);
    }
    expect(() => validateInventoryFile("a.pdf", "application/pdf", 0)).toThrow(
      Rejection,
    );
  });
  it("refuses a type named after an Object property", () => {
    for (const type of ["constructor", "toString", "__proto__"]) {
      expect(() => validateInventoryFile("a.pdf", type, 1)).toThrow(Rejection);
      expect(() => validateInventoryFile("a.pdf", type, 1)).toThrow(
        "Choose a PDF, JPEG, PNG or WebP file.",
      );
    }
  });
});

describe("attachment access", () => {
  const oil = (programUuid: string): Stock => ({
    uuid: "oil",
    version: 1,
    kind: "stock",
    programUuid,
    partNumber: "MIL-PRF-6082",
    alternates: "",
    description: "Engine oil",
    category: "supply",
    condition: "new",
    locationUuid: "hangar",
    quantity: 4,
    minimum: 1,
  });
  // An alternator, installed on `aircraftUuid` or held in stock when "".
  const alternator = (aircraftUuid: string) =>
    componentSchema.parse({
      uuid: "alt",
      version: 1,
      programUuid: "demo-program",
      kind: "component",
      aircraftUuid,
      componentType: "Appliance",
      partNumber: "ALT-100",
      serial: "SN-1",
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
    });
  function workspace() {
    const s = demoSnapshot();
    s.management = [oil("demo-program")];
    return s;
  }
  // The demo user as a non-administrator in one group of the home program.
  function memberOf(s: Snapshot, patch: Partial<Group>) {
    s.user = { ...s.user, isAdmin: false, groupIds: ["g"] };
    s.groups = [
      {
        id: "g",
        name: "Group",
        programUuid: "demo-program",
        aircraftIds: [],
        permissions: ["read"],
        ...patch,
      },
    ];
    return s;
  }
  const inventoryDenied = Error(INVENTORY_ACCESS_REQUIRED);
  const aircraftDenied = Error(COMPONENT_AIRCRAFT_ACCESS_REQUIRED);
  const [first, second] = demoSnapshot().aircraft.map((a) => a.uuid);

  it("returns an item in the active program to an administrator", () => {
    const s = workspace();
    expect(inventoryAttachmentAccess(s, "oil").uuid).toBe("oil");
    memberOf(s, { programAdmin: true });
    expect(inventoryAttachmentAccess(s, "oil").uuid).toBe("oil");
  });
  it("returns a lot to a member with maintenance permission, on any aircraft list", () => {
    for (const aircraftIds of [[], [first]]) {
      const s = memberOf(workspace(), {
        permissions: ["read", "maintenance"],
        aircraftIds,
      });
      expect(inventoryAttachmentAccess(s, "oil").uuid).toBe("oil");
    }
  });
  it("refuses a missing item, another program's item, and a member without maintenance permission, with one message", () => {
    const s = workspace();
    expect(() => inventoryAttachmentAccess(s, "missing")).toThrow(Rejection);
    expect(() => inventoryAttachmentAccess(s, "missing")).toThrow(
      inventoryDenied,
    );
    s.management = [oil("other")];
    expect(() => inventoryAttachmentAccess(s, "oil")).toThrow(inventoryDenied);
    const pilot = workspace();
    pilot.user = pilot.members[1];
    expect(() => inventoryAttachmentAccess(pilot, "oil")).toThrow(
      inventoryDenied,
    );
    const reader = memberOf(workspace(), { permissions: ["read"] });
    expect(() => inventoryAttachmentAccess(reader, "oil")).toThrow(
      inventoryDenied,
    );
    // The maintenance permission is in another program: nothing here.
    const elsewhere = memberOf(workspace(), {
      permissions: ["read", "maintenance"],
      programUuid: "other",
    });
    expect(() => inventoryAttachmentAccess(elsewhere, "oil")).toThrow(
      inventoryDenied,
    );
  });
  it("lets a mechanic manage the files of a component installed on their aircraft only", () => {
    const mine = memberOf(workspace(), {
      permissions: ["read", "maintenance"],
      aircraftIds: [first],
    });
    mine.management = [alternator(first)];
    expect(inventoryAttachmentAccess(mine, "alt").uuid).toBe("alt");
    // An aircraft the member cannot read does not exist to them: the refusal
    // is the one for a missing item, so it does not say the component is there.
    mine.management = [alternator(second)];
    expect(() => inventoryAttachmentAccess(mine, "alt")).toThrow(Rejection);
    expect(() => inventoryAttachmentAccess(mine, "alt")).toThrow(
      inventoryDenied,
    );
    expect(() => inventoryAttachmentAccess(mine, "missing")).toThrow(
      inventoryDenied,
    );
  });
  it("names the aircraft only to a member who can read it but not maintain it", () => {
    const reader = memberOf(workspace(), {
      permissions: ["read"],
      aircraftIds: [second],
    });
    reader.management = [alternator(second)];
    expect(() => inventoryAttachmentAccess(reader, "alt")).toThrow(
      aircraftDenied,
    );
  });
  it("treats a component held in stock as inventory, not as an aircraft's record", () => {
    const s = memberOf(workspace(), {
      permissions: ["read", "maintenance"],
      aircraftIds: [first],
    });
    s.management = [alternator("")];
    expect(inventoryAttachmentAccess(s, "alt").uuid).toBe("alt");
    s.groups[0].permissions = ["read"];
    expect(() => inventoryAttachmentAccess(s, "alt")).toThrow(inventoryDenied);
  });
});

describe("purchase-order upload rows (T3)", () => {
  const po = { uuid: "po", number: "PO-7", programUuid: "program" };
  const file = { name: "invoice.pdf", size: 9, type: "application/pdf" };
  const receipt = {
    uuid: "receipt",
    lines: [{ itemUuids: ["lot-a", "lot-b"] }, { itemUuids: ["lot-a"] }],
  } as never;

  it("lists each item a receipt brought in once, in receipt order", () => {
    expect(receiptItemUuids(receipt)).toEqual(["lot-a", "lot-b"]);
    expect(receiptItemUuids(undefined)).toEqual([]);
  });
  it("logs the order's file, then a receipt's copy on each item", () => {
    const stored = { name: "invoice.pdf", size: 9 };
    expect(poAttachmentChanges(po, undefined, file)).toEqual([
      {
        action: "purchaseOrder.attachment",
        entityUuid: "po",
        programUuid: "program",
        reason: "Purchase order attachment uploaded",
        after: stored,
      },
    ]);
    expect(poAttachmentChanges(po, receipt, file)).toEqual([
      {
        action: "purchaseOrder.attachment",
        entityUuid: "po",
        programUuid: "program",
        reason: "Receipt attachment uploaded",
        after: { ...stored, receiptUuid: "receipt" },
      },
      ...["lot-a", "lot-b"].map((entityUuid) => ({
        action: "inventory.attachment",
        entityUuid,
        programUuid: "program",
        reason: "Receipt attachment from PO-7",
        after: stored,
      })),
    ]);
  });
});
