/**
 * Responsibility: Pins the hourly clean-up of stored files nothing refers
 *   to: its off, report and delete modes, the start day before which it
 *   touches nothing, the age a file must reach, that a file any storage table
 *   refers to is never deleted, branding images included through uploads,
 *   re-uploads, returns to the standard ones, removals, every serial order
 *   of a racing run, and a damaged branding row, and the bounded batch that
 *   resumes where the last run stopped, a page edge between files of equal
 *   creation time included. storageReferences.test.ts pins the list itself.
 * Layer: Test. convex-test suite; never shipped in the build.
 * Dependencies: convex/fileSweep, convex/crons, convex/storageReferences,
 *   convex/schema, convex/_generated, src/domain (brandingImages,
 *   settingVersions), tests/fixtures (brandImages, sampleRoles).
 */
import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import schema from "./schema";
import type { Id, TableNames } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import crons from "./crons";
import {
  FILES_PER_RUN,
  pageAfter,
  SWEEP_FILES,
  UNREFERENCED_FILE_AGE,
  type SweepCursor,
} from "./fileSweep";
import { STORAGE_REFERENCES } from "./storageReferences";
import { api, internal } from "./_generated/api";
import {
  AIRCRAFT_PHOTO_SIZE,
  assetVersionOf,
  ICON_SET,
  sha256Hex,
} from "../src/domain/brandingImages";
import { settingTable } from "../src/domain/settingVersions";
import { pngOf, webpFileOf } from "../tests/fixtures/brandImages";
import {
  seedSampleRoles,
  type SampleRoles,
} from "../tests/fixtures/sampleRoles";
const modules = import.meta.glob([
  "./**/*.ts",
  "./_generated/*.js",
  "!./**/*.test.ts",
  "!./**/*.d.ts",
]);
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

// A fixed morning: each test's first sweep runs on this UTC day.
const FIRST_RUN = Date.UTC(2026, 10, 19, 10);

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

// A deployment with FILE_SWEEP set to `mode`, or unset, on the morning of
// FIRST_RUN; the sweep has not run yet.
function setup(mode: string | undefined) {
  vi.stubEnv("FILE_SWEEP", mode);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(FIRST_RUN);
  const t = convexTest(schema, modules);
  // Runs the sweep as its hourly job does, `ms` later than the last run.
  const sweepAfter = async (ms: number) => {
    vi.setSystemTime(Date.now() + ms);
    await t.mutation(SWEEP_FILES, {});
  };
  const metadata = (id: Id<"_storage">) =>
    t.run(async (ctx) => await ctx.db.system.get(id));
  const exists = async (id: Id<"_storage">) => !!(await metadata(id));
  const store = (text: string) =>
    t.run((ctx) => ctx.storage.store(new Blob([text])));
  return { t, sweepAfter, metadata, exists, store };
}

// What the sweep logs for a file, as it reads it from storage.
async function logged(
  metadata: (id: Id<"_storage">) => Promise<{
    _id: Id<"_storage">;
    _creationTime: number;
    size: number;
    contentType?: string;
  } | null>,
  id: Id<"_storage">,
) {
  const file = (await metadata(id))!;
  return {
    storageId: file._id,
    size: file.size,
    contentType: file.contentType,
    _creationTime: file._creationTime,
  };
}

it("runs as an hourly job of its own, apart from the manual-ticket clean-up", () => {
  const jobs = Object.values(
    (crons as unknown as { crons: Record<string, { name: string }> }).crons,
  ).map((job) => job.name);
  expect(jobs).toContain("fileSweep:sweepFiles");
  expect(jobs).toContain("manuals:cleanupUploads");
});

it("deletes a stored file nothing refers to once it is more than a day old", async () => {
  const { sweepAfter, exists, store } = setup("delete");
  expect(UNREFERENCED_FILE_AGE).toBe(DAY);
  await sweepAfter(0);
  const older = await store("a link upload whose bytes matched no ticket");
  await sweepAfter(DAY - HOUR);
  expect(await exists(older)).toBe(true);
  const younger = await store("an upload an hour from filing");
  await sweepAfter(2 * HOUR);
  expect(await exists(older)).toBe(false);
  expect(await exists(younger)).toBe(true);
  await sweepAfter(DAY);
  expect(await exists(younger)).toBe(false);
});

it("only reports what it would delete until FILE_SWEEP is delete", async () => {
  const { sweepAfter, metadata, exists, store } = setup(undefined);
  await sweepAfter(0);
  const orphan = await store("orphan");
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  await sweepAfter(2 * DAY);
  expect(await exists(orphan)).toBe(true);
  expect(log).toHaveBeenCalledWith(
    "fileSweep would delete",
    await logged(metadata, orphan),
  );
  expect(log).toHaveBeenCalledWith("fileSweep run", {
    mode: "report",
    checked: 1,
    unreferenced: 1,
  });
});

it("logs every file it deletes with FILE_SWEEP=delete", async () => {
  const { sweepAfter, metadata, exists, store } = setup("delete");
  await sweepAfter(0);
  const orphan = await store("orphan");
  const expected = await logged(metadata, orphan);
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  await sweepAfter(2 * DAY);
  expect(await exists(orphan)).toBe(false);
  expect(log).toHaveBeenCalledWith("fileSweep deleted", expected);
});

it("does nothing at all with FILE_SWEEP=off", async () => {
  const { t, sweepAfter, exists, store } = setup("off");
  const orphan = await store("orphan");
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  await sweepAfter(30 * DAY);
  expect(await exists(orphan)).toBe(true);
  expect(log).not.toHaveBeenCalled();
  expect(await t.run((ctx) => ctx.db.query("fileSweep").collect())).toEqual([]);
});

it("reports, and warns, for a FILE_SWEEP value it does not know", async () => {
  const { sweepAfter, exists, store } = setup("yes");
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
  await sweepAfter(0);
  const orphan = await store("orphan");
  await sweepAfter(2 * DAY);
  expect(await exists(orphan)).toBe(true);
  expect(warn).toHaveBeenCalledWith(
    "fileSweep: FILE_SWEEP is not off, report or delete; reporting only.",
  );
});

it("never touches a file created before the day of its first run, however old", async () => {
  const { sweepAfter, exists, store } = setup("delete");
  vi.setSystemTime(FIRST_RUN - DAY);
  const yesterday = await store("in storage before the sweep existed");
  vi.setSystemTime(FIRST_RUN - 2 * HOUR);
  const thisMorning = await store("stored earlier on the first day");
  vi.setSystemTime(FIRST_RUN);
  await sweepAfter(0);
  await sweepAfter(30 * DAY);
  expect(await exists(yesterday)).toBe(true);
  expect(await exists(thisMorning)).toBe(false);
});

it("walks again from its start when switched from report to delete, so files it only reported go", async () => {
  const { sweepAfter, exists, store } = setup("report");
  vi.spyOn(console, "log").mockImplementation(() => {});
  await sweepAfter(0);
  const orphan = await store("orphan");
  await sweepAfter(2 * DAY);
  expect(await exists(orphan)).toBe(true);
  vi.stubEnv("FILE_SWEEP", "delete");
  await sweepAfter(HOUR);
  expect(await exists(orphan)).toBe(false);
});

it("never deletes a file a record, attachment, manual, photo, Form 337 or queued upload refers to, however old", async () => {
  const { t, sweepAfter, exists, store } = setup("delete");
  await sweepAfter(0);
  const sweepAt = Date.now() + 30 * DAY;
  const referenced = await t.run((ctx) => referEveryWay(ctx, sweepAt));
  const orphan = await store("orphan");
  await sweepAfter(30 * DAY);
  expect(Object.keys(referenced).sort()).toEqual(
    STORAGE_REFERENCES.map((r) => r.table).sort(),
  );
  for (const [table, id] of Object.entries(referenced))
    expect(await exists(id), table).toBe(true);
  expect(await exists(orphan)).toBe(false);
});

it(`checks at most ${FILES_PER_RUN} files a run and resumes after the last one checked`, async () => {
  const { t, sweepAfter, metadata, exists, store } = setup("delete");
  await sweepAfter(0);
  const filed = await t.run(async (ctx) => {
    const ids: Id<"_storage">[] = [];
    for (let i = 0; i < FILES_PER_RUN; i++) {
      const storageId = await ctx.storage.store(new Blob([`page ${i}`]));
      await ctx.db.insert("workOrderFiles", {
        workOrderUuid: "wo",
        storageId,
        name: `page-${i}.pdf`,
        size: 1,
        uploadedAt: 1,
      });
      ids.push(storageId);
    }
    return ids;
  });
  const orphan = await store("orphan");
  await sweepAfter(2 * DAY);
  expect(await exists(orphan)).toBe(true);
  const last = (await metadata(filed.at(-1)!))!;
  expect(
    await t.run(async (ctx) => await ctx.db.query("fileSweep").unique()),
  ).toMatchObject({
    checkedThrough: last._creationTime,
    checkedIds: [last._id],
  });
  await sweepAfter(HOUR);
  expect(await exists(orphan)).toBe(false);
  for (const id of filed) expect(await exists(id)).toBe(true);
});

describe("branding images", () => {
  it("keeps the current logo, a replaced logo, all four icons and the photo, each a day old", async () => {
    const roles = await brandedInstall();
    await brandEveryWay(roles);
    const images = await brandingFiles(roles);
    expect(images).toHaveLength(2 + ICON_SET.length + 1);
    const orphan = await storeImage(roles, "left behind after the images");
    await sweepInstallAfter(roles, DAY + HOUR);
    for (const id of images) expect(await stored(roles, id)).toBe(true);
    expect(await stored(roles, orphan)).toBe(false);
  });

  // The sweep reads image rows, never the branding payload, so a row that
  // cannot be read takes no image with it (R32).
  it("keeps every branding image while the stored branding cannot be read", async () => {
    const roles = await brandedInstall();
    await brandEveryWay(roles);
    await roles.t.run((ctx) =>
      ctx.db.insert(settingTable("branding"), {
        version: 5,
        savedAt: Date.now(),
        savedBy: roles.ids.root,
        payload: "{not json",
      }),
    );
    const images = await brandingFiles(roles);
    await sweepInstallAfter(roles, DAY + HOUR);
    for (const id of images) expect(await stored(roles, id)).toBe(true);
  });

  it("deletes a day-old image a failed upload left behind", async () => {
    const roles = await brandedInstall();
    await uploadImage(roles, "logo", logoFile(OLD_LOGO), 0);
    const [logo] = await brandingFiles(roles);
    // As upload stores it before a commit that fails, when the clean-up's
    // own delete fails too (attachments.ts).
    const leftBehind = await storeImage(roles, "a logo whose commit failed");
    await sweepInstallAfter(roles, DAY - HOUR);
    expect(await stored(roles, leftBehind)).toBe(true);
    await sweepInstallAfter(roles, 2 * HOUR);
    expect(await stored(roles, leftBehind)).toBe(false);
    expect(await stored(roles, logo)).toBe(true);
  });

  it("finds nothing to delete after removeImage, because the file went with its row", async () => {
    const roles = await brandedInstall();
    await uploadImage(roles, "logo", logoFile(OLD_LOGO), 0);
    const [old] = await brandingFiles(roles);
    await uploadImage(roles, "logo", logoFile(NEW_LOGO), 1);
    await removeOldest(roles, 2);
    const files = await storedFiles(roles);
    expect(files).not.toContain(old);
    const log = vi.spyOn(console, "log");
    log.mockClear();
    await sweepInstallAfter(roles, DAY + HOUR);
    expect(log).toHaveBeenCalledWith("fileSweep run", {
      mode: "delete",
      checked: files.length,
      unreferenced: 0,
    });
    expect(await storedFiles(roles)).toEqual(files);
  });

  it("deletes a failed upload's file a millisecond after it turns a day old", async () => {
    const roles = await brandedInstall();
    const { storageId, createdAt } = await storeAtWholeTime(roles);
    vi.setSystemTime(createdAt + DAY + 1);
    await roles.t.mutation(SWEEP_FILES, {});
    expect(await stored(roles, storageId)).toBe(false);
  });

  it("keeps an image whose upload stored it before a run and filed it after", async () => {
    const roles = await brandedInstall();
    const bytes = OLD_LOGO;
    const sha256 = await sha256Hex(bytes);
    const { storageId, createdAt } = await storeAtWholeTime(roles);
    // An upload files its image within one action, at most ten minutes;
    // the sweep leaves every file alone until it is more than a day old,
    // so a run with the file still unfiled exactly a day later keeps it.
    vi.setSystemTime(createdAt + DAY);
    await roles.t.mutation(SWEEP_FILES, {});
    expect(await stored(roles, storageId)).toBe(true);
    await keepSignedIn(roles);
    await roles.root.mutation(internal.branding.commitUpload, {
      kind: "logo",
      version: await brandingVersion(roles),
      assetVersion: assetVersionOf(sha256),
      images: [
        {
          storageId,
          sha256,
          contentType: PNG,
          bytes: bytes.byteLength,
          width: 400,
          height: 100,
        },
      ],
    });
    await sweepInstallAfter(roles, 2 * DAY);
    expect(await stored(roles, storageId)).toBe(true);
  });

  it("keeps a day-old replaced image an upload of the same bytes makes current again", async () => {
    const roles = await brandedInstall();
    await brandEveryWay(roles);
    const images = await brandingFiles(roles);
    vi.setSystemTime(Date.now() + DAY + HOUR);
    await keepSignedIn(roles);
    await uploadImage(roles, "logo", logoFile(OLD_LOGO), 4);
    expect(await brandingFiles(roles)).toEqual(images);
    await sweepInstallAfter(roles, 0);
    for (const id of images) expect(await stored(roles, id)).toBe(true);
  });

  it("keeps every image after a return to the standard logo, icons and photo", async () => {
    const roles = await brandedInstall();
    await brandEveryWay(roles);
    const images = await brandingFiles(roles);
    for (const kind of ["removeLogo", "defaultIcons", "defaultAircraftPhoto"])
      await roles.root.mutation(api.branding.command, {
        command: JSON.stringify({ kind }),
        version: await brandingVersion(roles),
      });
    await sweepInstallAfter(roles, DAY + HOUR);
    expect(await brandingFiles(roles)).toEqual(images);
    for (const id of images) expect(await stored(roles, id)).toBe(true);
  });

  // Convex runs mutations one at a time in effect (serializable), so these
  // orders of a run, a removal and an upload's commit are every outcome a
  // race can have. Each step reads the version it is sent with, as a form
  // would, so no order fails as a stale save.
  it.each(RACE_ORDERS)(
    "keeps every live image when a run, a removal and an upload commit as %s",
    async (order) => {
      const roles = await brandedInstall();
      await brandEveryWay(roles);
      const [old] = await brandingFiles(roles);
      vi.setSystemTime(Date.now() + DAY + HOUR);
      await keepSignedIn(roles);
      for (const step of order.split(", ") as RaceStep[])
        await runRaceStep(roles, step);
      const live = await brandingFiles(roles);
      expect(live).toHaveLength(2 + ICON_SET.length + 1);
      expect(live).not.toContain(old);
      await sweepInstallAfter(roles, 2 * DAY);
      expect(await brandingFiles(roles)).toEqual(live);
      for (const id of live) expect(await stored(roles, id)).toBe(true);
      expect(await stored(roles, old)).toBe(false);
    },
  );
});

describe("the page after the cursor", () => {
  const file = (id: string, at: number) => ({
    _id: id as Id<"_storage">,
    _creationTime: at,
  });
  const ids = (files: { _id: string }[]) => files.map((f) => f._id);
  const start = { checkedThrough: 0, checkedIds: [] };

  it("picks up the rest of a group of files that share a creation time across a page edge", () => {
    const files = [file("a", 1), file("b", 2), file("c", 2), file("d", 3)];
    const first = pageAfter(files, start, 2);
    expect(ids(first.page)).toEqual(["a", "b"]);
    expect(first.next).toEqual({ checkedThrough: 2, checkedIds: ["b"] });
    // Read again from time 2 on, inclusive: a cursor of time alone would
    // skip "c" for good.
    const second = pageAfter(files.slice(1), first.next, 2);
    expect(ids(second.page)).toEqual(["c", "d"]);
    expect(second.next).toEqual({ checkedThrough: 3, checkedIds: ["d"] });
  });

  it("keeps every id checked at one time across several pages", () => {
    const files = [file("b", 2), file("c", 2), file("e", 2)];
    let cursor: SweepCursor = start;
    const pages: string[][] = [];
    for (let run = 0; run < 3; run++) {
      const { page, next } = pageAfter(files, cursor, 1);
      pages.push(ids(page));
      cursor = next;
    }
    expect(pages).toEqual([["b"], ["c"], ["e"]]);
    expect(cursor).toEqual({ checkedThrough: 2, checkedIds: ["b", "c", "e"] });
  });

  it("returns no page and the same cursor once every candidate is checked", () => {
    const cursor = { checkedThrough: 2, checkedIds: ["b" as Id<"_storage">] };
    expect(pageAfter([file("b", 2)], cursor, 5)).toEqual({
      page: [],
      next: cursor,
    });
  });
});

// One file referred to from each storage table, by table name.
async function referEveryWay(
  ctx: MutationCtx,
  sweepAt: number,
): Promise<Partial<Record<TableNames, Id<"_storage">>>> {
  const file = (name: string) => ctx.storage.store(new Blob([name]));
  const row = { name: "a.pdf", type: "application/pdf", size: 1 };
  const userId = await ctx.db.insert("users", {
    name: "Member",
    active: true,
    isAdmin: false,
    groupIds: [],
  });
  const ids = {
    aircraftFiles: await file("Form 337"),
    aircraftPhotos: await file("photo"),
    brandingAssets: await file("logo"),
    certificationFiles: await file("license"),
    inventoryFiles: await file("inventory"),
    manualUploads: await file("queued manual"),
    manuals: await file("manual"),
    poFiles: await file("purchase order"),
    spruceAccounts: await file("catalog"),
    taskEvidence: await file("evidence"),
    workOrderFiles: await file("work order"),
  };
  await ctx.db.insert("aircraftFiles", {
    ...row,
    aircraftUuid: "a",
    category: "form-337",
    storageId: ids.aircraftFiles,
    uploadedAt: 1,
  });
  await ctx.db.insert("aircraftPhotos", {
    aircraftUuid: "a",
    storageId: ids.aircraftPhotos,
  });
  await ctx.db.insert("brandingAssets", {
    kind: "logo",
    assetVersion: "0123456789abcdef",
    storageId: ids.brandingAssets,
    sha256: "0".repeat(64),
    contentType: "image/png",
    bytes: 1,
    width: 1,
    height: 1,
    uploadedAt: 1,
    uploadedBy: userId,
  });
  await ctx.db.insert("certificationFiles", {
    ...row,
    userId,
    kind: "mechanic",
    storageId: ids.certificationFiles,
    uploadedAt: 1,
  });
  await ctx.db.insert("inventoryFiles", {
    ...row,
    stockUuid: "s",
    storageId: ids.inventoryFiles,
    uploadedAt: 1,
  });
  // Issued within the day of the sweep, so the ticket sweep keeps it too.
  await ctx.db.insert("manualUploads", {
    payload: "{}",
    userId,
    createdAt: sweepAt,
    storageId: ids.manualUploads,
  });
  await ctx.db.insert("manuals", {
    uuid: "m",
    aircraftUuid: "a",
    title: "Manual",
    documentNumber: "",
    revision: "1",
    revisionDate: "",
    filename: "manual.pdf",
    size: 1,
    pageCount: 1,
    storageId: ids.manuals,
    uploadedAt: 1,
    uploadedBy: userId,
  });
  await ctx.db.insert("poFiles", {
    ...row,
    poUuid: "po",
    programUuid: "p",
    storageId: ids.poFiles,
    uploadedAt: 1,
  });
  await ctx.db.insert("spruceAccounts", {
    programUuid: "p",
    version: 1,
    catalogId: ids.spruceAccounts,
  });
  await ctx.db.insert("taskEvidence", {
    taskCardUuid: "tc",
    storageId: ids.taskEvidence,
    name: "a.pdf",
    size: 1,
    uploadedAt: 1,
    category: "photo",
  });
  await ctx.db.insert("workOrderFiles", {
    workOrderUuid: "wo",
    storageId: ids.workOrderFiles,
    name: "a.pdf",
    size: 1,
    uploadedAt: 1,
  });
  return ids;
}

const PNG = "image/png";
const WEBP = "image/webp";
const OLD_LOGO = pngOf(400, 100, 300);
const NEW_LOGO = pngOf(400, 100, 400);
const LATEST_LOGO = pngOf(400, 100, 500);

type UploadFile = { type: string; bytes: ArrayBuffer };
const logoFile = (bytes: ArrayBuffer): UploadFile[] => [{ type: PNG, bytes }];

// The sample install with FILE_SWEEP=delete on the morning of FIRST_RUN,
// after the sweep's first run has set its start day.
async function brandedInstall(): Promise<SampleRoles> {
  vi.stubEnv("FILE_SWEEP", "delete");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(FIRST_RUN);
  vi.spyOn(console, "log").mockImplementation(() => {});
  const roles = await seedSampleRoles();
  await roles.t.mutation(SWEEP_FILES, {});
  return roles;
}

function uploadImage(
  roles: SampleRoles,
  kind: "logo" | "icons" | "aircraftPhoto",
  files: UploadFile[],
  version: number,
) {
  const source = kind === "icons" ? ("white" as const) : undefined;
  return roles.root.action(api.branding.upload, {
    kind,
    files,
    version,
    source,
  });
}

// Versions 1 to 4: a logo, the logo that replaces it, icons and a photo.
async function brandEveryWay(roles: SampleRoles) {
  const { width, height } = AIRCRAFT_PHOTO_SIZE;
  await uploadImage(roles, "logo", logoFile(OLD_LOGO), 0);
  await uploadImage(roles, "logo", logoFile(NEW_LOGO), 1);
  const icons = ICON_SET.map(({ size }) => ({
    type: PNG,
    bytes: pngOf(size, size, 80),
  }));
  await uploadImage(roles, "icons", icons, 2);
  const photo = webpFileOf("VP8X", width, height, 400);
  await uploadImage(roles, "aircraftPhoto", [{ type: WEBP, bytes: photo }], 3);
}

// Every branding image's file, oldest row first.
function brandingFiles({ t }: SampleRoles) {
  return t.run(async (ctx) =>
    (await ctx.db.query("brandingAssets").collect()).map((r) => r.storageId),
  );
}

// Removes the oldest image on file, the first logo once it is replaced.
async function removeOldest(roles: SampleRoles, version: number) {
  const oldest = await roles.t.run(
    async (ctx) => (await ctx.db.query("brandingAssets").first())!._id,
  );
  return roles.root.mutation(api.branding.removeImage, {
    assetId: oldest,
    reason: "Shows a person who asked to be taken out",
    version,
  });
}

function storeImage({ t }: SampleRoles, text: string) {
  return t.run((ctx) => ctx.storage.store(new Blob([text], { type: PNG })));
}

function stored({ t }: SampleRoles, id: Id<"_storage">) {
  return t.run(async (ctx) => !!(await ctx.db.system.get(id)));
}

function storedFiles({ t }: SampleRoles) {
  return t.run(async (ctx) =>
    (await ctx.db.system.query("_storage").collect()).map((f) => f._id),
  );
}

// Runs the hourly sweep `ms` after the last step.
async function sweepInstallAfter({ t }: SampleRoles, ms: number) {
  vi.setSystemTime(Date.now() + ms);
  await t.mutation(SWEEP_FILES, {});
}

// Sessions last a day, and the race needs the administrator after one.
function keepSignedIn({ t }: SampleRoles) {
  return t.run(async (ctx) => {
    for (const session of await ctx.db.query("authSessions").collect())
      await ctx.db.patch(session._id, { expirationTime: Date.now() + DAY });
  });
}

type RaceStep = "sweep" | "removal" | "upload";

const RACE_ORDERS = [
  "sweep, removal, upload",
  "sweep, upload, removal",
  "removal, sweep, upload",
  "removal, upload, sweep",
  "upload, sweep, removal",
  "upload, removal, sweep",
];

// One step of the race: a run, removing the first logo, or uploading a new
// logo, each sent with the branding version it reads.
async function runRaceStep(roles: SampleRoles, step: RaceStep) {
  if (step === "sweep") return roles.t.mutation(SWEEP_FILES, {});
  const version = await brandingVersion(roles);
  if (step === "removal") return removeOldest(roles, version);
  return uploadImage(roles, "logo", logoFile(LATEST_LOGO), version);
}

// The newest branding version, as a form opened now would send it.
function brandingVersion({ t }: SampleRoles) {
  return t.run(async (ctx) => {
    const rows = await ctx.db.query(settingTable("branding")).collect();
    return Math.max(0, ...rows.map((row) => row.version));
  });
}

// Stores a logo's bytes, as an upload does before its commit, a second
// after the last step. convex-test gives each write no earlier than the last
// one a thousandth of a millisecond more, and seeding writes enough to run
// ahead of the clock, so only past those is the file's creation time whole
// and a run can be set exactly a day after it.
async function storeAtWholeTime({ t }: SampleRoles) {
  vi.setSystemTime(Date.now() + 1000);
  const storageId = await t.run((ctx) =>
    ctx.storage.store(new Blob([OLD_LOGO], { type: PNG })),
  );
  const createdAt = await t.run(
    async (ctx) => (await ctx.db.system.get(storageId))!._creationTime,
  );
  expect(Number.isInteger(createdAt)).toBe(true);
  return { storageId, createdAt };
}
